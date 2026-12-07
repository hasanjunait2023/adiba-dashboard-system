"""0083 Adiba Kanban auto-create + stage auto-sync regression.

আসল DB আচরণ (trigger walk/dedup/eligibility) VPS-এ rollback
transaction + live dispatch দিয়ে যাচাই হয়; এখানে migration
guard আর board_dispatch --kanban flag-এর static প্রমাণ।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIGRATION = (ROOT / "migrations"
             / "0083_adiba_kanban_auto_sync.sql").read_text(
                 encoding="utf-8")
DOWN = (ROOT / "migrations"
        / "0083_adiba_kanban_auto_sync_down.sql").read_text(
            encoding="utf-8")
CLI = (ROOT.parent / "shared" / "scripts"
       / "board_dispatch.py").read_text(encoding="utf-8")
RUNNER = (ROOT / "migrations"
          / "apply_migrations.py").read_text(encoding="utf-8")


class MigrationGuardTest(unittest.TestCase):
    def test_dedup_partial_unique_index(self):
        self.assertIn("uq_adiba_personal_tasks_board_task", MIGRATION)
        self.assertIn("WHERE board_task_key IS NOT NULL", MIGRATION)
        self.assertIn("ON CONFLICT (tenant_id, board_task_key)",
                      MIGRATION)

    def test_eligibility_signal_and_noise_exclusion(self):
        self.assertIn("source_ref ~ '^Alex '", MIGRATION)
        self.assertIn("origin = 'alex_dispatch'", MIGRATION)
        self.assertIn("created_by IN ('Adiba', 'Jamal')", MIGRATION)
        for noise in ("trigger_type IS NULL", "NOT t.is_ready",
                      "NOT t.is_recurring", "'%checker%'",
                      "'hire-replica%'", "'stale-escalation%'",
                      "'adiba-kanban-broken%'"):
            self.assertIn(noise, MIGRATION)

    def test_stage_mapping(self):
        for status, stage in (("পাওয়া", "received"),
                              ("planning", "planning"),
                              ("চলছে", "team"),
                              ("verification", "checker"),
                              ("সম্পন্ন", "final")):
            self.assertIn(f"WHEN '{status}' THEN '{stage}'",
                          MIGRATION)

    def test_one_step_walk_and_no_backward(self):
        self.assertIn("FOR v_i IN v_from + 1 .. v_to LOOP",
                      MIGRATION)
        self.assertIn("IF v_to <= v_from THEN", MIGRATION)
        self.assertIn("'received','planning','jamal','team'",
                      MIGRATION)

    def test_evidence_gate_and_path_token(self):
        self.assertIn("evidence_required", MIGRATION)
        self.assertIn("adiba_kanban_evidence", MIGRATION)
        self.assertIn("regexp_match", MIGRATION)

    def test_trigger_fail_open(self):
        self.assertIn("trg_adiba_kanban_auto_sync", MIGRATION)
        self.assertIn("EXCEPTION WHEN OTHERS THEN", MIGRATION)
        self.assertIn("RAISE WARNING", MIGRATION)
        self.assertIn("AFTER INSERT OR UPDATE OF status", MIGRATION)

    def test_audit_actor_not_impersonation(self):
        self.assertIn("'kanban-auto-sync'", MIGRATION)
        self.assertIn("ADIBA_KANBAN_AUTO_CREATE", MIGRATION)
        self.assertIn("ADIBA_KANBAN_AUTO_SYNC", MIGRATION)

    def test_down_removes_trigger(self):
        self.assertIn("DROP TRIGGER IF EXISTS "
                      "trg_adiba_kanban_auto_sync", DOWN)

    def test_runner_registered(self):
        self.assertIn('"0083", "adiba_kanban_auto_sync"', RUNNER)


class CliKanbanFlagTest(unittest.TestCase):
    def test_flag_exists(self):
        self.assertIn('"--kanban"', CLI)

    def test_origin_set_and_no_downgrade(self):
        self.assertIn("'alex_dispatch' if getattr(a, 'kanban'",
                      CLI)
        self.assertIn("origin=CASE WHEN "
                      "EXCLUDED.origin='alex_dispatch'", CLI)


if __name__ == "__main__":
    unittest.main()
