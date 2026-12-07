"""Agent dashboard session test (0085, Zara Kanban blocked 2026-12-06)।

Dummy token/principal মাত্র — আসল credential নয়। DB verifier
monkeypatch করা; আসল DB দরজা live pentest-এ যাচাই হয়।
চালানো: python3 -m unittest backend.tests.test_agent_session -v
"""

import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "api"))
spec = importlib.util.spec_from_file_location(
    "backend_app_agent_session", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)

TOKEN_ID = "12345678-1234-1234-1234-123456789abc"


def fake_principal(scopes=("read:own", "write:own", "task:delegate")):
    return {
        "kind": "agent", "tenant": "zara", "agent": "zara-main",
        "actor": "zara-main", "scopes": frozenset(scopes),
        "token_id": TOKEN_ID, "rate_limit_per_min": 120,
    }


class AgentSessionBase(unittest.TestCase):
    def setUp(self):
        self._orig_token = app.TOKEN_HASH_FILE
        self._orig_owner = app.OWNER_AUTH_FILE
        fd, self.token_file = tempfile.mkstemp(prefix="token-hash-")
        with os.fdopen(fd, "w") as fh:
            fh.write(hashlib.sha256(b"unit-test-dummy").hexdigest())
        fd, self.owner_file = tempfile.mkstemp(prefix="owner-auth-")
        os.close(fd)
        os.unlink(self.owner_file)
        app.TOKEN_HASH_FILE = self.token_file
        app.OWNER_AUTH_FILE = self.owner_file
        app._token_cache.update(mtime=None, hash=None)
        app._owner_cache.update(mtime=None, record=None)
        app._token_hits.clear()

    def tearDown(self):
        app.TOKEN_HASH_FILE = self._orig_token
        app.OWNER_AUTH_FILE = self._orig_owner
        app._token_cache.update(mtime=None, hash=None)
        app._owner_cache.update(mtime=None, record=None)
        for path in (self.token_file, self.owner_file):
            if os.path.exists(path):
                os.unlink(path)


class TestAgentSessionCookie(AgentSessionBase):
    def test_roundtrip_scopes_trimmed_read_only(self):
        value = app.make_agent_session(fake_principal())
        self.assertTrue(value)
        principal = app.agent_session_principal(
            f"{app.AGENT_SESSION_COOKIE}={value}",
            verifier=lambda tid: fake_principal())
        self.assertEqual(principal["tenant"], "zara")
        self.assertEqual(principal["scopes"], frozenset({"read:own"}))
        self.assertEqual(principal["via"], "agent_session")

    def test_tampered_and_expired_refused(self):
        value = app.make_agent_session(fake_principal())
        body, sig = value.rsplit(".", 1)
        bad = body + "." + ("0" * 64)
        self.assertIsNone(app.agent_session_principal(
            f"{app.AGENT_SESSION_COOKIE}={bad}",
            verifier=lambda tid: fake_principal()))
        # মেয়াদোত্তীর্ণ: exp অতীতে বসিয়ে আবার sign
        import base64
        import hmac as hmac_mod
        payload = json.dumps(
            {"v": 1, "tid": TOKEN_ID, "exp": int(time.time()) - 10},
            separators=(",", ":")).encode()
        b = base64.urlsafe_b64encode(payload).decode().rstrip("=")
        s = hmac_mod.new(app._agent_session_key(), b.encode(),
                         hashlib.sha256).hexdigest()
        self.assertIsNone(app.agent_session_principal(
            f"{app.AGENT_SESSION_COOKIE}={b}.{s}",
            verifier=lambda tid: fake_principal()))

    def test_revoked_token_and_missing_read_own_refused(self):
        value = app.make_agent_session(fake_principal())
        cookie = f"{app.AGENT_SESSION_COOKIE}={value}"
        self.assertIsNone(app.agent_session_principal(
            cookie, verifier=lambda tid: None))  # revoked/suspended
        self.assertIsNone(app.agent_session_principal(
            cookie,
            verifier=lambda tid: fake_principal(scopes=("write:own",))))

    def test_owner_cookie_not_agent_session(self):
        owner_value = app.make_session()
        self.assertIsNone(app.agent_session_principal(
            f"{app.AGENT_SESSION_COOKIE}={owner_value}",
            verifier=lambda tid: fake_principal()))


class TestAgentSessionHttp(AgentSessionBase):
    def setUp(self):
        super().setUp()
        self._orig_bearer = app.verify_bearer_token
        self._orig_db = app.verify_agent_session_db
        app.verify_bearer_token = (
            lambda raw: fake_principal()
            if raw == "dummy-agent-token-123456" else None)
        app.verify_agent_session_db = lambda tid: fake_principal()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(
            target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        app.verify_bearer_token = self._orig_bearer
        app.verify_agent_session_db = self._orig_db
        super().tearDown()

    def _req(self, method, path, headers=None, body=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method,
            headers=headers or {},
            data=json.dumps(body).encode() if body is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, resp.headers, json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers, json.loads(exc.read() or b"{}")

    def test_exchange_then_cookie_session(self):
        status, headers, payload = self._req(
            "POST", "/api/v1/agent-session",
            {"Authorization": "Bearer dummy-agent-token-123456",
             "Content-Type": "application/json"}, {})
        self.assertEqual(status, 200)
        self.assertEqual(payload["tenant"], "zara")
        self.assertEqual(payload["scopes"], ["read:own"])
        set_cookie = headers.get("Set-Cookie")
        self.assertIn(app.AGENT_SESSION_COOKIE + "=", set_cookie)
        self.assertIn("HttpOnly", set_cookie)
        cookie = set_cookie.split(";")[0]

        status, _, payload = self._req(
            "GET", "/api/v1/session", {"Cookie": cookie})
        self.assertEqual(status, 200)
        self.assertEqual(payload["kind"], "agent")
        self.assertEqual(payload["tenant"], "zara")
        self.assertEqual(payload["via"], "agent_session")
        self.assertNotIn("write:own", payload["scopes"])

        # Cookie-only আবার exchange নয়; unauth 401; ভুল Bearer 401।
        status, _, _ = self._req(
            "POST", "/api/v1/agent-session",
            {"Cookie": cookie, "Content-Type": "application/json"}, {})
        self.assertEqual(status, 401)
        status, _, _ = self._req("GET", "/api/v1/session")
        self.assertEqual(status, 401)
        status, _, _ = self._req(
            "GET", "/api/v1/session",
            {"Authorization": "Bearer wrong-token-123456789",
             "Cookie": cookie})
        self.assertEqual(status, 401)

        # Logout দুই cookie-ই মোছে।
        status, headers, _ = self._req("POST", "/api/v1/logout", {}, {})
        self.assertEqual(status, 200)
        cookies = headers.get_all("Set-Cookie")
        self.assertEqual(len(cookies), 2)


if __name__ == "__main__":
    unittest.main()
