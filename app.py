"""燃气费用统计 —— 自托管 Web 应用。

Flask + SQLite 单文件数据库，无外部依赖、无构建步骤、无 CDN 依赖，
一条命令即可 Docker 部署。

功能对标秒哒版微信小程序，并利用 Web 环境补齐小程序受限的能力
（真正的 CSV 文件导入导出、可选访问口令）。
"""

from __future__ import annotations

import csv
import hmac
import io
import json
import logging
import os
import re
from datetime import datetime, timedelta
from logging.handlers import RotatingFileHandler
from typing import Any, Dict, List, Optional

from flask import Flask, g, jsonify, request, send_from_directory

import database as db
from calculator import (
    DailyCost,
    aggregate,
    calculate_daily_costs,
    day_detail,
    detect_anomalies,
    format_dt,
    parse_dt,
    select_range,
    summarize,
)

APP_VERSION = "1.0.0"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.environ.get("LOG_DIR") or os.path.join(BASE_DIR, "logs")

# 单次请求体上限（导入 CSV 用），4MB 足够容纳 1 万条记录
MAX_CONTENT_LENGTH = 4 * 1024 * 1024
# 图表最大点数，超出后自动按周 / 月聚合，保证响应体恒定
MAX_CHART_POINTS = int(os.environ.get("MAX_CHART_POINTS", "400"))
# 单次导入最大行数
MAX_IMPORT_ROWS = int(os.environ.get("MAX_IMPORT_ROWS", "10000"))

# 访问口令：设置环境变量 AUTH_TOKEN 后开启鉴权，默认完全免登录
AUTH_TOKEN = os.environ.get("AUTH_TOKEN", "").strip()

app = Flask(__name__, static_folder="static", static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = MAX_CONTENT_LENGTH
app.json.ensure_ascii = False


# --------------------------------------------------------------------------
# 日志
# --------------------------------------------------------------------------


def setup_logging() -> None:
    os.makedirs(LOG_DIR, exist_ok=True)
    level = getattr(logging, os.environ.get("LOG_LEVEL", "INFO").upper(), logging.INFO)

    root = logging.getLogger()
    root.setLevel(logging.DEBUG)

    stream_handler = logging.StreamHandler()
    stream_handler.setLevel(level)
    stream_handler.setFormatter(
        logging.Formatter("%(asctime)s - %(name)s - %(levelname)s : %(message)s")
    )
    root.addHandler(stream_handler)

    # 单文件 5MB，最多保留 3 个历史文件，硬上限约 20MB
    file_handler = RotatingFileHandler(
        os.path.join(LOG_DIR, "gas-fee.log"),
        maxBytes=5 * 1024 * 1024,
        backupCount=3,
        encoding="utf8",
    )
    file_handler.setLevel(level)
    file_handler.setFormatter(
        logging.Formatter("%(asctime)s - %(name)s - %(levelname)s : %(message)s")
    )
    root.addHandler(file_handler)

    # 关闭每请求访问日志，避免日志被刷爆
    logging.getLogger("werkzeug").setLevel(logging.WARNING)


setup_logging()
LOGGER = logging.getLogger("gasfee")


# --------------------------------------------------------------------------
# 基础设施
# --------------------------------------------------------------------------


def get_db():
    if "db" not in g:
        g.db = db.connect()
    return g.db


@app.teardown_appcontext
def close_db(_exception=None) -> None:
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


@app.before_request
def enforce_auth():
    """未设置 AUTH_TOKEN 时完全免登录；设置后所有 /api 请求需携带 X-Token。"""
    if not AUTH_TOKEN:
        return None
    if request.path in ("/api/health", "/api/auth-status"):
        return None
    if request.path.startswith("/api/"):
        provided = request.headers.get("X-Token", "")
        if not hmac.compare_digest(provided, AUTH_TOKEN):
            return jsonify(success=False, error="口令无效或未提供", code="unauthorized"), 401
    return None


def ok(data: Optional[Dict[str, Any]] = None, **extra):
    payload = {"success": True}
    if data:
        payload.update(data)
    payload.update(extra)
    return jsonify(payload)


def fail(message: str, status: int = 400, **extra):
    payload = {"success": False, "error": message}
    payload.update(extra)
    return jsonify(payload), status


def local_now() -> datetime:
    if db.APP_TZ is not None:
        return datetime.now(db.APP_TZ).replace(tzinfo=None)
    return datetime.now()


def to_ts(naive_dt: datetime) -> int:
    if db.APP_TZ is not None:
        return int(naive_dt.replace(tzinfo=db.APP_TZ).timestamp())
    return int(naive_dt.timestamp())


def ts_to_dt(ts: int) -> datetime:
    if db.APP_TZ is not None:
        return datetime.fromtimestamp(ts, db.APP_TZ).replace(tzinfo=None)
    return datetime.fromtimestamp(ts)


def arg_int(name: str, default: int, minimum: int, maximum: int) -> int:
    raw = request.args.get(name)
    try:
        value = int(raw) if raw is not None else default
    except (TypeError, ValueError):
        value = default
    return max(min(value, maximum), minimum)


def parse_amount(value: Any, label: str) -> float:
    try:
        amount = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label}必须是数字")
    if amount != amount or amount in (float("inf"), float("-inf")):
        raise ValueError(f"{label}必须是数字")
    if amount < 0:
        raise ValueError(f"{label}不能为负数")
    return round(amount, 2)


