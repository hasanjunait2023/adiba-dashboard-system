#!/usr/bin/env python3
"""KPI metrics unit test (2026-12-05, KPI ধাপ ১)।"""
import datetime
import json
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import kpi_metrics as kpi  # noqa: E402

# শনিবার 2026-12-05 23:40 Dhaka = 17:40 UTC।
NOW = datetime.datetime(2026, 12, 5, 17, 40,
                        tzinfo=datetime.timezone.utc)
H = datetime.timedelta(hours=1)


def done(team="Backend Team", agent=None, finished=None, created=None,
         started=None, evidence="report.md", key="t1", **kw):
    row = {"tenant_id": "adiba", "task_key": key, "status": "সম্পন্ন",
           "canonical_team": team, "assignee_agent": agent,
           "completed_at": finished or NOW - H,
           "created_at": created or NOW - 3 * H,
           "started_at": started, "updated_at": finished or NOW - H,
           "evidence_link": evidence}
    row.update(kw)
    return row


def score(team="Backend Team", total=88, weight=1.5, quality=4,
          created=None, key="assignment-1", **kw):
    row = {"tenant_id": "adiba", "task_key": key, "team": team,
           "agent": None, "quality": quality, "accuracy": 5,
           "speed": 4, "rework": 5, "improvement": 4,
           "difficulty_weight": weight, "total_score": total,
           "red_line": False, "created_at": created or NOW - H}
    row.update(kw)
    return row


class PeriodTest(unittest.TestCase):
    def test_dhaka_today_bounds(self):
        start, end = kpi.period_bounds("today", NOW)
        # Dhaka 2026-12-05 00:00 +06 = 2026-12-04 18:00 UTC।
        self.assertEqual(start, datetime.datetime(
            2026, 12, 4, 18, 0, tzinfo=datetime.timezone.utc))
        self.assertEqual(end, NOW)

    def test_week_starts_monday_dhaka(self):
        start, _ = kpi.period_bounds("week", NOW)
        # 2026-12-05 শনিবার → সোমবার 2026-11-30 Dhaka।
        self.assertEqual(start, datetime.datetime(
            2026, 11, 29, 18, 0, tzinfo=datetime.timezone.utc))

    def test_month_and_all_and_invalid(self):
        start, _ = kpi.period_bounds("month", NOW)
        self.assertEqual(start, datetime.datetime(
            2026, 11, 30, 18, 0, tzinfo=datetime.timezone.utc))
        self.assertIsNone(kpi.period_bounds("all", NOW)[0])
        with self.assertRaises(ValueError):
            kpi.compute_kpi([], [], period="year", now=NOW)


