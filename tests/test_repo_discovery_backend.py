"""Repository Discovery candidate DB + dispatch endpoint (0097).

Static contract test (DB আচরণ live proof-এ): migration, RLS,
dispatch function (owner-only, idempotent, rejected refuse, board
task), API route আর seed script একসঙ্গে থাকতে হবে। Strategy
Discovery (0066) test-এর জোড়া। Board repo-discovery-toggle-20261206।
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REPO = ROOT.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestRepoDiscoveryBackend(unittest.TestCase):
    def test_migration_table_rls_dispatch_no_seed(self):
        sql = read("migrations/0097_repo_discovery_candidates.sql")
        for token in (
            "repo_discovery_candidates",
            "FORCE ROW LEVEL SECURITY",
            "dispatch_repo_candidate",
            "upsert_repo_discovery_candidate",
            "repo_discovery_recompute_ranks",
            "candidate_key", "repo_url", "category", "stars",
            "license", "last_activity", "score_total", "scores",
            "score_reasons", "built_strategy", "how_it_helps",
            "red_flags", "dispatch_status", "dispatched_at",
            "evidence_status", "board_notify",
            "'shortlisted'", "'conditional'", "'rejected'",
            "'not_dispatched'", "'dispatched'",
            # scoring dims 15/15/15/20/20/15, evidence badge honest
            "BETWEEN 0 AND 15", "BETWEEN 0 AND 20",
            "'backtest'", "'shortlist' THEN 'shortlisted'",
            # dispatch = board task, Jamal routing, strategy-main
            "strategy-main", "Jamal", "owner_only",
            "candidate_rejected", "idempotent",
        ):
            self.assertIn(token, sql)
        self.assertIn("GRANT SELECT", sql)
        self.assertNotIn("GRANT INSERT", sql)
        # Seed migration-এ নয়: research seed JSON থেকে script।
        self.assertNotIn("jsonb_to_recordset", sql)
        down = read("migrations/0097_repo_discovery_candidates_down.sql")
        self.assertIn("DROP TABLE", down)
        self.assertIn("dispatch_repo_candidate", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0097"', runner)
        self.assertIn("0097_repo_discovery_candidates.sql", runner)

    def test_api_routes_owner_only_contract(self):
        app = read("api/app.py")
        self.assertIn('"/api/v1/repo-discovery/candidates"', app)
        self.assertIn('"/api/v1/repo-discovery/dispatch"', app)
        self.assertIn("def fetch_repo_discovery_candidates", app)
        self.assertIn("def submit_repo_dispatch", app)
        self.assertIn("dispatch_repo_candidate(%s)", app)
        for field in (
            "candidate_key AS id", "owner", "repo_url", "category",
            "stars", "license", "last_activity",
            "score_total AS score", "score_breakdown",
            "built_strategy", "how_it_helps", "red_flags",
            "evidence_status", "dispatch_status", "rank",
        ):
            self.assertIn(field, app)
        for key in ("license", "maintenance", "security", "fit",
                    "evidence", "integration"):
            self.assertIn(f'"{key}"', app)

    def test_rank_tiebreak_fit_maintenance_0098(self):
        """C1: recompute ORDER BY score DESC, fit DESC,
        maintenance DESC, candidate_key (research tie-break);
        seed থেকে হিসাব করা ক্রমে 79-group vectorbt3/openbb4/
        riskfolio-lib5।"""
        import json
        sql = read("migrations/0098_repo_discovery_rank_tiebreak.sql")
        order = sql.split("ORDER BY score_total DESC,", 1)[1]
        self.assertLess(order.index("(scores->>'fit')::int DESC"),
                        order.index(
                            "(scores->>'maintenance')::int DESC"))
        self.assertLess(order.index(
                            "(scores->>'maintenance')::int DESC"),
                        order.index("candidate_key"))
        self.assertIn("repo_discovery_recompute_ranks(t)", sql)
        down = read(
            "migrations/0098_repo_discovery_rank_tiebreak_down.sql")
        self.assertIn("ORDER BY score_total DESC, candidate_key", down)
        self.assertIn("DELETE FROM schema_migrations", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0098"', runner)
        self.assertIn("0098_repo_discovery_rank_tiebreak.sql", runner)
        seed = json.loads((REPO / "teams" / "research"
                           / "repo-discovery-batch1-seed.json")
                          .read_text(encoding="utf-8"))
        ranked = sorted(
            (c for c in seed if c["status"] != "rejected"),
            key=lambda c: (-sum(c["scores"].values()),
                           -c["scores"]["fit"],
                           -c["scores"]["maintenance"],
                           c["candidate_key"]))
        pos = {c["candidate_key"]: i + 1
               for i, c in enumerate(ranked)}
        self.assertEqual(pos["vectorbt"], 3)
        self.assertEqual(pos["openbb"], 4)
        self.assertEqual(pos["riskfolio-lib"], 5)
        self.assertEqual(len(ranked), 13)

    def test_seed_script_reads_research_json_no_fake(self):
        path = (REPO / "teams" / "research"
                / "repo_discovery_seed.py")
        self.assertTrue(path.exists(), "seed script missing")
        src = path.read_text(encoding="utf-8")
        self.assertIn("repo-discovery-batch1-seed.json", src)
        self.assertIn("upsert_repo_discovery_candidate", src)
        self.assertIn("--dry-run", src)


if __name__ == "__main__":
    unittest.main()
