"""0073 verification checker DB guard backend regression।

CLI guard-এর সৎ সীমা বন্ধ: সরাসরি DB producer checker assign
প্রমাণ ছাড়া task verification-এ পাঠাতে পারবে না (deferred
constraint trigger, শুধু adiba tenant); discovery refresh
producer একই transaction-এ checker task + verify event তৈরি
করে; পুরনো verification stock-এর progress update অক্ষত। আসল
DB আচরণ live fixture/scratch — report
backend/VERIFICATION-GUARD-DB-TRIGGER-2026-12-06.md।
"""

import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SYS = ROOT.parent


def read(rel, base=ROOT):
    return (base / rel).read_text(encoding="utf-8")


class TestMigration0073(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read(
            "migrations/0073_verification_checker_db_guard.sql")
        cls.down = read(
            "migrations/0073_verification_checker_db_guard_down.sql")
        cls.runner = read("migrations/apply_migrations.py")
        cls.dispatch = read("shared/scripts/board_dispatch.py",
                            base=SYS)

    def test_deferred_constraint_trigger_adiba_only(self):
        self.assertIn(
            "CREATE CONSTRAINT TRIGGER "
            "trg_tasks_verification_checker_guard", self.sql)
        # deferred: CLI transaction-এ verify event পরে ঢোকে,
        # commit-এ যাচাই — CLI পথ অপরিবর্তিত PASS
        self.assertIn("DEFERRABLE INITIALLY DEFERRED", self.sql)
        self.assertIn("AFTER INSERT OR UPDATE OF status ON tasks",
                      self.sql)
        self.assertIn("NEW.tenant_id <> 'adiba'", self.sql)
        self.assertIn("NEW.status <> 'verification'", self.sql)

    def test_old_stock_progress_update_exempt(self):
        self.assertIn("OLD.status = 'verification'", self.sql)
        # fabricated backfill নয় — পুরনো stock ছোঁয়া হয় না;
        # একমাত্র UPDATE tasks snippet discovery producer-এর
        self.assertEqual(
            self.sql.count("UPDATE tasks SET status"), 1)

    def test_checker_assign_proof_rules(self):
        # verify event + event_key convention (CLI-র একই)
        self.assertIn("c.event_type = 'verify'", self.sql)
        self.assertIn("':checker:'", self.sql)
        self.assertIn("starts_with(c.event_key, v_prefix)", self.sql)
        # checker task আছে, সম্পন্ন নয়, নিজের task নয়
        self.assertIn("ct.status <> 'সম্পন্ন'", self.sql)
        self.assertIn("ct.task_key <> NEW.task_key", self.sql)
        # to_actor = checker assignee, placeholder নয়
        self.assertIn("ct.assignee_agent", self.sql)
        for placeholder in ("'worker'", "'unknown'", "'tbd'"):
            self.assertIn(placeholder, self.sql)
        # maker≠checker
        self.assertIn("NEW.assignee_agent", self.sql)
        self.assertIn("REFUSED: checker assign ছাড়া verification নয়",
                      self.sql)
        self.assertIn("DB guard", self.sql)

    def test_discovery_producer_checker_assign(self):
        for fn in ("complete_mentor_discovery_refresh",
                   "complete_strategy_discovery_refresh"):
            self.assertIn(fn, self.sql)
            self.assertIn(fn, self.down)
        self.assertIn("'Quality Gate Checker'", self.sql)
        self.assertIn("'quality-gate'", self.sql)
        self.assertIn("r.board_task_key || '-checker'", self.sql)
        self.assertIn("'discovery-refresh-checker-0073'", self.sql)
        # snippet না মিললে RAISE — নীরব no-op নয়; idempotent
        self.assertIn("snippet মেলেনি", self.sql)
        self.assertIn("position('guard 0073' in def) > 0", self.sql)

    def test_down_drops_guard_keeps_history(self):
        self.assertIn(
            "DROP TRIGGER IF EXISTS "
            "trg_tasks_verification_checker_guard", self.down)
        self.assertIn(
            "DROP FUNCTION IF EXISTS verification_checker_guard()",
            self.down)
        self.assertNotIn("DELETE FROM chain_events", self.down)
        self.assertNotIn("DELETE FROM tasks", self.down)
        self.assertNotIn("DROP TABLE", self.down)

    def test_runner_order(self):
        self.assertIn('("0073", "verification_checker_db_guard"',
                      self.runner)
        self.assertLess(self.runner.index('"0072"'),
                        self.runner.index('"0073"'))

    def test_cli_header_documents_db_guard(self):
        self.assertIn("DB trigger migration 0073", self.dispatch)
        # CLI guard নিজে অপরিবর্তিত (deferred trigger CLI ভাঙে না)
        self.assertIn("def guard_verification_checker",
                      self.dispatch)


if __name__ == "__main__":
    unittest.main()