class AggregationTest(unittest.TestCase):
    def test_empty_honest_nulls(self):
        out = kpi.compute_kpi([], [], period="week", now=NOW)
        self.assertEqual(out["totals"]["completed"], 0)
        self.assertIsNone(out["totals"]["score"]["weighted_avg"])
        self.assertIsNone(out["top"]["most_work"])
        self.assertIsNone(out["top"]["best_score"])
        json.dumps(out)

    def test_completed_duration_cycle_evidence(self):
        tasks = [
            done(key="a", finished=NOW - H, created=NOW - 3 * H,
                 started=NOW - 2 * H),
            done(key="b", finished=NOW - H, created=NOW - 5 * H,
                 evidence=""),
            # period-এর বাইরে (গত সপ্তাহ) — week-এ ঢুকবে না।
            done(key="c", finished=NOW - 10 * 24 * H,
                 created=NOW - 11 * 24 * H),
        ]
        out = kpi.compute_kpi(tasks, [], period="week", now=NOW)
        team = out["teams"][0]
        self.assertEqual(team["completed"], 2)
        self.assertEqual(team["duration"]["count"], 2)
        self.assertEqual(team["duration"]["avg_seconds"], 3 * 3600)
        self.assertEqual(team["duration"]["median_seconds"], 3 * 3600)
        # cycle শুধু started থাকা একটায় — ভরাট নয়।
        self.assertEqual(team["cycle"]["count"], 1)
        self.assertEqual(team["cycle"]["avg_seconds"], 3600)
        self.assertEqual(team["evidence_rate"], 0.5)
        self.assertEqual(out["totals"]["unscored_completed"], 2)

    def test_running_stale_snapshot(self):
        tasks = [
            {"status": "চলছে", "canonical_team": "Backend Team",
             "updated_at": NOW - datetime.timedelta(minutes=10)},
            {"status": "verification", "canonical_team": "Backend Team",
             "updated_at": NOW - datetime.timedelta(minutes=45)},
            {"status": "পাওয়া", "canonical_team": "Backend Team",
             "updated_at": NOW - datetime.timedelta(hours=5)},
            # recurring active headline running/verification-এ নয়
            {"status": "চলছে", "canonical_team": "Backend Team",
             "is_recurring": True,
             "updated_at": NOW - datetime.timedelta(hours=5)},
        ]
        out = kpi.compute_kpi(tasks, [], period="today", now=NOW)
        team = out["teams"][0]
        self.assertEqual(team["running"], 2)
        self.assertEqual(team["running_only"], 1)
        self.assertEqual(team["verification"], 1)
        self.assertEqual(out["totals"]["running_only"], 1)
        self.assertEqual(out["totals"]["verification"], 1)
        self.assertEqual(team["open"], 4)
        self.assertEqual(team["stale"], 1)

    def test_weighted_score_and_low_sample(self):
        scores = [score(total=90, weight=2.0, key="s1"),
                  score(total=60, weight=1.0, key="s2", quality=2)]
        out = kpi.compute_kpi([], scores, period="week", now=NOW)
        sc = out["teams"][0]["score"]
        self.assertEqual(sc["n"], 2)
        self.assertEqual(sc["weighted_avg"], 80.0)  # (180+60)/3
        self.assertEqual(sc["simple_avg"], 75.0)
        self.assertTrue(sc["low_sample"])
        self.assertEqual(sc["dimensions"]["quality"],
                         round((4 * 2 + 2 * 1) / 3, 3))
        self.assertTrue(out["top"]["best_score"]["low_sample"])

    def test_score_period_filter_and_scored_completed(self):
        tasks = [done(key="assignment-1")]
        scores = [score(key="assignment-1"),
                  score(key="old", created=NOW - 10 * 24 * H)]
        out = kpi.compute_kpi(tasks, scores, period="week", now=NOW)
        self.assertEqual(out["totals"]["scored_in_period"], 1)
        self.assertEqual(out["totals"]["scored_completed"], 1)
        self.assertEqual(out["totals"]["unscored_completed"], 0)

    def test_top_answers_and_tie(self):
        tasks = [done(team="A", key="a1"), done(team="A", key="a2"),
                 done(team="B", key="b1")]
        scores = [score(team="B", total=95, quality=5, key="sb"),
                  score(team="A", total=70, quality=3, key="sa")]
        out = kpi.compute_kpi(tasks, scores, period="all", now=NOW)
        self.assertEqual(out["top"]["most_work"]["names"], ["A"])
        self.assertEqual(out["top"]["least_work"]["names"], ["B"])
        self.assertEqual(out["top"]["best_score"]["names"], ["B"])
        self.assertEqual(out["top"]["best_quality"]["value"], 5.0)

    def test_agent_aggregation_unknown_counted(self):
        tasks = [done(agent="worker-1", key="a"), done(key="b")]
        out = kpi.compute_kpi(tasks, [], period="all", now=NOW)
        self.assertEqual(len(out["agents"]), 1)
        self.assertEqual(out["agents"][0]["name"], "worker-1")
        self.assertEqual(
            out["data_quality"]["unknown_agent_tasks"], 1)

    def test_rework_rate_or_null(self):
        no_hist = kpi.compute_kpi([done(key="a")], [], period="all",
                                  now=NOW)
        self.assertIsNone(no_hist["teams"][0]["rework_rate"])
        tasks = [done(key="a", status_events=4, rework_events=1),
                 done(key="b", status_events=2, rework_events=0)]
        out = kpi.compute_kpi(tasks, [], period="all", now=NOW)
        self.assertEqual(out["teams"][0]["rework_rate"], 0.5)
        self.assertEqual(out["teams"][0]["rework_basis_n"], 2)

    def test_red_line_count_and_future_excluded(self):
        scores = [score(total=40, red_line=True, key="r1",
                        accuracy=0)]
        tasks = [done(key="future", finished=NOW + H)]
        out = kpi.compute_kpi(tasks, scores, period="all", now=NOW)
        self.assertEqual(out["totals"]["score"]["red_line_count"], 1)
        self.assertEqual(out["totals"]["completed"], 0)
        self.assertEqual(
            out["data_quality"]["future_dated_excluded"], 1)


if __name__ == "__main__":
    unittest.main()
