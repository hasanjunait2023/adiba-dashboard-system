"""A-to-Z ধাপ ৫ static + unit regression (0016 cross-task bus)।

আসল DB আচরণের প্রমাণ cross_task_pentest.sh-এ (test DB)।
"""

import importlib.util
import sys
import unittest
from pathlib import Path
from urllib.parse import parse_qs

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0016(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0016_cross_tasks.sql")
        cls.down = read("migrations/0016_cross_tasks_down.sql")
        cls.app = read("api/app.py")

    def test_table_and_statuses(self):
        for token in ("CREATE TABLE IF NOT EXISTS cross_tasks",
                      "from_tenant", "to_tenant", "title", "body",
                      "'pending','accepted','rejected','done'",
                      "CHECK (from_tenant <> to_tenant)"):
            self.assertIn(token, self.sql)

    def test_tier_c_structurally_impossible(self):
        # trading/tier_c/account field নেই; marker CHECK আছে
        for banned in ("trading_", "tier_c BOOLEAN", "account_id",
                       "order_id", "engine_id"):
            self.assertNotIn(banned, self.sql)
        self.assertIn("execute[_ -]?trade", self.sql)
        self.assertIn("place[_ -]?order", self.sql)
        # trading scope catalog-এ নেই (0014 + app)
        self.assertNotIn("trading:", self.app.split("SCOPE_CATALOG")[1]
                         .split(")")[0])

    def test_rls_sender_receiver_only(self):
        self.assertIn("ALTER TABLE cross_tasks FORCE ROW LEVEL SECURITY",
                      self.sql)
        self.assertIn("IN (from_tenant, to_tenant)", self.sql)
        self.assertIn("GRANT SELECT ON cross_tasks", self.sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE ON cross_tasks",
                      self.sql)

    def test_receiver_only_decide(self):
        self.assertIn("not_receiver", self.sql)
        self.assertIn("cross_task_not_found", self.sql)
        self.assertIn("invalid_transition", self.sql)

    def test_pair_and_tenant_kill_switch(self):
        for token in ("cross_task_pair_blocks", "pair_blocked",
                      "admin_block_cross_pair",
                      "admin_unblock_cross_pair",
                      "admin_set_tenant_status",
                      "adiba_suspend_forbidden", "TENANT_SUSPENDED"):
            self.assertIn(token, self.sql)
        # admin দরজা শুধু Alex actor
        self.assertGreaterEqual(self.sql.count("app_require_alex()"), 3)

    def test_runner_and_down(self):
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0016", "cross_tasks"', runner)
        self.assertLess(runner.index('"0015"'), runner.index('"0016"'))
        self.assertIn("DROP TABLE IF EXISTS cross_tasks", self.down)
        self.assertIn("DELETE FROM schema_migrations WHERE version = '0016'",
                      self.down)

    def test_api_endpoints_and_scopes(self):
        # create task:delegate, decide write:own, list read:own
        self.assertIn('self._require_scope("task:delegate")', self.app)
        self.assertIn("/api/v1/cross-tasks", self.app)
        # 0084-এর পর route-এ block/unblock যোগ হয়েছে (stale assert fix,
        # checker condition 1, 2026-12-06); sender-cancel এখনো নেই
        self.assertIn("(accept|reject|done|block|unblock)", self.app)
        self.assertIn("cross_task_create(%s", self.app)
        self.assertIn("cross_task_decide(%s", self.app)
        self.assertIn("/api/v1/access/tenants/status", self.app)
        self.assertIn("/api/v1/access/cross-pairs/block", self.app)

    def test_sender_cancel_option_b(self):
        # 0092: cancelled terminal, pending-only, sender-only,
        # scope task:delegate, error branch ক্রম (checker cond. 2)
        mig = read("migrations/0092_cross_task_sender_cancel.sql")
        down = read("migrations/0092_cross_task_sender_cancel_down.sql")
        runner = read("migrations/apply_migrations.py")
        dash = read("api/dashboard.js")
        for token in ("'cancelled'", "cross_task_cancel",
                      "not_sender", "cancel_reason_required",
                      "CROSS_TASK_CANCELLED",
                      "cancelled_without_reason",
                      "WHEN 'cancelled' THEN 'parked'",
                      "REVOKE ALL ON FUNCTION cross_task_cancel",
                      "GRANT EXECUTE ON FUNCTION cross_task_cancel"):
            self.assertIn(token, mig)
        # শুধু pending→cancelled; accepted/blocked থেকে নয়
        self.assertIn("'accepted','rejected','cancelled'", mig)
        self.assertNotIn("'blocked','done','cancelled'", mig)
        # down fail-closed: cancelled row থাকলে refuse, delete নয়
        self.assertIn("status = 'cancelled'", down)
        self.assertIn("REFUSED", down)
        self.assertNotIn("DELETE FROM cross_tasks", down)
        self.assertIn('"0092", "cross_task_sender_cancel"', runner)
        # API: status filter blocked+cancelled, cancel route+scope
        self.assertIn('"blocked",\n                       "rejected", "done", "cancelled"',
                      self.app)
        self.assertIn(r"/api/v1/cross-tasks/([0-9a-f-]{36})/cancel",
                      self.app)
        self.assertIn("cross_task_cancel(%s", self.app)
        # error mapping: not_sender/cancel_reason_required branch
        # invalid_ catch-এর আগে থাকতেই হবে
        self.assertLess(self.app.index('"not_sender" in msg'),
                        self.app.index('"invalid_" in msg'))
        self.assertLess(self.app.index('"cancel_reason_required" in msg'),
                        self.app.index('"invalid_" in msg'))
        # dashboard Cancelled label, parked class
        self.assertIn('cancelled:"parked"', dash)
        self.assertIn('cancelled:"Cancelled"', dash)

    def test_brother_onboard_script(self):
        script = read("deploy/onboard_brother.sh")
        for token in ("'brother', 'Brother', 'Alex', 'family'",
                      "brother-main", "tenants/brother"):
            self.assertIn(token, script)
        # token raw এই script-এ নয়
        self.assertNotIn("raw_token", script)
        roles = read("deploy/setup_tenant_roles.sh")
        self.assertIn("tenant_brother", roles)
        self.assertIn("GRANT tenant_brother TO adiba_api", roles)


class TestDoneEndpoint422Regression(unittest.TestCase):
    """2026-12-07: deployed app.py decide-এ evidence_ref পড়তই না,
    4-arg DB call — 0107 guard (note AND evidence_ref) থাকায়
    evidence_ref NULL task-এর done সব body-তেই 422।"""

    @classmethod
    def setUpClass(cls):
        cls.app = read("api/app.py")

    def test_decide_passes_evidence_ref_5arg(self):
        self.assertIn(
            '"SELECT cross_task_decide(%s, %s, %s, %s, %s)"', self.app)
        self.assertIn("evidence_ref = data.get(\"evidence_ref\")",
                      self.app)

    def test_status_note_alias_accepted(self):
        self.assertIn('note = data.get("status_note")', self.app)

    def test_422_error_names_both_fields(self):
        self.assertIn('\\"evidence_ref\\": \\"...\\"', self.app)


class TestCrossTenantFilterGuard(unittest.TestCase):
    """Hermes audit af837c92 (2026-12-07): GET /cross-tasks
    ?to_tenant=/?from_tenant= silently ignored হতো (leak নয়,
    own-data only)। এখন অন্য tenant 403, নিজের/owner 400,
    param ছাড়া স্বাভাবিক পথ অক্ষত।"""

    @classmethod
    def setUpClass(cls):
        # app.py sibling module (brain/roadmap) import করে
        sys.path.insert(0, str(ROOT / "api"))
        spec = importlib.util.spec_from_file_location(
            "backend_app_cross_filter", ROOT / "api" / "app.py")
        cls.app = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.app)
        cls.agent = {"kind": "agent", "tenant": "hermes",
                     "agent": "hermes"}
        cls.owner = {"kind": "owner", "tenant": "adiba",
                     "agent": "alex"}

    def guard(self, principal, query):
        return self.app.cross_tenant_filter_error(
            principal, parse_qs(query))

    def test_other_tenant_filter_403(self):
        for query in ("to_tenant=sara",
                      "from_tenant=adiba&to_tenant=sara",
                      "from_tenant=sara&status=pending"):
            status, payload = self.guard(self.agent, query)
            self.assertEqual(status, 403, query)
            self.assertEqual(payload["error"], "scope_denied")

    def test_mixed_own_and_other_403_priority(self):
        # checker শর্ত 2026-12-07: own মান আগে এলেও অন্য tenant-এর
        # মান যেকোনো param/অবস্থানে থাকলে 403 (400+log-হীন নয়)
        for query in ("from_tenant=hermes&to_tenant=sara",
                      "from_tenant=sara&to_tenant=hermes",
                      "to_tenant=hermes&from_tenant=sara"):
            status, payload = self.guard(self.agent, query)
            self.assertEqual(status, 403, query)
            self.assertEqual(payload["error"], "scope_denied")

    def test_duplicate_param_all_values_scanned(self):
        # duplicate param: শুধু values[0] নয়, সব মান scan
        for query, expected in (
                ("to_tenant=hermes&to_tenant=sara", 403),
                ("to_tenant=sara&to_tenant=hermes", 403),
                ("from_tenant=hermes&from_tenant=sara", 403),
                ("to_tenant=hermes&to_tenant=hermes", 400),
                ("to_tenant=&to_tenant=sara", 403)):
            status, _ = self.guard(self.agent, query)
            self.assertEqual(status, expected, query)
        # owner mixed/duplicate-ও 400 (?tenant= view), 403 নয়
        status, _ = self.guard(
            self.owner, "to_tenant=adiba&to_tenant=sara")
        self.assertEqual(status, 400)

    def test_own_tenant_filter_400_not_silent(self):
        for query in ("to_tenant=hermes", "from_tenant=hermes"):
            status, payload = self.guard(self.agent, query)
            self.assertEqual(status, 400, query)
            self.assertIn("সমর্থিত নয়", payload["error"])

    def test_owner_filter_400_use_tenant_view(self):
        status, _ = self.guard(self.owner, "to_tenant=sara")
        self.assertEqual(status, 400)

    def test_no_filter_param_unaffected(self):
        for query in ("", "status=pending&limit=50",
                      "tenant=hermes", "to_tenant="):
            self.assertIsNone(self.guard(self.agent, query), query)

    def test_agent_filter_400_not_silent(self):
        # checker শর্ত ৩ residual (febe1405): from_agent/to_agent
        # fetch-এ সমর্থিত নয় — silently ignored নয়, 400
        for query in ("from_agent=x", "to_agent=y",
                      "from_agent=x&to_agent=y",
                      "to_agent=y&status=pending"):
            status, payload = self.guard(self.agent, query)
            self.assertEqual(status, 400, query)
            self.assertIn("সমর্থিত নয়", payload["error"])
            self.assertIn("?tenant=", payload["error"])

    def test_agent_filter_duplicate_and_empty(self):
        # duplicate: যেকোনো non-empty মান থাকলেই 400 (tenant
        # guard-এর মতোই সব মান scan); শুধু খালি মান উপস্থিত নয়
        for query in ("to_agent=&to_agent=y",
                      "to_agent=y&to_agent=",
                      "from_agent=x&from_agent=x"):
            status, _ = self.guard(self.agent, query)
            self.assertEqual(status, 400, query)
        for query in ("from_agent=", "to_agent=",
                      "from_agent=&to_agent="):
            self.assertIsNone(self.guard(self.agent, query), query)

    def test_agent_filter_mixed_other_tenant_403_priority(self):
        # other-tenant মান থাকলে agent param থাকলেও 403 আগে
        # (cross_filter_denied log পথ অক্ষত)
        for query in ("to_agent=y&to_tenant=sara",
                      "from_tenant=sara&from_agent=x",
                      "to_tenant=hermes&to_tenant=sara&to_agent=y"):
            status, payload = self.guard(self.agent, query)
            self.assertEqual(status, 403, query)
            self.assertEqual(payload["error"], "scope_denied")
        # own tenant + agent param → 400 (403 নয়)
        status, _ = self.guard(
            self.agent, "to_tenant=hermes&to_agent=y")
        self.assertEqual(status, 400)

    def test_owner_agent_filter_400(self):
        for query in ("from_agent=x", "to_agent=y",
                      "to_tenant=sara&to_agent=y"):
            status, payload = self.guard(self.owner, query)
            self.assertEqual(status, 400, query)
            self.assertIn("সমর্থিত নয়", payload["error"])

    def test_handler_wired_before_fetch(self):
        src = read("api/app.py")
        handler = src.split('if path == "/api/v1/cross-tasks":')[1]
        self.assertLess(handler.index("cross_tenant_filter_error("),
                        handler.index("fetch_cross_tasks("))
        # 403-এ cross_filter_denied log fetch-এর আগেই (mixed-ও
        # এখন 403, তাই log পথে পৌঁছায়)
        self.assertLess(handler.index("cross_filter_denied"),
                        handler.index("fetch_cross_tasks("))



