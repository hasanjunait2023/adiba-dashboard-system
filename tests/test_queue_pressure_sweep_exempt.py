"""0058 queue_pressure sweep-exempt regression (2026-12-06)।

Bug: queue_pressure auto-queue-* HR task-এ assignee_agent থাকে না
(automation_create_task বসায় না), তাই 0046 sweep 30m পর parked
করে দিত — HR replica সিদ্ধান্তের আগেই alarm অদৃশ্য (alarm→action
ভাঙে)। Fix: sweep WHERE-এ queue_pressure exempt (manual HR park
অক্ষত) + আজকের sweep-parked alarm revive। আসল DB আচরণ VPS
fixture test-এ (transaction rollback) — report দেখো।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def wrapper_body(sql, name):
    """Function body (DECLARE থেকে $$ পর্যন্ত) normalized লাইন।"""
    idx = sql.rfind(f"CREATE OR REPLACE FUNCTION {name}(")
    assert idx >= 0, name
    body = sql[idx:].split("DECLARE", 1)[1].split("$$")[0]
    return [ln.rstrip() for ln in body.strip().splitlines()
            if ln.strip()]


class TestMigration0058(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read(
            "migrations/0058_queue_pressure_sweep_exempt.sql")
        cls.down = read(
            "migrations/0058_queue_pressure_sweep_exempt_down.sql")
        cls.sql46 = read(
            "migrations/0046_automation_assign_unassigned_sweep.sql")
        cls.runner = read("migrations/apply_migrations.py")

    def test_prev_redefined_sweep_exempts_queue_pressure(self):
        self.assertIn(
            "CREATE OR REPLACE FUNCTION "
            "run_automation_triggers_prev(", self.sql)
        # exempt শর্ত sweep UPDATE-এর WHERE-এই (assignee শর্তের পাশে)
        sweep = self.sql.split("WITH closed AS (")[1].split(
            "RETURNING id, task_key, trigger_type")[0]
        self.assertIn("status = 'parked'", sweep)
        self.assertIn("origin = 'auto'", sweep)
        self.assertIn("coalesce(btrim(assignee_agent), '') = ''",
                      sweep)
        self.assertIn(
            "coalesce(trigger_type, '') <> 'queue_pressure'", sweep)
        self.assertIn("interval '30 minutes'", sweep)
        # sweep সম্পন্ন বসায় না; exempt metric return-এ
        self.assertNotIn("status = 'সম্পন্ন'", sweep)
        self.assertIn("'queue_pressure_sweep_exempt', v_exempt",
                      self.sql)
        self.assertIn("auto_closed_unassigned", self.sql)

    def test_manual_park_not_blocked(self):
        # exemption শুধু sweep WHERE-এ; trigger/constraint দিয়ে
        # manual HR park (justified wait) আটকানো নয়
        self.assertNotIn("CREATE TRIGGER", self.sql)
        self.assertNotIn("ADD CONSTRAINT", self.sql)
        self.assertIn("Manual HR park", self.sql)

    def test_body_is_0046_wrapper_plus_exempt_only(self):
        # prev body = 0046 wrapper হুবহু; বদল শুধু exempt/metric/
        # comment লাইন (drift guard — idle/backlog/core-call অক্ষত)
        old = wrapper_body(self.sql46, "run_automation_triggers")
        new = wrapper_body(self.sql, "run_automation_triggers_prev")
        removed = [ln for ln in old if ln not in new]
        self.assertEqual(removed, [])
        added = [ln for ln in new if ln not in old]
        for ln in added:
            self.assertTrue(
                ln.strip().startswith("--")
                or "v_exempt" in ln
                or "queue_pressure" in ln
                or "trigger_type = 'queue_pressure'" in ln
                or ln.strip() in (
                    "SELECT count(*) INTO v_exempt FROM tasks",
                    "WHERE tenant_id = p_tenant AND origin = 'auto'",
                    "AND status = 'পাওয়া'",
                    "AND coalesce(btrim(assignee_agent), '') = ''",
                    "AND created_at < now() "
                    "- interval '30 minutes';"),
                f"অপ্রত্যাশিত বদল: {ln}")
        self.assertIn("run_automation_triggers_core(p_tenant)",
                      self.sql)
        self.assertIn("'automation:team_idle:'", self.sql)
        self.assertIn("'automation:backlog_low:'", self.sql)

    def test_revive_today_sweep_parked_only(self):
        revive = self.sql.split("WITH revived AS (")[1]
        self.assertIn("trigger_type = 'queue_pressure'", revive)
        self.assertIn("status = 'parked'", revive)
        self.assertIn("SET status = 'পাওয়া'", revive)
        self.assertIn("'%auto-close guard 0046%'", revive)
        # শুধু আজ (Dhaka); পুরনো দিনের alarm নয়
        self.assertIn("AT TIME ZONE 'Asia/Dhaka')::date", revive)
        # auto-close chain থাকতে হবে, পরে manual event থাকলে নয়
        self.assertIn("'auto-close:' || t.task_key", revive)
        self.assertIn("NOT EXISTS", revive)
        self.assertIn("'auto-revive-0058:' || task_key", revive)
        self.assertIn("'HR Coordination', 'status_change'", revive)

    def test_down_restores_0046_sweep_no_repark(self):
        self.assertIn(
            "CREATE OR REPLACE FUNCTION "
            "run_automation_triggers_prev(", self.down)
        self.assertNotIn(
            "coalesce(trigger_type, '') <> 'queue_pressure'",
            self.down)
        self.assertNotIn("auto-revive-0058", self.down)
        self.assertNotIn("DROP TABLE", self.down)
        # down body = 0046 wrapper হুবহু
        self.assertEqual(
            wrapper_body(self.sql46, "run_automation_triggers"),
            wrapper_body(self.down, "run_automation_triggers_prev"))

    def test_runner_and_grants(self):
        self.assertIn('("0058", "queue_pressure_sweep_exempt"',
                      self.runner)
        self.assertLess(self.runner.index('"0057"'),
                        self.runner.index('"0058"'))
        for sql in (self.sql, self.down):
            self.assertIn(
                "REVOKE ALL ON FUNCTION "
                "run_automation_triggers_prev(TEXT) FROM PUBLIC",
                sql)
            self.assertIn(
                "REVOKE EXECUTE ON FUNCTION "
                "run_automation_triggers_prev(TEXT)", sql)


if __name__ == "__main__":
    unittest.main()
