"""0079 lightweight progress endpoint regression + pen-test (unit).

আসল DB আচরণ (RLS/trigger) checker VPS test DB-তে যাচাই করবে;
এখানে app-layer error mapping + migration guard static প্রমাণ।
"""

import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_progress", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)

PRINCIPAL = {"kind": "agent", "tenant": "hermes", "agent": "hermes",
             "actor": "hermes", "scopes": frozenset({"write:own"})}


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=None):
        self.conn.calls.append((sql, params))
        if "update_task_progress" in sql and self.conn.error:
            raise Exception(self.conn.error)

    def fetchone(self):
        return ({"task_key": "t-1", "progress_pct": 40,
                 "changed": True},)

    def close(self):
        pass


class FakeConn:
    def __init__(self, error=None):
        self.error = error
        self.calls = []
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


class TestSubmitTaskProgress(unittest.TestCase):
    def run_with(self, error=None):
        conn = FakeConn(error)
        orig = app.db_connect
        app.db_connect = lambda: conn
        try:
            return app.submit_task_progress(
                "t-1", 40, "half done", PRINCIPAL), conn
        finally:
            app.db_connect = orig

    def test_ok_sets_tenant_context_and_commits(self):
        (status, payload), conn = self.run_with()
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertTrue(conn.committed)
        sqls = [c[0] for c in conn.calls]
        self.assertTrue(any("set_config" in s for s in sqls))
        self.assertTrue(any("update_task_progress" in s for s in sqls))
        # সরাসরি tasks UPDATE app layer-এ নেই — শুধু সরু দরজা
        self.assertFalse(any("UPDATE tasks" in s for s in sqls))

    def test_cross_tenant_is_404_not_leak(self):
        (status, _), conn = self.run_with("task_not_found")
        self.assertEqual(status, 404)
        self.assertTrue(conn.rolled_back)

    def test_owner_view_and_tenant_denied_403(self):
        for err in ("owner_view_read_only", "tenant_required",
                    "actor_required"):
            (status, _), _ = self.run_with(err)
            self.assertEqual(status, 403, err)

    def test_wrong_status_409(self):
        (status, _), _ = self.run_with("invalid_transition: পাওয়া")
        self.assertEqual(status, 409)

    def test_invalid_progress_400(self):
        (status, _), _ = self.run_with("invalid_progress")
        self.assertEqual(status, 400)

    def test_db_down_503(self):
        orig = app.db_connect
        app.db_connect = lambda: None
        try:
            status, _ = app.submit_task_progress(
                "t-1", 40, None, PRINCIPAL)
        finally:
            app.db_connect = orig
        self.assertEqual(status, 503)


class TestMigration0079Guards(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = (ROOT / "migrations"
                   / "0079_task_progress_endpoint.sql").read_text(
                       encoding="utf-8")
        cls.down = (ROOT / "migrations"
                    / "0079_task_progress_endpoint_down.sql").read_text(
                        encoding="utf-8")
        cls.app_src = (ROOT / "api" / "app.py").read_text(
            encoding="utf-8")
        cls.runner = (ROOT / "migrations"
                      / "apply_migrations.py").read_text(
                          encoding="utf-8")

    def test_door_is_security_definer_narrow(self):
        self.assertIn("SECURITY DEFINER SET search_path = public",
                      self.sql)
        self.assertIn("REVOKE ALL ON FUNCTION update_task_progress",
                      self.sql)
        self.assertIn("GRANT EXECUTE ON FUNCTION", self.sql)
        # adiba_api-কে tasks write grant দেওয়া হয়নি
        self.assertNotIn("GRANT UPDATE", self.sql)
        self.assertNotIn("GRANT INSERT", self.sql)

    def test_tenant_wall_and_owner_view(self):
        self.assertIn("app_tenant_member(v_tenant)", self.sql)
        self.assertIn("tenant_id = v_tenant AND task_key", self.sql)
        self.assertIn("owner_view_read_only", self.sql)
        self.assertIn("task_not_found", self.sql)

    def test_status_and_pct_guards(self):
        self.assertIn("NOT IN ('চলছে', 'verification')", self.sql)
        self.assertIn("p_progress_pct > 99", self.sql)
        self.assertIn("GREATEST(t.progress_pct, p_progress_pct)",
                      self.sql)

    def test_clock_not_hand_set(self):
        # progress_changed_at শুধু 0045 trigger বসায়
        self.assertNotIn("SET progress_changed_at", self.sql)
        self.assertNotIn("progress_changed_at =", self.sql)

    def test_note_recorded_with_actor(self):
        self.assertIn("'report'", self.sql)
        self.assertIn("chain_events", self.sql)
        self.assertIn("audit_log", self.sql)

    def test_route_write_own_and_validation(self):
        self.assertIn("/api/v1/tasks/", self.app_src)
        self.assertIn("submit_task_progress(", self.app_src)
        route = self.app_src.split("progress_match = ")[1][:2000]
        self.assertIn('self._require_scope("write:own")', route)
        self.assertIn("0 <= progress_pct <= 99", route)
        self.assertIn("isinstance(progress_pct, bool)", route)
        self.assertIn("SECRET_RE.search(note)", route)

    def test_runner_and_down(self):
        self.assertIn('("0079", "task_progress_endpoint"', self.runner)
        self.assertLess(self.runner.index('"0078"'),
                        self.runner.index('"0079"'))
        self.assertIn("DROP FUNCTION IF EXISTS update_task_progress",
                      self.down)


if __name__ == "__main__":
    unittest.main()
