"""Mentor Discovery candidate DB + clone endpoint + weekly cron.

Static contract test (DB আচরণ live rollback proof-এ): migration,
API route, dashboard wiring, worker schedule logic ও systemd timer
একসঙ্গে থাকতে হবে — একটা বাদ গেলে clone automatic দাবি ভাঙে।
"""
import importlib.util
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DHAKA = timezone(timedelta(hours=6))


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMentorDiscoveryBackend(unittest.TestCase):
    def test_migration_tables_functions_seed(self):
        sql = read("migrations/0065_mentor_discovery_clone_db.sql")
        for token in (
            "mentor_discovery_candidates",
            "mentor_discovery_score_history",
            "mentor_discovery_refresh_runs",
            "FORCE ROW LEVEL SECURITY",
            "clone_mentor_candidate",
            "upsert_mentor_discovery_candidate",
            "schedule_mentor_discovery_refresh",
            "complete_mentor_discovery_refresh",
            "trader-dale", "bob-volman", "tom-hougaard",
            "photo_src", "photo_kind", "score_reasons",
            "board_notify",
        ):
            self.assertIn(token, sql)
        self.assertIn("GRANT SELECT", sql)
        self.assertNotIn("GRANT INSERT", sql)
        down = read("migrations/0065_mentor_discovery_clone_db_down.sql")
        self.assertIn("DROP TABLE", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0065"', runner)
        self.assertIn("0065_mentor_discovery_clone_db.sql", runner)

    def test_api_routes_owner_only(self):
        app = read("api/app.py")
        self.assertIn('"/api/v1/mentor-discovery/candidates"', app)
        self.assertIn('"/api/v1/mentor-discovery/clone"', app)
        self.assertIn("def fetch_mentor_discovery_candidates", app)
        self.assertIn("def submit_mentor_clone", app)
        self.assertIn("clone_mentor_candidate(%s)", app)

    def test_dashboard_uses_db_and_clone_endpoint(self):
        js = read("api/dashboard.js")
        self.assertIn("/api/v1/mentor-discovery/candidates", js)
        self.assertIn("/api/v1/mentor-discovery/clone", js)
        self.assertIn("mentorDiscoverySyncFromServer", js)
        self.assertIn("Cloning", js)
        # Clone confirm আর generic quick-dispatch নয়।
        clone_block = js[js.index("const mdConfirm"):]
        clone_block = clone_block[:clone_block.index("const qdSubmit")]
        self.assertNotIn("quick-dispatch", clone_block)

    def test_worker_schedule_logic(self):
        path = ROOT / "worker" / "mentor_discovery_refresh.py"
        spec = importlib.util.spec_from_file_location(
            "mentor_discovery_refresh", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        # শুক্রবার -> পরের শনিবার 09:00 Dhaka
        fri = datetime(2026, 12, 11, 10, 0, tzinfo=DHAKA)
        self.assertEqual(
            mod.scheduled_for(fri),
            datetime(2026, 12, 12, 9, 0, tzinfo=DHAKA))
        # শনিবার timer মুহূর্ত -> আজই 09:00 (activate)
        sat = datetime(2026, 12, 12, 9, 0, tzinfo=DHAKA)
        self.assertEqual(mod.scheduled_for(sat), sat)
        # Persistent timer রবিবার চললে missed শনিবারই activate হবে
        sun = datetime(2026, 12, 13, 8, 0, tzinfo=DHAKA)
        self.assertEqual(
            mod.scheduled_for(sun),
            datetime(2026, 12, 12, 9, 0, tzinfo=DHAKA))

    def test_systemd_timer(self):
        timer = read("deploy/adiba-mentor-discovery-refresh.timer")
        service = read("deploy/adiba-mentor-discovery-refresh.service")
        self.assertIn("Sat *-*-* 09:00:00 Asia/Dhaka", timer)
        self.assertIn("Persistent=true", timer)
        self.assertIn("mentor_discovery_refresh.py", service)
        self.assertIn("User=adiba", service)


if __name__ == "__main__":
    unittest.main()
