"""idle1026+idle1054: mentor_ready_count = Mentor Chain Ready equivalence।

সংজ্ঞা (headline_counts + team_work_stats, একই MENTOR_READY_FILTER_SQL):
status='পাওয়া' AND ছয়-mentor ready prefix AND gate স্পষ্ট none
(strip/lower) AND key token allowlist (dry+run joinedসহ) AND key-তে
Tier C/Mama hard-hold token নয় AND title-এ affirmative Tier C শব্দ নয়
(negation-এর ২ token-এর মধ্যে হলে বাদ) — অর্থাৎ mentor_chain_agent
ready_rows()/classify()==auto_permitted-এর হুবহু SQL রূপ।

Drift guard: এই test mentor_chain_agent-এর শব্দ তালিকা সরাসরি পড়ে
backend-এর তালিকা/SQL-এর সঙ্গে মেলায় — chain-এ তালিকা বদলালে test
FAIL, backend হালনাগাদ ছাড়া equivalence দাবি চলবে না।
Held/auto উদাহরণের আসল SQL আচরণ live DB read-only যাচাইয়ে প্রমাণিত
(report IDLE1054); এখানে classify() পক্ষের প্রত্যাশা বাঁধা থাকে।
"""
import importlib.util
import pathlib
import re
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend" / "api"))
import app  # noqa: E402

_spec = importlib.util.spec_from_file_location(
    "mentor_chain_agent",
    ROOT / "teams" / "project-delivery" / "mentor_chain_agent.py")
chain = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(chain)


def row(key, gate="none", title="", status="পাওয়া"):
    return {"key": key, "gate": gate, "title": title, "status": status}


# (row, auto_permitted?) — SQL পক্ষের একই উদাহরণ report-এ live যাচাই।
CASES = [
    (row("m01-ready-wick-checklist"), True),
    (row("m02-ready-volume-examples"), True),
    (row("m03-ready-dry-run-sync"), True),          # dry+run joined
    (row("m01-ready-dryrun-prep"), True),
    (row("m01-ready-delivery-read"), True),         # live substring নয়
    (row("m01-ready-prep", title="not a demo, no live trade"), True),
    (row("m01-ready-prep", title="without any account access"), True),
    (row("m01-ready-unknown-thing"), False),        # allowlist-বাইরে
    (row("m01-ready-backtest-prep"), False),        # Mama hard-hold
    (row("m01-ready-caption-prep"), False),         # Mama hard-hold
    (row("m01-ready-demo-prep"), False),            # Tier C key token
    (row("m01-ready-prep", title="Demo প্রস্তুতি"), False),   # title Tier C
    (row("m01-ready-prep", title="not really a demo"), False),  # negation ৩ দূরে
    (row("m01-ready-prep", gate="mama"), False),    # gate none নয়
    (row("m01-ready-prep", gate="alex_tier_c"), False),
    (row("m01-ready-prep", gate=""), False),        # gate অজানা
    (row("m01-ready-prep", gate=None), False),
    (row("dale-ready-volume-glossary"), True),      # সক্রিয় mentor
    (row("volman-ready-setup-prep"), False),  # archived 2026-12-07
    (row("davidd-ready-batch-checklist"), True),
    (row("daviddtech-ready-claims-audit"), True),   # alias
    (row("dale-ready-demo-prep"), False),           # Tier C তবু held
    (row("m04-ready-prep"), False),                 # mentor নয়
    (row("m01-ready-prep", status="planning"), False),
]


class MentorReadyEquivalenceTest(unittest.TestCase):
    def test_word_lists_match_chain_no_drift(self):
        self.assertEqual(set(app.MENTOR_READY_ALLOWLIST_TOKENS),
                         set(chain.ALLOWLIST_TYPES))
        self.assertEqual(set(app.MENTOR_READY_TIER_C_TOKENS),
                         set(chain.TIER_C_TOKENS))
        self.assertEqual(set(app.MENTOR_READY_MAMA_WORK_TOKENS),
                         set(chain.MAMA_WORK_TOKENS))
        self.assertEqual(set(app.MENTOR_READY_NEGATION_TOKENS),
                         set(chain._NEGATIONS))

    def test_sql_contains_every_token(self):
        sql = app.MENTOR_READY_FILTER_SQL
        for tok in (chain.ALLOWLIST_TYPES | chain.TIER_C_TOKENS
                    | chain.MAMA_WORK_TOKENS | chain._NEGATIONS):
            self.assertIn("'%s'" % tok, sql, tok)
        self.assertIn("ARRAY['dry', 'run']", sql)  # joined রূপ
        self.assertIn("^(m0[123]|dale|davidd(tech)?)-ready-", sql)

    def test_both_aggregates_use_same_filter(self):
        for key in ("headline_counts", "team_work_stats"):
            self.assertIn(
                "count(*) FILTER (WHERE " + app.MENTOR_READY_FILTER_SQL
                + ")::int AS mentor_ready_count",
                app.DASH_QUERIES[key], key)
        self.assertIn("a.mentor_ready_count",
                      app.DASH_QUERIES["team_work_stats"])

    def test_ready_count_unchanged(self):
        for key in ("headline_counts", "team_work_stats"):
            self.assertIn("AND is_ready)::int AS ready_count",
                          app.DASH_QUERIES[key])

    def test_classify_expectations_for_sql_cases(self):
        for r, auto in CASES:
            got = (r["status"] == "পাওয়া"
                   and bool(chain.READY_RE.match(r["key"]))
                   and chain.classify(r) == "auto_permitted")
            self.assertEqual(got, auto, r)


if __name__ == "__main__":
    unittest.main()
