"""0059 alarm-class sweep-exempt + badge/heartbeat regression।

Alarm-class = queue_pressure + verdict_record + stale trigger +
stale-escalation-* task। 0058 শুধু queue_pressure exempt ছিল;
verdict_record/stale alarm 30m sweep-এ parked হয়ে alarm→action
ভাঙত, আর dashboard queue count-এ মিশে queue ফোলাত (Monitoring
queue 18/running 0)। Fix: sweep-exempt পুরো alarm-class, queue
থেকে আলাদা ALARM badge (dashboard.js + app.py aggregate), stale
ঘড়ি progress_changed_at (touch != progress)। আসল DB আচরণ VPS
fixture test-এ (transaction rollback) — report দেখো।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALARM = "('queue_pressure','verdict_record','stale')"


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestMigration0059(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0059_alarm_class_sweep_exempt.sql")
        cls.down = read(
            "migrations/0059_alarm_class_sweep_exempt_down.sql")
        cls.sql58 = read(
            "migrations/0058_queue_pressure_sweep_exempt.sql")
        cls.runner = read("migrations/apply_migrations.py")
        cls.js = read("api/dashboard.js")
        cls.app = read("api/app.py")

    def test_sweep_exempts_whole_alarm_class(self):
        sweep = self.sql.split("WITH closed AS (")[1].split(
            "RETURNING id, task_key, trigger_type")[0]
        self.assertIn("status = 'parked'", sweep)
        self.assertIn(
            "coalesce(trigger_type, '') NOT IN\n"
            "                   ('queue_pressure','verdict_record','stale')",
            sweep)
        self.assertIn("task_key NOT LIKE 'stale-escalation-%'", sweep)
        self.assertIn("interval '30 minutes'", sweep)
        self.assertNotIn("status = 'সম্পন্ন'", sweep)
        self.assertIn("'alarm_class_sweep_exempt', v_exempt", self.sql)
        # compat metric থাকে
        self.assertIn("'queue_pressure_sweep_exempt', v_exempt", self.sql)
        # manual park অক্ষত: trigger/constraint নয়
        self.assertNotIn("CREATE TRIGGER", self.sql)
        self.assertNotIn("ADD CONSTRAINT", self.sql)

    def test_revive_today_alarm_class_only(self):
        revive = self.sql.split("WITH revived AS (")[1]
        self.assertIn(
            "t.trigger_type IN ('queue_pressure','verdict_record','stale')",
            revive)
        self.assertIn("t.task_key LIKE 'stale-escalation-%'", revive)
        self.assertIn("status = 'parked'", revive)
        self.assertIn("'%auto-close guard 0046%'", revive)
        self.assertIn("AT TIME ZONE 'Asia/Dhaka')::date", revive)
        self.assertIn("NOT EXISTS", revive)
        self.assertIn("'auto-revive-0059:' || task_key", revive)

    def test_down_restores_0058_queue_only(self):
        self.assertIn(
            "coalesce(trigger_type, '') <> 'queue_pressure'", self.down)
        self.assertNotIn("alarm_class_sweep_exempt", self.down)
        self.assertNotIn("auto-revive-0059", self.down)
        self.assertNotIn("DROP TABLE", self.down)

    def test_runner_order_and_grants(self):
        self.assertIn('("0059", "alarm_class_sweep_exempt"', self.runner)
        self.assertLess(self.runner.index('"0058"'),
                        self.runner.index('"0059"'))
        for sql in (self.sql, self.down):
            self.assertIn(
                "REVOKE ALL ON FUNCTION "
                "run_automation_triggers_prev(TEXT) FROM PUBLIC", sql)

    def test_dashboard_badge_and_queue_exclusion(self):
        self.assertIn(
            'ALARM_TRIGGER_TYPES=["queue_pressure","verdict_record","stale"]',
            self.js)
        self.assertIn("function isAlarmTask(t)", self.js)
        # queue predicate alarm বাদ দেয়
        queue = self.js.split("function isQueueTask(t){")[1].split("}")[0]
        self.assertIn("!isAlarmTask(t)", queue)
        self.assertIn("ALARM ${e.alarm} · not queue", self.js)
        self.assertIn("ALARM · not queue</span>", self.js)

    def test_heartbeat_progress_clock_strict(self):
        # stale ঘড়ি progress_changed_at, touch-এ কাটে না
        self.assertIn("t.progress_changed_at||t.updated_at", self.js)
        stale = self.js.split("function isStaleTask(t, now){")[1] \
            .split("}")[0]
        self.assertIn("progressClockMs(t)", stale)
        self.assertNotIn("new Date(t.updated_at)", stale)

    def test_backend_aggregate_alarm_separate(self):
        self.assertIn("AS alarm_tasks", self.app)
        self.assertIn("a.alarm_tasks", self.app)
        self.assertIn("'stale-task-guard:%'", self.app)


if __name__ == "__main__":
    unittest.main()
