"""计算引擎单元测试。

重点覆盖秒哒版小程序 README 中的示例场景，确保复刻后的算法与原版一致。
"""

from __future__ import annotations

import os
import sys
from datetime import datetime

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from calculator import (  # noqa: E402
    DailyCost,
    GasRecord,
    aggregate,
    build_intervals,
    calculate_daily_costs,
    date_range,
    day_detail,
    detect_anomalies,
    monthly_summary,
    parse_dt,
    select_range,
    summarize,
)


def make(records):
    return [
        GasRecord(id=index + 1, dt=parse_dt(dt), balance=balance, top_up=top_up)
        for index, (dt, balance, top_up) in enumerate(records)
    ]


class TestDailyCalculation:
    def test_readme_example(self):
        """秒哒版 README 的示例场景。

        注意：README 中给出的 6.27 / 3.98 是按 12 小时算的每时费率外推的结果，
        而小程序实际代码用的是真实跨度 13 小时，因此实际值为 6.13 / 3.67。
        本项目与「代码」保持一致。
        """
        records = make(
            [
                ("2026-01-01 08:00:00", 150.00, 200.00),
                ("2026-01-01 20:00:00", 145.50, 0),
                ("2026-01-02 09:00:00", 140.20, 0),
            ]
        )
        daily = calculate_daily_costs(records)
        assert len(daily) == 2

        first, second = daily
        assert first.date == "2026-01-01"
        assert first.hours == pytest.approx(16.0)
        assert first.cost == pytest.approx(6.130769, abs=1e-4)
        assert first.is_complete is False

        assert second.date == "2026-01-02"
        assert second.hours == pytest.approx(9.0)
        assert second.cost == pytest.approx(3.669230, abs=1e-4)
        assert second.is_complete is False

    def test_less_than_two_records(self):
        assert calculate_daily_costs([]) == []
        assert calculate_daily_costs(make([("2026-01-01 08:00:00", 100, 0)])) == []

    def test_middle_day_is_complete(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-02 00:00:00", 90, 0),
                ("2026-01-03 00:00:00", 80, 0),
            ]
        )
        daily = calculate_daily_costs(records)
        assert [item.date for item in daily] == [
            "2026-01-01",
            "2026-01-02",
            "2026-01-03",
        ]
        assert daily[0].cost == pytest.approx(10.0)
        assert daily[0].is_complete is False  # 首日
        assert daily[1].cost == pytest.approx(10.0)
        assert daily[1].hours == pytest.approx(24.0)
        assert daily[1].is_complete is True  # 完整日
        assert daily[2].cost == pytest.approx(0.0)
        assert daily[2].is_complete is False  # 末日

    def test_top_up_is_added_back(self):
        """区间内充值后余额上升，充值金额需要加回消耗。"""
        records = make(
            [
                ("2026-02-01 00:00:00", 50, 0),
                ("2026-02-02 00:00:00", 20, 100),
            ]
        )
        daily = calculate_daily_costs(records)
        # 50 - 20 + 100 = 130
        assert daily[0].cost == pytest.approx(130.0)

    def test_negative_consumption_interval_is_skipped(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-02 00:00:00", 120, 0),  # 余额上升且无充值 -> 负消耗
                ("2026-01-03 00:00:00", 110, 0),
            ]
        )
        intervals = build_intervals(records)
        assert len(intervals) == 1  # 第一段被丢弃

        daily = calculate_daily_costs(records)
        by_date = {item.date: item for item in daily}
        assert by_date["2026-01-01"].cost == pytest.approx(0.0)
        assert by_date["2026-01-02"].cost == pytest.approx(10.0)

    def test_zero_span_interval_is_skipped(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-01 00:00:00", 90, 0),
            ]
        )
        assert build_intervals(records) == []

    def test_multiple_records_in_one_day(self):
        records = make(
            [
                ("2026-01-01 08:00:00", 100, 0),
                ("2026-01-01 20:00:00", 95, 0),
                ("2026-01-02 20:00:00", 90, 0),
            ]
        )
        daily = calculate_daily_costs(records)
        first = daily[0]
        assert first.record_count == 2
        assert first.has_multiple_records is True
        assert daily[1].record_count == 1
        assert daily[1].has_multiple_records is False

    def test_cross_month_split(self):
        records = make(
            [
                ("2026-01-31 12:00:00", 100, 0),
                ("2026-02-01 12:00:00", 90, 0),
            ]
        )
        daily = calculate_daily_costs(records)
        assert daily[0].date == "2026-01-31"
        assert daily[0].hours == pytest.approx(12.0)
        assert daily[1].date == "2026-02-01"
        assert daily[1].hours == pytest.approx(12.0)
        assert daily[0].cost == pytest.approx(5.0)
        assert daily[1].cost == pytest.approx(5.0)

    def test_gap_days_share_the_interval_evenly(self):
        """长时间无记录时，区间费用按小时数平摊到每一天。"""
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-05 00:00:00", 60, 0),
            ]
        )
        daily = calculate_daily_costs(records)
        assert len(daily) == 5
        for item in daily[:4]:
            assert item.cost == pytest.approx(10.0)
            assert item.hours == pytest.approx(24.0)
        assert daily[4].cost == pytest.approx(0.0)  # 最后一天之后没有区间
        assert daily[4].hours == pytest.approx(0.0)

    def test_records_are_sorted_by_time(self):
        records = make(
            [
                ("2026-01-02 00:00:00", 90, 0),
                ("2026-01-01 00:00:00", 100, 0),
            ]
        )
        daily = calculate_daily_costs(records)
        assert daily[0].date == "2026-01-01"
        assert daily[0].cost == pytest.approx(10.0)


