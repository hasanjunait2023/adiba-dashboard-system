"""Dashboard payload trim (2026-12-07): slice + hourly 6h detail.

DB ছাড়া চলে — slice map, null-strip, hourly query window,
synthetic before/after byte মাপ।
চালানো: python3 tests/test_dashboard_payload_trim.py
"""
import importlib.util
import json
import sys
import unittest
from pathlib import Path

APP_PATH = Path(__file__).resolve().parent.parent / "api" / "app.py"
sys.path.insert(0, str(APP_PATH.parent))
spec = importlib.util.spec_from_file_location("backend_app_trim", APP_PATH)
app = importlib.util.module_from_spec(spec)
spec.loader.exec_module(app)


class SliceMapTest(unittest.TestCase):
    def test_slice_keys_exist_in_dash_queries(self):
        for name, keys in app.DASH_SLICES.items():
            for k in keys:
                self.assertIn(k, app.DASH_QUERIES, f"{name}:{k}")

    def test_slice_smaller_than_full(self):
        for name, keys in app.DASH_SLICES.items():
            self.assertLess(len(keys), len(app.DASH_QUERIES), name)

    def test_react_route_needs(self):
        # Checker FAIL 2026-12-07: Agents team queue tasks থেকে,
        # Kanban aggregate badge headline_counts থেকে।
        self.assertIn("tasks", app.DASH_SLICES["agents"])
        self.assertIn("headline_counts", app.DASH_SLICES["kanban"])
        self.assertIn("decision_requests",
                      app.DASH_SLICES["decisions"])
        self.assertIn("chat_messages", app.DASH_SLICES["chats"])
        self.assertIn("decision_requests",
                      app.DASH_SLICES["projects"])
        # প্রতি route-এর পূর্ণ needs (React field introspection)
        needs = {
            "home": {"tasks", "mentors", "headline_counts"},
            "kanban": {"tasks", "headline_counts"},
            "timeline": {"tasks"},
            "decisions": {"decision_requests", "decision_responses"},
            "chats": {"chat_threads", "chat_messages"},
            "agents": {"teams", "tasks"},
            "projects": {"spaces", "tasks", "engines",
                         "mentor_gates", "decision_requests"},
            "devices": {"device_metrics", "tasks"},
            "finance": {"journal_agg", "journal_recent",
                        "journal_by_mentor"},
            "risk": {"risk_configs", "approvals", "engines",
                     "tasks", "counts"},
        }
        for route, keys in needs.items():
            self.assertTrue(keys <= set(app.DASH_SLICES[route]),
                            f"{route} missing {keys-set(app.DASH_SLICES[route])}")

    def test_hub_only_home_agents(self):
        self.assertEqual(app.DASH_HUB_SLICES,
                         frozenset({"home", "agents"}))

    def test_hourly_detail_6h_totals_24h(self):
        self.assertIn("6 hours", app.DASH_QUERIES["hourly_new_tasks"])
        self.assertIn("6 hours",
                      app.DASH_QUERIES["hourly_completed_tasks"])
        self.assertIn("24 hours", app.DASH_QUERIES["hourly_totals"])
        self.assertIn("new24", app.DASH_QUERIES["hourly_totals"])
        self.assertIn("done24", app.DASH_QUERIES["hourly_totals"])


class NullStripTest(unittest.TestCase):
    def test_strip_null_rows(self):
        payload = {"tasks": [{"a": 1, "b": None, "c": "x"}],
                   "counts": [{"n": None}], "host": {"x": None}}
        out = app._strip_null_rows(payload)
        self.assertEqual(out["tasks"], [{"a": 1, "c": "x"}])
        self.assertEqual(out["counts"], [{}])
        # top-level dict অপরিবর্তিত
        self.assertEqual(out["host"], {"x": None})


class ByteMeasureTest(unittest.TestCase):
    def test_synthetic_before_after(self):
        # Before: hourly detail 24h ~1168 row/list (live মাপা আগের
        # comment), after: 6h ~292 row + totals 1 row।
        def row(i):
            return {"tenant_id": "adiba", "task_key": f"task-{i}",
                    "title": "কাজের শিরোনাম উদাহরণ", "status": "চলছে",
                    "assignee_team": "backend", "device": "new_vps",
                    "priority": "high",
                    "created_at": "2026-12-07T10:00:00+00:00",
                    "team_id": "backend", "canonical_team": "Backend"}
        before = {"hourly_new_tasks": [row(i) for i in range(1168)],
                  "hourly_completed_tasks": [row(i) for i in range(1168)]}
        after = {"hourly_new_tasks": [row(i) for i in range(292)],
                 "hourly_completed_tasks": [row(i) for i in range(292)],
                 "hourly_totals": [{"new24": 1168, "done24": 1168}]}
        enc = lambda p: len(json.dumps(  # noqa: E731
            p, ensure_ascii=False,
            separators=(",", ":")).encode())
        b, a = enc(before), enc(after)
        print(f"\nhourly synthetic before={b}B after={a}B "
              f"saved={b-a}B ({(b-a)*100//b}%)")
        self.assertLess(a, b // 2)
        # slice: kanban keys full-এর ভগ্নাংশ
        self.assertLess(len(app.DASH_SLICES["kanban"]),
                        len(app.DASH_QUERIES) // 4)


if __name__ == "__main__":
    unittest.main(verbosity=2)
