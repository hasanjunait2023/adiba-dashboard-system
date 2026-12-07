"""Founder Next Moves backend (0074, Alex 2026-12-06 04:44).

Static contract test (DB আচরণ live rollback proof-এ): migration
table/RLS/door, API route owner-only, refill 15 invariant ও
Tier C gate বাঁধা একসঙ্গে থাকতে হবে।
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


class TestFounderNextMovesBackend(unittest.TestCase):
    def test_migration_table_rls_doors(self):
        sql = read("migrations/0074_founder_next_moves.sql")
        for token in (
            "founder_next_moves",
            "FORCE ROW LEVEL SECURITY",
            "tenant_select_own",
            "board_notify",
            "founder_next_moves_refill_internal",
            "upsert_founder_next_move",
            "dispatch_founder_next_move",
            "tick_founder_next_move",
            "complete_founder_next_move",
            "refill_founder_next_moves",
            "'pool','active','ticked','dispatched'",
            "'mentor','strategy','system','ai-capability','founder'",
            "'none','mama','alex_tier_c'",
            "source_basis",
            "board_task_key",
        ):
            self.assertIn(token, sql)
        # adiba_api শুধু SELECT + সরু দরজা EXECUTE, সরাসরি লেখা নয়।
        self.assertIn("GRANT SELECT", sql)
        self.assertNotIn("GRANT INSERT", sql)
        self.assertIn("REVOKE INSERT, UPDATE, DELETE", sql)
        down = read("migrations/0074_founder_next_moves_down.sql")
        self.assertIn("DROP TABLE", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0074"', runner)
        self.assertIn("0074_founder_next_moves.sql", runner)
        # 0075: upsert auto-refill নয় (score ক্রম রক্ষা)।
        fix = read(
            "migrations/0075_founder_next_moves_upsert_no_refill.sql")
        self.assertIn("upsert does not promote", fix)
        self.assertNotIn("founder_next_moves_refill_internal(v_tenant)",
                         fix)
        self.assertIn('"0075"', runner)

    def test_refill_invariant_and_gate_binding(self):
        sql = read("migrations/0074_founder_next_moves.sql")
        # 15 slot, pool score ক্রমে refill।
        self.assertIn("v_need := 15 - v_active", sql)
        self.assertIn("ORDER BY score DESC, created_at ASC", sql)
        self.assertIn("'pool_low', v_pool < 10", sql)
        # Gate field-ই board gate; Tier C অনুমোদন-অপেক্ষা +
        # decision card, dispatch মানেই অনুমোদন নয়।
        self.assertIn("c.gate, 'high'", sql)
        self.assertIn("'অনুমোদন-অপেক্ষা'", sql)
        self.assertIn("tierc-", sql)
        self.assertIn("Dispatch ", sql)
        self.assertIn("is not Tier C approval", sql)
        # Jamal handoff chain।
        self.assertIn("'Adiba', 'Jamal', 'handoff'", sql)

    def test_actor_gate_null_safe_0078(self):
        # 0078: app.actor NULL হলে actor_ok(true) দরজা
        # (upsert/tick/complete/refill) owner_only raise করতেই
        # হবে — 0074-এর NOT (true AND NULL)=NULL ফাঁক বন্ধ।
        fix = read(
            "migrations/0078_founder_next_moves_actor_null_gate.sql")
        self.assertIn("CREATE OR REPLACE FUNCTION "
                      "founder_next_moves_actor_ok", fix)
        self.assertIn("v_actor IS NULL", fix)
        self.assertIn("coalesce(p_allow_adiba, false)", fix)
        self.assertIn("RAISE EXCEPTION 'owner_only'", fix)
        # Buggy pattern fix file-এ ফিরবে না (comment-এ উল্লেখ
        # থাকতে পারে, executable শর্তে নয়)।
        self.assertNotIn("IS DISTINCT FROM 'Alex'\n"
                         "       AND NOT (p_allow_adiba", fix)
        # বৈধ পথ অপরিবর্তিত: Alex সব, Adiba actor_ok(true)-তে।
        self.assertIn("v_actor <> 'Alex'", fix)
        self.assertIn("v_actor = 'Adiba'", fix)
        self.assertIn("owner_view_read_only", fix)
        self.assertIn("tenant_required", fix)
        # Helper সরাসরি EXECUTE কারো নয়।
        self.assertIn("REVOKE ALL ON FUNCTION "
                      "founder_next_moves_actor_ok(BOOLEAN)", fix)
        down = read(
            "migrations/"
            "0078_founder_next_moves_actor_null_gate_down.sql")
        self.assertIn("ops মাত্র", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0078"', runner)
        self.assertIn(
            "0078_founder_next_moves_actor_null_gate.sql", runner)
        # Runner ক্রম: 0078, 0077-এর পরে।
        self.assertLess(runner.index('"0077"'),
                        runner.index('"0078"'))

    def test_api_routes_owner_only(self):
        app = read("api/app.py")
        for token in (
            '"/api/v1/next-moves"',
            '"/api/next-moves"',
            '"/api/v1/next-moves/dispatch"',
            '"/api/v1/next-moves/tick"',
            '"/api/v1/next-moves/complete"',
            '"/api/v1/next-moves/refill"',
            '"/api/v1/next-moves/cards"',
            "def fetch_next_moves",
            "def submit_next_move_dispatch",
            "dispatch_founder_next_move(%s)",
            "tick_founder_next_move(%s, %s)",
            "complete_founder_next_move(%s)",
            "refill_founder_next_moves()",
            "upsert_founder_next_move(%s::jsonb)",
        ):
            self.assertIn(token, app)


    def test_mentor_scope_0082(self):
        sql = read(
            "migrations/0082_founder_next_moves_mentor_scope.sql")
        for token in (
            "scope IN ('founder','mentor')",
            "validation_status = 'verified_ready'",
            "mentor_project IN (",
            "founder_next_moves_refill_scope_internal",
            "dispatch_many_founder_next_moves",
            "invalid_scope_mix",
            "THEN 'mentor-01-main'",
            "THEN 'mentor-02-main'",
            "THEN 'mentor-03-main'",
            "WHEN c.scope = 'mentor' THEN 'strategy-main'",
            "interval '1 hour'",
            "is not Tier C approval",
            "dispatch_many_founder_next_moves(TEXT[]) TO adiba_api",
        ):
            self.assertIn(token, sql)
        down = read(
            "migrations/"
            "0082_founder_next_moves_mentor_scope_down.sql")
        self.assertIn("DROP FUNCTION IF EXISTS "
                      "dispatch_many_founder_next_moves", down)
        self.assertIn("DROP COLUMN IF EXISTS scope", down)
        runner = read("migrations/apply_migrations.py")
        self.assertIn('"0082"', runner)
        self.assertLess(runner.index('"0081"'),
                        runner.index('"0082"'))


if __name__ == "__main__":
    unittest.main()
