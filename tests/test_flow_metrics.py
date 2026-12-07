#!/usr/bin/env python3
"""Flow metrics unit test (2026-12-05)।"""
import datetime
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import flow_metrics as fm  # noqa: E402

NOW = datetime.datetime(2026, 12, 5, 23, 0, tzinfo=datetime.timezone.utc)


def ago(**kw):
    return NOW - datetime.timedelta(**kw)


def task(status, created=None, updated=None, **kw):
    row = {"status": status,
           "created_at": created if created is not None else ago(hours=1),
           "updated_at": updated if updated is not None else ago(minutes=5)}
    row.update(kw)
    return row


class ParseTimeTest(unittest.TestCase):
    def test_iso_z_offset_naive_epoch_datetime(self):
        self.assertEqual(fm.parse_time("2026-12-05T23:00:00Z"), NOW)
        self.assertEqual(fm.parse_time("2026-12-06T05:00:00+06:00"), NOW)
        self.assertEqual(fm.parse_time("2026-12-05T23:00:00"), NOW)
        self.assertEqual(fm.parse_time(NOW.timestamp()), NOW)
        self.assertEqual(fm.parse_time(NOW), NOW)

    def test_invalid_is_none(self):
        for bad in (None, "", "not-a-date", [], {}, True):
            self.assertIsNone(fm.parse_time(bad))


class PercentileTest(unittest.TestCase):
    def test_median_and_p90_known_values(self):
        vals = [10, 20, 30, 40]  # median 25; p90 = 30 + 0.7*10 = 37
        self.assertEqual(fm.percentile(vals, 0.5), 25.0)
        self.assertEqual(fm.percentile(vals, 0.9), 37.0)
        self.assertEqual(fm.percentile([5], 0.9), 5.0)
        self.assertIsNone(fm.percentile([], 0.5))


