"""Perf Phase 2 (Backend B): /api/v2/tasks slice + SSE delta test।

DB ছাড়াই চলে — fake connection দিয়ে change_log থাকা/না-থাকা দুই
পথই যাচাই। আসল DB প্রমাণ integration পথে।
চালানো: python3 tests/test_api_v2_slice.py (অথবা PYTHONPATH=api python3 -m unittest discover -s tests -p test_api_v2_slice.py -v
"""

import datetime
import hashlib
import http.client
import importlib.util
import json
import os
import queue
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

APP_PATH = Path(__file__).resolve().parent.parent / "api" / "app.py"
# O10: self-contained (app.py imports brain etc. from api/)
import sys  # noqa: E402
sys.path.insert(0, str(APP_PATH.parent))
spec = importlib.util.spec_from_file_location("backend_app_v2", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)

UTC = datetime.timezone.utc
TASK_COLS = ["id", "tenant_id", "task_key", "title", "status",
             "assignee_team", "assignee_agent", "team_id", "device",
             "gate", "priority", "progress_pct", "list_key",
             "space_key", "created_at", "updated_at", "completed_at",
             "blocked_at"]


def task_row(n, tenant="adiba"):
    stamp = datetime.datetime(2026, 12, 7, 10, 0, tzinfo=UTC) \
        - datetime.timedelta(minutes=n)
    values = {
        "id": f"00000000-0000-4000-8000-{n:012d}",
        "tenant_id": tenant, "task_key": f"task-{n}",
        "title": f"Task {n}", "status": "চলছে",
        "assignee_team": "backend", "assignee_agent": "worker",
        "team_id": "backend", "device": "VM", "gate": "none",
        "priority": "normal", "progress_pct": 10,
        "list_key": "backend-main", "space_key": "backend",
        "created_at": stamp, "updated_at": stamp,
        "completed_at": None, "blocked_at": None,
    }
    return tuple(values[col] for col in TASK_COLS)


class _FakeCursor:
    def __init__(self, conn):
        self.conn = conn
        self.description = [("x",)]
        self._rows = []

    def execute(self, sql, params=None):
        self.conn.executed.append((sql, params))
        self._rows = []
        self.description = [("x",)]
        if "to_regclass" in sql:
            if self.conn.change_log_error:
                raise Exception("relation does not exist")
            self._rows = [("change_log",) if self.conn.has_change_log
                          else (None,)]
        elif "max(seq)" in sql:
            self._rows = [(self.conn.max_seq,)]
        elif "to_jsonb" in sql:
            self._rows = list(self.conn.replay_rows)
        elif "FROM tasks" in sql:
            self.description = [(col,) for col in TASK_COLS]
            limit = params[-1]
            self._rows = list(self.conn.task_rows[:limit])

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)

    def close(self):
        pass


class _FakeConn:
    def __init__(self, has_change_log=False, max_seq=None,
                 task_rows=(), replay_rows=(),
                 change_log_error=False):
        self.has_change_log = has_change_log
        self.max_seq = max_seq
        self.task_rows = list(task_rows)
        self.replay_rows = list(replay_rows)
        self.change_log_error = change_log_error
        self.executed = []

    def cursor(self):
        return _FakeCursor(self)

    def rollback(self):
        pass

    def close(self):
        pass

    def sqls(self, needle):
        return [(sql, params) for sql, params in self.executed
                if needle in sql]


class _FakeDbMixin:
    def _install_db(self, conn):
        self._orig_db_connect = app.db_connect
        app.db_connect = lambda direct=False: conn
        self.addCleanup(setattr, app, "db_connect",
                        self._orig_db_connect)
        return conn


class TestCursor(unittest.TestCase):
    def test_roundtrip(self):
        stamp = datetime.datetime(2026, 12, 7, 9, 30, tzinfo=UTC)
        task_id = "00000000-0000-4000-8000-000000000001"
        raw = app._v2_cursor_encode(stamp, task_id)
        self.assertNotIn("=", raw)
        decoded_stamp, decoded_id = app._v2_cursor_decode(raw)
        self.assertEqual(decoded_stamp, stamp)
        self.assertEqual(decoded_id, task_id)

    def test_invalid_cursor_rejected(self):
        for raw in ("", "!!!not-base64!!!", "aGVsbG8",
                    app._v2_cursor_encode(
                        datetime.datetime.now(UTC), "not-a-uuid")):
            with self.assertRaises(ValueError, msg=raw):
                app._v2_cursor_decode(raw)


