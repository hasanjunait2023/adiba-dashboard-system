"""A-to-Z ধাপ ৩ static + unit regression (0014 token/scope/grant)।

আসল DB আচরণের প্রমাণ: backend/tests/agent_token_pentest.sh (VPS
test DB) + live verify cycle। এখানে: catalog মিল (DB/app/CLI),
scope denial, rate-limit, revoke-পর 401 (verify mock), raw log-এ নয়।
"""

import hashlib
import json
import sys
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

BACKEND = Path(__file__).resolve().parent.parent
ROOT = BACKEND.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402


def read(rel):
    return (BACKEND / rel).read_text(encoding="utf-8")


class TestMigration0014(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0014_agent_tokens.sql")

    def test_hash_only_no_raw_column(self):
        self.assertIn("token_hash", self.sql)
        self.assertIn("CHECK (token_hash ~ '^[0-9a-f]{64}$')", self.sql)
        self.assertNotIn("raw_token", self.sql)
        self.assertNotIn("plaintext", self.sql)

    def test_scope_catalog_db_app_cli_match(self):
        for scope in app.SCOPE_CATALOG:
            self.assertIn(f"'{scope}'", self.sql)
        cli = (ROOT / "shared/scripts/agent_access.py").read_text(
            encoding="utf-8")
        for scope in app.AGENT_SCOPE_CATALOG:
            self.assertIn(f'"{scope}"', cli)
        # read:all/admin:access শুধু Alex owner; agent token-এ issue নয়
        self.assertEqual(app.OWNER_ONLY_SCOPES,
                         frozenset({"read:all", "admin:access"}))
        for scope in app.OWNER_ONLY_SCOPES:
            self.assertNotIn(scope, app.AGENT_SCOPE_CATALOG)
            self.assertNotIn(f'"{scope}"', cli)
        # trading scope issue অসম্ভব (Tier C, endpoint নেই)
        self.assertNotIn("'trading:", self.sql)
        self.assertNotIn("trading:", app.SCOPE_CATALOG)

    def test_expiry_revoke_last_used_rate_limit(self):
        for token in ("expires_at       TIMESTAMPTZ NOT NULL",
                      "interval '366 days'", "revoked_at",
                      "last_used_at", "rate_limit_per_min",
                      "status IN ('active','revoked')"):
            self.assertIn(token, self.sql)

    def test_verify_fail_closed(self):
        self.assertIn("verify_agent_token", self.sql)
        self.assertIn("t.status = 'active'", self.sql)
        self.assertIn("t.expires_at > now()", self.sql)
        self.assertIn("tn.status = 'active'", self.sql)
        self.assertIn("a.status = 'active'", self.sql)

    def test_admin_doors_alex_actor_guard(self):
        self.assertIn("app_require_alex", self.sql)
        self.assertIn("current_setting('app.actor', true) "
                      "IS DISTINCT FROM 'Alex'", self.sql)
        for fn in ("admin_issue_token", "admin_rotate_token",
                   "admin_revoke_token", "admin_create_sharing_grant",
                   "admin_revoke_sharing_grant", "admin_access_overview"):
            self.assertIn(fn, self.sql)
        # প্রতিটা admin দরজায় guard ডাক আছে (overview সহ ৬টা)
        self.assertEqual(self.sql.count("PERFORM app_require_alex();"), 6)

    def test_grant_approval_and_audit(self):
        self.assertIn("'Alex'", self.sql)
        self.assertIn("AGENT_TOKEN_ISSUED", self.sql)
        self.assertIn("AGENT_TOKEN_REVOKED", self.sql)
        # audit-এ hash নয়
        audit = self.sql.split("agent_token_audit")[1].split("$$;")[0]
        self.assertNotIn("token_hash", audit)

    def test_force_rls_and_privileges(self):
        self.assertIn("ALTER TABLE agent_tokens FORCE ROW LEVEL SECURITY",
                      self.sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON agent_tokens "
                      "FROM adiba_api", self.sql)
        self.assertIn("REVOKE ALL ON agent_tokens FROM PUBLIC", self.sql)
        # Cross-tenant issue/verify/overview definer দরজা দিয়ে চলবে,
        # সরাসরি session-এ GUC বসালেও নয় (current_user শর্ত)।
        for table in ("agent_tokens", "tenants", "agents",
                      "tenant_sharing_grants"):
            self.assertIn(f"CREATE POLICY definer_select ON {table}",
                          self.sql)
        self.assertEqual(
            self.sql.count(
                "PERFORM set_config('app.access_door', 'on', true);"), 7)

    def test_runner_and_down(self):
        runner = read("migrations/apply_migrations.py")
        self.assertLess(runner.index('"0013"'), runner.index('"0014"'))
        down = read("migrations/0014_agent_tokens_down.sql")
        self.assertIn("DROP TABLE IF EXISTS agent_tokens", down)
        self.assertIn("DROP POLICY IF EXISTS definer_select ON agents",
                      down)
        self.assertIn("CREATE POLICY tenant_insert ON audit_log", down)


class TestPrincipalAndScope(unittest.TestCase):
    def test_owner_has_all_scopes(self):
        for scope in app.SCOPE_CATALOG:
            self.assertTrue(
                app.principal_has_scope(app.OWNER_PRINCIPAL, scope))

    def test_agent_scope_denial(self):
        p = {"kind": "agent", "tenant": "brother", "agent": "b1",
             "actor": "b1", "scopes": frozenset({"read:own"}),
             "token_id": "x", "rate_limit_per_min": 10}
        self.assertTrue(app.principal_has_scope(p, "read:own"))
        self.assertFalse(app.principal_has_scope(p, "write:own"))
        self.assertFalse(app.principal_has_scope(p, "decision:submit"))
        self.assertFalse(app.principal_has_scope(p, "admin:access"))
        self.assertFalse(app.principal_has_scope(None, "read:own"))

    def test_rate_limit_window(self):
        app._token_hits.clear()
        self.assertFalse(app.token_rate_limited("t1", 2))
        self.assertFalse(app.token_rate_limited("t1", 2))
        self.assertTrue(app.token_rate_limited("t1", 2))
        self.assertFalse(app.token_rate_limited("t2", 2))
        app._token_hits.clear()

    def test_bearer_format(self):
        self.assertIsNotNone(app.BEARER_RE.match(
            "Bearer adk_abcdefghijklmnopqrstuvwxyz012345"))
        self.assertIsNone(app.BEARER_RE.match("Bearer short"))
        self.assertIsNone(app.BEARER_RE.match("Basic abc"))


class _FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=None):
        self.conn.executed.append((sql, params))

    def fetchone(self):
        return (self.conn.result,)

    def close(self):
        pass


