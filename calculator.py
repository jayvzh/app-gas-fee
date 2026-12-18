"""燃气费用计算引擎。

纯函数实现，不依赖数据库与 Web 框架，便于单元测试。

计算规则与秒哒版小程序
(references/app-gas-fee-miaoda/src/utils/gasCalculator.ts) 保持一致：

1. 时间相邻的两条记录构成一个「消耗区间」
       total_cost = prev.balance - cur.balance + cur.top_up
       hourly_rate = total_cost / hours
2. 每个区间按自然日 (00:00 - 24:00) 切片，切片费用 = 切片小时数 * hourly_rate
3. 同一天的多个切片费用累加
4. 异常区间（时间跨度 <= 0，或区间总消耗 < 0）直接丢弃
5. 首日 / 末日永远视为「非完整日」，中间覆盖满 24 小时的日期视为「完整日」

时间基准说明：所有时间都是「本地朴素时间」(naive)，自然日切分以应用时区
(默认 Asia/Shanghai) 为准。该时区自 1991 年起无夏令时，因此朴素时间算术
不会产生跨夏令时偏移。
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

# 完整日判定阈值：覆盖小时数 >= 该值即视为完整日（容忍极小的浮点误差）
COMPLETE_DAY_HOURS = 23.9

DATE_FMT = "%Y-%m-%d"
DT_FMT = "%Y-%m-%d %H:%M:%S"


@dataclass(frozen=True)
class GasRecord:
    """一条燃气表读数记录（dt 为本地朴素时间）。"""

    id: int
    dt: datetime
    balance: float
    top_up: float = 0.0


@dataclass(frozen=True)
class DailyCost:
    """某个自然日的分摊结果。"""

    date: str
    cost: float
    hours: float
    is_complete: bool
    record_count: int
    has_multiple_records: bool

    def to_dict(self) -> dict:
        return {
            "date": self.date,
            "cost": round(self.cost, 2),
            "hours": round(self.hours, 2),
            "is_complete": self.is_complete,
            "record_count": self.record_count,
            "has_multiple_records": self.has_multiple_records,
        }


@dataclass(frozen=True)
class Interval:
    """消耗区间。"""

    start: datetime
    end: datetime
    hours: float
    total_cost: float
    hourly_rate: float


def parse_dt(text: str) -> datetime:
    """解析 'YYYY-MM-DD HH:MM[:SS]'（也接受 ISO 的 T 分隔符）为朴素时间。"""
    value = (text or "").strip().replace("T", " ")
    for fmt in (DT_FMT, "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(value, fmt)
        except ValueError:
            continue
    raise ValueError("日期时间格式错误，应为 YYYY-MM-DD HH:MM")


def format_dt(value: datetime) -> str:
    return value.strftime(DT_FMT)


def date_range(first_date: str, last_date: str) -> List[str]:
    """返回 [first_date, last_date] 之间的所有自然日（含首尾）。"""
    start = datetime.strptime(first_date, DATE_FMT)
    end = datetime.strptime(last_date, DATE_FMT)
    days: List[str] = []
    current = start
    while current <= end:
        days.append(current.strftime(DATE_FMT))
        current += timedelta(days=1)
    return days


def build_intervals(
    records: Sequence[GasRecord], anomalies: Optional[List[dict]] = None
) -> List[Interval]:
    """由相邻记录构建消耗区间，丢弃无效区间（跨度 <= 0 或总消耗 < 0）。

    传入 anomalies 列表时，会把被丢弃的异常区间连同原因一并收集，
    供前端提示用户「某些区间因数据异常被跳过」，避免静默丢数。
    """
    intervals: List[Interval] = []
    for previous, current in zip(records, records[1:]):
        hours = (current.dt - previous.dt).total_seconds() / 3600.0
        if hours <= 0:
            if anomalies is not None:
                anomalies.append(
                    {
                        "start": format_dt(previous.dt),
                        "end": format_dt(current.dt),
                        "reason": "invalid_span",
                        "detail": "时间跨度为 0 或负数，已跳过",
                    }
                )
            continue
        total_cost = previous.balance - current.balance + current.top_up
        if total_cost < 0:
            if anomalies is not None:
                anomalies.append(
                    {
                        "start": format_dt(previous.dt),
                        "end": format_dt(current.dt),
                        "reason": "negative_cost",
                        "detail": "区间消耗为负（%.2f 元），已跳过" % total_cost,
                    }
                )
            continue
        intervals.append(
            Interval(
                start=previous.dt,
                end=current.dt,
                hours=hours,
                total_cost=total_cost,
                hourly_rate=total_cost / hours,
            )
        )
    return intervals


def detect_anomalies(records: Sequence[GasRecord]) -> List[dict]:
    """找出所有被跳过的异常区间（负消耗 / 无效跨度）。"""
    if len(records) < 2:
        return []
    ordered = sorted(records, key=lambda item: item.dt)
    anomalies: List[dict] = []
    build_intervals(ordered, anomalies)
    return anomalies


def split_intervals_by_day(
    intervals: Iterable[Interval],
) -> Dict[str, Tuple[float, float]]:
    """把区间按自然日切片，返回 {日期: (费用, 覆盖小时数)}。"""
    buckets: Dict[str, List[float]] = {}
    for interval in intervals:
        cursor = interval.start
        while cursor < interval.end:
            next_midnight = (cursor + timedelta(days=1)).replace(
                hour=0, minute=0, second=0, microsecond=0
            )
            slice_end = next_midnight if next_midnight < interval.end else interval.end
            hours = (slice_end - cursor).total_seconds() / 3600.0
            cost = hours * interval.hourly_rate
            key = cursor.strftime(DATE_FMT)
            slot = buckets.setdefault(key, [0.0, 0.0])
            slot[0] += cost
            slot[1] += hours
            cursor = slice_end
    return {key: (value[0], value[1]) for key, value in buckets.items()}


def calculate_daily_costs(records: Sequence[GasRecord]) -> List[DailyCost]:
    """计算每日费用。记录不足 2 条时返回空列表。"""
    if len(records) < 2:
        return []

    ordered = sorted(records, key=lambda item: item.dt)

    counts: Dict[str, int] = {}
    for record in ordered:
        key = record.dt.strftime(DATE_FMT)
        counts[key] = counts.get(key, 0) + 1

    per_day = split_intervals_by_day(build_intervals(ordered))
    first_date = ordered[0].dt.strftime(DATE_FMT)
    last_date = ordered[-1].dt.strftime(DATE_FMT)

    result: List[DailyCost] = []
    for day in date_range(first_date, last_date):
        cost, hours = per_day.get(day, (0.0, 0.0))
        is_complete = day != first_date and day != last_date and hours >= COMPLETE_DAY_HOURS
        count = counts.get(day, 0)
        result.append(
            DailyCost(
                date=day,
                cost=cost,
                hours=hours,
                is_complete=is_complete,
                record_count=count,
                has_multiple_records=count > 1,
            )
        )
    return result


def aggregate(daily_costs: Sequence[DailyCost], granularity: str = "day") -> List[dict]:
    """把日粒度结果聚合为 day / week / month 粒度的图表点。"""
    if granularity == "day":
        return [item.to_dict() for item in daily_costs]

    buckets: Dict[str, Dict[str, float]] = {}
    for item in daily_costs:
        key = _bucket_key(item.date, granularity)
        bucket = buckets.setdefault(
            key,
            {
                "cost": 0.0,
                "hours": 0.0,
                "days": 0.0,
                "records": 0.0,
                "incomplete": 0.0,
                "multi": 0.0,
            },
        )
        bucket["cost"] += item.cost
        bucket["hours"] += item.hours
        bucket["days"] += 1
        bucket["records"] += item.record_count
        if not item.is_complete:
            bucket["incomplete"] += 1
        if item.has_multiple_records:
            bucket["multi"] = 1

    points: List[dict] = []
    for key in sorted(buckets):
        bucket = buckets[key]
        days = int(bucket["days"])
        points.append(
            {
                "date": key,
                "cost": round(bucket["cost"], 2),
                "hours": round(bucket["hours"], 2),
                "days": days,
                "record_count": int(bucket["records"]),
                "is_complete": bucket["incomplete"] == 0,
                "has_multiple_records": bucket["multi"] > 0,
            }
        )
    return points


def _bucket_key(date_str: str, granularity: str) -> str:
    if granularity == "month":
        return date_str[:7]
    day = datetime.strptime(date_str, DATE_FMT)
    monday = day - timedelta(days=day.weekday())
    return monday.strftime(DATE_FMT)


def summarize(daily_costs: Sequence[DailyCost], records_count: int = 0) -> dict:
    """区间统计摘要。"""
    total_cost = sum(item.cost for item in daily_costs)
    covered = [item for item in daily_costs if item.hours > 0]
    covered_days = len(covered)
    avg_cost = total_cost / covered_days if covered_days else 0.0

    max_day = max(covered, key=lambda item: item.cost, default=None)
    min_day = min(covered, key=lambda item: item.cost, default=None)

    return {
        "total_cost": round(total_cost, 2),
        "avg_cost": round(avg_cost, 2),
        "days": len(daily_costs),
        "covered_days": covered_days,
        "incomplete_days": sum(1 for item in daily_costs if not item.is_complete),
        "max_day": max_day.to_dict() if max_day else None,
        "min_day": min_day.to_dict() if min_day else None,
        "records": records_count,
    }


def monthly_summary(daily_costs: Sequence[DailyCost]) -> Dict[str, dict]:
    """把日粒度结果汇总为 {YYYY-MM: {cost, days, records}}。"""
    summary: Dict[str, dict] = {}
    for item in daily_costs:
        month = item.date[:7]
        bucket = summary.setdefault(month, {"cost": 0.0, "days": 0, "records": 0})
        bucket["cost"] += item.cost
        bucket["days"] += 1
        bucket["records"] += item.record_count
    for bucket in summary.values():
        bucket["cost"] = round(bucket["cost"], 2)
    return summary


def day_detail(records: Sequence[GasRecord], target_date: str) -> dict:
    """某个自然日的明细：切片构成 + 当天原始记录。"""
    ordered = sorted(records, key=lambda item: item.dt)
    slices: List[dict] = []
    for interval in build_intervals(ordered):
        cursor = interval.start
        while cursor < interval.end:
            next_midnight = (cursor + timedelta(days=1)).replace(
                hour=0, minute=0, second=0, microsecond=0
            )
            slice_end = next_midnight if next_midnight < interval.end else interval.end
            if cursor.strftime(DATE_FMT) == target_date:
                hours = (slice_end - cursor).total_seconds() / 3600.0
                slices.append(
                    {
                        "start": format_dt(cursor),
                        "end": format_dt(slice_end),
                        "hours": round(hours, 2),
                        "cost": round(hours * interval.hourly_rate, 2),
                        "hourly_rate": round(interval.hourly_rate, 4),
                    }
                )
            cursor = slice_end

    day_records = [
        {
            "id": record.id,
            "dt": format_dt(record.dt),
            "balance": round(record.balance, 2),
            "top_up": round(record.top_up, 2),
        }
        for record in ordered
        if record.dt.strftime(DATE_FMT) == target_date
    ]

    total_cost = sum(item["cost"] for item in slices)
    total_hours = sum(item["hours"] for item in slices)
    return {
        "date": target_date,
        "cost": round(total_cost, 2),
        "hours": round(total_hours, 2),
        "is_complete": total_hours >= COMPLETE_DAY_HOURS,
        "slices": slices,
        "records": day_records,
    }


def select_range(
    daily_costs: Sequence[DailyCost], range_key: str, today: Optional[datetime] = None
) -> List[DailyCost]:
    """按范围键筛选日粒度结果。

    range_key:
        7d / 30d / 90d / 365d —— 以「最后一条记录的日期」为终点向前推 N 天
        month                 —— 当前自然月
        all                  —— 全部
    """
    if not daily_costs:
        return []
    if range_key == "all":
        return list(daily_costs)

    if range_key == "month":
        reference = today or datetime.now()
        prefix = reference.strftime("%Y-%m")
        return [item for item in daily_costs if item.date.startswith(prefix)]

    digits = "".join(ch for ch in range_key if ch.isdigit())
    days = int(digits) if digits else 30
    last_date = datetime.strptime(daily_costs[-1].date, DATE_FMT)
    start = (last_date - timedelta(days=days - 1)).strftime(DATE_FMT)
    return [item for item in daily_costs if item.date >= start]
