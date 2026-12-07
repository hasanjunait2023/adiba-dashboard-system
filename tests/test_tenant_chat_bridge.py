"""Tenant-agent chat bridge regression (0023, Alex 2026-12-05 18:20)।

Static migration/dashboard check + API routing/scope mock DB দিয়ে।
আসল DB আচরণের প্রমাণ tenant_chat_bridge_pentest.py-তে (new VPS,
temp tenant/token, cleanupসহ)।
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
spec = importlib.util.spec_from_file_location("backend_app_chat", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0023(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0023_tenant_chat_bridge.sql")
        cls.down = read("migrations/0023_tenant_chat_bridge_down.sql")
        cls.app = read("api/app.py")
        cls.js = read("api/dashboard.js")

    def test_seed_external_only(self):
        self.assertIn("ADD COLUMN IF NOT EXISTS agent_key", self.sql)
        self.assertIn("tn.kind = 'external' AND tn.status = 'active'",
                      self.sql)
        self.assertIn("tn.slug || '-main'", self.sql)
        # family seed নয় — seed SELECT-এ family কোথাও নেই
        seed = self.sql.split("ON CONFLICT (tenant_id, thread_key)")[0]
        self.assertNotIn("'family'", seed)

    def test_owner_only_send_and_family_read_only(self):
        self.assertIn("owner_only", self.sql)
        self.assertGreaterEqual(self.sql.count("chat_read_only"), 3)
        self.assertIn("owner_view_read_only", self.sql)

    def test_reply_door_binds_agent_key(self):
        self.assertIn("CREATE OR REPLACE FUNCTION submit_chat_reply",
                      self.sql)
        self.assertIn("t.agent_key IS DISTINCT FROM v_actor", self.sql)
        self.assertIn("v_kind <> 'external'", self.sql)
        self.assertIn("CHAT_REPLY_SENT", self.sql)
        self.assertIn(
            "REVOKE ALL ON FUNCTION submit_chat_reply(TEXT,TEXT,TEXT) "
            "FROM PUBLIC", self.sql)
        self.assertIn("GRANT EXECUTE ON FUNCTION "
                      "submit_chat_reply(TEXT,TEXT,TEXT)", self.sql)

    def test_runner_and_down(self):
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0023", "tenant_chat_bridge"', runner)
        self.assertLess(runner.index('"0022"'), runner.index('"0023"'))
        self.assertIn("DROP FUNCTION IF EXISTS submit_chat_reply",
                      self.down)
        self.assertIn("DELETE FROM schema_migrations "
                      "WHERE version = '0023'", self.down)

    def test_api_endpoints(self):
        for token in ('"/api/v1/chat/threads"',
                      '"/api/v1/chat/messages"',
                      '"/api/v1/chat/reply"',
                      '"/api/v1/chat/read"',
                      "submit_chat_reply(%s, %s, %s)",
                      "hub_chat_threads"):
            self.assertIn(token, self.app)

    def test_dashboard_tenant_targeted(self):
        self.assertIn("tenant:state.tenantView", self.js)
        self.assertIn("data-hub-chat-thread", self.js)
        self.assertIn("chatMsgs(D,t.thread_key,t.tenant_id)", self.js)
        # Brother/all read-only অপরিবর্তিত
        self.assertIn('return v==="brother"||v==="all";', self.js)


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
        self.committed = False

    def cursor(self):
        return FakeCursor(self)

    def commit(self):
        self.committed = True

    def rollback(self):
        pass

    def close(self):
        pass


class TestChatDoorRouting(unittest.TestCase):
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

    def test_owner_send_targets_tenant(self):
        status, _ = app.submit_chat_message(
            "hermes-main", "hello", app.OWNER_PRINCIPAL, "hermes")
        self.assertEqual(status, 200)
        self.assertEqual(self._guc(), ("hermes", "off", "Alex"))

    def test_owner_send_default_adiba(self):
        app.submit_chat_message("adiba-main", "hello",
                                app.OWNER_PRINCIPAL)
        self.assertEqual(self._guc(), ("adiba", "off", "Alex"))

    def test_agent_reply_own_tenant_actor(self):
        principal = {"kind": "agent", "tenant": "hermes",
                     "agent": "hermes", "actor": "hermes",
                     "scopes": frozenset({"read:own", "write:own"})}
        status, _ = app.submit_chat_reply("hermes-main", "reply",
                                          principal)
        self.assertEqual(status, 200)
        self.assertEqual(self._guc(), ("hermes", "off", "hermes"))

    def test_error_mapping(self):
        cases = [("chat_read_only", 403), ("owner_only", 403),
                 ("agent_mismatch", 403),
                 ("owner_view_read_only", 403),
                 ("thread_not_found: x", 404),
                 ("tenant_not_found: x", 404),
                 ("invalid_body", 400), ("boom", 503)]
        for msg, want in cases:
            status, _ = app._chat_error(Exception(msg), "test")
            self.assertEqual(status, want, msg)


class TestChatHttpGates(unittest.TestCase):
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
        cls.thread = threading.Thread(target=cls.server.serve_forever,
                                      daemon=True)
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
            "submit_chat_message", "submit_chat_reply",
            "submit_chat_read", "fetch_tenants",
            "verify_bearer_token", "fetch_chat_threads",
            "fetch_chat_messages")}

        def fake_send(thread_key, body, principal=None, tenant=None):
            self.calls.append(("send", thread_key, tenant,
                               principal["kind"]))
            return 200, {"ok": True, "result": {"message_id": "x"}}

        def fake_reply(thread_key, body, principal=None):
            self.calls.append(("reply", thread_key,
                               principal["tenant"], principal["kind"]))
            return 200, {"ok": True, "result": {"message_id": "y"}}

        def fake_read(thread_key, principal=None, tenant=None):
            self.calls.append(("read", thread_key, tenant,
                               principal["kind"]))
            return 200, {"ok": True, "result": {}}

        app.submit_chat_message = fake_send
        app.submit_chat_reply = fake_reply
        app.submit_chat_read = fake_read
        app.fetch_tenants = lambda: [
            {"slug": "adiba"}, {"slug": "hermes"},
            {"slug": "brother"}, {"slug": "sara"}]
        app.fetch_chat_threads = lambda p, v: [
            {"tenant_id": v, "thread_key": "hermes-main"}]
        app.fetch_chat_messages = lambda *a, **k: []

        def fake_verify(raw):
            if raw == "hermes-dummy-token-0123456789":
                return {"kind": "agent", "tenant": "hermes",
                        "agent": "hermes", "actor": "hermes",
                        "scopes": frozenset({"read:own", "write:own"}),
                        "token_id": "t1", "rate_limit_per_min": 600}
            return None

        app.verify_bearer_token = fake_verify
        # owner session cookie (dummy token login)
        status, _body, headers = self._req(
            "/api/v1/login", {"token": "unit-test-dummy-token"})
        self.assertEqual(status, 200)
        self.cookie = headers.get("Set-Cookie", "").split(";")[0]

    def tearDown(self):
        for name, fn in self._orig.items():
            setattr(app, name, fn)

    def _req(self, path, payload=None, cookie=None, bearer=None,
             method=None):
        headers = {"Content-Type": "application/json"}
        if cookie:
            headers["Cookie"] = cookie
        if bearer:
            headers["Authorization"] = f"Bearer {bearer}"
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", headers=headers,
            method=method or ("POST" if payload is not None else "GET"),
            data=json.dumps(payload).encode()
            if payload is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, json.loads(r.read() or b"{}"), r.headers
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}"), e.headers

    def test_owner_send_to_hermes_tenant(self):
        status, _b, _h = self._req(
            "/api/v1/chat/messages",
            {"thread_key": "hermes-main", "body": "hi",
             "tenant": "hermes"}, cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertEqual(self.calls[-1],
                         ("send", "hermes-main", "hermes", "owner"))

    def test_owner_send_all_refused(self):
        status, _b, _h = self._req(
            "/api/v1/chat/messages",
            {"thread_key": "hermes-main", "body": "hi",
             "tenant": "all"}, cookie=self.cookie)
        self.assertEqual(status, 400)

    def test_owner_reply_refused(self):
        status, _b, _h = self._req(
            "/api/v1/chat/reply",
            {"thread_key": "hermes-main", "body": "hi"},
            cookie=self.cookie)
        self.assertEqual(status, 403)

    def test_agent_cannot_send_as_alex(self):
        status, _b, _h = self._req(
            "/api/v1/chat/messages",
            {"thread_key": "hermes-main", "body": "hi"},
            bearer="hermes-dummy-token-0123456789")
        self.assertEqual(status, 403)

    def test_agent_reply_ok(self):
        status, _b, _h = self._req(
            "/api/v1/chat/reply",
            {"thread_key": "hermes-main", "body": "reply"},
            bearer="hermes-dummy-token-0123456789")
        self.assertEqual(status, 200)
        self.assertEqual(self.calls[-1],
                         ("reply", "hermes-main", "hermes", "agent"))

    def test_agent_secret_body_refused(self):
        status, _b, _h = self._req(
            "/api/v1/chat/reply",
            {"thread_key": "hermes-main",
             "body": "my password is hunter2"},
            bearer="hermes-dummy-token-0123456789")
        self.assertEqual(status, 400)

    def test_agent_poll_own_and_cross_tenant_403(self):
        status, body, _h = self._req(
            "/api/v1/chat/threads",
            bearer="hermes-dummy-token-0123456789")
        self.assertEqual(status, 200)
        self.assertEqual(body["tenant"], "hermes")
        status, _b, _h = self._req(
            "/api/v1/chat/messages?tenant=sara",
            bearer="hermes-dummy-token-0123456789")
        self.assertEqual(status, 403)

    def test_unauth_401(self):
        status, _b, _h = self._req("/api/v1/chat/threads")
        self.assertEqual(status, 401)
        status, _b, _h = self._req(
            "/api/v1/chat/reply",
            {"thread_key": "hermes-main", "body": "hi"})
        self.assertEqual(status, 401)


if __name__ == "__main__":
    unittest.main()
