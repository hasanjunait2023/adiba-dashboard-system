"""Strategy Discovery candidate DB + clone endpoint + weekly cron.

Static contract test (DB আচরণ live rollback proof-এ, planning doc
§১০): migration, API route, toggle contract field, worker schedule
logic ও systemd timer একসঙ্গে থাকতে হবে — একটা বাদ গেলে Clone the
Strategy automatic দাবি ভাঙে। Mentor Discovery (0065) test-এর জোড়া।
"""
import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DHAKA = timezone(timedelta(hours=6))


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestStrategyDiscoveryBackend(unittest.TestCase):
    def test_migration_tables_functions_no_seed(self):
        sql = read("migrations/0066_strategy_discovery_clone_db.sql")
        for token in (
            "strategy_discovery_candidates",
            "strategy_discovery_score_history",
            "strategy_discovery_refresh_runs",
            "FORCE ROW LEVEL SECURITY",
            "clone_strategy_candidate",
            "upsert_strategy_discovery_candidate",
            "schedule_strategy_discovery_refresh",
            "complete_strategy_discovery_refresh",
            "evidence_status", "result_evidence", "logic_summary",
            "why_us", "automation_fit", "system_alignment",
            "license", "score_reasons", "board_notify",
            # evidence score cap: evidence-হীন দাবিতে বেশি score নয়
            "'not_verified' THEN 10",
            "'audited_live' THEN 20",
        ):
            self.assertIn(token, sql)
        self.assertIn("GRANT SELECT", sql)
        self.assertNotIn("GRANT INSERT", sql)
        # Seed নেই: shortlist Research-এর, বানানো candidate নয়।
        self.assertNotIn("jsonb_to_recordset", sql)
        down = read("migrations/0066_strategy_discovery_clone_db_down.sql")
        self.assertIn("DROP TABLE", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0066"', runner)
        self.assertIn("0066_strategy_discovery_clone_db.sql", runner)

    def test_api_routes_owner_only_contract(self):
        app = read("api/app.py")
        self.assertIn('"/api/v1/strategy-discovery/candidates"', app)
        self.assertIn('"/api/v1/strategy-discovery/clone"', app)
        self.assertIn("def fetch_strategy_discovery_candidates", app)
        self.assertIn("def submit_strategy_clone", app)
        self.assertIn("clone_strategy_candidate(%s)", app)
        # Toggle data contract field (planning doc §৬)
        for field in (
            "candidate_key AS id", "author", "source_url",
            "logic_summary", "result_evidence", "evidence_status",
            "resources", "why_us", "total_score AS score",
            "score_breakdown", "red_flags", "automation_fit",
            "system_alignment", "license", "status",
            "rank_position AS rank",
        ):
            self.assertIn(field, app)
        for key in ("clarity", "evidence", "fit", "resources",
                    "alignment"):
            self.assertIn(f'"{key}"', app)

    def test_worker_schedule_logic(self):
        path = ROOT / "worker" / "strategy_discovery_refresh.py"
        spec = importlib.util.spec_from_file_location(
            "strategy_discovery_refresh", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        # শুক্রবার -> পরের শনিবার 10:00 Dhaka
        fri = datetime(2026, 12, 11, 10, 0, tzinfo=DHAKA)
        self.assertEqual(
            mod.scheduled_for(fri),
            datetime(2026, 12, 12, 10, 0, tzinfo=DHAKA))
        # শনিবার timer মুহূর্ত -> আজই 10:00 (activate)
        sat = datetime(2026, 12, 12, 10, 0, tzinfo=DHAKA)
        self.assertEqual(mod.scheduled_for(sat), sat)
        # Persistent timer রবিবার চললে missed শনিবারই activate হবে
        sun = datetime(2026, 12, 13, 8, 0, tzinfo=DHAKA)
        self.assertEqual(
            mod.scheduled_for(sun),
            datetime(2026, 12, 12, 10, 0, tzinfo=DHAKA))

    def test_systemd_timer(self):
        timer = read("deploy/adiba-strategy-discovery-refresh.timer")
        service = read("deploy/adiba-strategy-discovery-refresh.service")
        self.assertIn("Sat *-*-* 10:00:00 Asia/Dhaka", timer)
        self.assertIn("Persistent=true", timer)
        self.assertIn("strategy_discovery_refresh.py", service)
        self.assertIn("User=adiba", service)


if __name__ == "__main__":
    unittest.main()
