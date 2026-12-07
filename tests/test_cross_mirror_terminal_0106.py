"""0106 cross mirror terminal rejected marker — static regression।

আসল DB আচরণ VPS adiba_system-এ rollback/live read-back দিয়ে
যাচাই (report teams/backend/PARKED-REJECTED-MISMATCH-0106-2026-12-07.md)।
Root cause: rejected (terminal) mirror parked হতো marker ছাড়াই,
resumable justified-wait থেকে আলাদা করা যেত না (Zara a3f7a57c)।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0106(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read(
            "migrations/0106_cross_mirror_terminal_rejected.sql")
        cls.down = read(
            "migrations/0106_cross_mirror_terminal_rejected_down.sql")
        cls.runner = read("migrations/apply_migrations.py")
        cls.app = read("api/app.py")

    def test_terminal_marker(self):
        self.assertIn("WHEN 'rejected' THEN 'parked'", self.sql)
        self.assertIn("WHEN 'cancelled' THEN 'parked'", self.sql)
        self.assertIn("'TERMINAL ' || NEW.status", self.sql)
        self.assertIn("resumable justified-wait", self.sql)
        self.assertIn("v_escalation := NULL", self.sql)

    def test_terminal_evidence_and_conflict(self):
        self.assertIn("'done', 'rejected'", self.sql)
        self.assertIn(
            "WHEN NEW.status IN ('rejected', 'cancelled')\n"
            "               THEN EXCLUDED.waiting_on", self.sql)
        self.assertIn("0106 backfill", self.sql)
        self.assertIn("c.status IN ('rejected', 'cancelled')",
                      self.sql)

    def test_accepted_0104_preserved(self):
        self.assertNotIn("WHEN 'accepted' THEN 'চলছে'", self.sql)
        self.assertIn("THEN 'অনুমোদন-অপেক্ষা'", self.sql)
        self.assertIn("WHEN 'done' THEN 'সম্পন্ন'", self.sql)

    def test_api_parked_breakdown_truth_fields(self):
        self.assertIn('"t.source_ref, t.evidence_link, "', self.app)

    def test_runner_and_down(self):
        self.assertIn('"0106", "cross_mirror_terminal_rejected"',
                      self.runner)
        self.assertLess(self.runner.index('"0105"'),
                        self.runner.index('"0106"'))
        self.assertIn(
            "DELETE FROM schema_migrations WHERE version = '0106'",
            self.down)
        self.assertNotIn("TERMINAL", self.down.split("BEGIN;")[1]
                         .split("CREATE OR REPLACE")[0])


if __name__ == "__main__":
    unittest.main()
