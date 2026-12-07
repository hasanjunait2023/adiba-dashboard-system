"""Dashboard Developer Mode Slice 1a backend (0100).

Static contract + pure validation unit test (DB আচরণ live proof-এ):
migration RLS/idempotency/checker-pool/Tier C/status-derived,
endpoint owner-only, plus-button kind/anchor ready, dev_mode
preference allowlist। Board
dashboard-developer-mode-slice1a-backend-20261206, checker
dashboard-developer-mode-slice1a-backend-checker-20261206।
"""
import importlib.util
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def load_app():
    spec = importlib.util.spec_from_file_location(
        "adiba_app_devmode", ROOT / "api" / "app.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    sys.path.insert(0, str(ROOT / "api"))
    spec.loader.exec_module(mod)
    return mod


class TestDevModeMigrationContract(unittest.TestCase):
    def test_table_rls_idempotency_no_status_column(self):
        sql = read("migrations/0100_dashboard_developer_mode.sql")
        for token in (
            "dev_comments", "FORCE ROW LEVEL SECURITY",
            "dispatch_dev_comment", "dev_comment_redact_context",
            "UNIQUE (tenant_id, idempotency_key)",
            "pg_advisory_xact_lock", "'idempotent', true",
            "board_notify", "owner_only", "owner_view_read_only",
            # plus-button Slice 2 ready: kind + anchor
            "'new_section'", "'new_page'", "end_of_page",
            "^(before|after)", "anchor",
            # checker pool আসল নাম, placeholder নয় (শর্ত ২)
            "Quality Gate Checker DevMode2259",
            "Quality Gate Checker DevMode1a",
            "maker!=checker", "waiting_on",
            # chain + receipt + Tier C (শর্ত ৬)
            "'Alex',\n       'Adiba'", "'Adiba',\n       'Jamal'",
            "automation_tier_c_text", "alex_tier_c",
            "decision_requests",
            "Dispatch মানেই Tier C অনুমোদন নয়",
            "dispatch is not Tier C approval",
            # context cap + secret refuse (শর্ত ৫)
            "octet_length(context::text) <= 4096",
            "secret_like_text", "[redacted]",
            # dev_mode preference allowlist
            "p_key = 'dev_mode'",
        ):
            self.assertIn(token, sql)
        # শর্ত ৪: status column নেই — board task-ই একমাত্র সত্য।
        table = sql.split("CREATE TABLE IF NOT EXISTS dev_comments")[1]
        table = table.split("CREATE INDEX")[0]
        self.assertNotIn("status TEXT", table)
        self.assertIn("GRANT SELECT", sql)
        self.assertNotIn("GRANT INSERT", sql)
        down = read("migrations/0100_dashboard_developer_mode_down.sql")
        self.assertIn("DROP TABLE IF EXISTS dev_comments", down)
        self.assertIn("dispatch_dev_comment", down)
        self.assertNotIn("p_key = 'dev_mode'", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0100"', runner)
        self.assertIn("0100_dashboard_developer_mode.sql", runner)

    def test_api_routes_owner_only_contract(self):
        app = read("api/app.py")
        self.assertEqual(app.count('"/api/v1/dev-mode/comments"'), 2)
        for token in (
            "def dev_comment_input", "def submit_dev_comment",
            "def fetch_dev_comments", "def dev_redact_context",
            "dispatch_dev_comment(%s",
            '"dev_mode": ("on", "off")',
            "DEV_STATUS_MAP", "board_status", "checker_status",
            "waiting_tier_c",
        ):
            self.assertIn(token, app)


class TestDevCommentInput(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = load_app()

    def clean(self, **over):
        data = {"kind": "edit", "route": "home", "page": "home",
                "layout_key": "main/today-focus",
                "section_title": "Today Focus",
                "body": "এই card-এর লেখা বদলাও",
                "context": {"text_excerpt": "visible text"},
                "idempotency_key": "test-idem-0001"}
        data.update(over)
        return self.app.dev_comment_input(data)

    def test_valid_edit_and_plus_kinds(self):
        clean, err = self.clean()
        self.assertIsNone(err)
        self.assertEqual(clean["kind"], "edit")
        clean, err = self.clean(kind="new_section",
                                anchor="after:main/today-focus")
        self.assertIsNone(err)
        self.assertEqual(clean["anchor"], "after:main/today-focus")
        clean, err = self.clean(kind="new_page", route=None,
                                layout_key=None, anchor="end_of_page")
        self.assertIsNone(err)

    def test_rejects_bad_input(self):
        for over in ({"kind": "nope"}, {"body": "ab"},
                     {"body": "x" * 4001},
                     {"idempotency_key": "short"},
                     {"anchor": "middle:main/x"},
                     {"route": "x" * 161},
                     {"context": ["not-object"]},
                     {"context": {"blob": "y" * 600,
                                  "more": ["z" * 600] * 20}}):
            clean, err = self.clean(**over)
            self.assertIsNone(clean, over)
            self.assertTrue(err)

    def test_secret_body_refused_context_redacted(self):
        clean, err = self.clean(body="my api_key is abcdefghij")
        self.assertIsNone(clean)
        clean, err = self.clean(context={
            "text_excerpt": "the password field",
            "nested": {"note": "secret value here"},
            "route": "home"})
        self.assertIsNone(err)
        self.assertEqual(clean["context"]["text_excerpt"],
                         "[redacted]")
        self.assertEqual(clean["context"]["nested"]["note"],
                         "[redacted]")
        self.assertEqual(clean["context"]["route"], "home")

    def test_dev_mode_preference_allowlist(self):
        self.assertTrue(
            self.app.ui_preference_value_ok("dev_mode", "on"))
        self.assertTrue(
            self.app.ui_preference_value_ok("dev_mode", "off"))
        self.assertFalse(
            self.app.ui_preference_value_ok("dev_mode", "yes"))


if __name__ == "__main__":
    unittest.main()
