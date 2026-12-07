"""Repository Discovery score history (0099) + weekly refresh।

Static contract test (DB আচরণ live proof-এ: append-only
UPDATE/DELETE refuse + একই run_id-তে inserted=0): migration,
FORCE RLS, append-only trigger, idempotent snapshot function,
snapshot script আর runner নিবন্ধন একসঙ্গে থাকতে হবে।
Board repo-discovery-weekly-refresh-20261206।
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestRepoDiscoveryScoreHistory(unittest.TestCase):
    def test_migration_append_only_idempotent_rls(self):
        sql = read("migrations/0099_repo_discovery_score_history.sql")
        for token in (
            "repo_discovery_score_history",
            "FORCE ROW LEVEL SECURITY",
            "tenant_id", "candidate_key", "run_id", "score_total",
            "scores", "rank", "status", "evidence_status",
            "snapshot_at", "source", "change_reason", "recorded_by",
            # idempotency: একই run-এ candidate একবারই
            "UNIQUE (tenant_id, run_id, candidate_key)",
            "ON CONFLICT (tenant_id, run_id, candidate_key) DO NOTHING",
            # append-only statement trigger
            "repo_discovery_history_append_only",
            "BEFORE UPDATE OR DELETE",
            "FOR EACH STATEMENT",
            # snapshot দরজা + actor gate + owner_view read-only
            "snapshot_repo_discovery_scores",
            "snapshot_actor_not_allowed",
            "owner_view_read_only",
            "'Research Team'",
            # scoring dims 15/15/15/20/20/15 (0097-এর সঙ্গে মিল)
            "BETWEEN 0 AND 15", "BETWEEN 0 AND 20",
            "REFERENCES repo_discovery_candidates",
        ):
            self.assertIn(token, sql)
        self.assertIn("GRANT SELECT", sql)
        self.assertNotIn("GRANT INSERT", sql)
        self.assertNotIn("GRANT UPDATE", sql)
        self.assertNotIn("GRANT DELETE", sql)
        # UPDATE/DELETE policy থাকবে না (append-only)
        self.assertNotIn("FOR UPDATE", sql)
        self.assertNotIn("FOR DELETE", sql)
        down = read(
            "migrations/0099_repo_discovery_score_history_down.sql")
        self.assertIn("DROP TABLE", down)
        self.assertIn("snapshot_repo_discovery_scores", down)
        self.assertIn("'0099'", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0099"', runner)
        self.assertIn("0099_repo_discovery_score_history.sql", runner)

    def test_snapshot_script_idempotent_no_fake(self):
        path = (REPO / "teams" / "research"
                / "repo_discovery_score_snapshot.py")
        self.assertTrue(path.exists(), "snapshot script missing")
        src = path.read_text(encoding="utf-8")
        self.assertIn("snapshot_repo_discovery_scores", src)
        self.assertIn("--run-id", src)
        self.assertIn("--dry-run", src)
        self.assertIn("weekly-", src)
        self.assertIn("Research Team", src)


if __name__ == "__main__":
    unittest.main()