def validate_record(dt: datetime, balance: float, top_up: float) -> None:
    if dt > local_now() + timedelta(minutes=1):
        raise ValueError("时间不能晚于当前时间")
    if balance < 0:
        raise ValueError("余额不能为负数")
    if top_up < 0:
        raise ValueError("充值金额不能为负数")


def load_daily_costs(conn) -> List[DailyCost]:
    return calculate_daily_costs(db.fetch_records(conn))


def load_anomalies(conn) -> List[dict]:
    """被跳过的异常区间（负消耗 / 无效跨度），用于向用户提示而不是静默丢数。"""
    return detect_anomalies(db.fetch_records(conn))


def pick_range(daily: List[DailyCost], range_key: str) -> List[DailyCost]:
    return select_range(daily, range_key, today=local_now())


def records_in_range(conn, daily: List[DailyCost], selected: List[DailyCost]) -> int:
    """统计落在所选区间内的原始记录条数。"""
    if not selected:
        # 记录不足 2 条时无法确定区间，直接给出总数
        return db.count_records(conn)
    start, end = selected[0].date, selected[-1].date
    row = conn.execute(
        "SELECT COUNT(*) AS c FROM gas_records WHERE substr(dt,1,10) BETWEEN ? AND ?",
        (start, end),
    ).fetchone()
    return int(row["c"])


# --------------------------------------------------------------------------
# 页面与静态资源
# --------------------------------------------------------------------------


@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


# --------------------------------------------------------------------------
# 健康检查与鉴权状态
# --------------------------------------------------------------------------


@app.get("/api/health")
def api_health():
    try:
        conn = get_db()
        conn.execute("SELECT 1")
        records = db.count_records(conn)
        size = db.db_size()
        return jsonify(
            status="healthy",
            database="ok",
            records=records,
            db_size=size,
            version=APP_VERSION,
            timezone=db.APP_TZ_NAME,
        )
    except Exception as exc:  # pragma: no cover
        return jsonify(status="unhealthy", error=str(exc)), 500


@app.get("/api/auth-status")
def api_auth_status():
    return jsonify(success=True, required=bool(AUTH_TOKEN))


# --------------------------------------------------------------------------
# 统计与图表
# --------------------------------------------------------------------------


@app.get("/api/stats")
def api_stats():
    conn = get_db()
    range_key = request.args.get("range", "30d")
    daily = load_daily_costs(conn)
    selected = pick_range(daily, range_key)
    summary = summarize(selected, records_in_range(conn, daily, selected))
    summary["range"] = range_key
    summary["anomalies"] = load_anomalies(conn)
    return ok(summary)


@app.get("/api/daily-costs")
def api_daily_costs():
    conn = get_db()
    range_key = request.args.get("range", "30d")
    daily = load_daily_costs(conn)
    selected = pick_range(daily, range_key)

    granularity = "day"
    if len(selected) > MAX_CHART_POINTS:
        granularity = "week" if len(selected) <= MAX_CHART_POINTS * 7 else "month"

    points = aggregate(selected, granularity)
    return ok(
        {
            "range": range_key,
            "granularity": granularity,
            "total_days": len(selected),
            "points": points,
            "anomalies": load_anomalies(conn),
        }
    )


