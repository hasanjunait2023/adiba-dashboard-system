"""0105 Kanban sync evidence-refresh regression (static guards).

আসল DB আচরণ VPS rollback transaction + watcher dry-run দিয়ে
যাচাই হয়; এখানে migration-এর মূল guard-গুলোর static প্রমাণ:
refresh early return-এর আগে, শুধু final/monitoring, খালি
evidence দিয়ে মোছা নয়, audit, down-এ 0083 function ফেরত।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIGRATION = (ROOT / "migrations"
             / "0105_kanban_sync_evidence_refresh.sql").read_text(
                 encoding="utf-8")
DOWN = (ROOT / "migrations"
        / "0105_kanban_sync_evidence_refresh_down.sql").read_text(
            encoding="utf-8")
RUNNER = (ROOT / "migrations"
          / "apply_migrations.py").read_text(encoding="utf-8")


class EvidenceRefreshTest(unittest.TestCase):
    def test_refresh_before_early_return(self):
        refresh = MIGRATION.index("ADIBA_KANBAN_EVIDENCE_REFRESH")
        early = MIGRATION.index("IF v_to <= v_from THEN")
        self.assertLess(refresh, early)

    def test_only_final_monitoring_and_nonempty(self):
        self.assertIn("c.stage IN ('final', 'monitoring')",
                      MIGRATION)
        self.assertIn("length(v_evidence) >= 8", MIGRATION)
        self.assertIn(
            "v_evidence IS DISTINCT FROM coalesce(c.evidence, '')",
            MIGRATION)

    def test_audit_and_return_flag(self):
        self.assertIn("'kanban-auto-sync'", MIGRATION)
        self.assertEqual(
            MIGRATION.count("'evidence_refreshed', v_refreshed"), 4)

    def test_backfill_via_sync_door(self):
        self.assertIn(
            "PERFORM adiba_kanban_sync_from_task(r.k, false)",
            MIGRATION)

    def test_down_restores_0083_without_refresh(self):
        self.assertNotIn("ADIBA_KANBAN_EVIDENCE_REFRESH", DOWN)
        self.assertIn(
            "DELETE FROM schema_migrations WHERE version = '0105'",
            DOWN)

    def test_runner_registered(self):
        self.assertIn('"0105", "kanban_sync_evidence_refresh"',
                      RUNNER)


if __name__ == "__main__":
    unittest.main()