class TestHelpers:
    def test_date_range(self):
        assert date_range("2026-01-01", "2026-01-03") == [
            "2026-01-01",
            "2026-01-02",
            "2026-01-03",
        ]
        assert date_range("2026-01-01", "2026-01-01") == ["2026-01-01"]

    def test_parse_dt_accepts_minute_precision(self):
        assert parse_dt("2026-01-01 08:30") == datetime(2026, 1, 1, 8, 30)
        assert parse_dt("2026-01-01T08:30:00") == datetime(2026, 1, 1, 8, 30)

    def test_parse_dt_rejects_bad_input(self):
        with pytest.raises(ValueError):
            parse_dt("not-a-date")
        with pytest.raises(ValueError):
            parse_dt("")


class TestAggregation:
    @staticmethod
    def _dc(date, cost, hours=24.0, complete=True, count=1):
        return DailyCost(
            date=date,
            cost=cost,
            hours=hours,
            is_complete=complete,
            record_count=count,
            has_multiple_records=count > 1,
        )

    def _daily(self):
        # 2026-01-01 是周四，其所在自然周的周一为 2025-12-29
        return [
            self._dc("2026-01-01", 10.0, complete=False),
            self._dc("2026-01-02", 10.0),
            self._dc("2026-01-03", 10.0, count=2),
            self._dc("2026-02-10", 5.0, complete=False),
        ]

    def test_day_granularity(self):
        points = aggregate(self._daily(), "day")
        assert len(points) == 4
        assert points[0]["date"] == "2026-01-01"
        assert points[0]["cost"] == pytest.approx(10.0)
        assert points[2]["has_multiple_records"] is True

    def test_week_granularity(self):
        points = aggregate(self._daily(), "week")
        assert points[0]["date"] == "2025-12-29"
        assert points[0]["days"] == 3
        assert points[0]["cost"] == pytest.approx(30.0)
        assert points[0]["record_count"] == 4
        assert points[1]["date"] == "2026-02-09"
        assert points[1]["days"] == 1

    def test_month_granularity(self):
        points = aggregate(self._daily(), "month")
        assert [point["date"] for point in points] == ["2026-01", "2026-02"]
        assert points[0]["cost"] == pytest.approx(30.0)
        assert points[0]["days"] == 3
        assert points[1]["cost"] == pytest.approx(5.0)

    def test_monthly_summary(self):
        summary = monthly_summary(self._daily())
        assert summary["2026-01"]["cost"] == pytest.approx(30.0)
        assert summary["2026-01"]["days"] == 3
        assert summary["2026-01"]["records"] == 4
        assert summary["2026-02"]["cost"] == pytest.approx(5.0)
        assert summary["2026-02"]["records"] == 1

    def test_summarize(self):
        summary = summarize(self._daily(), records_count=4)
        assert summary["total_cost"] == pytest.approx(35.0)
        assert summary["days"] == 4
        assert summary["covered_days"] == 4
        assert summary["incomplete_days"] == 2
        assert summary["records"] == 4
        assert summary["max_day"]["cost"] == pytest.approx(10.0)

    def test_select_range(self):
        daily = self._daily()
        # 区间以「最后一条记录的日期」为终点向前推 N 天
        assert len(select_range(daily, "all")) == 4
        assert len(select_range(daily, "30d")) == 1
        assert len(select_range(daily, "90d")) == 4
        assert select_range(daily, "month", today=datetime(2026, 1, 15)) == daily[:3]

    def test_select_range_on_empty(self):
        assert select_range([], "30d") == []


class TestAnomalies:
    def test_negative_consumption_is_reported(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-02 00:00:00", 120, 0),  # 余额上升且无充值 -> 负消耗
                ("2026-01-03 00:00:00", 110, 0),
            ]
        )
        anomalies = detect_anomalies(records)
        assert len(anomalies) == 1
        assert anomalies[0]["reason"] == "negative_cost"
        assert anomalies[0]["start"] == "2026-01-01 00:00:00"
        assert anomalies[0]["end"] == "2026-01-02 00:00:00"
        assert "负" in anomalies[0]["detail"]

    def test_zero_span_is_reported(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-01 00:00:00", 90, 0),
            ]
        )
        anomalies = detect_anomalies(records)
        assert len(anomalies) == 1
        assert anomalies[0]["reason"] == "invalid_span"

    def test_no_anomaly_for_normal_data(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 100, 0),
                ("2026-01-02 00:00:00", 90, 0),
            ]
        )
        assert detect_anomalies(records) == []

    def test_top_up_avoids_false_anomaly(self):
        records = make(
            [
                ("2026-01-01 00:00:00", 50, 0),
                ("2026-01-02 00:00:00", 20, 100),
            ]
        )
        assert detect_anomalies(records) == []


class TestDayDetail:
    def test_day_detail_returns_slices_and_records(self):
        records = make(
            [
                ("2026-01-01 08:00:00", 150, 200),
                ("2026-01-01 20:00:00", 145.5, 0),
                ("2026-01-02 09:00:00", 140.2, 0),
            ]
        )
        detail = day_detail(records, "2026-01-01")
        assert detail["date"] == "2026-01-01"
        assert len(detail["slices"]) == 2
        assert detail["slices"][0]["start"] == "2026-01-01 08:00:00"
        assert detail["slices"][0]["hours"] == pytest.approx(12.0)
        assert detail["slices"][1]["hours"] == pytest.approx(4.0)
        assert detail["cost"] == pytest.approx(6.13, abs=0.01)
        assert detail["is_complete"] is False
        assert len(detail["records"]) == 2
