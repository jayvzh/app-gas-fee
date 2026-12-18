"""SQLite 数据访问层。

借鉴 PhicommM1_Server 的工程做法：
  * 单文件数据库 data/app.db
  * WAL + busy_timeout 支持并发读写
  * time 列建索引，避免全表扫描
  * 定时维护任务：WAL checkpoint + 增量回收 + 保留期清理

在此基础上做了三点改进：
  1. 建库即开启 auto_vacuum=INCREMENTAL，删除记录后文件空间可回收
  2. 月度汇总表 monthly_cost 只写变化行，且永远只有 12 行/年
  3. 原始记录默认永久保留（燃气数据稀疏，删除会破坏跨天分摊精度）
"""

from __future__ import annotations

import logging
import os
import sqlite3
import threading
import time
from datetime import datetime, timedelta
from typing import Dict, List, Optional

from calculator import GasRecord, calculate_daily_costs, monthly_summary, parse_dt

LOGGER = logging.getLogger("gasfee")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("DATA_DIR") or os.path.join(BASE_DIR, "data")
DB_PATH = os.environ.get("DB_PATH") or os.path.join(DATA_DIR, "app.db")
APP_TZ_NAME = os.environ.get("APP_TZ", "Asia/Shanghai")

try:
    from zoneinfo import ZoneInfo

    APP_TZ = ZoneInfo(APP_TZ_NAME)
except Exception:  # pragma: no cover - 缺少 tzdata 时退化为系统本地时区
    APP_TZ = None
    LOGGER.warning("无法加载时区 %s，退化为系统本地时区", APP_TZ_NAME)

# 默认配置项（可在「设置」页修改，均持久化在 config 表）
DEFAULT_CONFIG: Dict[str, str] = {
    "max_cost": "50",           # Y 轴默认上限（元），有数据时图表会自动贴合实际峰值
    "default_range": "30d",     # 默认显示范围
    "records_per_page": "5",    # 历史记录每页条数
    "retention_days": "0",      # 原始记录保留天数，0 = 永久保留
    "sample_data": "0",         # 是否仍为示例数据
    "last_vacuum": "",          # 上次物理压缩的月份
    "config_version": "1",      # 配置结构版本，用于一次性迁移
}

