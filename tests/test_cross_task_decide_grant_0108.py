"""0108 cross_task_decide nested privilege — static regression।

আসল DB আচরণ VPS adiba_system-এ live apply + helper accept +
rollback accept/done + audit_chain_verify দিয়ে যাচাই (report
teams/backend/CROSS-TASK-DECIDE-GRANT-0108-2026-12-07.md)।
Root cause: 0107 postgres-apply, 5-arg owner postgres,
EXECUTE শুধু adiba_api; adiba-owned wrapper থেকে nested
call-এ current_user=adiba, permission denied।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SIGS = [
    "cross_task_decide(UUID,TEXT,TEXT)",
    "cross_task_decide(UUID,TEXT,TEXT,TEXT)",
    "cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT)",
]


class TestMigration0108(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read = (ROOT / "migrations"
                          / "0108_cross_task_decide_grant_fix.sql"
                          ).read_text(encoding="utf-8")
        cls.down = (ROOT / "migrations"
                    / "0108_cross_task_decide_grant_fix_down.sql"
                    ).read_text(encoding="utf-8")
        cls.runner = (ROOT / "migrations" / "apply_migrations.py"
                      ).read_text(encoding="utf-8")

    def test_all_overloads_granted_to_adiba_and_api(self):
        for sig in SIGS:
            self.assertIn(f"GRANT EXECUTE ON FUNCTION {sig} TO adiba;",
                          self.sql.replace("\n    ", " "))
            self.assertIn("TO adiba_api;", self.sql)
        # 5-arg adiba grant-ই আসল fix — আলাদা করে নিশ্চিত
        self.assertIn(
            "GRANT EXECUTE ON FUNCTION "
            "cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT)\n    TO adiba;",
            self.sql)

    def test_public_revoked_no_membership_shortcut(self):
        for sig in SIGS:
            self.assertIn(f"REVOKE ALL ON FUNCTION {sig}", self.sql)
        self.assertIn("FROM PUBLIC", self.sql)
        # adiba-কে adiba_api membership দেওয়া হয়নি (প্রশস্ত পথ নয়)
        self.assertNotIn("GRANT adiba_api TO", self.sql)
        self.assertNotIn("ALTER FUNCTION", self.sql)  # owner অপরিবর্তিত
        self.assertNotIn("CREATE OR REPLACE FUNCTION", self.sql)

    def test_precondition_fail_closed(self):
        self.assertIn("0108 পূর্বশর্ত ব্যর্থ", self.sql)
        self.assertIn("to_regprocedure", self.sql)

    def test_runner_and_down(self):
        self.assertIn('"0108", "cross_task_decide_grant_fix"',
                      self.runner)
        self.assertLess(self.runner.index('"0107"'),
                        self.runner.index('"0108"'))
        self.assertIn(
            "DELETE FROM schema_migrations WHERE version = '0108'",
            self.down)
        self.assertIn(
            "REVOKE EXECUTE ON FUNCTION\n"
            "    cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT) "
            "FROM adiba;",
            self.down)


if __name__ == "__main__":
    unittest.main()
