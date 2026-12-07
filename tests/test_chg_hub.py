"""Perf chg hub test: delta shape, /api/v2/changes fetch, rollup
writer SQL, 0112 migration registry। DB ছাড়াই চলে।
PYTHONPATH=api python3 -m unittest discover -s tests -p test_chg_hub.py
"""
import importlib.util
import os
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
import sys  # noqa: E402  (O13: self-contained, app.py imports brain)
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_chg", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class _Cur:
    def __init__(self, conn):
        self.conn = conn
        self.description = [("x",)]
        self._rows = []

    def execute(self, sql, params=None):
        self.conn.executed.append((sql, params))
        self._rows = []
        if "to_regclass" in sql:
            self._rows = [("change_log",)]
        elif "max(seq)" in sql:
            self._rows = [(self.conn.max_seq,)]
        elif "FROM change_log" in sql:
            cols = ["seq", "tenant_id", "entity", "op",
                    "entity_key", "row_json"]
            self.description = [(c,) for c in cols]
            self._rows = [r for r in self.conn.rows
                          if r[0] > params[0]
                          and (len(params) < 3 or r[1] == params[1])]
        elif "FROM tenants" in sql:
            self._rows = [("adiba",), ("sara",)]
        elif "sum(task_count)" in sql:
            self._rows = [(3,)]
        elif "count(*) FROM tasks" in sql:
            self._rows = [(3,)]

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return self._rows

    def close(self):
        pass


class _Conn:
    def __init__(self, max_seq=5, rows=()):
        self.max_seq = max_seq
        self.rows = list(rows)
        self.executed = []
        self.commits = 0

    def cursor(self):
        return _Cur(self)

    def commit(self):
        self.commits += 1

    def rollback(self):
        pass

    def close(self):
        pass


PRINCIPAL = {"kind": "agent", "tenant": "adiba", "actor": "t",
             "agent": "t", "scopes": {"read:own"}}


class ChgHubTest(unittest.TestCase):
    def setUp(self):
        self._db = app.db_connect
        self._close = app._close_db
        app._close_db = lambda conn: None

    def tearDown(self):
        app.db_connect = self._db
        app._close_db = self._close

    def test_delta_shape(self):
        d = app._chg_delta({"seq": 7, "tenant_id": "adiba",
                            "entity": "tasks", "op": "UPDATE",
                            "entity_key": "k1",
                            "row_json": '{"status":"চলছে"}'})
        self.assertEqual(d["type"], "chg")
        self.assertEqual(d["row"]["status"], "চলছে")
        self.assertEqual(d["key"], "k1")

    def test_fetch_changes_tenant_filtered(self):
        rows = [(3, "adiba", "tasks", "UPDATE", "k1", {"a": 1}),
                (4, "sara", "tasks", "UPDATE", "k2", {"a": 2}),
                (5, "adiba", "tasks", "DELETE", "k3", {"a": 3})]
        app.db_connect = lambda direct=False: _Conn(5, rows)
        payload, headers = app.fetch_changes_v2(
            PRINCIPAL, "adiba", after=2, limit=50)
        self.assertEqual([i["seq"] for i in payload["items"]],
                         [3, 5])
        self.assertFalse(payload["resync"])
        self.assertEqual(headers["X-Snapshot-Seq"], "5")

    def test_fetch_changes_gap_resync(self):
        app.db_connect = lambda direct=False: _Conn(5000, [])
        payload, _ = app.fetch_changes_v2(
            PRINCIPAL, "adiba", after=0, limit=50)
        self.assertTrue(payload["resync"])
        self.assertEqual(payload["items"], [])

    def test_gateway_publish_no_env_noop(self):
        os.environ.pop("GATEWAY_PUBLISH_URL", None)
        os.environ.pop("GATEWAY_PUBLISH_KEY", None)
        app._gateway_publish({"tenant": "adiba"})  # raise নয়

    def test_rollup_writer(self):
        spec2 = importlib.util.spec_from_file_location(
            "rollup_writer", ROOT / "worker" / "rollup_writer.py")
        rw = importlib.util.module_from_spec(spec2)
        # psycopg2 না থাকলেও module load: import guard নয় বলে
        # শুধু file/SQL আকার যাচাই করি environment-এ না থাকলে।
        try:
            spec2.loader.exec_module(rw)
        except ImportError:
            self.skipTest("psycopg2 নেই এই environment-এ")
        conn = _Conn()
        totals = rw.refresh(conn)
        self.assertEqual(totals, {"adiba": 3, "sara": 3})
        sql = " ".join(q for q, _ in conn.executed)
        self.assertIn("DELETE FROM task_counts_daily", sql)
        self.assertIn("INSERT INTO task_counts_daily", sql)

    def test_migration_0112_registered(self):
        up = (ROOT / "migrations"
              / "0112_last_status_at_trigger.sql").read_text()
        self.assertIn("trg_tasks_last_status_at", up)
        self.assertIn("DISABLE TRIGGER trg_change_log_capture", up)
        registry = (ROOT / "migrations"
                    / "apply_migrations.py").read_text()
        self.assertIn('"0112", "last_status_at_trigger"', registry)


if __name__ == "__main__":
    unittest.main()