# 配置结构版本升级记录：key -> 版本号
CONFIG_MIGRATIONS = {
    # v2：历史记录每页条数默认值由 10 调整为 5
    "2": [("UPDATE config SET value='5' WHERE key='records_per_page' AND value='10'")],
}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS gas_records (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ts         INTEGER NOT NULL UNIQUE,   -- UTC epoch 秒
    dt         TEXT    NOT NULL,          -- 本地时间 'YYYY-MM-DD HH:MM:SS'
    balance    REAL    NOT NULL CHECK (balance >= 0),
    top_up     REAL    NOT NULL DEFAULT 0 CHECK (top_up >= 0),
    created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gas_records_ts ON gas_records(ts);
CREATE INDEX IF NOT EXISTS idx_gas_records_dt ON gas_records(dt);

CREATE TABLE IF NOT EXISTS config (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS monthly_cost (
    month      TEXT PRIMARY KEY,   -- 'YYYY-MM'
    cost       REAL NOT NULL DEFAULT 0,
    days       INTEGER NOT NULL DEFAULT 0,
    records    INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
);
"""


def connect() -> sqlite3.Connection:
    """建立一个配置好 PRAGMA 的连接（调用方负责关闭）。"""
    os.makedirs(DATA_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA wal_autocheckpoint=1000")
    return conn


def init_db() -> None:
    """建库 / 升级表结构，并在首次运行时播种示例数据。"""
    os.makedirs(DATA_DIR, exist_ok=True)
    is_new = not os.path.exists(DB_PATH)

    conn = connect()
    try:
        if is_new:
            # auto_vacuum 必须在首张表创建前设置才会生效
            conn.execute("PRAGMA auto_vacuum=INCREMENTAL")
        conn.executescript(SCHEMA_SQL)
        conn.commit()

        for key, value in DEFAULT_CONFIG.items():
            conn.execute(
                "INSERT OR IGNORE INTO config(key, value) VALUES(?, ?)", (key, value)
            )
        conn.commit()

        run_config_migrations(conn)

        record_count = conn.execute("SELECT COUNT(*) AS c FROM gas_records").fetchone()["c"]
        if record_count == 0 and get_config(conn, "sample_data") != "1":
            seed_sample_data(conn)

        refresh_monthly_summary(conn)
        LOGGER.info("数据库就绪: %s", DB_PATH)
    finally:
        conn.close()


# --------------------------------------------------------------------------
# 配置读写
# --------------------------------------------------------------------------


def run_config_migrations(conn: sqlite3.Connection) -> None:
    """按版本号执行一次性配置迁移（幂等）。"""
    current = int(get_config(conn, "config_version", "1") or 1)
    for version in sorted(int(key) for key in CONFIG_MIGRATIONS):
        if version <= current:
            continue
        for statement in CONFIG_MIGRATIONS[str(version)]:
            conn.execute(statement)
        current = version
    if current != int(get_config(conn, "config_version", "1") or 1):
        set_config(conn, "config_version", current)


def get_config(conn: sqlite3.Connection, key: str, default: Optional[str] = None) -> str:
    row = conn.execute("SELECT value FROM config WHERE key = ?", (key,)).fetchone()
    if row is not None:
        return row["value"]
    if default is not None:
        return default
    return DEFAULT_CONFIG.get(key, "")


def set_config(conn: sqlite3.Connection, key: str, value) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO config(key, value) VALUES(?, ?)", (key, str(value))
    )
    conn.commit()


def all_config(conn: sqlite3.Connection) -> Dict[str, str]:
    values = dict(DEFAULT_CONFIG)
    for row in conn.execute("SELECT key, value FROM config"):
        values[row["key"]] = row["value"]
    return values


# --------------------------------------------------------------------------
# 记录读写
# --------------------------------------------------------------------------


def _row_to_record(row: sqlite3.Row) -> GasRecord:
    return GasRecord(
        id=row["id"],
        dt=parse_dt(row["dt"]),
        balance=float(row["balance"]),
        top_up=float(row["top_up"]),
    )


def fetch_records(conn: sqlite3.Connection) -> List[GasRecord]:
    """按时间升序返回全部记录。"""
    rows = conn.execute("SELECT * FROM gas_records ORDER BY ts ASC").fetchall()
    return [_row_to_record(row) for row in rows]


def count_records(conn: sqlite3.Connection) -> int:
    return int(conn.execute("SELECT COUNT(*) AS c FROM gas_records").fetchone()["c"])


def insert_record(
    conn: sqlite3.Connection,
    ts: int,
    dt: str,
    balance: float,
    top_up: float,
    commit: bool = True,
) -> int:
    cursor = conn.execute(
        "INSERT INTO gas_records(ts, dt, balance, top_up, created_at) VALUES(?,?,?,?,?)",
        (ts, dt, balance, top_up, int(time.time())),
    )
    if commit:
        conn.commit()
    return int(cursor.lastrowid)


def update_record(
    conn: sqlite3.Connection,
    record_id: int,
    ts: int,
    dt: str,
    balance: float,
    top_up: float,
    commit: bool = True,
) -> bool:
    cursor = conn.execute(
        "UPDATE gas_records SET ts=?, dt=?, balance=?, top_up=? WHERE id=?",
        (ts, dt, balance, top_up, record_id),
    )
    if commit:
        conn.commit()
    return cursor.rowcount > 0


def delete_record(conn: sqlite3.Connection, record_id: int) -> bool:
    cursor = conn.execute("DELETE FROM gas_records WHERE id=?", (record_id,))
    conn.commit()
    return cursor.rowcount > 0


def clear_records(conn: sqlite3.Connection) -> int:
    cursor = conn.execute("DELETE FROM gas_records")
    conn.commit()
    return cursor.rowcount


def find_by_ts(conn: sqlite3.Connection, ts: int) -> Optional[int]:
    row = conn.execute("SELECT id FROM gas_records WHERE ts=?", (ts,)).fetchone()
    return int(row["id"]) if row else None


# --------------------------------------------------------------------------
# 月度汇总（写入增量 + 每日兜底）
# --------------------------------------------------------------------------


def refresh_monthly_summary(conn: sqlite3.Connection) -> int:
    """重算月度汇总，只写入发生变化的行，并清理已消失的月份。"""
    daily = calculate_daily_costs(fetch_records(conn))
    summary = monthly_summary(daily)

    existing = {
        row["month"]: row for row in conn.execute("SELECT * FROM monthly_cost")
    }
    now = int(time.time())
    changed = 0

    for month, data in summary.items():
        old = existing.get(month)
        if (
            old is None
            or abs(float(old["cost"]) - data["cost"]) > 1e-6
            or int(old["days"]) != data["days"]
            or int(old["records"]) != data["records"]
        ):
            conn.execute(
                "INSERT OR REPLACE INTO monthly_cost(month, cost, days, records, updated_at)"
                " VALUES(?,?,?,?,?)",
                (month, data["cost"], data["days"], data["records"], now),
            )
            changed += 1

    for month in existing:
        if month not in summary:
            conn.execute("DELETE FROM monthly_cost WHERE month=?", (month,))
            changed += 1

    conn.commit()
    return changed


# --------------------------------------------------------------------------
# 维护任务
# --------------------------------------------------------------------------


def db_size() -> int:
    """数据库文件 + WAL 文件的总字节数。"""
    total = 0
    for suffix in ("", "-wal", "-shm"):
        path = DB_PATH + suffix
        if os.path.exists(path):
            total += os.path.getsize(path)
    return total


def run_maintenance(conn: Optional[sqlite3.Connection] = None) -> None:
    """日常维护：WAL 回收、增量回收、保留期清理、月度汇总刷新、周期性 VACUUM。"""
    own_conn = conn is None
    conn = conn or connect()
    try:
        # 1) WAL 归零，避免 -wal 文件无限增长
        try:
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except sqlite3.Error as exc:  # pragma: no cover - 极端情况下可能失败
            LOGGER.warning("WAL checkpoint 失败: %s", exc)

        # 2) 回收已释放的页（auto_vacuum=INCREMENTAL）
        try:
            conn.execute("PRAGMA incremental_vacuum")
        except sqlite3.Error as exc:  # pragma: no cover
            LOGGER.warning("incremental_vacuum 失败: %s", exc)

        # 3) 保留期清理（默认关闭）
        retention_days = int(get_config(conn, "retention_days") or 0)
        if retention_days > 0:
            cutoff = int(time.time()) - retention_days * 86400
            cursor = conn.execute("DELETE FROM gas_records WHERE ts < ?", (cutoff,))
            deleted = cursor.rowcount
            conn.commit()
            if deleted:
                LOGGER.info("已清理 %s 条超过 %s 天的记录", deleted, retention_days)

        # 4) 月度汇总兜底刷新
        refresh_monthly_summary(conn)

        # 5) 每月一次物理压缩
        last_vacuum = get_config(conn, "last_vacuum", "")
        this_month = datetime.now().strftime("%Y-%m")
        if last_vacuum != this_month and db_size() > 1024 * 1024:
            conn.commit()
            try:
                conn.execute("VACUUM")
                set_config(conn, "last_vacuum", this_month)
                LOGGER.info("已执行 VACUUM，当前体积 %s 字节", db_size())
            except sqlite3.Error as exc:  # pragma: no cover
                LOGGER.warning("VACUUM 失败: %s", exc)
    finally:
        if own_conn:
            conn.close()


def start_maintenance_thread(interval: int = 86400) -> threading.Thread:
    """启动每日维护线程。"""

    def loop() -> None:
        while True:
            try:
                run_maintenance()
            except Exception:  # pragma: no cover - 后台线程兜底
                LOGGER.exception("维护任务执行失败")
            time.sleep(interval)

    thread = threading.Thread(target=loop, name="maintenance", daemon=True)
    thread.start()
    LOGGER.info("维护线程已启动，间隔 %s 秒", interval)
    return thread


# --------------------------------------------------------------------------
# 示例数据
# --------------------------------------------------------------------------

# (距今小时数, 余额, 本次充值)
SAMPLE_TEMPLATE = [
    (168, 150.00, 200.00),
    (156, 145.50, 0.00),
    (143, 140.20, 0.00),
    (131, 135.80, 0.00),
    (119, 130.50, 0.00),
    (95, 125.30, 0.00),
    (83, 120.00, 0.00),
    (71, 114.50, 0.00),
    (47, 109.20, 0.00),
    (35, 103.80, 0.00),
    (23, 98.50, 0.00),
    (11, 93.20, 0.00),
]


def seed_sample_data(conn: sqlite3.Connection, tz=None) -> int:
    """写入一组示例记录（相对今天生成，便于直观查看图表）。"""
    tz = tz or APP_TZ
    now = datetime.now(tz)
    inserted = 0
    for hours_ago, balance, top_up in SAMPLE_TEMPLATE:
        moment = (now - timedelta(hours=hours_ago)).replace(minute=0, second=0, microsecond=0)
        conn.execute(
            "INSERT OR IGNORE INTO gas_records(ts, dt, balance, top_up, created_at)"
            " VALUES(?,?,?,?,?)",
            (
                int(moment.timestamp()),
                moment.strftime("%Y-%m-%d %H:%M:%S"),
                balance,
                top_up,
                int(time.time()),
            ),
        )
        inserted += 1
    conn.commit()
    set_config(conn, "sample_data", "1")
    LOGGER.info("已写入 %s 条示例记录", inserted)
    return inserted