class FlowMetricsTest(unittest.TestCase):
    def test_empty_honest_nulls(self):
        m = fm.compute_flow_metrics([], now=NOW)
        self.assertEqual(m["total_tasks"], 0)
        self.assertIsNone(m["lead_time"]["median_seconds"])
        self.assertIsNone(m["cycle_time"]["p90_seconds"])
        self.assertEqual(m["gate_wait"]["count"], 0)
        self.assertIsNone(m["gate_wait"]["oldest_age_seconds"])
        self.assertIsNone(m["blockers"]["oldest_age_seconds"])
        self.assertEqual(m["throughput"]["done_last_24h"], 0)
        self.assertEqual(m["stale"]["count"], 0)
        json.dumps(m)  # JSON-serializable

    def test_lead_and_cycle_median_p90(self):
        done = [
            task("সম্পন্ন", created=ago(hours=10), updated=ago(hours=8),
                 started_at=ago(hours=9), completed_at=ago(hours=8)),
            task("সম্পন্ন", created=ago(hours=10), updated=ago(hours=6),
                 started_at=ago(hours=8), completed_at=ago(hours=6)),
            # started_at নেই → cycle-এ ঢুকবে না, lead-এ ঢুকবে
            task("সম্পন্ন", created=ago(hours=10), updated=ago(hours=4)),
        ]
        m = fm.compute_flow_metrics(done, now=NOW)
        # lead: 2h, 4h, 6h → median 4h, p90 5.6h
        self.assertEqual(m["lead_time"]["count"], 3)
        self.assertEqual(m["lead_time"]["median_seconds"], 4 * 3600)
        self.assertAlmostEqual(m["lead_time"]["p90_seconds"], 5.6 * 3600)
        # cycle: 1h, 2h → median 1.5h
        self.assertEqual(m["cycle_time"]["count"], 2)
        self.assertEqual(m["cycle_time"]["median_seconds"], 1.5 * 3600)
        self.assertEqual(m["data_quality"]["done_without_started_at"], 1)

    def test_gate_wait_count_oldest_by_gate(self):
        rows = [
            task("অনুমোদন-অপেক্ষা", created=ago(hours=12), gate="mama"),
            task("অনুমোদন-অপেক্ষা", created=ago(hours=2),
                 gate="alex_tier_c"),
            task("চলছে", gate="mama"),  # gate থাকলেও অপেক্ষায় নয়
        ]
        m = fm.compute_flow_metrics(rows, now=NOW)
        self.assertEqual(m["gate_wait"]["count"], 2)
        self.assertEqual(m["gate_wait"]["by_gate"],
                         {"mama": 1, "alex_tier_c": 1})
        self.assertEqual(m["gate_wait"]["oldest_age_seconds"], 12 * 3600)
        self.assertEqual(m["gate_wait"]["median_age_seconds"], 7 * 3600)

    def test_blocker_age_from_updated_at(self):
        rows = [task("blocked", created=ago(days=3), updated=ago(hours=5)),
                task("blocked", created=ago(days=1), updated=ago(hours=1))]
        m = fm.compute_flow_metrics(rows, now=NOW)
        self.assertEqual(m["blockers"]["count"], 2)
        self.assertEqual(m["blockers"]["oldest_age_seconds"], 5 * 3600)
        self.assertEqual(m["blockers"]["age_basis"], "updated_at")

    def test_queue_age_by_status(self):
        rows = [task("পাওয়া", created=ago(hours=4)),
                task("পাওয়া", created=ago(hours=2)),
                task("সম্পন্ন", created=ago(hours=9), updated=ago(hours=1))]
        m = fm.compute_flow_metrics(rows, now=NOW)
        q = m["queue_age_by_status"]["পাওয়া"]
        self.assertEqual(q["count"], 2)
        self.assertEqual(q["median_age_seconds"], 3 * 3600)
        self.assertEqual(q["oldest_age_seconds"], 4 * 3600)
        self.assertNotIn("সম্পন্ন", m["queue_age_by_status"])
        self.assertEqual(m["counts_by_status"]["সম্পন্ন"], 1)
        self.assertEqual(m["open_tasks"], 2)

    def test_throughput_windows(self):
        rows = [
            task("সম্পন্ন", created=ago(days=2), updated=ago(hours=1)),
            task("সম্পন্ন", created=ago(days=5), updated=ago(days=3)),
            task("সম্পন্ন", created=ago(days=20), updated=ago(days=10)),
            task("চলছে", updated=ago(hours=1)),  # done নয়
        ]
        m = fm.compute_flow_metrics(rows, now=NOW)
        self.assertEqual(m["throughput"]["done_last_24h"], 1)
        self.assertEqual(m["throughput"]["done_last_7d"], 2)
        self.assertAlmostEqual(m["throughput"]["done_per_day_7d"], 2 / 7, 3)

    def test_stale_boundary_and_statuses(self):
        rows = [
            task("চলছে", updated=ago(minutes=31), task_key="a"),
            task("verification", updated=ago(minutes=30)),  # ঠিক সীমা: নয়
            task("চলছে", updated=ago(minutes=10)),
            task("পাওয়া", updated=ago(hours=2)),  # stale_open_all-এ গণনা
            task("সম্পন্ন", created=ago(days=1), updated=ago(days=1)),
        ]
        m = fm.compute_flow_metrics(rows, now=NOW)
        self.assertEqual(m["stale"]["count"], 1)
        self.assertEqual(m["stale"]["task_keys"], ["a"])
        self.assertEqual(m["stale"]["oldest_age_seconds"], 31 * 60)
        self.assertEqual(m["stale"]["stale_open_all_count"], 2)

    def test_by_team(self):
        rows = [
            task("চলছে", updated=ago(hours=1), assignee_team="Backend"),
            task("blocked", team="Backend"),
            task("সম্পন্ন", created=ago(hours=3), updated=ago(hours=1),
                 team="Frontend"),
            task("চলছে"),  # team নেই → by_team-এ নয়
        ]
        m = fm.compute_flow_metrics(rows, now=NOW)
        self.assertEqual(m["by_team"]["Backend"],
                         {"open": 2, "done": 0, "blocked": 1, "stale": 1})
        self.assertEqual(m["by_team"]["Frontend"]["done"], 1)

    def test_bad_data_counted_not_invented(self):
        rows = [
            {"status": "চলছে", "created_at": "garbage",
             "updated_at": None},
            {"status": "অজানা-status", "created_at": ago(hours=1),
             "updated_at": ago(hours=1)},
            # negative lead duration (finished < created)
            task("সম্পন্ন", created=ago(hours=1), updated=ago(hours=5)),
            # future-dated open task
            task("পাওয়া", created=NOW + datetime.timedelta(hours=1),
                 updated=ago(minutes=1)),
            "not-a-dict",
        ]
        m = fm.compute_flow_metrics(rows, now=NOW)
        q = m["data_quality"]
        self.assertEqual(q["invalid_created_at"], 1)
        self.assertEqual(q["invalid_updated_at"], 1)
        self.assertEqual(q["unknown_status"], 1)
        self.assertEqual(q["negative_duration_excluded"], 1)
        self.assertEqual(q["future_dated_excluded"], 1)
        self.assertEqual(m["lead_time"]["count"], 0)
        self.assertIsNone(m["lead_time"]["median_seconds"])
        # future queue age stat-এ ঢোকেনি
        self.assertIsNone(
            m["queue_age_by_status"]["পাওয়া"]["oldest_age_seconds"])
        json.dumps(m)

    def test_iso_string_input_like_dashboard_payload(self):
        rows = [{"status": "সম্পন্ন", "gate": None, "team": "Backend",
                 "created_at": "2026-12-05T20:00:00+00:00",
                 "updated_at": "2026-12-05T22:00:00Z"}]
        m = fm.compute_flow_metrics(rows, now="2026-12-05T23:00:00Z")
        self.assertEqual(m["lead_time"]["median_seconds"], 2 * 3600)
        self.assertEqual(m["throughput"]["done_last_24h"], 1)


