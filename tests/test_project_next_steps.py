"""Project Next Steps backend regression (0028, Alex 2026-12-05 রাত)।

Static migration check + fetch shape (mock queries) + আসল HTTP gate
(unauth/agent/owner/origin)। আসল DB আচরণ (dispatch idempotent,
Ready-only, WIP, stage-skip refuse, completed sync, RLS) VPS live
test-এ প্রমাণিত — report দেখো।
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
    "backend_app_next_steps", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0028(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0028_project_next_steps.sql")
        cls.down = read("migrations/0028_project_next_steps_down.sql")
        cls.app = read("api/app.py")

    def test_table_and_rls(self):
        self.assertIn("CREATE TABLE IF NOT EXISTS project_next_steps",
                      self.sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", self.sql)
        self.assertIn("GRANT SELECT ON %I TO adiba_api", self.sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api",
                      self.sql)
        self.assertIn("trg_board_notify", self.sql)
        # শুধু Mentor 01/02/03 project; system bucket নয়
        self.assertIn("'mentor-01','mentor-02','mentor-03'", self.sql)
        # done হলে evidence বাধ্যতামূলক (CHECK)
        self.assertIn("btrim(completion_evidence) <> ''", self.sql)

    def test_dispatch_door(self):
        self.assertIn(
            "CREATE OR REPLACE FUNCTION dispatch_project_next_step",
            self.sql)
        self.assertIn("SECURITY DEFINER", self.sql)
        self.assertIn("owner_only", self.sql)
        self.assertIn("next_step_not_ready", self.sql)
        self.assertIn("r.space_key || '-main'", self.sql)
        self.assertIn("'Alex', 'Adiba', 'dispatch'", self.sql)
        self.assertIn("'Adiba', r.owner_team_key, 'dispatch'", self.sql)
        self.assertIn("already_dispatched", self.sql)
        self.assertIn(
            "GRANT EXECUTE ON FUNCTION dispatch_project_next_step(TEXT)",
            self.sql)

    def test_pipeline_and_sync_doors_not_for_api(self):
        for fn in ("advance_project_next_step",
                   "reconcile_project_next_steps",
                   "generate_project_next_steps"):
            self.assertIn(f"CREATE OR REPLACE FUNCTION {fn}", self.sql)
        self.assertIn("next_step_stage_skip", self.sql)
        self.assertIn("next_step_wip_limit", self.sql)
        self.assertIn("next_step_ready_limit", self.sql)
        self.assertIn("evidence_required", self.sql)
        self.assertIn("needs curation", self.sql)
        self.assertIn("trg_next_step_sync", self.sql)
        for fn in ("advance_project_next_step(TEXT,TEXT,TEXT)",
                   "reconcile_project_next_steps()",
                   "generate_project_next_steps()"):
            self.assertIn(f"REVOKE EXECUTE ON FUNCTION\n            {fn}"
                          if "advance" in fn else
                          f"REVOKE EXECUTE ON FUNCTION {fn}", self.sql)

    def test_seed_real_mentor_state(self):
        for key in ("m01-candidate-register-gate",
                    "m01-stop-invalidation-evidence",
                    "m02-oc1-oc2-mama-decision",
                    "m02-fidelity-holdout-labeling",
                    "m03-batch-b-targeted-transcript",
                    "m03-double-extraction-pilot"):
            self.assertIn(key, self.sql)
        self.assertIn("kappa 0.871", self.sql)
        self.assertIn("READY_FOR_TEST ০", self.sql)
        self.assertIn("Demo Gate LOCKED", self.sql)
        # migration আবার চললে stage/dispatch state মুছবে না
        self.assertNotIn("stage=EXCLUDED.stage", self.sql)
        self.assertNotIn("guaranteed", self.sql.lower())

    def test_runner_and_down(self):
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0027", "device_mem_balloon"', runner)
        self.assertIn('"0028", "project_next_steps"', runner)
        self.assertLess(runner.index('"0027"'), runner.index('"0028"'))
        self.assertIn("DROP TABLE IF EXISTS project_next_steps", self.down)
        self.assertIn("DELETE FROM schema_migrations "
                      "WHERE version = '0028'", self.down)

    def test_dispatch_working_fix_0031(self):
        # Alex bug 2026-12-05 23:07: dispatch পাওয়া/0-তে আটকে ছিল
        sql = read("migrations/0031_next_step_dispatch_working.sql")
        self.assertIn("'চলছে', r.owner_team_key", sql)
        self.assertIn("SET stage='running'", sql)
        self.assertIn("'stage', 'running'", sql)
        self.assertIn("owner_only", sql)
        self.assertIn("next_step_not_ready", sql)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0031", "next_step_dispatch_working"', runner)
        self.assertLess(runner.index('"0030"'), runner.index('"0031"'))

    def test_api_endpoints_and_worker(self):
        for token in ('"/api/v1/projects/next-steps"',
                      '"/api/v1/projects/next-steps/dispatch"',
                      "SELECT dispatch_project_next_step(%s)",
                      "self._require_owner()"):
            self.assertIn(token, self.app)
        worker = read("worker/project_next_steps_generate.py")
        self.assertIn("reconcile_project_next_steps()", worker)
        self.assertIn("generate_project_next_steps()", worker)
        timer = read("deploy/adiba-project-next-steps.timer")
        self.assertIn("Asia/Dhaka", timer)


class TestFetchShape(unittest.TestCase):
    def test_grouping_completed_hidden_and_progress(self):
        rows = [
            {"key": "m01-a", "space_key": "mentor-01",
             "mentor_id": "MENTOR-001", "stage": "ready"},
            {"key": "m01-b", "space_key": "mentor-01",
             "mentor_id": "MENTOR-001", "stage": "research"},
            {"key": "m01-c", "space_key": "mentor-01",
             "mentor_id": "MENTOR-001", "stage": "done",
             "completion_evidence": "report.md"},
            {"key": "m02-a", "space_key": "mentor-02",
             "mentor_id": "MENTOR-002", "stage": "running"},
            {"key": "sys-a", "space_key": "backend-infra",
             "mentor_id": None, "stage": "ready"},
        ]
        orig = app._run_queries
        app._run_queries = lambda q, p=None, v=None: {
            "generated_at": "2026-12-05T17:00:00+00:00",
            "_items": list(rows)}
        try:
            payload = app.fetch_project_next_steps(app.OWNER_PRINCIPAL)
        finally:
            app._run_queries = orig
        self.assertEqual([p["space_key"] for p in payload["projects"]],
                         ["mentor-01", "mentor-02"])
        m01 = payload["projects"][0]
        # completed মূল list-এ নেই, history-তে আছে
        self.assertEqual([i["key"] for i in m01["items"]],
                         ["m01-a", "m01-b"])
        self.assertEqual([i["key"] for i in m01["completed"]], ["m01-c"])
        self.assertEqual(m01["completed_count"], 1)
        self.assertEqual(m01["progress"]["next_done"], 1)
        self.assertEqual(m01["progress"]["next_total"], 3)
        self.assertEqual(m01["progress"]["next_pct"], 33)
        self.assertEqual(m01["progress"]["stage_counts"]["ready"], 1)
        self.assertEqual(m01["progress"]["stage_counts"]["done"], 1)

    def test_db_failure_is_none_not_fabricated(self):
        orig = app._run_queries
        app._run_queries = lambda q, p=None, v=None: None
        try:
            self.assertIsNone(
                app.fetch_project_next_steps(app.OWNER_PRINCIPAL))
        finally:
            app._run_queries = orig


class TestHttpGates(unittest.TestCase):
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
            "submit_project_next_step_dispatch",
            "fetch_project_next_steps", "verify_bearer_token")}

        def fake_dispatch(item_key, principal=None):
            self.calls.append((item_key, principal["kind"]))
            return 200, {"ok": True, "result": {
                "item_key": item_key, "stage": "dispatched",
                "board_task_key": "next-" + item_key,
                "already_dispatched": False}}

        app.submit_project_next_step_dispatch = fake_dispatch
        app.fetch_project_next_steps = lambda principal=None, view=None: {
            "projects": [], "generated_at": "2026-12-05T17:00:00+00:00"}
        app.verify_bearer_token = lambda token: {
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

    def test_get_unauth_401(self):
        status, _ = self._req("GET", "/api/v1/projects/next-steps")
        self.assertEqual(status, 401)

    def test_get_owner_shape(self):
        status, payload = self._req("GET", "/api/v1/projects/next-steps",
                                    headers=self._owner_cookie())
        self.assertEqual(status, 200)
        self.assertIn("projects", payload)

    def test_dispatch_agent_token_403(self):
        status, _ = self._req(
            "POST", "/api/v1/projects/next-steps/dispatch",
            {"item_key": "m01-candidate-register-gate"},
            {"Authorization": "Bearer dummy-agent-token-0123456789"})
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_dispatch_unauth_401(self):
        status, _ = self._req(
            "POST", "/api/v1/projects/next-steps/dispatch",
            {"item_key": "m01-x"})
        self.assertEqual(status, 401)
        self.assertEqual(self.calls, [])

    def test_dispatch_bad_origin_403(self):
        headers = {**self._owner_cookie(),
                   "Origin": "https://evil.example"}
        status, _ = self._req(
            "POST", "/api/v1/projects/next-steps/dispatch",
            {"item_key": "m01-x"}, headers)
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_dispatch_owner_ok_and_bad_key_400(self):
        status, payload = self._req(
            "POST", "/api/v1/projects/next-steps/dispatch",
            {"item_key": "m01-candidate-register-gate"},
            {**self._owner_cookie(),
             "Origin": "https://board.junno.qzz.io"})
        self.assertEqual(status, 200)
        self.assertEqual(payload["result"]["board_task_key"],
                         "next-m01-candidate-register-gate")
        status, _ = self._req(
            "POST", "/api/v1/projects/next-steps/dispatch",
            {"item_key": "Bad Key!"}, self._owner_cookie())
        self.assertEqual(status, 400)


if __name__ == "__main__":
    unittest.main()
