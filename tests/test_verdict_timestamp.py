#!/usr/bin/env python3
"""Mama verdict timestamp (0044) static regression test।

আসল DB আচরণ live verification-এ (report); এখানে ফাইলের নিয়ম:
migration additive + CHECK + backfill নেই, runner-এ 0044, CLI
verdict command, API receipts query-তে verdict field, dashboard
honest unknown/আসল latency দুটোই।
"""
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
MIG = ROOT / "backend" / "migrations"


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


class VerdictTimestampTest(unittest.TestCase):
    def test_migration_additive_checks_no_backfill(self):
        sql = read("backend/migrations/0044_mama_verdict_timestamp.sql")
        for col in ("verdict_at TIMESTAMPTZ", "verdict TEXT",
                    "verdict_by TEXT", "verdict_evidence TEXT"):
            self.assertIn("ADD COLUMN IF NOT EXISTS " + col, sql)
        self.assertIn("receipts_verdict_pair_check", sql)
        self.assertIn("receipts_verdict_after_submission_check", sql)
        self.assertIn("verdict_at >= submitted_at", sql)
        self.assertIn("idx_receipts_verdict_at", sql)
        # Invented backfill নয়: কোনো UPDATE দিয়ে verdict_at ভরাট নেই।
        self.assertNotIn("UPDATE receipts SET verdict_at", sql)
        self.assertNotIn("DROP TABLE", sql)
        down = read(
            "backend/migrations/0044_mama_verdict_timestamp_down.sql")
        self.assertIn("DROP COLUMN IF EXISTS verdict_at", down)

    def test_runner_includes_0044(self):
        runner = read("backend/migrations/apply_migrations.py")
        self.assertIn('("0044", "mama_verdict_timestamp"', runner)
        self.assertLess(runner.index("0041_task_blocked_at.sql"),
                        runner.index("0044_mama_verdict_timestamp.sql"))

    def test_cli_verdict_command_idempotent_refuse_overwrite(self):
        cli = read("shared/scripts/board_dispatch.py")
        self.assertIn("def cmd_verdict", cli)
        self.assertIn('"verdict"', cli)
        self.assertIn("r.verdict_at IS NULL", cli)
        self.assertIn("already-recorded (idempotent)", cli)
        self.assertIn("overwrite নয়", cli)
        self.assertIn("verdict_at ভবিষ্যতে", cli)

    def test_0048_pack_record_sla_guard(self):
        sql = read(
            "backend/migrations/0048_mama_verdict_record_sla_packsize.sql")
        for col in ("pack_size INT", "pack_class TEXT",
                    "verdict_recorded_at TIMESTAMPTZ"):
            self.assertIn("ADD COLUMN IF NOT EXISTS " + col, sql)
        self.assertIn("receipts_pack_class_check", sql)
        self.assertIn("'verdict_record'", sql)
        self.assertIn("run_automation_triggers_prev", sql)
        self.assertIn("interval '1 hour'", sql)
        self.assertIn("automation:verdict_record:", sql)
        # Invented backfill নয়।
        self.assertNotIn("UPDATE receipts SET verdict_at", sql)
        self.assertNotIn("DROP TABLE", sql)
        down = read("backend/migrations/"
                    "0048_mama_verdict_record_sla_packsize_down.sql")
        self.assertIn("DROP COLUMN IF EXISTS pack_size", down)
        runner = read("backend/migrations/apply_migrations.py")
        self.assertIn('("0048", "mama_verdict_record_sla_packsize"',
                      runner)
        cli = read("shared/scripts/board_dispatch.py")
        self.assertIn("--pack-size", cli)
        self.assertIn("--pack-class", cli)
        self.assertIn("Mama receipt-এ --pack-size", cli)
        self.assertIn("verdict_recorded_at=now()", cli)
        self.assertIn("RECORD_LAG_OVER_1H", cli)
        app = read("backend/api/app.py")
        self.assertIn("r.pack_size, r.pack_class", app)
        js = read("backend/api/dashboard.js")
        self.assertIn("Verdict latency by pack class", js)
        self.assertIn("Verdict record lag (1h rule)", js)
        flow = read("backend/api/flow_metrics.py")
        self.assertIn("verdict_by_pack_class", flow)
        self.assertIn("verdict_record_lag", flow)
        self.assertIn("unrecorded_moved_count", flow)

    def test_api_and_dashboard_wiring(self):
        app = read("backend/api/app.py")
        self.assertIn("r.verdict_at", app)
        self.assertIn("r.verdict_evidence", app)
        js = read("backend/api/dashboard.js")
        self.assertIn("Mama verdict latency median / p90", js)
        self.assertIn("unknown — no verdict timestamp recorded yet", js)
        self.assertIn("verdict pending/unknown", js)
        flow = read("backend/api/flow_metrics.py")
        self.assertIn("verdict_sla", flow)
        self.assertIn("no verdict timestamp recorded", flow)


if __name__ == "__main__":
    unittest.main()
