#!/usr/bin/env python3
"""Evidence registry pure-logic unit test (2026-12-05)।"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "api"))
import evidence_registry as er  # noqa: E402


def task(key, status="সম্পন্ন", evidence="teams/x/REPORT.md",
         team="Backend Team"):
    return {"task_key": key, "title": key, "status": status,
            "evidence_link": evidence, "assignee_team": team}


class ClassifyTest(unittest.TestCase):
    def test_empty_is_broken(self):
        for ref in (None, "", "   ", 42):
            info = er.classify_evidence_ref(ref)
            self.assertEqual((info["kind"], info["verdict"]),
                             ("empty", "broken"))

    def test_url_unknown_not_fetched_malformed_broken(self):
        ok = er.classify_evidence_ref("https://example.com/r.md")
        self.assertEqual((ok["kind"], ok["verdict"]), ("url", "unknown"))
        bad = er.classify_evidence_ref("https://")
        self.assertEqual(bad["verdict"], "broken")

    def test_local_path_needs_injected_checker(self):
        ref = "teams/backend/REPORT-2026-12-05.md"
        self.assertEqual(er.classify_evidence_ref(ref)["verdict"],
                         "unknown")
        self.assertEqual(
            er.classify_evidence_ref(ref, path_exists=lambda p: True)
            ["verdict"], "ok")
        self.assertEqual(
            er.classify_evidence_ref(ref, path_exists=lambda p: False)
            ["verdict"], "broken")

    def test_free_text_is_text_unknown(self):
        info = er.classify_evidence_ref("live test evidence")
        self.assertEqual((info["kind"], info["verdict"]),
                         ("text", "unknown"))


class SummaryTest(unittest.TestCase):
    def test_coverage_missing_and_by_team(self):
        tasks = [task("a"), task("b", evidence=""),
                 task("c", evidence="https://example.com/x",
                      team="Frontend Team"),
                 task("d", evidence=None, team="Frontend Team"),
                 task("e", status="চলছে", evidence="")]
        s = er.registry_summary(tasks)
        self.assertEqual((s["done_total"], s["with_evidence"],
                          s["missing_total"]), (4, 2, 2))
        self.assertEqual(s["coverage_pct"], 50.0)
        self.assertEqual([m["task_key"] for m in s["missing"]],
                         ["b", "d"])
        self.assertEqual(s["ref_kinds"],
                         {"local_path": 1, "url": 1})
        frontend = [b for b in s["by_team"]
                    if b["team"] == "Frontend Team"][0]
        self.assertEqual(frontend["coverage_pct"], 50.0)

    def test_zero_done_coverage_none_not_invented(self):
        s = er.registry_summary([task("a", status="চলছে")])
        self.assertEqual(s["done_total"], 0)
        self.assertIsNone(s["coverage_pct"])
        self.assertEqual(s["by_team"], [])

    def test_missing_cap_keeps_honest_total(self):
        tasks = [task(f"t{i:02d}", evidence="") for i in range(25)]
        s = er.registry_summary(tasks, missing_cap=20)
        self.assertEqual(len(s["missing"]), 20)
        self.assertEqual(s["missing_total"], 25)
        self.assertTrue(s["missing_truncated"])
        self.assertEqual(s["coverage_pct"], 0.0)

    def test_unknown_team_and_invalid_rows_counted(self):
        s = er.registry_summary(
            [{"task_key": "x", "status": "done", "evidence": "r.md"},
             "not-a-dict", None])
        self.assertEqual(s["by_team"][0]["team"], "UNKNOWN")
        self.assertEqual(s["invalid_rows"], 2)
        self.assertEqual(s["coverage_pct"], 100.0)

    def test_broken_and_duplicate_refs(self):
        tasks = [task("a", evidence="gone/REPORT.md"),
                 task("b", evidence="gone/REPORT.md"),
                 task("c", evidence="here/REPORT.md")]
        s = er.registry_summary(
            tasks, path_exists=lambda p: p.startswith("here/"))
        self.assertEqual(s["broken_total"], 2)
        self.assertEqual(s["duplicate_ref_total"], 1)
        self.assertEqual(s["duplicate_refs"][0]["task_keys"], ["a", "b"])
        # checker ছাড়া broken দাবি নয়
        self.assertEqual(er.registry_summary(tasks)["broken_total"], 0)


class DedupeRankTest(unittest.TestCase):
    def item(self, key, rank, updated="2026-12-05T10:00:00+06:00",
             tenant="adiba", source_type="task"):
        return {"tenant_id": tenant, "source_type": source_type,
                "source_key": key, "title": key, "rank": rank,
                "updated_at": updated, "evidence_ref": f"{key}.md"}

    def test_dedupe_keeps_highest_rank_and_sorts(self):
        items = [self.item("a", 0.5), self.item("a", 0.9),
                 self.item("b", 0.7), self.item("c", None)]
        out = er.dedupe_rank_results(items)
        self.assertEqual([i["source_key"] for i in out["items"]],
                         ["a", "b", "c"])
        self.assertEqual(out["items"][0]["rank"], 0.9)
        self.assertEqual((out["total_in"], out["total_out"],
                          out["duplicates_removed"]), (4, 3, 1))

    def test_same_key_other_tenant_not_merged(self):
        out = er.dedupe_rank_results(
            [self.item("a", 1, tenant="adiba"),
             self.item("a", 1, tenant="hermes")])
        self.assertEqual(out["total_out"], 2)

    def test_rank_tie_newer_first_and_limit(self):
        items = [self.item("a", 1, updated="2026-12-04T10:00:00+06:00"),
                 self.item("b", 1, updated="2026-12-05T10:00:00+06:00")]
        out = er.dedupe_rank_results(items, limit=1)
        self.assertEqual([i["source_key"] for i in out["items"]], ["b"])
        self.assertEqual((out["total_out"], out["returned"]), (2, 1))

    def test_empty_and_invalid_input(self):
        out = er.dedupe_rank_results([None, "x"])
        self.assertEqual((out["total_in"], out["items"]), (0, []))


if __name__ == "__main__":
    unittest.main()
