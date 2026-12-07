#!/usr/bin/env python3
"""Indexing audit Slice A (Alex 2026-12-06 02:49): DB->aggregate->payload.

Live প্রমাণ (2026-12-06 ~02:55 +06, new_vps read-only):
- adiba tasks 1094+ (per-tenant 500 cap), hourly_new 24h = 1168
  (> LIMIT 1000 cap => total24 undercount), chain_events 3096
  (> LIMIT 1000, frontend "Handoffs recorded" capped list গোনে)।
- tenant_projects queue alarm-classসহ 49, team_work_stats queue
  alarm বাদে 17 — একই নামে দুই সংজ্ঞা। Project running recurring
  সহ 53, team running recurring বাদে 52।
- mentor_gates team join tenant-বাঁধা নয় (অন্য tenant-এর একই
  team_key হলে নাম ফাঁস + row duplicate); strategies/rules/
  engines/backtest/journal/risk mentor/engine id-join-এও
  tenant শর্ত নেই।
- spaces/tenant_projects-এ category field নেই — clone mentor
  project grouping frontend regex অনুমানে (pilot frontend কাজের
  backend ভিত্তি এখানে)।
- cross_tasks notify trigger INSERT/UPDATE মাত্র — DELETE-এ
  SSE যেত না।
- flow_metrics/evidence capped 500 payload থেকে হিসাব, অথচ
  payload-এ truncated/sample সৎ flag ছিল না।
"""
import importlib.util
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend" / "api"))


def load_app():
    spec = importlib.util.spec_from_file_location(
        "dashboard_app_indexing_audit", ROOT / "backend/api/app.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


app = load_app()
DASH = app.DASH_QUERIES
BOARD = app.BOARD_QUERIES


class HourlyCountTruthTest(unittest.TestCase):
    def test_hourly_list_cap_above_live_volume(self):
        # Live 1168/24h; cap 1000 হলে total24 মিথ্যা কম।
        for key in ("hourly_new_tasks", "hourly_completed_tasks"):
            self.assertIn("LIMIT 5000", DASH[key], key)

    def test_hourly_aggregate_exists(self):
        # Cap-proof সত্য: tenant+hour(Dhaka) aggregate।
        sql = DASH.get("hourly_task_counts", "")
        self.assertIn("Asia/Dhaka", sql)
        self.assertIn("new_count", sql)
        self.assertIn("done_count", sql)
        self.assertIn("tenant_id", sql)


class HeadlineCountsTest(unittest.TestCase):
    def test_headline_counts_aggregate(self):
        sql = DASH.get("headline_counts", "")
        for col in ("total_tasks", "running_count",
                    "verification_count", "queue_tasks",
                    "alarm_tasks", "ready_count", "blocked_count",
                    "parked_count", "done_count", "done_today",
                    "incoming_today",
                    # Verification-age KPI (2026-12-06): SQL থেকে
                    # age column হারালে test ধরবে।
                    "verification_oldest_age_seconds",
                    "verification_p50_age_seconds",
                    "verification_p95_age_seconds"):
            self.assertIn(col, sql, col)
        # Percentile সংজ্ঞা heartbeat check 28-এর nearest-rank-এর
        # সঙ্গে এক: percentile_disc, interpolated cont নয়।
        self.assertIn("percentile_disc(0.5)", sql)
        self.assertIn("percentile_disc(0.95)", sql)
        self.assertNotIn("percentile_cont", sql)
        self.assertIn("Asia/Dhaka", sql)
        # Queue সংজ্ঞা team_work_stats-এর একই: alarm বাদ।
        self.assertIn("stale-escalation-%", sql)

    def test_counts_has_chain_total(self):
        self.assertIn("chain_events_total", DASH["counts"])


class ProjectQueueDefinitionTest(unittest.TestCase):
    def test_tenant_projects_queue_excludes_alarm(self):
        sql = DASH["tenant_projects"]
        self.assertIn("stale-escalation-%", sql)
        self.assertIn("tasks_alarm", sql)
        self.assertIn("tasks_ready", sql)
        self.assertIn("tasks_parked", sql)
        self.assertIn("tasks_verification", sql)

    def test_tenant_projects_running_excludes_recurring(self):
        sql = DASH["tenant_projects"]
        # tasks_running subquery-তে recurring বাদ থাকতে হবে।
        # শেষ occurrence = subquery FILTER; প্রথমটা outer coalesce
        # (idx<400 হলে negative slice খালি হয়ে ভুল FAIL দিত)।
        end = sql.rindex("AS tasks_running")
        seg = sql[max(0, end - 400):end]
        self.assertIn("is_recurring", seg)

    def test_teams_running_excludes_recurring(self):
        seg = DASH["teams"]
        self.assertIn("is_recurring", seg)


class TenantBoundJoinTest(unittest.TestCase):
    def test_mentor_gates_team_join_tenant_bound(self):
        self.assertIn("tm.tenant_id = g.tenant_id",
                      DASH["mentor_gates"])

    def test_id_joins_tenant_bound(self):
        for key in ("strategies", "trading_rules", "engines",
                    "backtest_runs", "journal_recent",
                    "journal_by_mentor", "risk_configs"):
            sql = DASH[key]
            self.assertTrue(
                "m.tenant_id" in sql or "e.tenant_id" in sql,
                f"{key}: mentor/engine join tenant-বাঁধা নয়")


class CloneCategoryFieldTest(unittest.TestCase):
    def test_spaces_category(self):
        for key in ("spaces", "tenant_projects"):
            sql = DASH[key] if key in DASH else BOARD[key]
            self.assertIn("category", sql, key)
            self.assertIn("is_mentor_project", sql, key)
            self.assertIn("mentor-", sql, key)


class PaginationTest(unittest.TestCase):
    def test_parse_offset(self):
        self.assertEqual(app.parse_offset("offset=40"), 40)
        self.assertEqual(app.parse_offset("offset=-1"), 0)
        self.assertEqual(app.parse_offset("offset=abc"), 0)
        self.assertEqual(app.parse_offset(""), 0)


class CappedSampleFlagTest(unittest.TestCase):
    def test_annotate_capped_sample(self):
        payload = {"tasks": [1, 2, 3],
                   "headline_counts": [{"tenant_id": "adiba",
                                         "total_tasks": 1094}],
                   "flow_metrics": {}, "evidence_registry": {}}
        app._annotate_capped_sample(payload)
        for key in ("flow_metrics", "evidence_registry"):
            self.assertEqual(payload[key]["sample_size"], 3)
            self.assertEqual(payload[key]["total_tasks"], 1094)
            self.assertTrue(payload[key]["truncated"])


class CrossTasksDeleteNotifyMigrationTest(unittest.TestCase):
    def test_migration_0068(self):
        mig = (ROOT / "backend/migrations"
               / "0068_cross_tasks_delete_notify.sql")
        self.assertTrue(mig.exists(), "0068 migration নেই")
        text = mig.read_text(encoding="utf-8")
        self.assertIn("DELETE", text)
        self.assertIn("cross_task_notify", text)
        down = (ROOT / "backend/migrations"
                / "0068_cross_tasks_delete_notify_down.sql")
        self.assertTrue(down.exists(), "0068 down migration নেই")


if __name__ == "__main__":
    unittest.main()
