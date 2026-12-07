"""0072 producer waiting guard + indexing R1/R2 backend regression।

Producer (DB sweep/direct SQL) waiting_on+escalation ছাড়া park
করে unjustified wait তৈরি করতে পারবে না; payload window
deterministic (tie-breaker); Needs Action/Board Truth exact
aggregate (attention_truth) capped payload-এর বদলে; team-add
bulk-touch বন্ধ। আসল DB আচরণ live fixture (rollback) — report
backend/PRODUCER-WAITING-GUARD-INDEXING-R1R2-2026-12-06.md।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYS = ROOT.parent


def read(rel, base=ROOT):
    return (base / rel).read_text(encoding="utf-8")


class TestMigration0072(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0072_producer_waiting_guard.sql")
        cls.down = read(
            "migrations/0072_producer_waiting_guard_down.sql")
        cls.runner = read("migrations/apply_migrations.py")
        cls.app = read("api/app.py")
        cls.dispatch = read("shared/scripts/board_dispatch.py",
                            base=SYS)

    def test_sweep_sets_waiting_metadata_fail_closed(self):
        self.assertIn("auto-parked unassigned", self.sql)
        self.assertIn("escalation_at = CASE WHEN escalation_at IS NULL",
                      self.sql)
        # snippet না মিললে RAISE — নীরব no-op নয়
        self.assertIn("sweep snippet মেলেনি", self.sql)
        self.assertIn("run_automation_triggers_prev", self.sql)

    def test_guard_trigger_adiba_only_wait_statuses(self):
        self.assertIn("CREATE TRIGGER trg_tasks_producer_waiting_guard",
                      self.sql)
        self.assertIn("NEW.tenant_id = 'adiba'", self.sql)
        self.assertIn(
            "NEW.status IN ('parked', 'blocked', 'অনুমোদন-অপেক্ষা')",
            self.sql)
        self.assertIn("guard 0072", self.sql)
        self.assertIn("interval '24 hours'", self.sql)
        # সম্পন্ন/চলছে পথে হস্তক্ষেপ নয়
        self.assertNotIn("NEW.status = 'সম্পন্ন'", self.sql)

    def test_backfill_scoped_to_producer_rows(self):
        self.assertIn("'%auto-close guard 0046%'", self.sql)
        self.assertIn("'producer-waiting-guard-0072:'", self.sql)
        self.assertIn("ON CONFLICT (tenant_id, event_key) DO NOTHING",
                      self.sql)

    def test_alias_gap_scoped_backfill(self):
        for name, key in (
                ("DevOps Infrastructure", "devops-infrastructure"),
                ("Knowledge Documentation",
                 "knowledge-documentation"),
                ("Blocker Solver", "blocker-solver")):
            self.assertIn(name, self.sql)
            self.assertIn(key, self.sql)
        # ambiguous নাম ছোঁয়া নয়
        self.assertNotIn("'Continuous Development',", self.sql)
        self.assertNotIn("Team Quality Upgrade',", self.sql)

    def test_down_drops_guard_keeps_history(self):
        self.assertIn(
            "DROP TRIGGER IF EXISTS trg_tasks_producer_waiting_guard",
            self.down)
        self.assertIn("DROP FUNCTION IF EXISTS producer_waiting_guard()",
                      self.down)
        self.assertNotIn("DELETE FROM chain_events", self.down)
        self.assertNotIn("DROP TABLE", self.down)

    def test_runner_order(self):
        self.assertIn('("0072", "producer_waiting_guard"', self.runner)
        self.assertLess(self.runner.index('"0071"'),
                        self.runner.index('"0072"'))

    def test_r2_tie_breakers(self):
        self.assertIn("ORDER BY o.updated_at DESC, o.task_key",
                      self.app)
        self.assertIn(
            "WHERE _rn <= 500 ORDER BY updated_at DESC, task_key",
            self.app)
        self.assertIn("ORDER BY c.occurred_at DESC, c.event_key",
                      self.app)
        self.assertIn("ORDER BY r.submitted_at DESC, r.receipt_key",
                      self.app)
        self.assertIn("ORDER BY t.updated_at DESC, t.task_key",
                      self.app)

    def test_r1_attention_aggregate(self):
        self.assertIn('"attention_truth":', self.app)
        self.assertIn("AS unjustified_wait_count", self.app)
        self.assertIn("AS justified_wait_count", self.app)
        self.assertIn("AS stale_30m_count", self.app)
        self.assertIn("AS done_with_evidence_count", self.app)
        self.assertIn("AS receiptless_gate_count", self.app)
        self.assertIn('"attention_stale_tasks":', self.app)
        # stale ঘড়ি progress, touch (updated_at) নয়
        stale = self.app.split('"attention_stale_tasks":')[1][:900]
        self.assertIn("progress_changed_at", stale)
        self.assertNotIn("updated_at <", stale)

    def test_team_add_no_bulk_touch(self):
        self.assertEqual(
            self.dispatch.count(
                "IS DISTINCT FROM tm.name"), 2)


if __name__ == "__main__":
    unittest.main()
