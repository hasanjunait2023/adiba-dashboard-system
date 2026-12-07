"""Live Task Flow API unit test (Alex 2026-12-06; checker C1/C6).

Fake DB cursor: RLS context set, limit clamp, retention SQL,
actor->team registry mapping (unknown -> None, never assignee_team).
Live DB proof happens on new_vps after deploy.
"""
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_taskflow", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = []
        self.rows = []

    def execute(self, sql, params=None):
        self.conn.calls.append((sql, params))
        if "FROM teams LIMIT" in sql:
            self.rows = [("frontend", "Frontend Team"),
                         ("project-delivery", "Project Delivery Office")]
        elif "FROM team_aliases" in sql:
            self.rows = [("frontend team", "frontend")]
        elif "FROM agents" in sql:
            self.rows = [("Frontend Development Lead", "frontend"),
                         ("Jamal", "project-delivery")]
        elif "completed_at >=" in sql:
            self.description = [(c,) for c in (
                "task_key", "title", "status", "assignee_team",
                "assignee_agent", "canonical_team", "progress_pct",
                "evidence_link", "created_at", "started_at",
                "completed_at", "updated_at", "total_count")]
            self.rows = [("done-1", "Finished", "সম্পন্ন",
                          "Backend Team", "Backend Lead",
                          "Backend Team", 100, "https://x/proof",
                          "2026-12-06T07:00:00+06:00",
                          "2026-12-06T07:05:00+06:00",
                          "2026-12-06T10:00:00+06:00",
                          "2026-12-06T10:00:00+06:00", 1)]
        elif "FROM tasks t" in sql:
            self.description = [(c,) for c in (
                "id", "tenant_id", "task_key", "title", "status",
                "assignee_team", "assignee_agent", "team_id",
                "canonical_team", "device", "gate", "priority",
                "progress_pct", "evidence_link", "created_at",
                "started_at", "completed_at", "blocked_at",
                "updated_at", "waiting_on")]
            self.rows = [(7, "adiba", "demo", "Demo", "চলছে",
                          "Frontend Team", "Lead", "frontend",
                          "Frontend Team", "new_vps", "none", "high",
                          40, "", "2026-12-06T08:00:00+06:00",
                          "2026-12-06T08:00:00+06:00", None, None,
                          "2026-12-06T08:30:00+06:00", "")]
        elif "FROM chain_events" in sql:
            self.description = [(c,) for c in (
                "task_id", "event_key", "from_actor", "to_actor",
                "event_type", "note", "occurred_at")]
            self.rows = [
                (7, "e1", "Adiba", "Jamal", "dispatch", "",
                 "2026-12-06T08:01:00+06:00"),
                (7, "e2", "Jamal", "Mystery Person", "handoff", "",
                 "2026-12-06T08:05:00+06:00")]
        else:
            self.rows = []

    def fetchall(self):
        return self.rows

    def close(self):
        pass


class FakeConn:
    def __init__(self):
        self.calls = []

    def cursor(self):
        return FakeCursor(self)


class TaskFlowApiTest(unittest.TestCase):
    def setUp(self):
        self.conn = FakeConn()
        self.orig_connect = app.db_connect
        self.orig_close = app._close_db
        app.db_connect = lambda direct=False: self.conn
        app._close_db = lambda conn: None

    def tearDown(self):
        app.db_connect = self.orig_connect
        app._close_db = self.orig_close

    def test_payload_mapping_and_rls(self):
        payload = app.fetch_task_flow(limit=999)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["limit"], 60)  # C6 max clamp
        self.assertEqual(payload["count"], 1)
        task = payload["tasks"][0]
        self.assertNotIn("id", task)
        ev = task["events"]
        self.assertEqual(ev[0]["from_team"], "CEO / Pilot")  # C3
        self.assertEqual(ev[0]["to_team"], "Project Delivery Office")
        self.assertIsNone(ev[1]["to_team"])  # C1 unknown, not faked
        sqls = [c[0] for c in self.conn.calls]
        self.assertTrue(any("set_config('app.tenant_id'" in s
                            for s in sqls), "RLS tenant context")
        task_sql = [s for s in sqls if "FROM tasks t" in s][0]
        # Alex correction: canvas = not-done only, no 24h done cards
        self.assertIn("t.status <> 'সম্পন্ন'", task_sql)
        self.assertNotIn("24 hours", task_sql)
        self.assertIn("ORDER BY t.updated_at DESC", task_sql)
        done_sql = [s for s in sqls if "completed_at >=" in s][0]
        self.assertIn("Asia/Dhaka", done_sql)  # today, Dhaka day
        self.assertIn("t.status = 'সম্পন্ন'", done_sql)
        self.assertEqual(payload["completed_today_count"], 1)
        self.assertEqual(
            payload["completed_today"][0]["task_key"], "done-1")
        ev_sql = [s for s in sqls if "FROM chain_events c" in s][0]
        # Live bug 2026-12-06: ids arrive as str; uuid=text fails.
        self.assertIn("ANY(%s::uuid[])", ev_sql)

    def test_limit_default_and_floor(self):
        self.assertEqual(app.fetch_task_flow(limit="x")["limit"], 30)
        self.assertEqual(app.fetch_task_flow(limit=0)["limit"], 1)


if __name__ == "__main__":
    unittest.main()
