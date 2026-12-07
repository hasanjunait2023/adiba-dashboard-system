"""Agent presence heartbeat + read receipt regression (0026,
board sara-bridge-chat-presence-backend-20261205)।

Static migration check + API routing/scope mock DB দিয়ে। আসল DB
আচরণের প্রমাণ chat_presence_pentest.py-তে (new VPS, temp
tenant/token, cleanupসহ)।
"""

import hashlib
import importlib.util
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP_PATH = ROOT / "api" / "app.py"
spec = importlib.util.spec_from_file_location(
    "backend_app_presence", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0026(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0026_agent_presence.sql")
        cls.down = read("migrations/0026_agent_presence_down.sql")
        cls.app = read("api/app.py")

    def test_presence_table_and_rls(self):
        self.assertIn("CREATE TABLE IF NOT EXISTS agent_presence",
                      self.sql)
        self.assertIn("CHECK (status IN ('online','busy','away'))",
                      self.sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", self.sql)
        self.assertIn("tenant_select_own ON agent_presence", self.sql)
        # sharing-grant policy ইচ্ছে করে নেই
        self.assertNotIn("tenant_select_grant", self.sql)
        self.assertIn("GRANT SELECT ON agent_presence TO adiba_api",
                      self.sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON agent_presence",
                      self.sql)

    def test_heartbeat_door_guards(self):
        self.assertIn(
            "CREATE OR REPLACE FUNCTION submit_presence_heartbeat",
            self.sql)
        self.assertIn("presence_forbidden", self.sql)
        self.assertIn("chat_read_only", self.sql)
        self.assertIn("agent_mismatch", self.sql)
        self.assertIn("invalid_status", self.sql)
        self.assertIn("PRESENCE_CHANGED", self.sql)
        self.assertIn("agent_presence:UPDATE:", self.sql)
        self.assertIn("pending_count", self.sql)
        self.assertIn(
            "REVOKE ALL ON FUNCTION submit_presence_heartbeat(TEXT) "
            "FROM PUBLIC", self.sql)

    def test_receipt_door_guards(self):
        self.assertIn("ADD COLUMN IF NOT EXISTS agent_delivered_at",
                      self.sql)
        self.assertIn("ADD COLUMN IF NOT EXISTS agent_read_at",
                      self.sql)
        self.assertIn(
            "CREATE OR REPLACE FUNCTION mark_agent_chat_read",
            self.sql)
        self.assertIn("t.agent_key IS DISTINCT FROM v_actor",
                      self.sql)
        self.assertIn("CHAT_AGENT_READ", self.sql)
        # প্রথম receipt-ই থাকে, replied অবস্থা বদলায় না
        self.assertIn("coalesce(agent_read_at, v_now)", self.sql)
        self.assertIn("status IN ('sent','delivered')", self.sql)

    def test_runner_and_down(self):
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0026", "agent_presence"', runner)
        self.assertLess(runner.index('"0025"'),
                        runner.index('"0026"'))
        self.assertIn(
            "DROP FUNCTION IF EXISTS submit_presence_heartbeat",
            self.down)
        self.assertIn("DROP TABLE IF EXISTS agent_presence",
                      self.down)
        self.assertIn("DELETE FROM schema_migrations "
                      "WHERE version = '0026'", self.down)

    def test_api_endpoints_and_fields(self):
        for token in ('"/api/v1/chat/presence"',
                      '"/api/v1/chat/receipt"',
                      "submit_presence_heartbeat(%s)",
                      "mark_agent_chat_read(%s)",
                      "agent_is_online",
                      "agent_last_heartbeat_at",
                      "agent_delivered_at",
                      "agent_read_at",
                      "PRESENCE_STATUSES"):
            self.assertIn(token, self.app)


class FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=None):
        self.conn.calls.append((sql, params))

    def fetchone(self):
        return ({"ok": True},)

    def close(self):
        pass


class FakeConn:
    def __init__(self):
        self.calls = []

    def cursor(self):
        return FakeCursor(self)

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass


SARA = {"kind": "agent", "tenant": "sara", "agent": "sara",
        "actor": "sara",
        "scopes": frozenset({"read:own", "write:own"})}


class TestPresenceDoorRouting(unittest.TestCase):
    def setUp(self):
        self.conn = FakeConn()
        self._orig = app.db_connect
        app.db_connect = lambda direct=False: self.conn

    def tearDown(self):
        app.db_connect = self._orig

    def _guc(self):
        for sql, params in self.conn.calls:
            if "set_config('app.tenant_id'" in sql:
                return params
        return None

    def test_presence_own_tenant_actor(self):
        status, _ = app.submit_chat_presence("busy", SARA)
        self.assertEqual(status, 200)
        self.assertEqual(self._guc(), ("sara", "off", "sara"))
        door = [c for c in self.conn.calls
                if "submit_presence_heartbeat" in c[0]]
        self.assertEqual(door[0][1], ("busy",))

    def test_receipt_own_tenant_actor(self):
        status, _ = app.submit_chat_receipt("sara-main", SARA)
        self.assertEqual(status, 200)
        self.assertEqual(self._guc(), ("sara", "off", "sara"))

    def test_error_mapping(self):
        cases = [("presence_forbidden", 403),
                 ("agent_mismatch", 403),
                 ("chat_read_only", 403),
                 ("invalid_status", 400),
                 ("thread_not_found: x", 404), ("boom", 503)]
        for msg, want in cases:
            status, _ = app._chat_error(Exception(msg), "test")
            self.assertEqual(status, want, msg)


class TestPresenceHttpGates(unittest.TestCase):
    """আসল HTTP server; DB door mock, principal gate আসল।"""

    @classmethod
    def setUpClass(cls):
        cls._orig_token_hash_file = app.TOKEN_HASH_FILE
        fd, cls._token_hash_file = tempfile.mkstemp(
            prefix="adiba-test-token-hash-")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(hashlib.sha256(
                b"unit-test-dummy-token").hexdigest())
        app.TOKEN_HASH_FILE = cls._token_hash_file
        app._token_cache.update(mtime=None, hash=None)
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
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

    def setUp(self):
        self.calls = []
        self._orig = {name: getattr(app, name) for name in (
            "submit_chat_presence", "submit_chat_receipt",
            "fetch_chat_presence", "verify_bearer_token")}

        def fake_presence(status="online", principal=None):
            self.calls.append(("presence", status,
                               principal["tenant"],
                               principal["kind"]))
            return 200, {"ok": True, "result": {
                "status": status, "pending_count": 0}}

        def fake_receipt(thread_key, principal=None):
            self.calls.append(("receipt", thread_key,
                               principal["tenant"],
                               principal["kind"]))
            return 200, {"ok": True, "result": {"marked_read": 1}}

        app.submit_chat_presence = fake_presence
        app.submit_chat_receipt = fake_receipt
        app.fetch_chat_presence = lambda p, v: [
            {"tenant_id": v, "agent_key": "sara",
             "status": "online", "is_online": True}]

        def fake_verify(raw):
            if raw == "sara-dummy-token-0123456789":
                return dict(SARA, token_id="t1",
                            rate_limit_per_min=600)
            return None

        app.verify_bearer_token = fake_verify
        status, _body, headers = self._req(
            "/api/v1/login", {"token": "unit-test-dummy-token"})
        self.assertEqual(status, 200)
        self.cookie = headers.get("Set-Cookie", "").split(";")[0]

    def tearDown(self):
        for name, fn in self._orig.items():
            setattr(app, name, fn)

    def _req(self, path, payload=None, cookie=None, bearer=None):
        headers = {"Content-Type": "application/json"}
        if cookie:
            headers["Cookie"] = cookie
        if bearer:
            headers["Authorization"] = f"Bearer {bearer}"
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", headers=headers,
            method="POST" if payload is not None else "GET",
            data=json.dumps(payload).encode()
            if payload is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read() or b"{}"), r.headers
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}"), e.headers

    def test_agent_presence_ok_default_online(self):
        status, _b, _h = self._req(
            "/api/v1/chat/presence", {},
            bearer="sara-dummy-token-0123456789")
        self.assertEqual(status, 200)
        self.assertEqual(self.calls[-1],
                         ("presence", "online", "sara", "agent"))

    def test_agent_presence_bad_status_400(self):
        status, _b, _h = self._req(
            "/api/v1/chat/presence", {"status": "invisible"},
            bearer="sara-dummy-token-0123456789")
        self.assertEqual(status, 400)

    def test_owner_presence_and_receipt_403(self):
        status, _b, _h = self._req(
            "/api/v1/chat/presence", {"status": "online"},
            cookie=self.cookie)
        self.assertEqual(status, 403)
        status, _b, _h = self._req(
            "/api/v1/chat/receipt", {"thread_key": "sara-main"},
            cookie=self.cookie)
        self.assertEqual(status, 403)

    def test_agent_receipt_ok(self):
        status, _b, _h = self._req(
            "/api/v1/chat/receipt", {"thread_key": "sara-main"},
            bearer="sara-dummy-token-0123456789")
        self.assertEqual(status, 200)
        self.assertEqual(self.calls[-1],
                         ("receipt", "sara-main", "sara", "agent"))

    def test_agent_presence_get_own_cross_403(self):
        status, body, _h = self._req(
            "/api/v1/chat/presence",
            bearer="sara-dummy-token-0123456789")
        self.assertEqual(status, 200)
        self.assertEqual(body["tenant"], "sara")
        status, _b, _h = self._req(
            "/api/v1/chat/presence?tenant=hermes",
            bearer="sara-dummy-token-0123456789")
        self.assertEqual(status, 403)

    def test_unauth_401(self):
        status, _b, _h = self._req("/api/v1/chat/presence")
        self.assertEqual(status, 401)
        status, _b, _h = self._req(
            "/api/v1/chat/presence", {"status": "online"})
        self.assertEqual(status, 401)
        status, _b, _h = self._req(
            "/api/v1/chat/receipt", {"thread_key": "sara-main"})
        self.assertEqual(status, 401)


if __name__ == "__main__":
    unittest.main()
