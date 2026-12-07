"""Dashboard automation ধাপ ১+২ regression (0030, Alex 2026-12-05)।

Static migration check (trigger engine, Tier C decision-card-only,
pause/cap/duplicate, quick dispatch receipt, RLS, door grants) +
আসল HTTP gate (unauth/agent/owner/origin/secret)। আসল DB আচরণ
(engine run, pause proof, receipt) VPS live test-এ — report দেখো।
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
    "backend_app_automation", ROOT / "api" / "app.py")
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0030(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0030_dashboard_automation.sql")
        cls.down = read("migrations/0030_dashboard_automation_down.sql")
        cls.app = read("api/app.py")
        cls.runner = read("migrations/apply_migrations.py")

    def test_tables_rls_and_origin(self):
        for table in ("automation_settings", "automation_events"):
            self.assertIn(f"CREATE TABLE IF NOT EXISTS {table}", self.sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", self.sql)
        self.assertIn("GRANT SELECT ON %I TO adiba_api", self.sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api",
                      self.sql)
        self.assertIn("ADD COLUMN IF NOT EXISTS origin", self.sql)
        self.assertIn("trigger_reason", self.sql)
        self.assertIn("'manual','auto','alex_dispatch'", self.sql)

    def test_trigger_engine_all_five_triggers(self):
        self.assertIn("CREATE OR REPLACE FUNCTION run_automation_triggers",
                      self.sql)
        for trigger in ("gate_change", "stale", "queue_pressure",
                        "schedule", "quality_fail"):
            self.assertIn(f"'{trigger}'", self.sql)
        # stale guard-এর একই deterministic key (duplicate নয়)
        self.assertIn("'stale-escalation-'", self.sql)
        self.assertIn("sha256(", self.sql)
        # queue threshold >3, schedule Dhaka, quality convention
        self.assertIn("HAVING count(*) > 3", self.sql)
        self.assertIn("Asia/Dhaka", self.sql)
        self.assertIn("quality-gate:%FAIL%", self.sql)
        # প্রতিটা auto task-এ reason
        self.assertIn("trigger_reason", self.sql)
        self.assertIn("'automation-engine'", self.sql)

    def test_tier_c_never_auto(self):
        self.assertIn("automation_decision_card", self.sql)
        self.assertIn("'tier_c', 'pending'", self.sql)
        self.assertIn("ready_for_test", self.sql)
        self.assertIn("automation_tier_c_text", self.sql)
        # engine adiba_api-কে নয়; শুধু দুটো সরু দরজা
        self.assertIn("REVOKE EXECUTE ON FUNCTION "
                      "run_automation_triggers(TEXT)", self.sql)
        self.assertIn("GRANT EXECUTE ON FUNCTION\n"
                      "            quick_dispatch_task", self.sql)
        self.assertIn("set_automation_pause(BOOLEAN,TEXT)\n"
                      "            TO adiba_api", self.sql)

    def test_pause_cap_duplicate(self):
        self.assertIn("daily_cap   INT NOT NULL DEFAULT 30", self.sql)
        self.assertIn("skipped_paused", self.sql)
        self.assertIn("skipped_cap", self.sql)
        self.assertIn("ON CONFLICT (tenant_id, task_key) DO NOTHING",
                      self.sql)
        self.assertIn("CREATE OR REPLACE FUNCTION set_automation_pause",
                      self.sql)
        self.assertIn("v_actor NOT IN ('Alex','Adiba')", self.sql)

    def test_quick_dispatch_door(self):
        self.assertIn("CREATE OR REPLACE FUNCTION quick_dispatch_task",
                      self.sql)
        self.assertIn("owner_only", self.sql)
        self.assertIn("'Alex', 'Adiba',", self.sql)
        self.assertIn("INSERT INTO receipts", self.sql)
        self.assertIn("secret_like_text", self.sql)
        self.assertIn("'alex_dispatch', 'quick_dispatch'", self.sql)
        # Tier C dispatch = gate + decision card, execute নয়
        self.assertIn("THEN 'alex_tier_c'", self.sql)

    def test_runner_worker_timer_down(self):
        self.assertIn('("0030", "dashboard_automation"', self.runner)
        worker = read("worker/automation_triggers.py")
        self.assertIn("run_automation_triggers('adiba')", worker)
        timer = read("deploy/adiba-automation-triggers.timer")
        self.assertIn("OnUnitActiveSec=5min", timer)
        self.assertIn("DROP TABLE IF EXISTS automation_settings",
                      self.down)
        # down ইতিহাস মোছে না
        self.assertNotIn("DROP COLUMN", self.down)

    def test_idle_backlog_trigger_0037(self):
        sql = read("migrations/0037_automation_idle_backlog.sql")
        down = read("migrations/0037_automation_idle_backlog_down.sql")
        # নতুন দুটো trigger_type, CHECK প্রশস্ত
        for trigger in ("team_idle", "backlog_low"):
            self.assertIn(f"'{trigger}'", sql)
        self.assertIn("tasks_trigger_type_check", sql)
        self.assertIn("automation_events_trigger_type_check", sql)
        # core ৫ trigger অপরিবর্তিত: rename + wrapper core ডাকে
        self.assertIn("RENAME TO run_automation_triggers_core", sql)
        self.assertIn("run_automation_triggers_core(p_tenant)", sql)
        # idle সংজ্ঞা: standing team, open task নেই, run-এ সর্বোচ্চ ৩
        self.assertIn("tm.is_standing", sql)
        self.assertIn("t.status <> 'সম্পন্ন'", sql)
        self.assertIn("LIMIT 3", sql)
        # backlog সংজ্ঞা: Ready < ৩, pipeline সংখ্যা reason-এ
        self.assertIn("s.stage = 'ready'", sql)
        self.assertIn(") < 3", sql)
        self.assertIn("pipeline_count", sql)
        # duplicate guard: open-exists + deterministic daily key
        self.assertIn("'automation:team_idle:'", sql)
        self.assertIn("'automation:backlog_low:'", sql)
        self.assertIn("'auto-idle-' || r.team_key || '-' || v_day", sql)
        self.assertIn("'auto-backlog-' || r.space_key || '-' || v_day",
                      sql)
        # why-created reason + Tier C সীমা description-এ
        self.assertIn("Team idle: ", sql)
        self.assertIn("Project ready backlog low: ", sql)
        self.assertIn("Demo Gate LOCKED", sql)
        # pause/cap পথ: automation_create_task reuse (নতুন পথ নয়)
        self.assertEqual(sql.count("automation_create_task("), 2)
        # engine adiba_api-কে নয়, core-ও নয়
        self.assertIn("REVOKE EXECUTE ON FUNCTION "
                      "run_automation_triggers(TEXT)", sql)
        self.assertIn("run_automation_triggers_core(TEXT)\n"
                      "            FROM adiba_api", sql)
        # runner + down (core ফেরত, ইতিহাস মোছে না)
        self.assertIn('("0037", "automation_idle_backlog"', self.runner)
        self.assertIn("RENAME TO run_automation_triggers;", down)
        self.assertNotIn("DROP TABLE", down)
        # dashboard label + worker docstring
        js = read("api/dashboard.js")
        self.assertIn('team_idle:"Team idle"', js)
        self.assertIn('backlog_low:"Backlog low"', js)
        worker = read("worker/automation_triggers.py")
        self.assertIn("team idle / project Ready backlog <3", worker)

    def test_api_endpoints(self):
        for needle in ("/api/v1/automation/quick-dispatch",
                       "/api/v1/automation/pause",
                       "submit_quick_dispatch",
                       "submit_automation_pause",
                       '"automation_settings"',
                       '"automation_counts"',
                       '"automation_events"',
                       "t.origin"):
            self.assertIn(needle, self.app)


class TestAutomationHttpGates(unittest.TestCase):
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
            "submit_quick_dispatch", "submit_automation_pause",
            "verify_bearer_token")}

        def fake_dispatch(title, detail, team_key, priority, list_key,
                          principal=None):
            self.calls.append(("dispatch", title, team_key,
                               principal["kind"]))
            return 200, {"ok": True, "result": {
                "board_task_key": "alex-dispatch-test",
                "owner_team": "Frontend Team", "tier_c": False,
                "receipt": "Received by Adiba; routed to Frontend Team"}}

        def fake_pause(paused, reason, principal=None):
            self.calls.append(("pause", paused, principal["kind"]))
            return 200, {"ok": True, "result": {"paused": paused}}

        app.submit_quick_dispatch = fake_dispatch
        app.submit_automation_pause = fake_pause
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

    def _owner(self):
        return {"Cookie": f"{app.SESSION_COOKIE}={app.make_session()}"}

    def test_dispatch_unauth_401(self):
        status, _ = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "Fix the dashboard card"})
        self.assertEqual(status, 401)
        self.assertEqual(self.calls, [])

    def test_dispatch_agent_token_403(self):
        status, _ = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "Fix the dashboard card"},
            {"Authorization": "Bearer unit-test-dummy-token-123456"})
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_pause_agent_token_403(self):
        status, _ = self._req(
            "POST", "/api/v1/automation/pause", {"paused": True},
            {"Authorization": "Bearer unit-test-dummy-token-123456"})
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_dispatch_bad_origin_403(self):
        status, _ = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "Fix the dashboard card"},
            {**self._owner(), "Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        self.assertEqual(self.calls, [])

    def test_dispatch_owner_ok_receipt(self):
        status, payload = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "Fix the dashboard card", "team_key": "frontend"},
            self._owner())
        self.assertEqual(status, 200)
        self.assertIn("Received by Adiba",
                      payload["result"]["receipt"])
        self.assertEqual(self.calls[0][0], "dispatch")
        self.assertEqual(self.calls[0][3], "owner")

    def test_dispatch_secret_and_short_title_400(self):
        status, _ = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "my password is hunter2 please store it"},
            self._owner())
        self.assertEqual(status, 400)
        status, _ = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "hi"}, self._owner())
        self.assertEqual(status, 400)
        self.assertEqual(self.calls, [])

    def test_dispatch_bengali_title_400_clear_message(self):
        # Title English-only guard (0070): Bengali title DB-তে
        # যাওয়ার আগেই 400 + পরিষ্কার UI বার্তা, dispatch হয় না।
        status, payload = self._req(
            "POST", "/api/v1/automation/quick-dispatch",
            {"title": "ড্যাশবোর্ড কার্ড ঠিক করো"}, self._owner())
        self.assertEqual(status, 400)
        self.assertIn("professional English only", payload["error"])
        self.assertEqual(self.calls, [])

    def test_pause_owner_ok_and_bad_body_400(self):
        status, payload = self._req(
            "POST", "/api/v1/automation/pause",
            {"paused": True, "reason": "test"}, self._owner())
        self.assertEqual(status, 200)
        self.assertTrue(payload["result"]["paused"])
        status, _ = self._req(
            "POST", "/api/v1/automation/pause",
            {"paused": "yes"}, self._owner())
        self.assertEqual(status, 400)


class TestMigration0046AssignSweep(unittest.TestCase):
    """0046: assign বাধ্যতামূলক + 30m unassigned sweep (2026-12-05)।"""

    @classmethod
    def setUpClass(cls):
        cls.sql = read(
            "migrations/0046_automation_assign_unassigned_sweep.sql")
        cls.down = read(
            "migrations/0046_automation_assign_unassigned_sweep_down.sql")
        cls.runner = read("migrations/apply_migrations.py")

    def test_assign_mandatory(self):
        self.assertIn("skipped_unassigned", self.sql)
        self.assertIn("RETURN 'unassigned'", self.sql)
        self.assertNotIn("CASE WHEN v_team_name IS NULL", self.sql)

    def test_unassigned_sweep_30m_parked_not_completed(self):
        self.assertIn("interval '30 minutes'", self.sql)
        self.assertIn("status = 'parked'", self.sql)
        self.assertIn("auto_closed_unassigned", self.sql)
        self.assertIn("origin = 'auto'", self.sql)
        # sweep সম্পন্ন বসায় না
        sweep = self.sql.split("unassigned sweep")[1].split(
            "run_automation_triggers_core(p_tenant)")[0]
        self.assertNotIn("status = 'সম্পন্ন'", sweep)

    def test_parked_aware_guards_and_runner(self):
        # schedule x2 + idle x2 + backlog x1
        self.assertEqual(
            self.sql.count("status NOT IN ('সম্পন্ন','parked')"), 5)
        self.assertIn('"0046", "automation_assign_unassigned_sweep"',
                      self.runner)
        self.assertIn("CREATE OR REPLACE FUNCTION automation_create_task",
                      self.down)


if __name__ == "__main__":
    unittest.main()
