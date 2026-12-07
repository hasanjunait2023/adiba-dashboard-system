#!/usr/bin/env python3
"""Similar-systems roadmap unit test (2026-12-05)।"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import roadmap  # noqa: E402


class RoadmapTest(unittest.TestCase):
    def test_agent_card_no_secret_no_trading(self):
        card = roadmap.build_agent_card(
            "hermes", "hermes", "Hermes", skills=["analysis", "analysis"],
            scopes=["read:own"])
        self.assertEqual(card["skills"], ["analysis"])
        self.assertEqual(card["security"]["trading"], "none")
        self.assertNotIn("token", str(card).lower().replace(
            "bearer-token", ""))
        self.assertEqual(card["task_states"]["pending"], "submitted")

    def test_security_graph_blast_radius_and_block(self):
        g = roadmap.security_graph(
            [{"slug": "adiba"}, {"slug": "hermes"}, {"slug": "news"}],
            [{"grantor_tenant_id": "adiba", "grantee_tenant_id": "hermes",
              "scope_table": "tasks", "access_level": "read"},
             {"grantor_tenant_id": "hermes", "grantee_tenant_id": "news",
              "scope_table": "tasks", "access_level": "analysis"},
             {"grantor_tenant_id": "adiba", "grantee_tenant_id": "news",
              "scope_table": "*", "revoked_at": "2026-12-05"}],
            [{"tenant_id": "hermes", "scopes": ["read:own"],
              "status": "active"}],
            [{"tenant_a": "news", "tenant_b": "adiba"}])
        self.assertEqual(g["blast_radius"]["news"], ["adiba", "hermes"])
        self.assertEqual(g["blast_radius"]["adiba"], [])
        self.assertEqual(len(g["blocked"]), 1)
        self.assertFalse(any(e["scope"] == "*" for e in g["edges"]))

    def test_brain_diff_dry_run_and_supersede(self):
        d = roadmap.brain_diff("a\nb\n", "a\nc\n", "x.md")
        self.assertTrue(d["dry_run"] and d["changed"])
        self.assertEqual((d["added_lines"], d["removed_lines"]), (1, 1))
        s = roadmap.supersede_frontmatter("old.md", "new.md")
        self.assertEqual(s["frontmatter"]["status"], "superseded")

    def test_brief_pack_tiers_and_budget(self):
        pack = roadmap.brief_pack("adiba", [
            {"path": "kb.md", "excerpt": "x" * 100},
            {"path": "task-contract.md", "excerpt": "y" * 100},
            {"path": "handoff.md", "excerpt": "z" * 5000}], max_chars=400)
        self.assertEqual(len(pack["tiers"]["living"]), 1)
        self.assertEqual(len(pack["tiers"]["contract"]), 1)
        self.assertEqual(pack["tiers"]["handoff"], [])
        self.assertLessEqual(pack["chars_used"], 400)

    def test_figure_check_pass_and_refuse(self):
        ok = roadmap.figure_check({"rr": "1:2", "risk": 2},
                                  {"plan": "RR 1:2, risk 2%"})
        self.assertEqual(ok["verdict"], "pass")
        bad = roadmap.figure_check({"win_rate": "87%"},
                                   {"plan": "win rate unknown"})
        self.assertEqual(bad["verdict"], "refuse")
        self.assertEqual(bad["refusal_log"]["reason"], "figure_mismatch")


if __name__ == "__main__":
    unittest.main()
