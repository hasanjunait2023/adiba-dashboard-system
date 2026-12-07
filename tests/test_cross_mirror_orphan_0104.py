"""0104 cross mirror accepted-orphan fix — static regression।

আসল DB আচরণ: tests/test_cross_mirror_orphan_0104.sql
(rollback transaction, VPS adiba_system-এ চালানো হয়)।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0104(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0104_cross_mirror_orphan_fix.sql")
        cls.down = read(
            "migrations/0104_cross_mirror_orphan_fix_down.sql")
        cls.runner = read("migrations/apply_migrations.py")

    def test_accepted_never_running(self):
        self.assertNotIn("WHEN 'accepted' THEN 'চলছে'", self.sql)
        self.assertNotIn("WHEN 'accepted' THEN 10", self.sql)
        self.assertIn("v_is_main", self.sql)
        self.assertIn("THEN 'অনুমোদন-অপেক্ষা'", self.sql)
        self.assertIn("ELSE 'পাওয়া' END", self.sql)

    def test_justified_wait_fields(self):
        self.assertIn("v_waiting", self.sql)
        self.assertIn("now() + interval '1 hour'", self.sql)
        self.assertIn("waiting_on, escalation_at", self.sql)

    def test_on_conflict_preserves_wait_and_running(self):
        self.assertIn("tasks.status IN ('চলছে', 'verification')",
                      self.sql)
        self.assertIn("tasks.waiting_on", self.sql)
        self.assertIn("THEN tasks.status", self.sql)
        self.assertIn("THEN tasks.escalation_at", self.sql)

    def test_backfill_receiptless_only(self):
        self.assertIn("spawn receipt:%", self.sql)
        self.assertIn("NOT EXISTS (SELECT 1 FROM chain_events",
                      self.sql)
        self.assertIn("0104 backfill", self.sql)

    def test_other_mappings_unchanged(self):
        for token in ("WHEN 'pending' THEN 'পাওয়া'",
                      "WHEN 'blocked' THEN 'blocked'",
                      "WHEN 'done' THEN 'সম্পন্ন'",
                      "WHEN 'rejected' THEN 'parked'",
                      "WHEN 'cancelled' THEN 'parked'"):
            self.assertIn(token, self.sql)

    def test_runner_and_down(self):
        self.assertIn('"0104", "cross_mirror_orphan_fix"',
                      self.runner)
        self.assertLess(self.runner.index('"0102"'),
                        self.runner.index('"0104"'))
        # down = 0092 function ফেরত + migration row সরানো
        self.assertIn("WHEN 'accepted' THEN 'চলছে'", self.down)
        self.assertIn(
            "DELETE FROM schema_migrations WHERE version = '0104'",
            self.down)


if __name__ == "__main__":
    unittest.main()