class _FakeConn:
    def __init__(self, result):
        self.result = result
        self.executed = []

    def cursor(self):
        return _FakeCursor(self)

    def commit(self):
        pass

    def rollback(self):
        pass

    def close(self):
        pass


class TestVerifyBearer(unittest.TestCase):
    def test_verify_ok_hash_only_to_db(self):
        raw = "adk_unit-test-raw-value-0123456789"
        result = json.dumps({
            "token_id": "11111111-1111-1111-1111-111111111111",
            "tenant_id": "adiba", "agent_key": "adiba",
            "scopes": ["read:own", "bogus:scope"],
            "rate_limit_per_min": 60})
        conn = _FakeConn(result)
        with mock.patch.object(app, "db_connect", return_value=conn):
            p = app.verify_bearer_token(raw)
        self.assertEqual(p["tenant"], "adiba")
        self.assertEqual(p["scopes"], frozenset({"read:own"}))
        # DB-তে শুধু hash গেছে, raw নয়
        sent = str(conn.executed)
        self.assertIn(hashlib.sha256(raw.encode()).hexdigest(), sent)
        self.assertNotIn(raw, sent)

    def test_verify_revoked_returns_none(self):
        # revoke/expire/suspend-এ DB function NULL দেয় -> 401 পথ
        conn = _FakeConn(None)
        with mock.patch.object(app, "db_connect", return_value=conn):
            self.assertIsNone(app.verify_bearer_token(
                "adk_revoked-token-value-0123456789"))


class TestHttpScopeEnforcement(unittest.TestCase):
    """আসল HTTP: agent token scope denial 403, revoke-পর 401,
    admin শুধু owner, raw response ছাড়া কোথাও নয়।"""

    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), app.Handler)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever,
                                      daemon=True)
        cls.thread.start()
        cls.agent = {"kind": "agent", "tenant": "adiba",
                     "agent": "adiba", "actor": "adiba",
                     "scopes": frozenset({"read:own"}),
                     "token_id": "tok-1", "rate_limit_per_min": 1000}

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def _req(self, path, method="GET", body=None, bearer=True):
        headers = {"Content-Type": "application/json"}
        if bearer:
            headers["Authorization"] = \
                "Bearer adk_unit-test-raw-value-0123456789"
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method,
            headers=headers,
            data=json.dumps(body).encode() if body is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_no_auth_401(self):
        status, _ = self._req("/api/v1/board", bearer=False)
        self.assertEqual(status, 401)

    def test_revoked_token_401(self):
        with mock.patch.object(app, "verify_bearer_token",
                               return_value=None):
            status, _ = self._req("/api/v1/board")
        self.assertEqual(status, 401)

    def test_scope_denial_403(self):
        with mock.patch.object(app, "verify_bearer_token",
                               return_value=dict(self.agent)):
            status, body = self._req(
                "/api/v1/decisions", method="POST",
                body={"request_key": "x", "verdict": "approve"})
        self.assertEqual(status, 403)
        self.assertEqual(body["error"], "scope_denied")
        self.assertEqual(body["required_scope"], "decision:submit")

    def test_agent_token_admin_forbidden_even_with_scope(self):
        agent = dict(self.agent)
        agent["scopes"] = frozenset({"read:own", "admin:access"})
        with mock.patch.object(app, "verify_bearer_token",
                               return_value=agent):
            status, _ = self._req("/api/v1/access")
        self.assertEqual(status, 403)

    def test_rate_limited_429(self):
        agent = dict(self.agent)
        agent["rate_limit_per_min"] = 1
        app._token_hits.clear()
        with mock.patch.object(app, "verify_bearer_token",
                               return_value=agent), \
                mock.patch.object(app, "fetch_board",
                                  return_value={"tasks": []}):
            first, _ = self._req("/api/v1/board")
            second, _ = self._req("/api/v1/board")
        app._token_hits.clear()
        self.assertEqual(first, 200)
        self.assertEqual(second, 429)


class TestRawNeverLogged(unittest.TestCase):
    def test_app_source_no_raw_logging(self):
        src = read("api/app.py")
        for line in src.splitlines():
            if "stderr.write" in line or "print(" in line:
                self.assertNotIn("raw", line)
                self.assertNotIn("Authorization", line)
        self.assertIn('"raw_token_once"', src)


if __name__ == "__main__":
    unittest.main()
