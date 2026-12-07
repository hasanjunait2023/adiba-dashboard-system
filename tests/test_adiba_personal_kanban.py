"""0080 Adiba Personal Kanban + Problem section regression (unit).

আসল DB আচরণ (RLS/transition guard) VPS-এ migration apply +
door call দিয়ে যাচাই হয়; এখানে app-layer error mapping,
payload আকার আর migration guard static প্রমাণ।
"""

import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_kanban", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)

MIGRATION = (ROOT / "migrations"
             / "0080_adiba_personal_kanban.sql").read_text(
                 encoding="utf-8")


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = []

    def execute(self, sql, params=None):
        self.conn.calls.append((sql, params))
        self.conn.last_sql = sql
        if self.conn.error and "set_config" not in sql \
                and "statement_timeout" not in sql:
            raise Exception(self.conn.error)
        if "count(*) AS total" in sql:
            self.description = [(c,) for c in (
                "total", "received", "planning", "jamal", "team",
                "checker", "final", "monitoring", "watcher_broken")]
        elif "FROM adiba_personal_tasks" in sql:
            self.description = [(c,) for c in (
                "id", "card_key", "key", "title", "alex_instruction",
                "stage", "board_task_key", "owner_team", "gate",
                "evidence", "watcher_status", "watcher_note",
                "last_watcher_check_at", "stage_changed_at",
                "completed_at", "created_at", "updated_at",
                "stage_age_seconds", "age_seconds")]

    def fetchone(self):
        if "count(*) AS total" in self.conn.last_sql:
            return (1, 0, 0, 0, 1, 0, 0, 0, 0)
        return ({"card_key": "x-card", "stage": "received"},)

    def fetchall(self):
        return [("id1", "adiba-kanban-board-creation",
                 "adiba-kanban-board-creation",
                 "Adiba Kanban Board Creation", "Alex instruction",
                 "team", "adiba-personal-kanban-20261206",
                 "Frontend Team", "none", "", "unknown", "",
                 None, None, None, None, None, 60, 120)]

    def close(self):
        pass


class FakeConn:
    def __init__(self, error=None):
        self.error = error
        self.calls = []
        self.last_sql = ""
        self.committed = False
        self.rolled_back = False

    def cursor(self):
        return FakeCursor(self)

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        pass


class KanbanBase(unittest.TestCase):
    def run_with(self, fn, error=None):
        conn = FakeConn(error)
        orig = app.db_connect
        app.db_connect = lambda: conn
        try:
            return fn(), conn
        finally:
            app.db_connect = orig


class TestFetch(KanbanBase):
    def test_columns_and_counts(self):
        payload, _ = self.run_with(lambda: app.fetch_adiba_kanban())
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["stages"],
                         list(app.ADIBA_KANBAN_STAGES))
        self.assertEqual(len(payload["columns"]["team"]), 1)
        self.assertEqual(payload["counts"]["total"], 1)
        card = payload["cards"][0]
        self.assertEqual(card["board_task_key"],
                         "adiba-personal-kanban-20261206")

    def test_db_down_none(self):
        orig = app.db_connect
        app.db_connect = lambda: None
        try:
            self.assertIsNone(app.fetch_adiba_kanban())
        finally:
            app.db_connect = orig


