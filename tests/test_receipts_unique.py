#!/usr/bin/env python3
"""Receipts unique bug fix (0052) regression test।

Bug: এক Mama submission দুই task-এ গেলে দ্বিতীয় receipt row
তৈরি হতো না (unique-এ task_id ছিল না)। এখানে ফাইলের নিয়ম +
CLI SQL আকার যাচাই; আসল DB আচরণ live verification-এ
(backend/RECEIPTS-UNIQUE-BUG-FIX-2026-12-06.md)।
"""
import importlib.util
import pathlib
import unittest
from types import SimpleNamespace

ROOT = pathlib.Path(__file__).resolve().parents[2]


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def load_cli():
    spec = importlib.util.spec_from_file_location(
        "board_dispatch", ROOT / "shared/scripts/board_dispatch.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class ReceiptsUniqueMigrationTest(unittest.TestCase):
    def test_migration_task_scoped_unique(self):
        sql = read("backend/migrations/0052_receipts_unique_per_task.sql")
        self.assertIn(
            "DROP INDEX IF EXISTS uq_receipts_tenant_recipient_submission",
            sql)
        self.assertIn("uq_receipts_tenant_task_recipient_submission", sql)
        self.assertIn(
            "ON receipts (tenant_id, task_id, recipient, submission_id)",
            sql)
        # NULL task_id ফাঁক বন্ধ, কিন্তু NULL row থাকলে থামে।
        self.assertIn("ALTER COLUMN task_id SET NOT NULL", sql)
        self.assertIn("task_id IS NULL", sql)
        self.assertIn("RAISE EXCEPTION", sql)
        # RLS/policy/grant ছোঁয়া নয়, data মুছা নয়।
        self.assertNotIn("DROP POLICY", sql)
        self.assertNotIn("DISABLE ROW LEVEL SECURITY", sql)
        self.assertNotIn("DELETE FROM receipts", sql)
        self.assertNotIn("DROP TABLE", sql)

    def test_down_restores_old_rule_without_deleting(self):
        down = read(
            "backend/migrations/0052_receipts_unique_per_task_down.sql")
        self.assertIn(
            "ON receipts (tenant_id, recipient, submission_id)", down)
        self.assertIn("DROP NOT NULL", down)
        self.assertNotIn("DELETE", down)

    def test_runner_includes_0052_after_0051(self):
        runner = read("backend/migrations/apply_migrations.py")
        self.assertIn('("0052", "receipts_unique_per_task"', runner)
        self.assertLess(runner.index("0051_tenant_mirror_owner.sql"),
                        runner.index("0052_receipts_unique_per_task.sql"))


class ReceiptsUniqueCliTest(unittest.TestCase):
    def _receipt_sql(self, task_found=True):
        cli = load_cli()
        calls = []

        def fake_run_sql(sql):
            calls.append(sql)
            if "SELECT task_key FROM tasks" in sql:
                return ["task-a"] if task_found else []
            return ["task-a:receipt:Mama:sub-1|Mama|sub-1|5|large"]

        cli.run_sql = fake_run_sql
        args = SimpleNamespace(
            key="task-a", recipient="Mama", submission_id="sub-1",
            at=None, pack_size=5, pack_class="large",
            actor="Adiba", note=None)
        cli.cmd_receipt(args, started=0)
        return calls

    def test_conflict_target_includes_task(self):
        calls = self._receipt_sql()
        joined = "\n".join(calls)
        self.assertIn(
            "ON CONFLICT (tenant_id, task_id, recipient, submission_id)",
            joined)
        self.assertNotIn(
            "ON CONFLICT (tenant_id, recipient, submission_id)", joined)

    def test_pack_backfill_scoped_to_this_task(self):
        calls = self._receipt_sql()
        joined = "\n".join(calls)
        self.assertIn("UPDATE receipts r SET", joined)
        self.assertIn("t.task_key='task-a'", joined)

    def test_missing_task_refused_not_already_recorded(self):
        cli = load_cli()
        cli.run_sql = lambda sql: []
        args = SimpleNamespace(
            key="no-such-task", recipient="Mama", submission_id="sub-1",
            at=None, pack_size=5, pack_class="large",
            actor="Adiba", note=None)
        with self.assertRaises(SystemExit):
            cli.cmd_receipt(args, started=0)


if __name__ == "__main__":
    unittest.main()