@app.get("/api/day-detail")
def api_day_detail():
    date_str = (request.args.get("date") or "").strip()
    if len(date_str) != 10:
        return fail("日期格式错误，应为 YYYY-MM-DD")
    conn = get_db()
    detail = day_detail(db.fetch_records(conn), date_str)
    return ok(detail)


@app.get("/api/monthly-costs")
def api_monthly_costs():
    months = arg_int("months", 24, 1, 240)
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM monthly_cost ORDER BY month DESC LIMIT ?", (months,)
    ).fetchall()
    items = [
        {
            "month": row["month"],
            "cost": round(float(row["cost"]), 2),
            "days": int(row["days"]),
            "records": int(row["records"]),
            "updated_at": int(row["updated_at"]),
        }
        for row in reversed(rows)
    ]
    return ok({"items": items})


# --------------------------------------------------------------------------
# 记录 CRUD
# --------------------------------------------------------------------------


def record_to_item(row, older_row) -> Dict[str, Any]:
    """把数据库行转成前端条目，并附带「相比上一条记录」的区间信息。"""
    dt = parse_dt(row["dt"])
    item: Dict[str, Any] = {
        "id": int(row["id"]),
        "dt": row["dt"],
        "balance": round(float(row["balance"]), 2),
        "top_up": round(float(row["top_up"]), 2),
        "created_at": int(row["created_at"]),
        "interval_hours": None,
        "cost_since_prev": None,
        "hourly_rate": None,
    }
    if older_row is not None:
        hours = (dt - parse_dt(older_row["dt"])).total_seconds() / 3600.0
        cost = float(older_row["balance"]) - float(row["balance"]) + float(row["top_up"])
        item["interval_hours"] = round(hours, 2)
        item["cost_since_prev"] = round(cost, 2)
        item["hourly_rate"] = round(cost / hours, 4) if hours > 0 else None
    return item


@app.get("/api/records")
def api_list_records():
    limit = arg_int("limit", 20, 1, 500)
    offset = arg_int("offset", 0, 0, 10**9)
    conn = get_db()

    total = db.count_records(conn)
    # 多取一行（更早的一条）用于计算窗口内最后一条记录的区间信息
    rows = conn.execute(
        "SELECT * FROM gas_records ORDER BY ts DESC LIMIT ? OFFSET ?", (limit + 1, offset)
    ).fetchall()

    items: List[Dict[str, Any]] = []
    for index in range(min(limit, len(rows))):
        older = rows[index + 1] if index + 1 < len(rows) else None
        items.append(record_to_item(rows[index], older))

    return ok({"total": total, "limit": limit, "offset": offset, "items": items})


@app.post("/api/records")
def api_create_record():
    payload = request.get_json(silent=True) or {}
    try:
        dt = parse_dt(payload.get("dt"))
        balance = parse_amount(payload.get("balance"), "余额")
        top_up = parse_amount(payload.get("top_up") or 0, "充值金额")
        validate_record(dt, balance, top_up)
    except ValueError as exc:
        return fail(str(exc))

    conn = get_db()
    ts = to_ts(dt)

    # 首次添加真实记录时，自动移除示例数据
    if db.get_config(conn, "sample_data") == "1":
        db.clear_records(conn)
        db.set_config(conn, "sample_data", "0")

    if db.find_by_ts(conn, ts) is not None:
        return fail("该时间点已存在记录，请选择其他时间")

    record_id = db.insert_record(conn, ts, format_dt(dt), balance, top_up)
    db.refresh_monthly_summary(conn)
    LOGGER.info("新增记录 id=%s dt=%s balance=%s top_up=%s", record_id, dt, balance, top_up)
    return ok({"id": record_id})


@app.put("/api/records/<int:record_id>")
def api_update_record(record_id: int):
    payload = request.get_json(silent=True) or {}
    try:
        dt = parse_dt(payload.get("dt"))
        balance = parse_amount(payload.get("balance"), "余额")
        top_up = parse_amount(payload.get("top_up") or 0, "充值金额")
        validate_record(dt, balance, top_up)
    except ValueError as exc:
        return fail(str(exc))

    conn = get_db()
    row = conn.execute("SELECT id FROM gas_records WHERE id=?", (record_id,)).fetchone()
    if row is None:
        return fail("记录不存在", 404)

    ts = to_ts(dt)
    duplicate = db.find_by_ts(conn, ts)
    if duplicate is not None and duplicate != record_id:
        return fail("该时间点已存在记录，请选择其他时间")

    db.update_record(conn, record_id, ts, format_dt(dt), balance, top_up)
    db.refresh_monthly_summary(conn)
    LOGGER.info("更新记录 id=%s dt=%s", record_id, dt)
    return ok({"id": record_id})


