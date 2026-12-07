#!/usr/bin/env python3
"""Tenant-mirror owner + CLI owner-view (0051) regression test।

cross-a312db1e: mirror assignee_team NULL -> "Unassigned" মিথ্যা,
CLI show tenant-scoped বলে অদৃশ্য। Fix: backfill+trigger+mirror
function, CLI show/list --tenant, assign (metadata only),
status অন্য tenant-এ REFUSE, guard owner fallback।
আসল DB আচরণ live verification-এ (report)।"""
import importlib.util
import pathlib
import types
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class TenantMirrorOwnerCliTest(unittest.TestCase):
    def test_migration_backfill_trigger_mirror(self):
        sql = read("backend/migrations/0051_tenant_mirror_owner.sql")
        # Backfill শুধু team_id-র নিজের নাম, খালি/Unassigned হলে।
        self.assertIn("SET assignee_team = tm.name", sql)
        self.assertIn("tm.team_key = t.team_id", sql)
        self.assertIn("'Unassigned team'", sql)
        # Backfill touch/SSE সাজায় না।
        self.assertIn("DISABLE TRIGGER tasks_set_updated_at", sql)
        self.assertIn("DISABLE TRIGGER trg_board_notify", sql)
        # Invariant trigger + mirror owner।
        self.assertIn("trg_tasks_assignee_team_sync", sql)
        self.assertIn("tasks_assignee_team_sync", sql)
        self.assertIn("v_team_name", sql)
        self.assertIn("status, assignee_team,", sql)
        # Conflict-এ হাতে reassign করা owner revert নয়।
        self.assertIn("ELSE tasks.assignee_team END", sql)
        self.assertIn("coalesce(tasks.team_id, EXCLUDED.team_id)", sql)
        # Status/progress backfill-এ ছোঁয়া নয়, RLS অক্ষত।
        self.assertNotIn("DROP POLICY", sql)
        self.assertNotIn("DISABLE ROW LEVEL SECURITY", sql)

    def test_down_and_runner(self):
        down = read(
            "backend/migrations/0051_tenant_mirror_owner_down.sql")
        self.assertIn(
            "DROP TRIGGER IF EXISTS trg_tasks_assignee_team_sync",
            down)
        self.assertIn("DELETE FROM schema_migrations "
                      "WHERE version = '0051'", down)
        runner = read("backend/migrations/apply_migrations.py")
        self.assertIn('("0051", "tenant_mirror_owner"', runner)
        self.assertLess(
            runner.index("0050_task_is_ready.sql"),
            runner.index("0051_tenant_mirror_owner.sql"))

    def test_cli_tenant_view_assign_status_refuse(self):
        cli = read("shared/scripts/board_dispatch.py")
        self.assertIn("def cmd_assign", cli)
        self.assertIn('"assign"', cli)
        # show/list tenant-scoped (list-এর tenant-মেশানো bug fix)।
        self.assertIn("WHERE tenant_id={q(tenant)}", cli)
        self.assertNotIn(
            'f"FROM board_task_overview {where} ORDER BY', cli)
        # assign শুধু owner metadata — status/progress SET নয়।
        assign = cli[cli.index("def cmd_assign"):
                     cli.index("def cmd_team_list")]
        self.assertIn("assignee_team=COALESCE", assign)
        self.assertNotIn("SET status", assign)
        self.assertNotIn("progress_pct=", assign)
        self.assertIn("'handoff'", assign)
        # অন্য tenant status REFUSE (fake update বন্ধ)।
        bd = load("board_dispatch", "shared/scripts/board_dispatch.py")
        ns = types.SimpleNamespace(tenant="zara")
        self.assertEqual(bd.tenant_arg(ns), "zara")
        self.assertEqual(
            bd.tenant_arg(types.SimpleNamespace(tenant=None)), "adiba")
        with self.assertRaises(SystemExit):
            bd.tenant_arg(types.SimpleNamespace(tenant="zara;DROP"))
        status_ns = types.SimpleNamespace(
            tenant="zara", evidence=None, note=None,
            waiting_on=None, recurring=None, status="চলছে",
            progress=None, key="cross-a312db1e")
        with self.assertRaises(SystemExit) as ctx:
            bd.cmd_status(status_ns, 0)
        self.assertIn("REFUSED", str(ctx.exception))
        self.assertIn("cross-task", str(ctx.exception))

    def test_guard_owner_fallback(self):
        guard = load("stale_task_guard",
                     "teams/monitoring/scripts/stale_task_guard.py")
        # cross-a312db1e আকার: নাম NULL, team_id/agent আছে।
        self.assertEqual(guard.owner_label({
            "assignee_team": None, "team_id": "zara-team",
            "assignee_agent": "zara"}), "zara-team")
        self.assertEqual(guard.owner_label({
            "assignee_team": "Unassigned team", "team_id": None,
            "assignee_agent": "zara"}), "zara")
        self.assertEqual(guard.owner_label({
            "assignee_team": "Zara Team", "team_id": "zara-team",
            "assignee_agent": "zara"}), "Zara Team")
        self.assertEqual(guard.owner_label({
            "assignee_team": None, "team_id": None,
            "assignee_agent": None}), "Unassigned team")


if __name__ == "__main__":
    unittest.main()
