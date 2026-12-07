#!/usr/bin/env python3
"""Explicit is_ready (0050) static + unit regression test।

আসল DB আচরণ live verification-এ (report); এখানে ফাইলের নিয়ম:
migration additive + honest backfill (শুধু যাচাইকৃত convention) +
trigger clear + CHECK, down, runner-এ 0050, API payload-এ
is_ready, board_dispatch --ready/--no-ready, frontend-এ
convention fallback নেই + Home Ready আলাদা line।
"""
import importlib.util
import pathlib
import types
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def load_board_dispatch():
    spec = importlib.util.spec_from_file_location(
        "board_dispatch", ROOT / "shared" / "scripts" / "board_dispatch.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TaskIsReadyTest(unittest.TestCase):
    def test_migration_column_backfill_trigger_check(self):
        sql = read("backend/migrations/0050_task_is_ready.sql")
        self.assertIn("ADD COLUMN IF NOT EXISTS is_ready BOOLEAN", sql)
        self.assertIn("NOT NULL DEFAULT false", sql)
        # Backfill শুধু যাচাইকৃত convention + Waiting status।
        self.assertIn("task_key ~ '^m0[123]-ready-'", sql)
        self.assertIn("status IN ('পাওয়া', 'planning', "
                      "'অনুমোদন-অপেক্ষা')", sql)
        # Trigger: Waiting-এর বাইরে গেলে clear, INSERT convention।
        self.assertIn("tasks_is_ready_sync", sql)
        self.assertIn("NEW.is_ready := false", sql)
        self.assertIn("trg_tasks_is_ready", sql)
        self.assertIn("tasks_is_ready_waiting_check", sql)
        self.assertIn("idx_tasks_is_ready", sql)
        # View append + RLS/policy ছোঁয়া হয়নি।
        self.assertIn("t.is_ready", sql)
        self.assertNotIn("DROP POLICY", sql)
        self.assertNotIn("DISABLE ROW LEVEL SECURITY", sql)
        self.assertNotIn("DROP TABLE", sql)

    def test_down_restores_view_and_drops_column(self):
        down = read("backend/migrations/0050_task_is_ready_down.sql")
        self.assertIn("DROP COLUMN IF EXISTS is_ready", down)
        self.assertIn("DROP TRIGGER IF EXISTS trg_tasks_is_ready", down)
        self.assertIn("GRANT SELECT ON board_task_overview", down)
        self.assertIn("DELETE FROM schema_migrations "
                      "WHERE version = '0050'", down)

    def test_runner_includes_0050_after_0049(self):
        runner = read("backend/migrations/apply_migrations.py")
        self.assertIn('("0050", "task_is_ready"', runner)
        self.assertLess(runner.index("0049_verdict_record_cap_exempt.sql"),
                        runner.index("0050_task_is_ready.sql"))

    def test_api_payload_exposes_is_ready(self):
        app = read("backend/api/app.py")
        self.assertIn('"is_ready, spawn_receipts FROM ("', app)
        self.assertIn('"t.is_ready, "', app)

    def test_board_dispatch_ready_value(self):
        bd = load_board_dispatch()
        ns = lambda key, ready: types.SimpleNamespace(
            key=key, ready=ready)
        # explicit flag আগে, convention-ও override হয়।
        self.assertTrue(bd.ready_value(ns("anything", True)))
        self.assertFalse(bd.ready_value(ns("m01-ready-x", False)))
        # flag না দিলে যাচাইকৃত convention।
        self.assertTrue(bd.ready_value(ns("m02-ready-y", None)))
        self.assertFalse(bd.ready_value(ns("auto-backlog-x", None)))
        cli = read("shared/scripts/board_dispatch.py")
        self.assertIn('"--ready"', cli)
        self.assertIn("BooleanOptionalAction", cli)
        self.assertIn("is_ready=EXCLUDED.is_ready", cli)

    def test_frontend_explicit_only_and_home_ready_line(self):
        js = read("backend/api/dashboard.js")
        self.assertIn("t.is_ready===true", js)
        # convention fallback সরানো হয়েছে।
        self.assertNotIn("/^m0[123]-ready-/", js)
        # Ready count এখন totals object-এ aggregate-first (agg.ready)
        self.assertIn("ready:pick(agg&&agg.ready,ready)", js)
        self.assertIn("const ready=tasks.filter(isReadyTask).length", js)


if __name__ == "__main__":
    unittest.main()
