"""Backend API unit test (M4) — stdlib unittest, DB ছাড়াই চলে।

চালানো: python3 -m unittest discover backend/tests -v
DB-dependent প্রমাণ integration_db_tests.sh-এ (VPS-এ)।
"""

import hashlib
import importlib.util
import os
import re
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

APP_PATH = Path(__file__).resolve().parent.parent / "api" / "app.py"
spec = importlib.util.spec_from_file_location("backend_app", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class TestConfig(unittest.TestCase):
    def test_bind_localhost_only(self):
        self.assertEqual(app.BIND_HOST, "127.0.0.1")

    def test_db_user_is_readonly_role(self):
        # M1: API কখনো owner role দিয়ে connect করবে না
        self.assertEqual(app.DB_USER, "adiba_api")

    def test_list_tables_allowlist(self):
        self.assertEqual(set(app.LIST_TABLES.values()),
                         {"mentors", "engines", "jobs"})
        for table in app.LIST_TABLES.values():
            self.assertIn(table, app.LIST_COLUMNS)

    def test_no_select_star_columns(self):
        for cols in app.LIST_COLUMNS.values():
            self.assertNotIn("*", cols)
            self.assertTrue(all(c.replace("_", "").isalnum() for c in cols))


class TestParseLimit(unittest.TestCase):
    def test_default(self):
        self.assertEqual(app.parse_limit(""), app.DEFAULT_LIMIT)

    def test_valid(self):
        self.assertEqual(app.parse_limit("limit=5"), 5)

    def test_max_cap(self):
        self.assertEqual(app.parse_limit("limit=9999"), app.MAX_LIMIT)

    def test_invalid_falls_back(self):
        self.assertEqual(app.parse_limit("limit=abc"), app.DEFAULT_LIMIT)
        self.assertEqual(app.parse_limit("limit=-3"), app.DEFAULT_LIMIT)
        self.assertEqual(app.parse_limit("limit=0"), app.DEFAULT_LIMIT)


class TestFetchListGuard(unittest.TestCase):
    def test_non_allowlist_table_rejected(self):
        with self.assertRaises(AssertionError):
            app.fetch_list("audit_log; DROP TABLE mentors", 5)


class TestListFilterGuard(unittest.TestCase):
    """febe1505: /mentors|/engines|/jobs-এ tenant/status silent
    ignore নয় (cross-tasks pattern)।"""

    AGENT = {"kind": "agent", "tenant": "adiba", "agent": "x"}
    OWNER = {"kind": "owner", "tenant": "adiba", "agent": "alex"}

    def _err(self, principal, query):
        from urllib.parse import parse_qs
        return app.list_filter_error(principal, parse_qs(query))

    def test_status_and_tenant_400_not_silent(self):
        for q in ("status=running", "tenant=adiba",
                  "from_tenant=adiba", "to_tenant=adiba",
                  "status=running&limit=5"):
            err = self._err(self.AGENT, q)
            self.assertEqual(err[0], 400, q)
        self.assertEqual(self._err(self.OWNER, "tenant=sara")[0], 400)
        self.assertEqual(self._err(self.OWNER, "status=x")[0], 400)

    def test_other_tenant_403_priority(self):
        for q in ("tenant=sara", "tenant=sara&status=x",
                  "status=x&tenant=sara",
                  "tenant=adiba&tenant=sara"):
            err = self._err(self.AGENT, q)
            self.assertEqual(err[0], 403, q)
            self.assertEqual(err[1]["error"], "scope_denied")

    def test_empty_and_supported_params_pass(self):
        for q in ("", "limit=5", "limit=5&offset=2",
                  "tenant=", "status=", "tenant=&status="):
            self.assertIsNone(self._err(self.AGENT, q), q)
            self.assertIsNone(self._err(self.OWNER, q), q)

    def test_duplicate_empty_plus_value_400(self):
        self.assertEqual(
            self._err(self.AGENT, "status=&status=x")[0], 400)
        self.assertEqual(
            self._err(self.AGENT, "tenant=&tenant=adiba")[0], 400)


class TestBackgroundJobsFilterGuard(unittest.TestCase):
    """febe1605: /background-jobs-এ status silent ignore নয়
    (cross-tasks/jobs pattern; tenant/limit সমর্থিত, caller কেউ
    status= পাঠায় না — audit 2026-12-07)।"""

    AGENT = {"kind": "agent", "tenant": "adiba", "agent": "x"}
    OWNER = {"kind": "owner", "tenant": "adiba", "agent": "alex"}

    def _err(self, principal, query):
        from urllib.parse import parse_qs
        return app.background_jobs_filter_error(
            principal, parse_qs(query))

    def test_status_400_not_silent(self):
        for q in ("status=running", "status=queued&limit=5",
                  "status=running&tenant=adiba",
                  "from_tenant=adiba", "to_tenant=adiba",
                  "owner=adiba"):
            err = self._err(self.AGENT, q)
            self.assertEqual(err[0], 400, q)
        self.assertEqual(self._err(self.OWNER, "status=x")[0], 400)
        self.assertEqual(self._err(self.OWNER, "owner=sara")[0], 400)

    def test_other_tenant_403_priority(self):
        for q in ("owner=sara", "owner=sara&status=x",
                  "status=x&from_tenant=sara",
                  "owner=adiba&owner=sara"):
            err = self._err(self.AGENT, q)
            self.assertEqual(err[0], 403, q)
            self.assertEqual(err[1]["error"], "scope_denied")

    def test_empty_and_supported_params_pass(self):
        for q in ("", "limit=5", "tenant=adiba",
                  "tenant=adiba&limit=5", "status=", "owner=",
                  "status=&owner="):
            self.assertIsNone(self._err(self.AGENT, q), q)
            self.assertIsNone(self._err(self.OWNER, q), q)

    def test_duplicate_empty_plus_value_400(self):
        self.assertEqual(
            self._err(self.AGENT, "status=&status=x")[0], 400)
        self.assertEqual(
            self._err(self.AGENT, "owner=&owner=adiba")[0], 400)


class TestBoardTaskFlowFilterGuard(unittest.TestCase):
    """febe1705: /board + /task-flow-এ status silent ignore নয়
    (cross/jobs/background-jobs pattern; tenant/limit সমর্থিত,
    caller কেউ status= পাঠায় না — audit 2026-12-07)।"""

    AGENT = {"kind": "agent", "tenant": "adiba", "agent": "x"}
    OWNER = {"kind": "owner", "tenant": "adiba", "agent": "alex"}

    def _err(self, principal, query):
        from urllib.parse import parse_qs
        return app.board_taskflow_filter_error(
            principal, parse_qs(query))

    def test_status_400_not_silent(self):
        for q in ("status=running", "status=চলছে&limit=30",
                  "status=running&tenant=adiba",
                  "from_tenant=adiba", "to_tenant=adiba",
                  "owner=adiba"):
            err = self._err(self.AGENT, q)
            self.assertEqual(err[0], 400, q)
        self.assertEqual(self._err(self.OWNER, "status=x")[0], 400)
        self.assertEqual(self._err(self.OWNER, "owner=sara")[0], 400)

    def test_other_tenant_403_priority(self):
        for q in ("owner=sara", "owner=sara&status=x",
                  "status=x&from_tenant=sara",
                  "owner=adiba&owner=sara",
                  "to_tenant=sara&status=running"):
            err = self._err(self.AGENT, q)
            self.assertEqual(err[0], 403, q)
            self.assertEqual(err[1]["error"], "scope_denied")

    def test_empty_and_supported_params_pass(self):
        for q in ("", "limit=30", "tenant=adiba",
                  "tenant=adiba&limit=30", "status=", "owner=",
                  "status=&owner=", "from_tenant=&to_tenant="):
            self.assertIsNone(self._err(self.AGENT, q), q)
            self.assertIsNone(self._err(self.OWNER, q), q)

    def test_duplicate_empty_plus_value_400(self):
        self.assertEqual(
            self._err(self.AGENT, "status=&status=x")[0], 400)
        self.assertEqual(
            self._err(self.AGENT, "owner=&owner=adiba")[0], 400)


class TestHttpBehaviour(unittest.TestCase):
    """আসল HTTP server (ephemeral port) — DB না থাকলেও আচরণ যাচাই।"""

    @classmethod
    def setUpClass(cls):
        # P0-4: data endpoint এখন auth-বাঁধা। Dummy token-এর hash temp
        # ফাইলে রেখে authed পথও যাচাই করা হয় — আসল token/secret নয়,
        # production hash ফাইল ছোঁয়া হয় না।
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

    def _req(self, path, method="GET", headers=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method,
            headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_health_shape(self):
        status, body = self._req("/api/v1/health")
        self.assertEqual(status, 200)
        # DB/auth না থাকলে status degraded (200 তবু) — deep health
        # 503 দেয়; plain health সৎ status দেখায় (audit 2026-12-05)।
        self.assertIn(body["status"], ("ok", "degraded"))
        self.assertIn(body["db"], ("ok", "unavailable"))

    def test_unknown_path_404(self):
        status, _ = self._req("/api/v1/orders")
        self.assertEqual(status, 404)

    def test_write_methods_405(self):
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            status, _ = self._req("/api/v1/mentors", method=method)
            self.assertEqual(status, 405, method)

    def _authed_headers(self):
        session = app.make_session()
        self.assertIsNotNone(session)
        return {"Cookie": f"{app.SESSION_COOKIE}={session}"}

    def test_list_endpoint_unauth_401(self):
        # P0-4: auth চালুর পর unauth data endpoint 401 — এটাই সঠিক আচরণ,
        # আগের 200/503 expectation stale ছিল।
        status, body = self._req("/api/v1/mentors?limit=5")
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "unauthorized")
        self.assertEqual(body["login"], "/api/v1/login")

    def test_list_endpoint_authed_200_or_503(self):
        # DB থাকলে 200 + items/total; না থাকলে 503 — দুটোই গ্রহণযোগ্য,
        # কিন্তু আকার ঠিক থাকতে হবে
        status, body = self._req("/api/v1/mentors?limit=5",
                                 headers=self._authed_headers())
        self.assertIn(status, (200, 503))
        if status == 200:
            self.assertIn("items", body)
            self.assertIn("total", body)

    def test_board_endpoint_unauth_401(self):
        status, body = self._req("/api/v1/board")
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_board_endpoint_authed_200_or_503(self):
        status, body = self._req("/api/v1/board",
                                 headers=self._authed_headers())
        self.assertIn(status, (200, 503))
        if status == 200:
            for key in ("spaces", "lists", "tasks", "subtasks",
                        "chain_events", "receipts", "blockers"):
                self.assertIn(key, body)
                self.assertIsInstance(body[key], list)

    def test_dashboard_events_silent_filter_400_febe1905(self):
        # febe1905: /dashboard + /board/events-এ status/from_tenant/
        # to_tenant/owner silent ignore নয় — authed 400, unauth
        # আগেই 401 (auth-first অপরিবর্তিত)।
        for path in ("/api/v1/dashboard?status=running",
                     "/api/v1/dashboard?tenant=adiba&owner=adiba",
                     "/api/v1/dashboard?from_tenant=adiba",
                     "/api/v1/board/events?status=running",
                     "/api/v1/board/events?to_tenant=adiba"):
            status, _ = self._req(
                path, headers=self._authed_headers())
            self.assertEqual(status, 400, path)
            status, _ = self._req(path)
            self.assertEqual(status, 401, path)

    def test_dashboard_supported_params_not_400_febe1905(self):
        # বৈধ tenant+slice অক্ষত: DB থাকলে 200, না থাকলে 503।
        status, _ = self._req(
            "/api/v1/dashboard?tenant=adiba&slice=full",
            headers=self._authed_headers())
        self.assertIn(status, (200, 503))

    def test_bogus_session_cookie_401(self):
        # ভুয়া/মেয়াদোত্তীর্ণ session fail-closed — 401-ই থাকবে
        status, _ = self._req(
            "/api/v1/board",
            headers={"Cookie": f"{app.SESSION_COOKIE}=1.deadbeef"})
        self.assertEqual(status, 401)

    def test_board_write_method_405(self):
        status, _ = self._req("/api/v1/board", method="POST")
        self.assertEqual(status, 405)

    def test_dashboard_page_200_or_404(self):
        # dashboard.html deploy থাকলে 200, না থাকলে 404 JSON — crash নয়
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{self.port}/board")
            with urllib.request.urlopen(req, timeout=5) as r:
                self.assertEqual(r.status, 200)
                self.assertIn("text/html", r.headers["Content-Type"])
        except urllib.error.HTTPError as e:
            self.assertEqual(e.code, 404)


class TestBoardEndpoint(unittest.TestCase):
    """ধাপ ৩: /api/v1/board + /board — read-only, localhost সীমা অপরিবর্তিত।"""

    def test_board_queries_are_fixed_selects(self):
        for key, sql in app.BOARD_QUERIES.items():
            self.assertTrue(sql.strip().upper().startswith("SELECT"), key)
            self.assertNotIn("%s", sql, key)  # user input-এর জায়গা নেই
            self.assertNotIn(";", sql, key)
            for banned in ("INSERT", "UPDATE", "DELETE", "DROP"):
                self.assertIsNone(
                    re.search(r"\b" + banned + r"\b", sql.upper()),
                    (key, banned))

    def test_dashboard_path_is_fixed_sibling(self):
        # P0-4: DASHBOARD_PATH আর নেই — এখন STATIC_FILES allowlist।
        # SPA shell দুই route-ই dashboard.html; সব static ফাইল app.py-র
        # sibling (bare basename, path traversal-এর জায়গা নেই)।
        self.assertEqual(app.STATIC_FILES["/"][0], "dashboard.html")
        self.assertEqual(app.STATIC_FILES["/board"][0], "dashboard.html")
        for fname, _ctype in app.STATIC_FILES.values():
            self.assertEqual(os.path.basename(fname), fname)
            self.assertNotIn("..", fname)
        self.assertTrue(
            os.path.join(app._HERE, "dashboard.html").endswith(
                os.path.join("api", "dashboard.html")))


class _HttpMixin:
    def _post(self, path, body=None, headers=None):
        data = json.dumps(body or {}).encode("utf-8")
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method="POST",
            data=data,
            headers={"Content-Type": "application/json",
                     **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def _authed(self):
        return {"Cookie": f"{app.SESSION_COOKIE}={app.make_session()}"}


class TestOriginRegression(_HttpMixin, TestHttpBehaviour):
    """P0 Origin check regression — সব POST-এ ভুল origin 403।"""

    def test_wrong_origin_403_all_posts(self):
        for path in ("/api/v1/login", "/api/v1/logout",
                     "/api/v1/decisions", "/api/v1/chat/messages",
                     "/api/v1/chat/read",
                     "/api/v1/attention/actions"):
            status, _ = self._post(
                path, {}, {"Origin": "https://evil.example.com"})
            self.assertEqual(status, 403, path)

    def test_cross_site_fetch_403(self):
        status, _ = self._post(
            "/api/v1/decisions", {},
            {"Sec-Fetch-Site": "cross-site",
             "Origin": app.ALLOWED_ORIGIN})
        self.assertEqual(status, 403)

    def test_wrong_referer_403(self):
        status, _ = self._post(
            "/api/v1/decisions", {},
            {"Referer": "https://evil.example.com/page"})
        self.assertEqual(status, 403)

    def test_correct_origin_passes_to_auth(self):
        # Origin ঠিক হলে পরের ধাপ auth — unauth বলে 401, 403 নয়।
        status, _ = self._post(
            "/api/v1/decisions", {}, {"Origin": app.ALLOWED_ORIGIN})
        self.assertEqual(status, 401)

    def test_no_origin_non_browser_passes_to_auth(self):
        status, _ = self._post("/api/v1/decisions", {})
        self.assertEqual(status, 401)


class TestSseRegression(_HttpMixin, TestHttpBehaviour):
    """SSE regression — unauth 401, authed stream + broadcast।"""

    def test_sse_unauth_401(self):
        status, _ = self._req("/api/v1/board/events")
        self.assertEqual(status, 401)

    def test_sse_authed_stream_and_broadcast(self):
        import http.client
        conn = http.client.HTTPConnection("127.0.0.1", self.port,
                                          timeout=5)
        conn.request("GET", "/api/v1/board/events",
                     headers=self._authed())
        resp = conn.getresponse()
        self.assertEqual(resp.status, 200)
        self.assertIn("text/event-stream",
                      resp.getheader("Content-Type"))
        first = resp.read1(200).decode("utf-8", "replace")
        self.assertIn("retry:", first)
        app._sse_broadcast("adiba:tasks:UPDATE:test-key", "adiba")
        chunk = ""
        for _ in range(20):
            chunk += resp.read1(500).decode("utf-8", "replace")
            if "adiba:tasks:UPDATE:test-key" in chunk:
                break
        self.assertIn("adiba:tasks:UPDATE:test-key", chunk)
        conn.close()


class _FakeCursor:
    def __init__(self, conn):
        self.conn = conn

    def execute(self, sql, params=None):
        self.conn.executed.append(sql)
        if self.conn.fail_with and "submit_" in sql:
            raise Exception(self.conn.fail_with)

    def fetchone(self):
        return (json.dumps({"status": "decision_given"}),)

    def close(self):
        pass


class _FakeConn:
    def __init__(self, fail_with=None):
        self.fail_with = fail_with
        self.executed = []
        self.commits = 0
        self.rollbacks = 0

    def cursor(self):
        return _FakeCursor(self)

    def commit(self):
        self.commits += 1

    def rollback(self):
        self.rollbacks += 1

    def close(self):
        pass


class TestDecisionTransaction(unittest.TestCase):
    """Decision transaction regression — এক commit, ব্যর্থে rollback,
    error mapping, migration-এ এক function-এ সব লেখা।"""

    def _with_fake(self, fake, fn):
        orig = app.db_connect
        app.db_connect = lambda: fake
        try:
            return fn()
        finally:
            app.db_connect = orig

    def test_submit_decision_commits_once(self):
        fake = _FakeConn()
        status, payload = self._with_fake(
            fake, lambda: app.submit_decision("dec-x", "approve", None))
        self.assertEqual(status, 200)
        self.assertTrue(payload["ok"])
        self.assertEqual(fake.commits, 1)
        # _close_db pool reuse-এর জন্য commit-এর পরেও rollback করে
        # (নতুন transaction শেষ) — data commit অক্ষত।
        self.assertEqual(fake.rollbacks, 1)

    def test_submit_decision_error_mapping_and_rollback(self):
        cases = [("already_decided: dec-x", 409),
                 ("request_not_found: dec-x", 404),
                 ("invalid_verdict: x", 400),
                 ("note_required", 400)]
        for msg, want in cases:
            fake = _FakeConn(fail_with=msg)
            status, _ = self._with_fake(
                fake,
                lambda: app.submit_decision("dec-x", "approve", None))
            self.assertEqual(status, want, msg)
            self.assertEqual(fake.commits, 0, msg)
            # ব্যর্থে নিজের rollback + _close_db-র rollback = 2
            self.assertEqual(fake.rollbacks, 2, msg)

    def test_migration_single_transaction_shape(self):
        mig = (Path(__file__).resolve().parent.parent / "migrations" /
               "0006_decision_inbox.sql").read_text(encoding="utf-8")
        fn = mig[mig.index("CREATE OR REPLACE FUNCTION submit_decision"):]
        self.assertIn("FOR UPDATE", fn)          # row lock
        self.assertIn("INSERT INTO decision_responses", fn)
        self.assertIn("UPDATE decision_requests", fn)
        self.assertIn("INSERT INTO chain_events", fn)
        self.assertIn("INSERT INTO audit_log", fn)
        self.assertIn("SECURITY DEFINER", fn)

    def test_attention_migration_shape(self):
        mig = (Path(__file__).resolve().parent.parent / "migrations" /
               "0010_attention_lifecycle.sql").read_text(encoding="utf-8")
        self.assertIn("CREATE TABLE IF NOT EXISTS attention_actions", mig)
        self.assertIn("attention_action_events", mig)
        self.assertIn("submit_attention_action", mig)
        self.assertIn("SECURITY DEFINER", mig)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE", mig)


class TestAttentionValidation(_HttpMixin, TestHttpBehaviour):
    def test_attention_unauth_401(self):
        status, _ = self._post(
            "/api/v1/attention/actions",
            {"item_id": "task:x", "action": "acknowledge"})
        self.assertEqual(status, 401)

    def test_attention_validation_400(self):
        bad = [
            {"item_id": "bad id!", "action": "acknowledge"},
            {"item_id": "task:x", "action": "resolve"},
            {"item_id": "task:x", "action": "snooze",
             "snooze_hours": 5},
            {"item_id": "task:x", "action": "snooze"},
        ]
        for body in bad:
            status, _ = self._post("/api/v1/attention/actions", body,
                                   self._authed())
            self.assertEqual(status, 400, body)

    def test_attention_valid_shape_not_400(self):
        # DB থাকলে 200, না থাকলে 503 — validation পেরিয়েছে এটাই প্রমাণ।
        status, _ = self._post(
            "/api/v1/attention/actions",
            {"item_id": "task:x", "action": "snooze",
             "snooze_hours": 4}, self._authed())
        self.assertIn(status, (200, 503))


class TestChatReadState(_HttpMixin, TestHttpBehaviour):
    """0011: unread badge backend read-state — thread খুললে clear।"""

    def test_migration_shape(self):
        mig = (Path(__file__).resolve().parent.parent / "migrations" /
               "0011_chat_read_state.sql").read_text(encoding="utf-8")
        self.assertIn("last_read_at", mig)
        self.assertIn("CREATE OR REPLACE FUNCTION mark_chat_read", mig)
        self.assertIn("SECURITY DEFINER", mig)
        self.assertIn("direction = 'to_alex'", mig)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE", mig)
        self.assertIn("REVOKE ALL ON FUNCTION mark_chat_read", mig)

    def test_unread_count_in_payload_query(self):
        q = app.DASH_QUERIES["chat_threads"]
        self.assertIn("unread_count", q)
        self.assertIn("last_read_at", q)
        self.assertIn("pending_count", q)  # reply-pending আলাদা থাকে

    def test_read_unauth_401(self):
        status, _ = self._post("/api/v1/chat/read",
                               {"thread_key": "adiba-main"})
        self.assertEqual(status, 401)

    def test_read_validation_400(self):
        for body in ({}, {"thread_key": "bad key!"},
                     {"thread_key": 42}, {"thread_key": "x" * 81}):
            status, _ = self._post("/api/v1/chat/read", body,
                                   self._authed())
            self.assertEqual(status, 400, body)

    def test_read_valid_shape_not_400(self):
        # DB থাকলে 200/404, না থাকলে 503 — validation পেরিয়েছে।
        status, _ = self._post("/api/v1/chat/read",
                               {"thread_key": "adiba-main"},
                               self._authed())
        self.assertIn(status, (200, 404, 503))


class TestDeployHashes(unittest.TestCase):
    def test_deploy_hashes_match_files(self):
        out = app.deploy_hashes()["files"]
        for name in ("app.py", "dashboard.html", "dashboard.js",
                     "dashboard.css"):
            data = (Path(app._HERE) / name).read_bytes()
            self.assertEqual(out[name]["sha256"],
                             hashlib.sha256(data).hexdigest(), name)
            self.assertEqual(out[name]["bytes"], len(data), name)


class TestBrainTenantScopeHttp(TestHttpBehaviour):
    """ধাপ ৬: brain tenant-scope + write-inbox HTTP স্তরে।

    Bearer যাচাই monkeypatch (DB ছাড়া); vault fixture temp git repo।
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        import subprocess
        cls._vault = tempfile.mkdtemp(prefix="brain-http-vault-")
        env = dict(os.environ, GIT_AUTHOR_NAME="t",
                   GIT_AUTHOR_EMAIL="t@t", GIT_COMMITTER_NAME="t",
                   GIT_COMMITTER_EMAIL="t@t")
        subprocess.run(["git", "init", "-q", "-b", "main", cls._vault],
                       check=True, env=env)
        files = {
            "02-Company/Adiba Legacy.md": "legacy",
            "01-Alex/Personal.md": "personal",
            "tenants/alpha/Alpha Own.md": "alpha [[Beta Hidden]]",
            "tenants/beta/Beta Hidden.md": "beta",
            "shared/Shared Note.md": "shared",
        }
        for rel, text in files.items():
            full = os.path.join(cls._vault, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            Path(full).write_text(text, encoding="utf-8")
        subprocess.run(["git", "-C", cls._vault, "add", "-A"],
                       check=True, env=env)
        subprocess.run(["git", "-C", cls._vault, "commit", "-qm", "fx"],
                       check=True, env=env)
        cls._inbox = tempfile.mkdtemp(prefix="brain-http-inbox-")
        cls._old_git = app.brain_graph.BRAIN_GIT_DIR
        cls._old_inbox = app.brain_graph.BRAIN_INBOX_DIR
        cls._old_verify = app.verify_bearer_token
        app.brain_graph.BRAIN_GIT_DIR = os.path.join(cls._vault, ".git")
        app.brain_graph.BRAIN_INBOX_DIR = cls._inbox
        app.brain_graph._cache.update(commit=None, payloads={})
        principals = {
            "alpha-read-token-0000000001": ("alpha", {"brain:read"}),
            "alpha-write-token-000000001": (
                "alpha", {"brain:read", "brain:write-inbox"}),
            "alpha-noscope-token-0000001": ("alpha", {"read:own"}),
        }

        def fake_verify(raw):
            hit = principals.get(raw)
            if not hit:
                return None
            tenant, scopes = hit
            return {"kind": "agent", "tenant": tenant,
                    "agent": "alpha-agent", "actor": "alpha-agent",
                    "scopes": frozenset(scopes),
                    "token_id": "test-" + tenant,
                    "rate_limit_per_min": 10000}
        app.verify_bearer_token = fake_verify

    @classmethod
    def tearDownClass(cls):
        app.brain_graph.BRAIN_GIT_DIR = cls._old_git
        app.brain_graph.BRAIN_INBOX_DIR = cls._old_inbox
        app.brain_graph._cache.update(commit=None, payloads={})
        app.verify_bearer_token = cls._old_verify
        super().tearDownClass()

    def _bearer(self, token):
        return {"Authorization": f"Bearer {token}"}

    def _post_json(self, path, payload, headers):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method="POST",
            data=json.dumps(payload).encode(),
            headers={**headers, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_brain_unauth_401_and_no_scope_403(self):
        status, _ = self._req("/api/v1/brain")
        self.assertEqual(status, 401)
        status, body = self._req(
            "/api/v1/brain",
            headers=self._bearer("alpha-noscope-token-0000001"))
        self.assertEqual(status, 403)
        self.assertEqual(body["required_scope"], "brain:read")

    def test_brain_other_tenant_isolated(self):
        status, body = self._req(
            "/api/v1/brain",
            headers=self._bearer("alpha-read-token-0000000001"))
        self.assertEqual(status, 200)
        ids = sorted(n["id"] for n in body["nodes"] if not n["ghost"])
        self.assertEqual(ids, ["shared/Shared Note.md",
                               "tenants/alpha/Alpha Own.md"])
        self.assertNotIn("Beta Hidden", json.dumps(body))
        self.assertNotIn("Adiba Legacy", json.dumps(body))
        self.assertNotIn("Personal", json.dumps(body))

    def test_brain_owner_full_minus_personal(self):
        status, body = self._req("/api/v1/brain",
                                 headers=self._authed_headers())
        self.assertEqual(status, 200)
        self.assertIn("tenants/beta/Beta Hidden.md",
                      [n["id"] for n in body["nodes"]])
        self.assertNotIn("Personal", json.dumps(body))

    def test_brain_avatar_switcher_tenant_view(self):
        # Avatar switcher (2026-12-05): owner ?tenant=<slug> = ঠিক
        # সেই agent-এর brain; ?tenant=all = সব; agent token অন্য
        # tenant/All চাইলে 403 (read:all থাকলেও নয়)।
        old_fetch = app.fetch_tenants
        app.fetch_tenants = lambda: [
            {"slug": s, "display_name": s, "kind": "agent",
             "status": "active"} for s in ("adiba", "alpha", "beta")]
        try:
            status, body = self._req(
                "/api/v1/brain?tenant=alpha",
                headers=self._authed_headers())
            self.assertEqual(status, 200)
            ids = sorted(n["id"] for n in body["nodes"]
                         if not n["ghost"])
            self.assertEqual(ids, ["shared/Shared Note.md",
                                   "tenants/alpha/Alpha Own.md"])
            self.assertNotIn("Beta Hidden", json.dumps(body))
            self.assertNotIn("Adiba Legacy", json.dumps(body))
            self.assertEqual(body["tenant_scope"], "alpha")

            status, body = self._req(
                "/api/v1/brain?tenant=adiba",
                headers=self._authed_headers())
            self.assertEqual(status, 200)
            ids = sorted(n["id"] for n in body["nodes"]
                         if not n["ghost"])
            self.assertEqual(ids, ["02-Company/Adiba Legacy.md",
                                   "shared/Shared Note.md"])

            status, body = self._req(
                "/api/v1/brain?tenant=all",
                headers=self._authed_headers())
            self.assertEqual(status, 200)
            self.assertIn("tenants/beta/Beta Hidden.md",
                          [n["id"] for n in body["nodes"]])
            self.assertNotIn("Personal", json.dumps(body))
        finally:
            app.fetch_tenants = old_fetch
        for wanted in ("beta", "all", "adiba"):
            status, body = self._req(
                f"/api/v1/brain?tenant={wanted}",
                headers=self._bearer("alpha-read-token-0000000001"))
            self.assertEqual(status, 403, wanted)
            self.assertEqual(body["required_scope"], "read:all")
        status, _ = self._req(
            "/api/v1/brain?tenant=alpha",
            headers=self._bearer("alpha-read-token-0000000001"))
        self.assertEqual(status, 200)

    def test_write_inbox_scope_and_traversal(self):
        # scope ছাড়া 403
        status, body = self._post_json(
            "/api/v1/brain/inbox",
            {"filename": "Note.md", "content": "x"},
            self._bearer("alpha-read-token-0000000001"))
        self.assertEqual(status, 403)
        self.assertEqual(body["required_scope"], "brain:write-inbox")
        # traversal 400, অন্য tenant-এ কিছু যায়নি
        for name in ("../beta/Evil.md", "..\\Evil.md", "sub/Note.md"):
            status, _ = self._post_json(
                "/api/v1/brain/inbox",
                {"filename": name, "content": "x"},
                self._bearer("alpha-write-token-000000001"))
            self.assertEqual(status, 400, name)
        self.assertFalse(os.path.exists(
            os.path.join(self._inbox, "beta")))
        # নিজের inbox-এ 201
        status, body = self._post_json(
            "/api/v1/brain/inbox",
            {"filename": "Alpha Hello.md", "content": "hello"},
            self._bearer("alpha-write-token-000000001"))
        self.assertEqual(status, 201)
        self.assertEqual(body["path"],
                         "tenants/alpha/inbox/Alpha Hello.md")
        self.assertTrue(os.path.exists(os.path.join(
            self._inbox, "alpha", "inbox", "Alpha Hello.md")))
        # overwrite 409
        status, _ = self._post_json(
            "/api/v1/brain/inbox",
            {"filename": "Alpha Hello.md", "content": "again"},
            self._bearer("alpha-write-token-000000001"))
        self.assertEqual(status, 409)


class TestAudit20261205Fixes(_HttpMixin, TestHttpBehaviour):
    """Backend audit 2026-12-05 18:23 regression: SSE revoke,
    HEAD health auth, negative Content-Length।"""

    def test_head_health_auth_configured(self):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/v1/health",
            method="HEAD")
        with urllib.request.urlopen(req, timeout=5) as r:
            self.assertEqual(r.status, 200)

    def test_negative_content_length_400(self):
        import socket
        with socket.create_connection(("127.0.0.1", self.port),
                                      timeout=5) as sock:
            sock.sendall(
                b"POST /api/v1/login HTTP/1.1\r\nHost: x\r\n"
                b"Content-Length: -5\r\nConnection: close\r\n\r\n")
            resp = sock.recv(4096).decode("utf-8", "replace")
        self.assertIn(" 400 ", resp.splitlines()[0])

    def test_sse_revoked_token_not_authorized(self):
        handler = object.__new__(app.Handler)
        handler.headers = {"Authorization":
                           "Bearer revoked-token-00000000001"}
        orig = app.verify_bearer_token
        app.verify_bearer_token = lambda raw: None
        try:
            principal = {"kind": "agent", "tenant": "brother",
                         "agent": "brother",
                         "scopes": frozenset({"read:own"})}
            self.assertFalse(
                handler._sse_still_authorized(principal))
        finally:
            app.verify_bearer_token = orig

    def test_sse_owner_session_checked(self):
        handler = object.__new__(app.Handler)
        handler.headers = {"Cookie": "adiba_session=bad.bad"}
        self.assertFalse(handler._sse_still_authorized(
            dict(app.OWNER_PRINCIPAL)))


if __name__ == "__main__":
    unittest.main()
