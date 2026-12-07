"""Avatar agent switcher regression (Alex 2026-12-05 ~15:28)।

Adiba avatar click -> agent menu -> পুরো dashboard সেই tenant-এর
view (Tenant card-এর সঙ্গে একই state)। এখানে: Brain tenant-scope
gate (owner slug/all, agent কখনো অন্য tenant নয়), frontend
switcher/read-only guard-এর static চুক্তি। আসল DB/live প্রমাণ:
pen-test script + screenshot proof (report দেখো)।
"""

import sys
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402
import brain  # noqa: E402


def read(rel):
    return (BACKEND / rel).read_text(encoding="utf-8")


AGENT = {"kind": "agent", "tenant": "hermes", "agent": "hermes-main",
         "actor": "hermes-main",
         "scopes": frozenset({"read:own", "read:all", "brain:read"}),
         "token_id": "1", "rate_limit_per_min": 120}


class TestBrainViewContext(unittest.TestCase):
    def test_owner_slug_is_exactly_that_agent(self):
        # owner=False -> tenant-scope, অন্য tenant-এর folder নয়।
        self.assertEqual(
            app._brain_view_context(app.OWNER_PRINCIPAL, "hermes"),
            ("hermes", False))
        self.assertEqual(
            app._brain_view_context(app.OWNER_PRINCIPAL, "adiba"),
            ("adiba", False))
    def test_owner_all_is_every_tenant(self):
        self.assertEqual(
            app._brain_view_context(app.OWNER_PRINCIPAL, "all"),
            ("adiba", True))
        # Param ছাড়া owner API আচরণ আগের মতোই full (compat);
        # dashboard explicit ?tenant=adiba পাঠিয়ে exact view পায়।
        self.assertEqual(
            app._brain_view_context(app.OWNER_PRINCIPAL, None),
            ("adiba", True))

    def test_agent_never_other_tenant_even_read_all(self):
        for view in ("all", "adiba", "news", None):
            tenant, owner = app._brain_view_context(AGENT, view)
            self.assertEqual(tenant, "hermes")
            self.assertFalse(owner)

    def test_brain_endpoint_uses_owner_kind_gate(self):
        src = read("api/app.py")
        brain_block = src.split('if path == "/api/v1/brain":', 1)[1]
        brain_block = brain_block.split('if path == "/api/v1/access":', 1)[0]
        self.assertIn("self._tenant_view(principal, parsed.query)",
                      brain_block)
        self.assertIn("_brain_view_context", brain_block)

    def test_brain_path_visibility_per_tenant(self):
        # Hermes view: নিজের folder + shared; Adiba legacy/news নয়।
        self.assertTrue(brain.path_visible(
            "tenants/hermes/note.md", "hermes"))
        self.assertTrue(brain.path_visible("shared/note.md", "hermes"))
        self.assertFalse(brain.path_visible("02-Projects/note.md", "hermes"))
        self.assertFalse(brain.path_visible(
            "tenants/news/note.md", "hermes"))
        # Adiba view: legacy root নিজের, অন্য tenant নয়।
        self.assertTrue(brain.path_visible("02-Projects/note.md", "adiba"))
        self.assertFalse(brain.path_visible(
            "tenants/hermes/note.md", "adiba"))
        # Personal/decision সবার জন্য বাদ, All view-তেও।
        self.assertFalse(brain.path_visible(
            "01-Alex/note.md", "adiba", owner=True))
        self.assertFalse(brain.path_visible(
            "tenants/hermes/06-Decisions/note.md", "hermes"))


class TestFrontendSwitcher(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.js = read("api/dashboard.js")
        cls.css = read("api/dashboard.css")

    def test_switcher_markup_and_sync(self):
        for needle in ("agentSwitcherHtml", "data-agent-switcher",
                       "agent-menu-item", "currentAgent",
                       'agentSwitcherHtml(D,"side")',
                       'agentSwitcherHtml(D,"top")'):
            self.assertIn(needle, self.js)
        # Menu item ও Tenant card একই data-tenant-set handler/state।
        self.assertIn('data-tenant-set="${esc(key)}"', self.js)
        self.assertIn("state.agentMenuOpen=null", self.js)

    def test_switch_resets_tenant_bound_state(self):
        for needle in ("resetBrainForView()", "state.chatPanel=null",
                       '"/api/v1/brain?tenant="',
                       '"/api/v1/dashboard?tenant="',
                       '"/api/v1/board/events?tenant="'):
            self.assertIn(needle, self.js)

    def test_readonly_fail_closed_guards(self):
        self.assertIn("function readOnlyGuard()", self.js)
        # chat send + access + attention + decision: 4 handler guard।
        self.assertGreaterEqual(self.js.count("if(readOnlyGuard()) return;"), 4)
        # mark-read write-ও read-only view-তে বন্ধ।
        self.assertIn("if(isReadOnlyView()) return;", self.js)
        self.assertIn("readonly-view", self.js)
        self.assertIn(".readonly-view [data-decide]", self.css)

    def test_switcher_css(self):
        for needle in (".agent-switcher", ".agent-menu",
                       ".agent-menu-item", ".agent-chevron"):
            self.assertIn(needle, self.css)


if __name__ == "__main__":
    unittest.main()