class PeriodMetricsTest(unittest.TestCase):
    """ধাপ ৪: today (Dhaka) / 7d / 30d + origin/trigger + Mama/WIP।"""

    def test_periods_origin_trigger_throughput(self):
        # NOW = 2026-12-05 23:00 UTC = Dhaka 2026-12-06 05:00।
        # Dhaka today শুরু 2026-12-05 18:00 UTC।
        rows = [
            # today: auto, done, lead 2h cycle 1h, start latency 1h
            task("সম্পন্ন", created=ago(hours=4), updated=ago(hours=2),
                 started_at=ago(hours=3), completed_at=ago(hours=2),
                 origin="auto", trigger_type="stale"),
            # today: owner dispatch, running
            task("চলছে", created=ago(hours=1), origin="alex_dispatch"),
            # 3 দিন আগে: manual, done (week-এ আছে, today-তে নেই)
            task("সম্পন্ন", created=ago(days=3), updated=ago(days=2),
                 completed_at=ago(days=2)),
            # 20 দিন আগে: auto schedule (month-এ, week-এ নেই)
            task("পাওয়া", created=ago(days=20), origin="auto",
                 trigger_type="schedule"),
        ]
        m = fm.compute_flow_metrics(rows, now=NOW)
        today = m["periods"]["today"]
        self.assertEqual(today["created"], 2)
        self.assertEqual(today["done"], 1)
        self.assertEqual(today["elapsed_hours"], 5.0)  # Dhaka 00→05
        self.assertEqual(today["throughput_per_hour"], 0.2)
        self.assertEqual(today["throughput_per_day"], 4.8)
        self.assertEqual(today["lead_time"]["count"], 1)
        self.assertEqual(today["lead_time"]["median_seconds"], 2 * 3600)
        self.assertEqual(today["cycle_time"]["median_seconds"], 3600)
        self.assertEqual(
            today["created_to_started"]["median_seconds"], 3600)
        self.assertEqual(today["origin"],
                         {"auto": 1, "alex_dispatch": 1, "manual": 0})
        self.assertEqual(today["auto_share_pct"], 50.0)
        self.assertEqual(today["by_trigger"], {"stale": 1})
        week = m["periods"]["week"]
        self.assertEqual((week["created"], week["done"]), (3, 2))
        self.assertEqual(week["origin"]["manual"], 1)
        month = m["periods"]["month"]
        self.assertEqual(month["created"], 4)
        self.assertEqual(month["by_trigger"],
                         {"stale": 1, "schedule": 1})
        json.dumps(m)

    def test_wip_queue_and_mama_receipt_wait(self):
        rows = [
            task("চলছে", created=ago(hours=3)),
            task("verification", created=ago(hours=2)),
            task("পাওয়া", created=ago(hours=6)),
            task("planning", created=ago(hours=2)),
            task("অনুমোদন-অপেক্ষা", created=ago(hours=10), gate="mama",
                 task_key="mama-pack-1"),
            task("অনুমোদন-অপেক্ষা", created=ago(hours=1),
                 gate="alex_tier_c", task_key="tierc-1"),
        ]
        receipts = [
            {"recipient": "Mama", "task_key": "mama-pack-1",
             "submitted_at": ago(hours=8)},
            # অন্য task-এর receipt গোনা নয়
            {"recipient": "Mama", "task_key": "done-pack",
             "submitted_at": ago(hours=30)},
        ]
        m = fm.compute_flow_metrics(rows, now=NOW, receipts=receipts)
        self.assertEqual(m["wip"]["count"], 2)
        self.assertEqual(m["wip"]["queue_count"], 2)
        self.assertEqual(m["wip"]["queue_oldest_age_seconds"], 6 * 3600)
        self.assertEqual(m["wip"]["queue_median_age_seconds"], 4 * 3600)
        self.assertEqual(m["mama"]["waiting_count"], 1)
        self.assertEqual(m["mama"]["oldest_wait_seconds"], 10 * 3600)
        self.assertEqual(m["mama"]["receipt_wait_count"], 1)
        self.assertEqual(
            m["mama"]["oldest_receipt_wait_seconds"], 8 * 3600)
        # verdict timestamp নেই — latency invented নয়
        self.assertIsNone(m["mama"]["verdict_latency_seconds"])

    def test_mama_verdict_latency_and_sla(self):
        # 0044: verdict_at থাকলে আসল latency; না থাকলে unknown।
        rows = [task("অনুমোদন-অপেক্ষা", created=ago(hours=10),
                     gate="mama", task_key="waiting-1")]
        receipts = [
            {"recipient": "Mama", "task_key": "pack-a",
             "receipt_key": "r-a", "submitted_at": ago(hours=20),
             "verdict_at": ago(hours=14)},   # 6h
            {"recipient": "Mama", "task_key": "pack-b",
             "receipt_key": "r-b", "submitted_at": ago(hours=30),
             "verdict_at": ago(hours=12)},   # 18h
            {"recipient": "Mama", "task_key": "waiting-1",
             "receipt_key": "r-c", "submitted_at": ago(hours=8)},
            # ভবিষ্যৎ verdict_at — stat-এ নয়
            {"recipient": "Mama", "task_key": "pack-x",
             "receipt_key": "r-x", "submitted_at": ago(hours=2),
             "verdict_at": NOW + datetime.timedelta(hours=1)},
            # negative latency — stat-এ নয়
            {"recipient": "Mama", "task_key": "pack-y",
             "receipt_key": "r-y", "submitted_at": ago(hours=2),
             "verdict_at": ago(hours=3)},
            # অন্য recipient গোনা নয়
            {"recipient": "Alex", "task_key": "pack-z",
             "receipt_key": "r-z", "submitted_at": ago(hours=5),
             "verdict_at": ago(hours=4)},
        ]
        m = fm.compute_flow_metrics(rows, now=NOW, receipts=receipts)
        mama = m["mama"]
        self.assertEqual(mama["verdict_count"], 2)
        self.assertEqual(mama["verdict_latency"]["median_seconds"],
                         12 * 3600)
        self.assertAlmostEqual(mama["verdict_latency"]["p90_seconds"],
                               16.8 * 3600)
        self.assertEqual(mama["verdict_latency_seconds"], 12 * 3600)
        self.assertIsNone(mama["verdict_latency_note"])
        self.assertEqual(mama["verdict_sla"]["within_12h_pct"], 50.0)
        self.assertEqual(mama["verdict_sla"]["within_24h_pct"], 100.0)
        # verdict-পাওয়া receipt waiting হিসাব-এ নয়; waiting-1 আছে
        self.assertEqual(mama["receipt_wait_count"], 1)
        self.assertEqual(mama["oldest_receipt_wait_seconds"], 8 * 3600)
        self.assertEqual(
            m["data_quality"]["invalid_verdict_latency_excluded"], 2)
        json.dumps(m)

    def test_pack_class_size_record_lag_and_unrecorded(self):
        # 0048: class অনুযায়ী একক SLA রায়, size bucket latency,
        # record lag ≤1h, moved-unrecorded + overdue-waiting গণনা।
        rows = [
            task("অনুমোদন-অপেক্ষা", created=ago(hours=30),
                 gate="mama", task_key="waiting-overdue"),
            task("সম্পন্ন", created=ago(hours=40), gate="mama",
                 task_key="moved-1"),
            task("verification", created=ago(hours=5), gate="mama",
                 task_key="moved-2"),
        ]
        receipts = [
            # medium, size 3, latency 6h (SLA 12h within), lag 30m
            {"recipient": "Mama", "task_key": "pack-m",
             "receipt_key": "r-m", "submitted_at": ago(hours=20),
             "verdict_at": ago(hours=14),
             "verdict_recorded_at": ago(hours=13, minutes=30),
             "pack_size": 3, "pack_class": "medium"},
            # medium, size 1, latency 18h (SLA breach), lag 2h
            {"recipient": "Mama", "task_key": "pack-m2",
             "receipt_key": "r-m2", "submitted_at": ago(hours=40),
             "verdict_at": ago(hours=22),
             "verdict_recorded_at": ago(hours=20),
             "pack_size": 1, "pack_class": "medium"},
            # large, size 8, latency 18h (SLA 24h within), lag অজানা
            {"recipient": "Mama", "task_key": "pack-l",
             "receipt_key": "r-l", "submitted_at": ago(hours=30),
             "verdict_at": ago(hours=12),
             "pack_size": 8, "pack_class": "large"},
            # class/size অজানা, latency 2h
            {"recipient": "Mama", "task_key": "pack-u",
             "receipt_key": "r-u", "submitted_at": ago(hours=5),
             "verdict_at": ago(hours=3)},
            # moved-unrecorded দুটো
            {"recipient": "Mama", "task_key": "moved-1",
             "receipt_key": "r-v1", "submitted_at": ago(hours=30),
             "pack_size": 2, "pack_class": "medium"},
            {"recipient": "Mama", "task_key": "moved-2",
             "receipt_key": "r-v2", "submitted_at": ago(hours=4)},
            # overdue-waiting: medium 13h > 12h SLA
            {"recipient": "Mama", "task_key": "waiting-overdue",
             "receipt_key": "r-w", "submitted_at": ago(hours=13),
             "pack_size": 4, "pack_class": "medium"},
        ]
        m = fm.compute_flow_metrics(rows, now=NOW, receipts=receipts)
        mama = m["mama"]
        bc = mama["verdict_by_pack_class"]
        self.assertEqual(bc["medium"]["latency"]["count"], 2)
        self.assertEqual(bc["medium"]["sla_hours"], 12)
        self.assertEqual(bc["medium"]["within_sla_pct"], 50.0)
        self.assertEqual(bc["large"]["within_sla_pct"], 100.0)
        self.assertEqual(bc["unknown"]["latency"]["count"], 1)
        self.assertIsNone(bc["unknown"]["within_sla_pct"])
        bs = mama["verdict_by_pack_size"]
        self.assertEqual(bs["size_1"]["median_seconds"], 18 * 3600)
        self.assertEqual(bs["size_2_5"]["count"], 1)
        self.assertEqual(bs["size_6_plus"]["count"], 1)
        self.assertEqual(bs["unknown"]["count"], 1)
        lag = mama["verdict_record_lag"]
        self.assertEqual(lag["count"], 2)
        self.assertEqual(lag["within_1h_count"], 1)
        self.assertEqual(lag["within_1h_pct"], 50.0)
        self.assertEqual(mama["unrecorded_moved_count"], 2)
        self.assertEqual(
            mama["unrecorded_moved_oldest_seconds"], 30 * 3600)
        self.assertEqual(mama["overdue_waiting_count"], 1)
        json.dumps(m)

    def test_empty_periods_honest_nulls(self):
        m = fm.compute_flow_metrics([], now=NOW)
        for key in ("today", "week", "month"):
            p = m["periods"][key]
            self.assertEqual((p["created"], p["done"]), (0, 0))
            self.assertIsNone(p["auto_share_pct"])
            self.assertEqual(p["by_trigger"], {})
        self.assertEqual(m["wip"]["count"], 0)
        self.assertIsNone(m["mama"]["oldest_wait_seconds"])


if __name__ == "__main__":
    unittest.main()
