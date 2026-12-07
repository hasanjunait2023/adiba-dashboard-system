#!/usr/bin/env python3
"""Mama breakdown aggregate + team_work_stats open_count (2026-12-06)।

Indexing Audit B বাকি ২+৩: Mama column badge/receipt/awaiting/
total capped 500 payload থেকে গোনা হতো; Org running/open/done-ও
তাই। Backend-এ cap-proof aggregate: DASH_QUERIES mama_breakdown
(tenant প্রতি এক row, gate mama+mama_then_alex এক সংজ্ঞা) আর
team_work_stats-এ open_count (OPEN_STATUSES হুবহু)। আসল DB
আচরণ live verification-এ; এখানে contract + SQL সংজ্ঞা static
যাচাই, test_team_work_stats pattern অনুযায়ী।
"""
import importlib.util
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend" / "api"))


def load_app():
    spec = importlib.util.spec_from_file_location(
        "dashboard_app_mama_breakdown", ROOT / "backend/api/app.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


app = load_app()
SQL = app.DASH_QUERIES.get("mama_breakdown", "")
TEAM_SQL = app.DASH_QUERIES.get("team_work_stats", "")


class MamaBreakdownQueryTest(unittest.TestCase):
    def test_in_dash_queries_only(self):
        self.assertIn("mama_breakdown", app.DASH_QUERIES)
        self.assertNotIn("mama_breakdown", app.BOARD_QUERIES)

    def test_one_gate_definition(self):
        # mama_open_count-এর একই সংজ্ঞা: mama + mama_then_alex।
        self.assertIn("gate IN ('mama', 'mama_then_alex')", SQL)
        self.assertIn("GROUP BY t.tenant_id", SQL)

    def test_column_definitions_match_frontend_columns(self):
        # pageMama column: waiting=পাওয়া/planning/অনুমোদন-অপেক্ষা/
        # blocked/parked, working=চলছে, delivered=verification,
        # done=সম্পন্ন — যোগফল total (status তালিকা সম্পূর্ণ)।
        self.assertIn(
            "status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', "
            "'blocked', 'parked')", SQL)
        self.assertIn("AS waiting_count", SQL)
        self.assertIn("status = 'চলছে'", SQL)
        self.assertIn("AS working_count", SQL)
        self.assertIn("status = 'verification'", SQL)
        self.assertIn("AS delivered_count", SQL)
        self.assertIn("status = 'সম্পন্ন'", SQL)
        self.assertIn("AS done_count", SQL)
        self.assertIn("count(*)::int AS total_count", SQL)

    def test_awaiting_and_open_definitions(self):
        self.assertIn("status = 'অনুমোদন-অপেক্ষা'", SQL)
        self.assertIn("AS awaiting_count", SQL)
        # open = OPEN_STATUSES (parked বাদ) = mama_open_count সংজ্ঞা।
        self.assertIn(
            "status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', "
            "'চলছে', 'verification', 'blocked')", SQL)
        self.assertIn("AS open_count", SQL)

    def test_with_receipt_is_task_count_tenant_bound(self):
        # With receipt = receipt আছে এমন task সংখ্যা (receipt row
        # সংখ্যা নয়); receipts join tenant-বাঁধা।
        self.assertIn("EXISTS (SELECT 1 FROM receipts r", SQL)
        self.assertIn("r.tenant_id = t.tenant_id", SQL)
        self.assertIn("r.task_id = t.id", SQL)
        self.assertIn("AS with_receipt_count", SQL)


class TeamWorkStatsOpenCountTest(unittest.TestCase):
    def test_open_count_column(self):
        # Org overlay open = OPEN_STATUSES হুবহু (done/parked বাদ)।
        self.assertIn(
            "count(*) FILTER (WHERE status IN "
            "('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা', 'চলছে', "
            "'verification', 'blocked'))::int AS open_count",
            TEAM_SQL)
        final = TEAM_SQL[TEAM_SQL.rindex("SELECT a.tenant_id"):]
        self.assertIn("a.open_count", final)


if __name__ == "__main__":
    unittest.main()
