"""0107 cross-task done-gate — static regression।

আসল DB আচরণ VPS adiba_system-এ rollback test + live apply
read-back দিয়ে যাচাই (report
teams/backend/HERMES-DONE-GATE-0107-2026-12-07.md)।
Root cause: 0084 OR guard — sender evidence_ref থাকলেই
receiver note ছাড়া done (Hermes 5x)।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0107(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0107_cross_task_done_gate.sql")
        cls.down = read(
            "migrations/0107_cross_task_done_gate_down.sql")
        cls.runner = read("migrations/apply_migrations.py")
        cls.app = read("api/app.py")

    def test_done_requires_note_and_evidence(self):
        self.assertIn("done_evidence_required", self.sql)
        self.assertIn(
            "nullif(btrim(coalesce(NEW.evidence_ref, '')), '') IS NULL\n"
            "                OR nullif(btrim(coalesce(NEW.status_note, '')), '')",
            self.sql)
        # পুরনো OR-পাস আকার (দুটোই খালি হলেই refuse) নেই
        self.assertNotIn(
            "AND nullif(btrim(coalesce(NEW.status_note, '')), '') IS NULL THEN\n"
            "            RAISE EXCEPTION 'REFUSED: done_evidence_required '",
            self.sql)

    def test_0092_cancel_preserved(self):
        self.assertIn("cancel_reason_required", self.sql)
        self.assertIn("'accepted','rejected','cancelled'", self.sql)
        self.assertIn("cancelled_without_reason", self.sql)

    def test_decide_5arg_receiver_evidence(self):
        self.assertIn("p_evidence_ref TEXT", self.sql)
        self.assertIn(
            "evidence_ref = coalesce(v_evidence, evidence_ref)",
            self.sql)
        self.assertIn(
            "SELECT cross_task_decide(p_id, p_action, p_actor, "
            "p_note, NULL)", self.sql)

    def test_consistency_truth(self):
        self.assertIn("note=' || CASE", self.sql)
        self.assertIn("evidence=' || CASE", self.sql)

    def test_api_evidence_path(self):
        self.assertIn(
            '"SELECT cross_task_decide(%s, %s, %s, %s, %s)"',
            self.app)
        self.assertIn('evidence_ref = data.get("evidence_ref")',
                      self.app)
        self.assertIn("দুটোই লাগবে (0107)", self.app)

    def test_runner_and_down(self):
        self.assertIn('"0107", "cross_task_done_gate"', self.runner)
        self.assertLess(self.runner.index('"0106"'),
                        self.runner.index('"0107"'))
        self.assertIn(
            "DELETE FROM schema_migrations WHERE version = '0107'",
            self.down)
        self.assertIn(
            "DROP FUNCTION IF EXISTS "
            "cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT)", self.down)
        self.assertIn("cancel_reason_required", self.down)


if __name__ == "__main__":
    unittest.main()