class TestOwnerParamGuard(unittest.TestCase):
    """Hermes finding 462c3104 (2026-12-07): owner=other
    /cross-tasks-এ unenforced (200, নিজের list — leak নয়)।
    এখন cross/board/brain-এ একই নিয়ম: অন্য tenant 403
    scope_denied, নিজের/owner 400, param ছাড়া অক্ষত।"""

    @classmethod
    def setUpClass(cls):
        sys.path.insert(0, str(ROOT / "api"))
        spec = importlib.util.spec_from_file_location(
            "backend_app_owner_param", ROOT / "api" / "app.py")
        cls.app = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.app)
        cls.agent = {"kind": "agent", "tenant": "hermes",
                     "agent": "hermes"}
        cls.owner = {"kind": "owner", "tenant": "adiba",
                     "agent": "alex"}

    def cross(self, principal, query):
        return self.app.cross_tenant_filter_error(
            principal, parse_qs(query))

    def board_brain(self, principal, query):
        return self.app.owner_param_error(
            principal, parse_qs(query))

    def test_cross_owner_other_403(self):
        for query in ("owner=sara", "owner=sara&status=pending",
                      "owner=hermes&owner=sara",
                      "owner=sara&owner=hermes",
                      "to_tenant=hermes&owner=sara",
                      "owner=own&owner=sara"):
            status, payload = self.cross(self.agent, query)
            self.assertEqual(status, 403, query)
            self.assertEqual(payload["error"], "scope_denied")

    def test_cross_owner_own_and_owner_400(self):
        for principal, query in ((self.agent, "owner=hermes"),
                                 (self.agent, "owner=own"),
                                 (self.owner, "owner=sara"),
                                 (self.owner, "owner=adiba")):
            status, payload = self.cross(principal, query)
            self.assertEqual(status, 400, query)
            self.assertIn("সমর্থিত নয়", payload["error"])

    def test_board_brain_owner_other_403(self):
        for query in ("owner=sara", "owner=hermes&owner=sara",
                      "tenant=hermes&owner=sara"):
            status, payload = self.board_brain(self.agent, query)
            self.assertEqual(status, 403, query)
            self.assertEqual(payload["error"], "scope_denied")

    def test_board_brain_owner_own_and_owner_400(self):
        for principal, query in ((self.agent, "owner=hermes"),
                                 (self.agent, "owner=own"),
                                 (self.owner, "owner=sara")):
            status, payload = self.board_brain(principal, query)
            self.assertEqual(status, 400, query)
            self.assertIn("?tenant=", payload["error"])

    def test_no_owner_param_untouched(self):
        for query in ("", "status=pending", "tenant=hermes",
                      "owner=", "limit=50"):
            self.assertIsNone(self.cross(self.agent, query), query)
            self.assertIsNone(
                self.board_brain(self.agent, query), query)

    def test_list_owner_other_403(self):
        for query in ("owner=sara", "owner=hermes&owner=sara"):
            status, payload = self.app.list_filter_error(
                self.agent, parse_qs(query))
            self.assertEqual(status, 403, query)
            self.assertEqual(payload["error"], "scope_denied")

    def test_handlers_wired(self):
        src = read("api/app.py")
        for path, fetch in (
                ('"/api/v1/board":', "fetch_board("),
                ('"/api/v1/board/events":', "_serve_sse("),
                ('"/api/v1/brain":', "build_graph("),
                ('"/api/v1/brain/brief":', "build_graph("),
                ('"/api/v1/agent-cards":', "_run_queries(")):
            handler = src[src.rindex("if path == " + path):]
            self.assertLess(
                handler.index("_reject_owner_param("),
                handler.index(fetch), path)
        # 403-এ owner_param_denied log method-এই
        method = src.split("def _reject_owner_param")[1]
        self.assertIn("owner_param_denied", method[:800])

if __name__ == "__main__":
    unittest.main()
