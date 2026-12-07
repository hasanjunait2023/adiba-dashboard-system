"""Goal page backend regression (0024, Alex 2026-12-05 18:27/18:29)।

Static migration check + fetch_goal shape (mock queries) + আসল HTTP
gate (unauth/agent/owner/origin)। আসল DB আচরণ (dispatch idempotent,
chain, RLS) VPS live test-এ প্রমাণিত — report দেখো।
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
spec = importlib.util.spec_from_file_location(
    "backend_app_goal", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0024(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0024_goal_page.sql")
        cls.down = read("migrations/0024_goal_page_down.sql")
        cls.app = read("api/app.py")

    def test_tables_and_rls(self):
        for table in ("goal_roadmap_steps", "goal_founder_office",
                      "goal_recommendations", "goal_tasks",
                      "goal_plan_items"):
            self.assertIn(f"CREATE TABLE IF NOT EXISTS {table}", self.sql)
            self.assertIn(f"'{table}'", self.sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", self.sql)
        # adiba_api read-only: SELECT মাত্র, write revoke
        self.assertIn("GRANT SELECT ON %I TO adiba_api", self.sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api",
                      self.sql)

    def test_dispatch_door(self):
        self.assertIn("CREATE OR REPLACE FUNCTION dispatch_goal_task",
                      self.sql)
        self.assertIn("SECURITY DEFINER", self.sql)
        self.assertIn("owner_only", self.sql)
        self.assertIn("'operations-main'", self.sql)
        self.assertIn("'Alex', 'Adiba', 'dispatch'", self.sql)
        self.assertIn("'Adiba', v_team, 'dispatch'", self.sql)
        self.assertIn("already_dispatched", self.sql)
        # decision-prep board gate Tier C, কিন্তু preparation মাত্র
        self.assertIn("THEN 'alex_tier_c'", self.sql)
        self.assertIn("GRANT EXECUTE ON FUNCTION dispatch_goal_task(TEXT)",
                      self.sql)

    def test_generation_door_not_for_api(self):
        self.assertIn("CREATE OR REPLACE FUNCTION generate_goal_plan",
                      self.sql)
        self.assertIn("needs curation", self.sql)
        self.assertIn(
            "REVOKE EXECUTE ON FUNCTION generate_goal_plan(TEXT,TEXT,TEXT)",
            self.sql)

    def test_seed_honest(self):
        # ১০ Founder Office role, roadmap locked ধাপ, সৎ সংখ্যা
        for role in ("Owner Researcher", "Mentor / Coach",
                     "Desire / Dream Keeper", "Guide", "Business Thinker",
                     "Engine Thinker", "Project Thinker", "Idea Scout",
                     "Internet Watcher", "Reporter"):
            self.assertIn(role, self.sql)
        self.assertIn("READY_FOR_TEST = 0", self.sql)
        self.assertIn("Demo Gate LOCKED", self.sql)
        self.assertIn("'master-goal'", self.sql)
        for source in ("'Founder Office'", "'Research'"):
            self.assertIn(source, self.sql)
        # fabricated profit দাবি নয়
        self.assertNotIn("guaranteed", self.sql.lower())

    def test_runner_and_down(self):
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0024", "goal_page"', runner)
        self.assertLess(runner.index('"0023"'), runner.index('"0024"'))
        self.assertIn("DROP TABLE IF EXISTS goal_plan_items", self.down)
        self.assertIn("DELETE FROM schema_migrations "
                      "WHERE version = '0024'", self.down)

    def test_api_endpoints(self):
        for token in ('"/api/v1/goal"',
                      '"/api/v1/goal/tasks/dispatch"',
                      "SELECT dispatch_goal_task(%s)",
                      "self._require_owner()"):
            self.assertIn(token, self.app)


class TestFetchGoalShape(unittest.TestCase):
    def test_shape_and_plan_buckets(self):
        fake = {
            "generated_at": "2026-12-05T12:00:00+00:00",
            "roadmap": [{"key": "mentor-validation", "status": "current"}],
            "founder_office": [{"key": "guide"}],
            "recommendations": [{"key": "mentor-critical-path",
                                 "source_team": "Founder Office"}],
            "tasks": [{"key": "mentor01-mechanical-rules",
                       "status": "available", "board_task_key": None}],
            "_plan": [
                {"key": "m1", "period": "month",
                 "period_label": "2026-12", "parent_key": "master-goal"},
                {"key": "w-old", "period": "week",
                 "period_label": "2026-W48", "parent_key": "m1"},
                {"key": "w1", "period": "week",
                 "period_label": "2026-W49", "parent_key": "m1"},
                {"key": "d1", "period": "day",
                 "period_label": "2026-12-05", "parent_key": "w1"},
            ],
        }
        orig = app._run_queries
        app._run_queries = lambda q, p=None, v=None: dict(fake)
        try:
            payload = app.fetch_goal(app.OWNER_PRINCIPAL)
        finally:
            app._run_queries = orig
        self.assertEqual(payload["goal"]["engines_validated"], 0)
        self.assertEqual(payload["goal"]["demo_trades"], 0)
        self.assertEqual(payload["goal"]["revenue_usd"], 0)
        self.assertEqual(payload["goal"]["demo_gate"], "LOCKED")
        self.assertEqual(payload["goal"]["target_usd"], 500000)
        self.assertEqual([i["key"] for i in payload["plan"]["months"]],
                         ["m1"])
        # পুরনো সপ্তাহ বাদ, শুধু সর্বশেষ week
        self.assertEqual([i["key"] for i in payload["plan"]["weeks"]],
                         ["w1"])
        self.assertEqual([i["key"] for i in payload["plan"]["today"]],
                         ["d1"])
        for key in ("roadmap", "founder_office", "recommendations",
                    "tasks"):
            self.assertTrue(payload[key], key)


class TestGoalHttpGates(unittest.TestCase):
    """আসল HTTP server; DB door mock, principal/origin gate আসল।"""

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
            "submit_goal_dispatch", "fetch_goal", "verify_bearer_token")}

        def fake_dispatch(task_key, principal=None):
            self.calls.append((task_key, principal["kind"]))
            return 200, {"ok": True, "result": {
                "task_key": task_key, "status": "dispatched",
                "board_task_key": "goal-" + task_key,
                "already_dispatched": False}}

        app.submit_goal_dispatch = fake_dispatch
        app.fetch_goal = lambda principal=None: {
            "goal": dict(app.GOAL_SUMMARY), "roadmap": [],
            "founder_office": [], "recommendations": [], "tasks": [],
            "plan": {"months": [], "weeks": [], "today": []}}
        app.verify_bearer_token = lambda raw: {
            "kind": "agent", "tenant": "hermes", "agent": "hermes",
            "actor": "hermes", "token_id": "t1",
            "rate_limit_per_min": 600,
            "scopes": frozenset({"read:own", "write:own",
                                 "admin:access"})}

    def tearDown(self):
        for name, fn in self._orig.items():
            setattr(app, name, fn)

    def _req(self, method, path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", data=data,
            method=method,
            headers={"Content-Type": "application/json",
                     **(headers or {})})
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read())
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def _owner_cookie(self):
        return {"Cookie": f"{app.SESSION_COOKIE}={app.make_session()}"}

    def test_get_goal_unauth_401(self):
        status, _ = self._req("GET", "/api/v1/goal")
        self.assertEqual(status, 401)

    def test_get_goal_owner_shape(self):
        status, payload = self._req("GET", "/api/v1/goal",
                                    headers=self._owner_cookie())
        self.assertEqual(status, 200)
        for key in ("goal", "roadmap", "founder_office",
                    "recommendations", "tasks", "plan"):
            self.assertIn(key, payload)
        self.assertEqual(set(payload["plan"]),
                         {"months", "weeks", "today"})

    def test_dispatch_agent_token_403(self):
        # admin:access scope থাকলেও agent token owner নয়
        status, _ = self._req(
            "POST", "/api/v1/goal/tasks/dispatch",
            {"task_key": "mentor01-mechanical-rules"},
            {"Authorization": "Bearer dummy-agent-token-1234567890"})
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_dispatch_unauth_401(self):
        status, _ = self._req("POST", "/api/v1/goal/tasks/dispatch",
                              {"task_key": "x-task"})
        self.assertEqual(status, 401)
        self.assertEqual(self.calls, [])

    def test_dispatch_bad_origin_403(self):
        headers = {**self._owner_cookie(),
                   "Origin": "https://evil.example"}
        status, _ = self._req("POST", "/api/v1/goal/tasks/dispatch",
                              {"task_key": "x-task"}, headers)
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_dispatch_owner_ok_and_bad_key_400(self):
        status, payload = self._req(
            "POST", "/api/v1/goal/tasks/dispatch",
            {"task_key": "d-20261205-mama-sla-check"},
            {**self._owner_cookie(),
             "Origin": "https://board.junno.qzz.io"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["result"]["board_task_key"],
                         "goal-d-20261205-mama-sla-check")
        status, _ = self._req(
            "POST", "/api/v1/goal/tasks/dispatch",
            {"task_key": "Bad Key!"}, self._owner_cookie())
        self.assertEqual(status, 400)


if __name__ == "__main__":
    unittest.main()
