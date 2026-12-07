"""Migration ফাইলের static test (M4) — DB ছাড়াই নিয়মগুলো ফাইলে আছে কিনা।

আসল DB আচরণের প্রমাণ integration_db_tests.sh-এ।
"""

import re
import unittest
from pathlib import Path

MIG = Path(__file__).resolve().parent.parent / "migrations"


def read(name):
    return (MIG / name).read_text(encoding="utf-8")


ALL_MIGRATIONS = (
    "0001_schema_v1.sql", "seed_0001.sql", "0002_hardening.sql",
    "0003_live_task_board.sql", "seed_0003_live_task_board.sql",
    "0004_board_api_grant.sql", "0005_board_notify.sql",
    "0006_decision_inbox.sql", "0007_device_metrics.sql",
)


class TestMigrationFiles(unittest.TestCase):
    def test_files_exist(self):
        for name in ALL_MIGRATIONS + ("0002_hardening_down.sql",
                                      "apply_migrations.py"):
            self.assertTrue((MIG / name).exists(), name)

    def test_runner_includes_all_in_order(self):
        # P0-4: 0004/0005/0007 runner-এ, সঠিক ক্রমে (0005 board_notify
        # 0007-এর trigger-এর আগে, 0004 grant board table-এর পরে)।
        runner = read("apply_migrations.py")
        positions = [runner.index(f'"{name}"') for name in ALL_MIGRATIONS]
        self.assertEqual(positions, sorted(positions))
        for version in ("0004", "0005", "0007"):
            self.assertIn(f'("{version}"', runner)

    def test_runner_checksum_drift_guard(self):
        runner = read("apply_migrations.py")
        self.assertIn("hashlib.sha256", runner)
        self.assertIn("DRIFT", runner)
        # fresh cluster পূর্বশর্ত: adiba_api role না থাকলে শুরুতেই থামে
        self.assertIn("setup_api_user.sh", runner)

    def test_board_grant_and_notify_scope(self):
        # 0004: শুধু board table/view-এ SELECT, write নয়
        sql4 = read("0004_board_api_grant.sql")
        self.assertIn("GRANT SELECT ON spaces, lists, tasks", sql4)
        self.assertIn("TO adiba_api", sql4)
        for banned in ("GRANT INSERT", "GRANT UPDATE", "GRANT DELETE",
                       "GRANT ALL"):
            self.assertNotIn(banned, sql4)
        # 0005: notify payload-এ শুধু table/op/task_key
        self.assertIn("pg_notify('board_events'", read("0005_board_notify.sql"))
        # 0007: device_metrics + read-only grant + notify trigger
        sql7 = read("0007_device_metrics.sql")
        self.assertIn("CREATE TABLE IF NOT EXISTS device_metrics", sql7)
        self.assertIn("GRANT SELECT ON device_metrics TO adiba_api", sql7)

    def test_no_credential_columns(self):
        # secret-ধরনের column কোনো migration-এ থাকবে না (মন্তব্য বাদে)
        banned = re.compile(
            r"^\s*(password|api_key|secret|token|private_key)\s+\w+",
            re.IGNORECASE | re.MULTILINE)
        for name in ALL_MIGRATIONS:
            self.assertIsNone(banned.search(read(name)), name)

    def test_no_live_mode(self):
        sql = read("0002_hardening.sql")
        self.assertNotIn("'LIVE'", sql.replace("'LIVE_DISABLED'", ""))

    def test_risk_cap_2pct(self):
        self.assertIn("risk_pct <= 0.02", read("0002_hardening.sql"))

    def test_demo_gate(self):
        sql = read("0002_hardening.sql")
        self.assertIn("validate_demo_approval", sql)
        self.assertIn("demo_approval_id IS NOT NULL", sql)
        self.assertIn("scope = 'C'", sql)

    def test_shadow_terminology_settled(self):
        sql = read("0002_hardening.sql")
        # OFFLINE_SHADOW শুধু পুরনো মান বদলানোর UPDATE-এ থাকতে পারে,
        # নতুন CHECK constraint-এ নয়
        checks = re.findall(r"CHECK \(execution_mode IN \(([^)]*)\)\)", sql)
        self.assertTrue(checks)
        for c in checks:
            self.assertNotIn("OFFLINE_SHADOW", c)

    def test_audit_hash_chain(self):
        sql = read("0002_hardening.sql")
        for token in ("prev_hash", "row_hash", "audit_chain_verify",
                      "audit_log_no_truncate", "GENESIS"):
            self.assertIn(token, sql)

    def test_schema_migrations_tracking(self):
        self.assertIn("schema_migrations", read("0002_hardening.sql"))
        self.assertIn("checksum", read("apply_migrations.py"))

    def test_seed_idempotent(self):
        sql = read("seed_0001.sql")
        self.assertIn("ON CONFLICT (approval_id) DO NOTHING", sql)
        self.assertIn("WHERE NOT EXISTS", sql)

    def test_readonly_role_grant(self):
        sql = read("0002_hardening.sql")
        self.assertIn("GRANT SELECT ON mentors, engines, jobs TO adiba_api",
                      sql)


if __name__ == "__main__":
    unittest.main()