class TestFetchTasksV2(_FakeDbMixin, unittest.TestCase):
    def test_no_change_log_graceful_no_etag(self):
        conn = self._install_db(_FakeConn(
            has_change_log=False,
            task_rows=[task_row(1), task_row(2), task_row(3)]))
        payload, headers = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=2)
        self.assertEqual(headers, {})  # ETag ছাড়াই চলবে, 503 নয়
        self.assertIsNone(payload["snapshot_seq"])
        self.assertEqual([i["task_key"] for i in payload["items"]],
                         ["task-1", "task-2"])
        self.assertIsNotNone(payload["next_cursor"])
        sql, params = conn.sqls("FROM tasks")[0]
        self.assertIn("t.tenant_id = %s", sql)  # tenant scope
        self.assertIn("adiba", params)
        self.assertIn("ORDER BY t.updated_at DESC, t.id DESC", sql)

    def test_change_log_etag_and_snapshot_seq(self):
        self._install_db(_FakeConn(
            has_change_log=True, max_seq=42,
            task_rows=[task_row(1)]))
        payload, headers = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=20)
        self.assertEqual(payload["snapshot_seq"], 42)
        self.assertEqual(headers["X-Snapshot-Seq"], "42")
        self.assertIn("42", headers["ETag"])
        self.assertIsNone(payload["next_cursor"])

    def test_change_log_error_still_serves(self):
        conn = self._install_db(_FakeConn(
            change_log_error=True, task_rows=[task_row(1)]))
        payload, headers = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=20)
        self.assertEqual(headers, {})
        self.assertEqual(len(payload["items"]), 1)
        # Savepoint rollback হয়েছে — transaction বিষাক্ত নয়।
        self.assertTrue(conn.sqls("ROLLBACK TO SAVEPOINT"))

    def test_keyset_cursor_in_sql_and_etag_page_specific(self):
        conn = self._install_db(_FakeConn(
            has_change_log=True, max_seq=7,
            task_rows=[task_row(5)]))
        cursor = app._v2_cursor_encode(
            datetime.datetime(2026, 12, 7, 10, 0, tzinfo=UTC),
            "00000000-0000-4000-8000-000000000009")
        _, headers_a = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=20)
        payload, headers_b = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=20, cursor=cursor)
        sql, params = conn.sqls("FROM tasks")[-1]
        self.assertIn("(t.updated_at, t.id) < (%s, %s::uuid)", sql)
        self.assertIn("00000000-0000-4000-8000-000000000009", params)
        self.assertNotEqual(headers_a["ETag"], headers_b["ETag"])
        self.assertEqual(payload["items"][0]["task_key"], "task-5")

    def test_limit_cap(self):
        conn = self._install_db(_FakeConn(
            task_rows=[task_row(n) for n in range(1, 200)]))
        payload, _ = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=9999)
        self.assertEqual(payload["limit"], app.MAX_LIMIT)
        self.assertEqual(len(payload["items"]), app.MAX_LIMIT)
        _, params = conn.sqls("FROM tasks")[0]
        self.assertEqual(params[-1], app.MAX_LIMIT + 1)

    def test_owner_all_view_no_tenant_filter(self):
        conn = self._install_db(_FakeConn(
            has_change_log=True, max_seq=3,
            task_rows=[task_row(1, tenant="brother")]))
        payload, _ = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "all", limit=20)
        sql, params = conn.sqls("FROM tasks")[0]
        self.assertNotIn("t.tenant_id = %s", sql)
        self.assertEqual(payload["tenant_view"], "all")

    def test_db_unavailable_none(self):
        self._install_db(None)
        app.db_connect = lambda direct=False: None
        payload, headers = app.fetch_tasks_v2(
            app.OWNER_PRINCIPAL, "adiba", limit=20)
        self.assertIsNone(payload)
        self.assertEqual(headers, {})


