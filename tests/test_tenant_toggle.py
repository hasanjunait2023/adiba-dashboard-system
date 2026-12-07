"""A-to-Z ধাপ ৪ static + unit regression (tenant toggle + All view)।

আসল DB আচরণের প্রমাণ: VPS test-DB pen-test + live verify।
এখানে: owner-kind gate (agent token-এ All/অন্য tenant কখনো নয়,
read:all scope থাকলেও), scoped owner policy migration, badge/UI।
"""

import sys
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402


def read(rel):
    return (BACKEND / rel).read_text(encoding="utf-8")


AGENT = {"kind": "agent", "tenant": "brother", "agent": "bro-agent",
         "actor": "bro-agent",
         "scopes": frozenset({"read:own", "read:all"}),
         "token_id": "1", "rate_limit_per_min": 120}


class TestViewContextGate(unittest.TestCase):
    def test_owner_all_and_specific(self):
        self.assertEqual(app._view_context(app.OWNER_PRINCIPAL, "all"),
                         ("all", True))
        self.assertEqual(
            app._view_context(app.OWNER_PRINCIPAL, "brother"),
            ("brother", True))

    def test_owner_default_adiba_no_owner_view(self):
        self.assertEqual(app._view_context(app.OWNER_PRINCIPAL, None),
                         ("adiba", False))
        self.assertEqual(app._view_context(app.OWNER_PRINCIPAL, "adiba"),
                         ("adiba", False))

    def test_agent_never_owner_view_even_read_all(self):
        # read:all scope থাকলেও agent principal owner_view পায় না।
        for view in ("all", "adiba", "brother", None):
            ctx, owner_view = app._view_context(AGENT, view)
            self.assertEqual(ctx, "brother")
            self.assertFalse(owner_view)

    def test_handler_gate_source(self):
        src = read("api/app.py")
        self.assertIn('principal["kind"] != "owner"', src)
        self.assertIn('"required_scope": "read:all"', src)
        self.assertIn("tenant_view_denied", src)


class TestMigration0015(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0015_owner_tenant_view.sql")
        cls.down = read("migrations/0015_owner_tenant_view_down.sql")

    def test_grant_and_scoped_policy(self):
        self.assertIn("GRANT adiba_owner_view TO adiba_api", self.sql)
        self.assertIn("= ''all'' OR tenant_id = ", self.sql)
        self.assertIn("tenant_select_own", self.sql)

    def test_down_revokes(self):
        self.assertIn("REVOKE adiba_owner_view FROM adiba_api", self.down)

    def test_runner_registered(self):
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0015", "owner_tenant_view"', runner)


class TestPayloadAndUi(unittest.TestCase):
    def test_rows_carry_tenant_id(self):
        for key in ("tasks", "decision_requests", "blockers",
                    "chat_threads", "device_metrics"):
            sql = app.DASH_QUERIES[key]
            self.assertIn("tenant_id", sql, key)

    def test_cross_tenant_joins_bound(self):
        self.assertIn("t.tenant_id = o.tenant_id",
                      app.BOARD_QUERIES["tasks"])
        self.assertIn("m.tenant_id = g.tenant_id",
                      app.DASH_QUERIES["mentor_gates"])

    def test_frontend_toggle_badge_banner(self):
        js = read("api/dashboard.js")
        self.assertNotIn("tenantCardHtml", js)  # Alex 16:12: duplicate সরানো
        self.assertIn("agentSwitcherHtml", js)
        self.assertIn("data-tenant-set", js)
        self.assertIn("tenantBadge", js)
        self.assertIn("tenant-banner", js)
        self.assertIn('"/api/v1/dashboard?tenant="', js)
        self.assertIn('"/api/v1/board/events?tenant="', js)
        css = read("api/dashboard.css")
        self.assertIn(".pill.tenant", css)
        self.assertIn(".tenant-btn", css)


if __name__ == "__main__":
    unittest.main()