class TestDoors(KanbanBase):
    def test_create_ok_commits_via_door_only(self):
        (status, payload), conn = self.run_with(
            lambda: app.submit_adiba_kanban_create(
                {"card_key": "x-card", "title": "Some Work Title",
                 "alex_instruction": "Alex said do this work"}))
        self.assertEqual(status, 200)
        self.assertTrue(conn.committed)
        sqls = [c[0] for c in conn.calls]
        self.assertTrue(any("create_adiba_personal_task" in s
                            for s in sqls))
        self.assertFalse(any("INSERT INTO adiba_personal_tasks" in s
                             for s in sqls))

    def test_advance_evidence_required_409(self):
        (status, _), conn = self.run_with(
            lambda: app.submit_adiba_kanban_advance(
                "x-card", "final"),
            error="evidence_required")
        self.assertEqual(status, 409)
        self.assertTrue(conn.rolled_back)

    def test_advance_invalid_transition_409(self):
        (status, _), _ = self.run_with(
            lambda: app.submit_adiba_kanban_advance(
                "x-card", "final", "evidence text here"),
            error="invalid_transition: received -> final")
        self.assertEqual(status, 409)

    def test_watcher_broken_ok(self):
        (status, _), conn = self.run_with(
            lambda: app.submit_adiba_kanban_watcher(
                "x-card", "broken", "evidence link dead"))
        self.assertEqual(status, 200)
        self.assertTrue(any("record_adiba_kanban_watcher" in c[0]
                            for c in conn.calls))

    def test_problem_create_severity_door(self):
        (status, _), conn = self.run_with(
            lambda: app.submit_problem_create(
                {"title": "Dashboard counts wrong again",
                 "severity": "high"}))
        self.assertEqual(status, 200)
        self.assertTrue(any("create_problem_registry_entry" in c[0]
                            for c in conn.calls))

    def test_problem_exists_409_and_owner_only_403(self):
        (status, _), _ = self.run_with(
            lambda: app.submit_problem_create(
                {"title": "Dashboard counts wrong again",
                 "severity": "high"}),
            error="problem_exists: x")
        self.assertEqual(status, 409)
        (status, _), _ = self.run_with(
            lambda: app.submit_adiba_kanban_create(
                {"card_key": "x-card", "title": "Some Work Title",
                 "alex_instruction": "Alex said do this work"}),
            error="owner_only")
        self.assertEqual(status, 403)


class TestMigrationGuards(unittest.TestCase):
    def test_force_rls_and_select_only(self):
        self.assertIn("FORCE ROW LEVEL SECURITY", MIGRATION)
        self.assertIn("GRANT SELECT ON %I TO adiba_api", MIGRATION)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE", MIGRATION)

    def test_stage_and_evidence_guard(self):
        for stage in app.ADIBA_KANBAN_STAGES:
            self.assertIn("'%s'" % stage, MIGRATION)
        self.assertIn("evidence_required", MIGRATION)
        self.assertIn("invalid_transition", MIGRATION)
        self.assertIn("v_to > v_from + 1", MIGRATION)

    def test_actor_null_safe(self):
        self.assertIn("v_actor IS NULL OR v_actor NOT IN "
                      "('Alex', 'Adiba')", MIGRATION)

    def test_severity_and_seed(self):
        self.assertIn("severity IN ('critical','high','medium',"
                      "'low')", MIGRATION)
        self.assertIn("'Adiba Kanban Board Creation'", MIGRATION)
        self.assertIn("'adiba-personal-kanban-20261206'", MIGRATION)
        self.assertIn("ON CONFLICT (tenant_id, card_key) "
                      "DO NOTHING", MIGRATION)

    def test_0081_watcher_grant_narrow(self):
        # Checker FAIL fix: watcher peer role adiba শুধু SELECT +
        # দরজা EXECUTE; direct write grant নয়।
        mig81 = (ROOT / "migrations"
                 / "0081_adiba_kanban_watcher_grant.sql").read_text(
                     encoding="utf-8")
        self.assertIn("GRANT SELECT ON adiba_personal_tasks TO adiba",
                      mig81)
        self.assertIn("GRANT EXECUTE ON FUNCTION "
                      "record_adiba_kanban_watcher(", mig81)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON "
                      "adiba_personal_tasks FROM adiba", mig81)
        for banned in ("GRANT INSERT", "GRANT UPDATE",
                       "GRANT DELETE", "GRANT ALL"):
            self.assertNotIn(banned, mig81)
        runner = (ROOT / "migrations"
                  / "apply_migrations.py").read_text(encoding="utf-8")
        self.assertIn('("0081", "adiba_kanban_watcher_grant"', runner)
        self.assertLess(runner.index('("0080"'),
                        runner.index('("0081"'))

    def test_routes_registered(self):
        src = (ROOT / "api" / "app.py").read_text(encoding="utf-8")
        for route in ("/api/v1/adiba-kanban",
                      "/api/v1/adiba-kanban/create",
                      "/api/v1/adiba-kanban/advance",
                      "/api/v1/adiba-kanban/watcher-result",
                      "/api/v1/adiba-kanban/problems"):
            self.assertIn(route, src)
        # owner session gate দুই handler-এই
        self.assertIn("fetch_adiba_kanban_problems(principal)", src)


if __name__ == "__main__":
    unittest.main()