class TestSseReplay(_FakeDbMixin, unittest.TestCase):
    def test_no_change_log_old_behaviour(self):
        self._install_db(_FakeConn(has_change_log=False))
        items, max_seq, resync = app._sse_replay(
            app.OWNER_PRINCIPAL, "adiba", 4)
        self.assertEqual((items, max_seq, resync), ([], None, False))

    def test_replay_tenant_filtered_legacy_payload(self):
        conn = self._install_db(_FakeConn(
            has_change_log=True, max_seq=6,
            replay_rows=[
                (5, {"tenant_id": "adiba", "entity": "tasks",
                     "op": "UPDATE", "entity_key": "task-1",
                     "secret_col": "must-not-leak"}),
                (6, json.dumps(
                    {"tenant_id": "adiba", "entity": "receipts",
                     "op": "INSERT", "task_key": "task-2"})),
            ]))
        items, max_seq, resync = app._sse_replay(
            app.OWNER_PRINCIPAL, "adiba", 4)
        self.assertFalse(resync)
        self.assertEqual(max_seq, 6)
        self.assertEqual(items, [(5, "adiba:tasks:UPDATE:task-1"),
                                 (6, "adiba:receipts:INSERT:task-2")])
        sql, params = conn.sqls("to_jsonb")[0]
        self.assertIn("tenant_id = %s", sql)
        self.assertIn("adiba", params)
        self.assertEqual(params[-1], app._SSE_REPLAY_CAP + 1)

    def test_gap_over_cap_resync(self):
        rows = [(n, {"tenant_id": "adiba"}) for n in range(1, 502)]
        self._install_db(_FakeConn(has_change_log=True, max_seq=900,
                                   replay_rows=rows))
        items, max_seq, resync = app._sse_replay(
            app.OWNER_PRINCIPAL, "adiba", 0)
        self.assertEqual(items, [])
        self.assertTrue(resync)
        self.assertEqual(max_seq, 900)

    def test_last_id_ahead_of_max_resync(self):
        self._install_db(_FakeConn(has_change_log=True, max_seq=10))
        _, _, resync = app._sse_replay(app.OWNER_PRINCIPAL,
                                       "adiba", 999)
        self.assertTrue(resync)

    def test_no_last_id_returns_max_only(self):
        self._install_db(_FakeConn(has_change_log=True, max_seq=10))
        items, max_seq, resync = app._sse_replay(
            app.OWNER_PRINCIPAL, "adiba", None)
        self.assertEqual((items, max_seq, resync), ([], 10, False))


class TestSseBroadcastSeq(unittest.TestCase):
    def setUp(self):
        self._orig_clients = list(app._SSE_CLIENTS)
        self._orig_lookup = app._change_log_current_seq
        app._change_log_current_seq = lambda tenant: None
        self.q = queue.Queue(maxsize=100)
        self.other_q = queue.Queue(maxsize=100)
        with app._SSE_LOCK:
            app._SSE_CLIENTS[:] = [
                {"tenant": "adiba", "q": self.q},
                {"tenant": "brother", "q": self.other_q},
            ]
        self.addCleanup(self._restore)

    def _restore(self):
        with app._SSE_LOCK:
            app._SSE_CLIENTS[:] = self._orig_clients
        app._change_log_current_seq = self._orig_lookup

    def test_legacy_payload_no_seq(self):
        app._sse_broadcast("adiba:tasks:UPDATE:test-key", "adiba")
        self.assertEqual(self.q.get_nowait(),
                         (None, "adiba:tasks:UPDATE:test-key"))
        self.assertTrue(self.other_q.empty())  # tenant isolation

    def test_seq_in_notify_payload_stripped(self):
        app._sse_broadcast("adiba:tasks:UPDATE:test-key:77", "adiba")
        self.assertEqual(self.q.get_nowait(),
                         (77, "adiba:tasks:UPDATE:test-key"))

    def test_explicit_seq_and_lookup_seq(self):
        app._sse_broadcast("adiba:tasks:UPDATE:k", "adiba", seq=9)
        self.assertEqual(self.q.get_nowait()[0], 9)
        app._change_log_current_seq = lambda tenant: 12
        app._sse_broadcast("adiba:tasks:UPDATE:k2", "adiba")
        self.assertEqual(self.q.get_nowait()[0], 12)

    def test_parse_seq_rejects_non_numeric_tail(self):
        self.assertEqual(
            app._sse_parse_seq("adiba:tasks:UPDATE:key:with-colon"),
            (None, "adiba:tasks:UPDATE:key:with-colon"))