@app.delete("/api/records/<int:record_id>")
def api_delete_record(record_id: int):
    conn = get_db()
    if not db.delete_record(conn, record_id):
        return fail("记录不存在", 404)
    db.refresh_monthly_summary(conn)
    LOGGER.info("删除记录 id=%s", record_id)
    return ok({"id": record_id})


@app.post("/api/records/clear")
def api_clear_records():
    conn = get_db()
    deleted = db.clear_records(conn)
    db.set_config(conn, "sample_data", "0")
    db.refresh_monthly_summary(conn)
    LOGGER.info("清空全部记录，删除 %s 条", deleted)
    return ok({"deleted": deleted})


@app.post("/api/records/purge")
def api_purge_records():
    """手动清理指定日期之前的记录（保留该日期及之后的全部数据）。"""
    payload = request.get_json(silent=True) or {}
    before = str(payload.get("before") or "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", before):
        return fail("日期格式错误，应为 YYYY-MM-DD")
    try:
        cutoff = to_ts(datetime.strptime(before, "%Y-%m-%d"))
    except ValueError:
        return fail("日期格式错误，应为 YYYY-MM-DD")

    conn = get_db()
    cursor = conn.execute("DELETE FROM gas_records WHERE ts < ?", (cutoff,))
    deleted = cursor.rowcount
    conn.commit()
    db.refresh_monthly_summary(conn)
    LOGGER.info("清理 %s 之前的记录，删除 %s 条", before, deleted)
    return ok({"deleted": deleted, "before": before})


@app.post("/api/records/sample")
def api_seed_sample():
    conn = get_db()
    if db.count_records(conn) > 0:
        return fail("已有记录时无法载入示例数据，请先清空")
    inserted = db.seed_sample_data(conn)
    db.refresh_monthly_summary(conn)
    return ok({"inserted": inserted})


# --------------------------------------------------------------------------
# 导入 / 导出
# --------------------------------------------------------------------------


@app.get("/api/export.csv")
def api_export_csv():
    conn = get_db()
    rows = conn.execute("SELECT * FROM gas_records ORDER BY ts ASC").fetchall()
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["datetime", "balance", "top_up"])
    for row in rows:
        writer.writerow(
            [row["dt"], f"{float(row['balance']):.2f}", f"{float(row['top_up']):.2f}"]
        )
    # 带 BOM，Excel 打开不乱码
    payload = "\ufeff" + buffer.getvalue()
    filename = f"gas_records_{local_now().strftime('%Y-%m-%d')}.csv"
    return app.response_class(
        payload,
        mimetype="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/export.json")
