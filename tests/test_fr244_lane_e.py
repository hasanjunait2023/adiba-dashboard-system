#!/usr/bin/env python3
"""FR244 Lane E static test: V6 search + cost ledger honesty gate।

চালানো: python3 -m unittest backend.tests.test_fr244_lane_e -v
Live প্রমাণ report-এ (golden regression + DB rollback test);
এখানে migration/contract-এর গঠন যাচাই।
"""
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIG = (ROOT / "migrations"
       / "0087_fr244_v6_search_cost_ledger.sql").read_text()
DOWN = (ROOT / "migrations"
        / "0087_fr244_v6_search_cost_ledger_down.sql").read_text()
BASE = (ROOT / "migrations"
        / "0017_advanced_backend.sql").read_text()
VOICE = (ROOT / "api" / "voice_calls.py").read_text()
RUNNER = (ROOT / "migrations" / "apply_migrations.py").read_text()


def search_fn(text):
    m = re.search(
        r"CREATE OR REPLACE FUNCTION search_evidence.*?"
        r"SET search_path = public;", text, re.S)
    return m.group(0) if m else ""


class TestV6Search(unittest.TestCase):
    def test_source_prior_chain_event_03(self):
        self.assertIn("WHEN 'chain_event' THEN 0.3", MIG)
        self.assertIn("WHEN 'receipt' THEN 0.5", MIG)
        self.assertIn("WHEN 'subtask' THEN 0.8", MIG)

    def test_weights_and_norm32(self):
        self.assertIn("'{0.05,0.2,0.5,1.0}'", MIG)
        self.assertIn("b.q, 32)", MIG)

    def test_conditional_or_fallback_count_once_capped(self):
        self.assertIn("v_and_count < 5", MIG)
        self.assertIn("LIMIT 5) s", MIG)
        self.assertIn("0.5::real AS factor", MIG)
        # pilot-এর per-row count subquery production-এ নেই
        self.assertNotIn("d2.search_vector", MIG)

    def test_security_invoker_unchanged_signature(self):
        fn = search_fn(MIG)
        self.assertIn("SECURITY INVOKER", fn)
        self.assertIn("p_query TEXT, p_limit INTEGER", fn)

    def test_rollback_one_statement_exact_baseline(self):
        self.assertEqual(search_fn(DOWN), search_fn(BASE))
        self.assertNotIn("chain_event' THEN 0.3", search_fn(DOWN))

    def test_runner_registered(self):
        self.assertIn('"0087", "fr244_v6_search_cost_ledger"', RUNNER)
        self.assertIn(
            '"0088", "cost_ledger_append_only_statement"', RUNNER)

    def test_append_only_statement_level_fix(self):
        mig88 = (ROOT / "migrations"
                 / "0088_cost_ledger_append_only_statement.sql"
                 ).read_text()
        self.assertIn("FOR EACH STATEMENT", mig88)


class TestCostLedger(unittest.TestCase):
    def test_unknown_never_zero(self):
        self.assertIn(
            "CHECK (usage_status <> 'unknown' OR cost_usd IS NULL)",
            MIG)
        self.assertIn(
            "CHECK (source <> 'unknown' OR cost_usd IS NULL)", MIG)
        self.assertIn("usage_status = 'zero_verified'", MIG)

    def test_append_only_and_rls(self):
        self.assertIn("FORCE ROW LEVEL SECURITY", MIG)
        self.assertIn("cost_ledger_append_only", MIG)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE", MIG)

    def test_idempotency_and_correction(self):
        self.assertIn("UNIQUE (tenant_id, idempotency_key)", MIG)
        self.assertIn("ON CONFLICT (tenant_id, idempotency_key)",
                      MIG)
        self.assertIn("corrects_event_id IS NOT NULL", MIG)

    def test_estimate_separate_from_measured(self):
        self.assertIn("estimate_cost_usd", MIG)
        self.assertIn("measured_cost_usd", MIG)
        self.assertIn("unknown_events", MIG)

    def test_actor_null_safe_gate(self):
        self.assertIn("actor_required", MIG)
        self.assertIn("owner_view_read_only", MIG)


class TestElevenLabsIngestion(unittest.TestCase):
    def test_signed_url_records_unknown_not_zero(self):
        self.assertIn("_record_elevenlabs_cost_unknown", VOICE)
        self.assertIn('"usage_status": "unknown"', VOICE)
        self.assertIn('"source": "unknown"', VOICE)
        self.assertNotIn('"cost_usd": 0', VOICE)

    def test_ledger_failure_does_not_break_call_but_logged(self):
        self.assertIn("cost_ledger_record_failed", VOICE)
        self.assertIn("cost_ledger=", VOICE)


if __name__ == "__main__":
    unittest.main()