class TestHttpV2AndSse(_FakeDbMixin, unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._orig_token_hash_file = app.TOKEN_HASH_FILE
        fd, cls._token_hash_file = tempfile.mkstemp(
            prefix="adiba-test-token-hash-v2-")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(hashlib.sha256(
                b"unit-test-dummy-token").hexdigest())
        app.TOKEN_HASH_FILE = cls._token_hash_file
        app._token_cache.update(mtime=None, hash=None)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0),
                                         app.Handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(
            target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        app.TOKEN_HASH_FILE = cls._orig_token_hash_file
        app._token_cache.update(mtime=None, hash=None)
        os.unlink(cls._token_hash_file)

    def _authed(self):
        session = app.make_session()
        self.assertIsNotNone(session)
        return {"Cookie": f"{app.SESSION_COOKIE}={session}"}

    def _get(self, path, headers=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                body = resp.read()
                return resp.status, resp.headers, \
                    json.loads(body) if body else None
        except urllib.error.HTTPError as exc:
            body = exc.read()
            return exc.code, exc.headers, \
                json.loads(body) if body else None

    def test_v2_tasks_unauth_401(self):
        status, _, body = self._get("/api/v2/tasks")
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_v2_tasks_etag_304_and_bad_cursor(self):
        self._install_db(_FakeConn(
            has_change_log=True, max_seq=42,
            task_rows=[task_row(1), task_row(2)]))
        status, headers, body = self._get(
            "/api/v2/tasks?limit=1", self._authed())
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("X-Snapshot-Seq"), "42")
        etag = headers.get("ETag")
        self.assertIn("42", etag)
        self.assertEqual(len(body["items"]), 1)
        self.assertIsNotNone(body["next_cursor"])
        # একই ETag ফেরত দিলে 304, body নেই।
        status, headers, body = self._get(
            "/api/v2/tasks?limit=1",
            {**self._authed(), "If-None-Match": etag})
        self.assertEqual(status, 304)
        self.assertIsNone(body)
        self.assertEqual(headers.get("ETag"), etag)
        status, _, body = self._get(
            "/api/v2/tasks?cursor=garbage!!", self._authed())
        self.assertEqual(status, 400)

    def test_v2_tasks_no_change_log_200_no_etag(self):
        self._install_db(_FakeConn(has_change_log=False,
                                   task_rows=[task_row(1)]))
        status, headers, body = self._get("/api/v2/tasks",
                                          self._authed())
        self.assertEqual(status, 200)
        self.assertIsNone(headers.get("ETag"))
        self.assertIsNone(headers.get("X-Snapshot-Seq"))
        self.assertEqual(body["items"][0]["task_key"], "task-1")

    def test_sse_replay_and_live_id_line(self):
        self._install_db(_FakeConn(
            has_change_log=True, max_seq=6,
            replay_rows=[(5, {"tenant_id": "adiba",
                              "entity": "tasks", "op": "UPDATE",
                              "entity_key": "task-1"})]))
        conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                          timeout=5)
        conn.request("GET", "/api/v1/board/events",
                     headers={**self._authed(),
                              "Last-Event-ID": "4"})
        resp = conn.getresponse()
        self.assertEqual(resp.status, 200)
        chunk = ""
        for _ in range(30):
            chunk += resp.read1(500).decode("utf-8", "replace")
            if "id: 5" in chunk:
                break
        self.assertIn("id: 5", chunk)
        self.assertIn("adiba:tasks:UPDATE:task-1", chunk)
        app._sse_broadcast("adiba:tasks:UPDATE:live-key:8", "adiba")
        for _ in range(30):
            chunk += resp.read1(500).decode("utf-8", "replace")
            if "id: 8" in chunk:
                break
        self.assertIn("id: 8", chunk)
        self.assertIn("adiba:tasks:UPDATE:live-key", chunk)
        conn.close()

    def test_sse_no_change_log_no_id_line(self):
        self._install_db(_FakeConn(has_change_log=False))
        orig_lookup = app._change_log_current_seq
        app._change_log_current_seq = lambda tenant: None
        self.addCleanup(setattr, app, "_change_log_current_seq",
                        orig_lookup)
        conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                          timeout=5)
        conn.request("GET", "/api/v1/board/events",
                     headers={**self._authed(),
                              "Last-Event-ID": "4"})
        resp = conn.getresponse()
        self.assertEqual(resp.status, 200)
        chunk = resp.read1(500).decode("utf-8", "replace")
        self.assertIn("retry:", chunk)
        app._sse_broadcast("adiba:tasks:UPDATE:plain-key", "adiba")
        for _ in range(30):
            chunk += resp.read1(500).decode("utf-8", "replace")
            if "plain-key" in chunk:
                break
        self.assertIn("adiba:tasks:UPDATE:plain-key", chunk)
        self.assertNotIn("id:", chunk)  # পুরনো আচরণ হুবহু
        conn.close()


if __name__ == "__main__":
    unittest.main()