def api_export_json():
    conn = get_db()
    rows = conn.execute("SELECT * FROM gas_records ORDER BY ts ASC").fetchall()
    payload = {
        "version": APP_VERSION,
        "exported_at": format_dt(local_now()),
        "timezone": db.APP_TZ_NAME,
        "records": [
            {
                "datetime": row["dt"],
                "balance": round(float(row["balance"]), 2),
                "top_up": round(float(row["top_up"]), 2),
            }
            for row in rows
        ],
    }
    filename = f"gas_records_{local_now().strftime('%Y-%m-%d')}.json"
    return app.response_class(
        json.dumps(payload, ensure_ascii=False, indent=2),
        mimetype="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _rows_from_csv(text: str) -> List[List[str]]:
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        return []
    reader = csv.reader(lines)
    rows = [row for row in reader if row and any(cell.strip() for cell in row)]
    if rows and rows[0] and rows[0][0].strip().lower() in ("datetime", "date", "时间"):
        rows = rows[1:]
    return rows


@app.post("/api/import")
def api_import():
    payload = request.get_json(silent=True) or {}
    conflict = payload.get("conflict", "skip")
    if conflict not in ("skip", "overwrite"):
        return fail("conflict 只能是 skip 或 overwrite")

    raw_rows: List[Any] = payload.get("rows") or []
    if not raw_rows and payload.get("csv"):
        raw_rows = _rows_from_csv(payload["csv"])
    if not raw_rows:
        return fail("没有可导入的数据")
    if len(raw_rows) > MAX_IMPORT_ROWS:
        return fail(f"单次最多导入 {MAX_IMPORT_ROWS} 条记录")

    conn = get_db()
    if db.get_config(conn, "sample_data") == "1":
        db.clear_records(conn)
        db.set_config(conn, "sample_data", "0")

    inserted = 0
    updated = 0
    skipped = 0
    errors: List[str] = []

    for index, raw in enumerate(raw_rows, start=1):
        try:
            if isinstance(raw, dict):
                dt_text = raw.get("datetime") or raw.get("dt")
                balance_raw = raw.get("balance")
                top_up_raw = raw.get("top_up") or raw.get("topUp") or 0
            else:
                parts = list(raw)
                if len(parts) < 2:
                    raise ValueError("列数不足，应为 日期时间,余额[,充值金额]")
                dt_text = parts[0]
                balance_raw = parts[1]
                top_up_raw = parts[2] if len(parts) > 2 else 0

            dt = parse_dt(dt_text)
            balance = parse_amount(balance_raw, "余额")
            top_up = parse_amount(top_up_raw, "充值金额")
            validate_record(dt, balance, top_up)
        except ValueError as exc:
            skipped += 1
            if len(errors) < 20:
                errors.append(f"第 {index} 行：{exc}")
            continue

        ts = to_ts(dt)
        existing_id = db.find_by_ts(conn, ts)
        if existing_id is not None:
            if conflict == "skip":
                skipped += 1
                if len(errors) < 20:
                    errors.append(f"第 {index} 行：{dt_text} 已存在，已跳过")
                continue
            db.update_record(conn, existing_id, ts, format_dt(dt), balance, top_up, commit=False)
            updated += 1
        else:
            db.insert_record(conn, ts, format_dt(dt), balance, top_up, commit=False)
            inserted += 1

    conn.commit()
    db.refresh_monthly_summary(conn)
    LOGGER.info(
        "导入完成：新增 %s，更新 %s，跳过 %s", inserted, updated, skipped
    )
    return ok(
        {
            "inserted": inserted,
            "updated": updated,
            "skipped": skipped,
            "errors": errors,
        }
    )


# --------------------------------------------------------------------------
# 设置
# --------------------------------------------------------------------------


@app.get("/api/config")
def api_get_config():
    conn = get_db()
    return ok(db.all_config(conn))


@app.put("/api/config")
def api_put_config():
    payload = request.get_json(silent=True) or {}
    conn = get_db()
    changed = {}

    if "max_cost" in payload:
        try:
            value = float(payload["max_cost"])
        except (TypeError, ValueError):
            return fail("费用上限必须是数字")
        if value <= 0:
            return fail("费用上限必须大于 0")
        changed["max_cost"] = f"{value:g}"

    if "default_range" in payload:
        value = str(payload["default_range"])
        if value not in ("7d", "30d", "90d", "365d", "month", "all"):
            return fail("显示范围取值不合法")
        changed["default_range"] = value

    if "records_per_page" in payload:
        try:
            value = int(payload["records_per_page"])
        except (TypeError, ValueError):
            return fail("每页条数必须是整数")
        if value < 1 or value > 200:
            return fail("每页条数应在 1 - 200 之间")
        changed["records_per_page"] = str(value)

    if "retention_days" in payload:
        try:
            value = int(payload["retention_days"])
        except (TypeError, ValueError):
            return fail("保留天数必须是整数")
        if value < 0 or value > 3650:
            return fail("保留天数应在 0 - 3650 之间（0 表示永久保留）")
        changed["retention_days"] = str(value)

    for key, value in changed.items():
        db.set_config(conn, key, value)

    if changed:
        LOGGER.info("更新配置：%s", changed)
    return ok(db.all_config(conn))


# --------------------------------------------------------------------------
# 启动
# --------------------------------------------------------------------------


def bootstrap() -> None:
    """初始化数据库并启动维护线程。gunicorn 导入本模块时同样会执行。"""
    db.init_db()
    db.run_maintenance()
    db.start_maintenance_thread()


bootstrap()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8899"))
    LOGGER.info("燃气费用统计已启动: http://0.0.0.0:%s", port)
    app.run(host="0.0.0.0", port=port, debug=False, threaded=True)
