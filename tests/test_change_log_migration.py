"""0110 change_log outbox — static SQL structure regression।

আসল DB আচরণ (trigger capture, RLS দেয়াল, pg_notify, replay)
staging/live apply-এর সময় যাচাই হবে; এই test migration ফাইলের
কাঠামো আটকে রাখে যাতে ভবিষ্যৎ edit-এ নীরবে ভেঙে না যায়:
seq bigserial PK, (tenant_id, seq) index, ENABLE+FORCE RLS +
SELECT/INSERT policy (খোলা true নয়), append-only (UPDATE/DELETE
policy/grant নেই), SECURITY DEFINER capture + pg_notify('chg', seq),
tasks-এ trigger, audit chain অস্পৃষ্ট, down pair সম্পূর্ণ।
Plan: docs/PERFORMANCE-REARCHITECTURE-PLAN.md Phase 2.1।
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _norm(sql):
    """Whitespace গুটিয়ে এক লাইনে — assertion format-নির্ভর নয়।"""
    return re.sub(r"\s+", " ", sql)


class TestChangeLogMigration0110(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = (ROOT / "migrations"
                   / "0110_change_log_outbox.sql").read_text(
                       encoding="utf-8")
        cls.down = (ROOT / "migrations"
                    / "0110_change_log_outbox_down.sql").read_text(
                        encoding="utf-8")
        cls.flat = _norm(cls.sql)
        cls.down_flat = _norm(cls.down)

    def test_table_shape(self):
        self.assertIn("CREATE TABLE IF NOT EXISTS public.change_log",
                      self.flat)
        self.assertIn("seq BIGSERIAL PRIMARY KEY", self.flat)
        self.assertIn(
            "tenant_id TEXT NOT NULL REFERENCES tenants(slug)",
            self.flat)
        self.assertIn("entity TEXT NOT NULL", self.flat)
        self.assertIn("op TEXT NOT NULL", self.flat)
        self.assertIn(
            "CHECK (op IN ('INSERT', 'UPDATE', 'DELETE'))",
            self.flat)
        self.assertIn("entity_key TEXT NOT NULL", self.flat)
        self.assertIn("row_json JSONB NOT NULL", self.flat)
        self.assertIn("jsonb_typeof(row_json) = 'object'", self.flat)
        self.assertIn(
            "created_at TIMESTAMPTZ NOT NULL DEFAULT now()",
            self.flat)

    def test_tenant_leading_index(self):
        self.assertIn(
            "CREATE INDEX IF NOT EXISTS idx_change_log_tenant_seq "
            "ON public.change_log (tenant_id, seq)", self.flat)

    def test_rls_enable_force_and_policies(self):
        self.assertIn(
            "ALTER TABLE public.change_log "
            "ENABLE ROW LEVEL SECURITY", self.flat)
        self.assertIn(
            "ALTER TABLE public.change_log "
            "FORCE ROW LEVEL SECURITY", self.flat)
        self.assertIn(
            "CREATE POLICY tenant_select_own ON public.change_log "
            "FOR SELECT USING", self.flat)
        self.assertIn(
            "CREATE POLICY tenant_insert ON public.change_log "
            "FOR INSERT WITH CHECK", self.flat)
        # বিদ্যমান helper pattern (template/0013), InitPlan আকারে
        for helper in ("(SELECT app_is_ops())",
                       "(SELECT app_owner_view())",
                       "(SELECT app_current_tenant())",
                       "app_tenant_member"):
            self.assertIn(helper, self.flat)
        # খোলা policy কখনো নয়
        self.assertNotIn("USING (true)", self.flat)
        self.assertNotIn("WITH CHECK (true)", self.flat)
        self.assertNotIn("USING ( true )", self.flat)

    def test_append_only_no_update_delete_path(self):
        # UPDATE/DELETE policy নেই (append-only, কারণ migration-এ)
        self.assertNotIn("FOR UPDATE", self.flat)
        self.assertNotIn("FOR DELETE", self.flat)
        self.assertIn("trg_change_log_append_only", self.flat)
        self.assertIn("BEFORE UPDATE OR DELETE ON public.change_log",
                      self.flat)
        self.assertIn("change_log_append_only:", self.flat)

    def test_grants_least_privilege(self):
        self.assertIn(
            "REVOKE ALL ON public.change_log FROM PUBLIC", self.flat)
        self.assertIn(
            "GRANT SELECT ON public.change_log TO adiba_api",
            self.flat)
        self.assertIn(
            "REVOKE INSERT, UPDATE, DELETE ON public.change_log "
            "FROM adiba_api", self.flat)
        # adiba_api সরাসরি লিখতে পারবে না — লেখা শুধু trigger দিয়ে
        self.assertNotIn("GRANT INSERT", self.flat)
        self.assertNotIn("GRANT UPDATE", self.flat)
        self.assertNotIn("GRANT DELETE", self.flat)
        self.assertNotIn("GRANT ALL", self.flat)

    def test_capture_function(self):
        self.assertIn(
            "CREATE OR REPLACE FUNCTION public.change_log_capture()",
            self.flat)
        self.assertIn("RETURNS TRIGGER", self.flat)
        self.assertIn("SECURITY DEFINER SET search_path = public",
                      self.flat)
        # DELETE-এ OLD, বাকিতে NEW — পুরো row_json
        self.assertIn("IF TG_OP = 'DELETE' THEN", self.flat)
        self.assertIn("v_row := to_jsonb(OLD)", self.flat)
        self.assertIn("v_row := to_jsonb(NEW)", self.flat)
        # tenant/entity/op/key সব আসল row/TG থেকে, caller input নয়
        self.assertIn("INSERT INTO public.change_log", self.flat)
        self.assertIn("v_row ->> 'tenant_id'", self.flat)
        self.assertIn("TG_TABLE_NAME", self.flat)
        self.assertIn("v_row ->> 'task_key'", self.flat)
        self.assertIn("RETURNING seq INTO v_seq", self.flat)
        # notify payload শুধু seq (plan §5.2: pg_notify('chg', seq))
        self.assertIn("pg_notify('chg', v_seq::text)", self.flat)
        self.assertIn(
            "REVOKE ALL ON FUNCTION public.change_log_capture() "
            "FROM PUBLIC", self.flat)

    def test_trigger_attached_to_tasks(self):
        self.assertIn(
            "DROP TRIGGER IF EXISTS trg_change_log_capture "
            "ON public.tasks", self.flat)
        self.assertIn(
            "CREATE TRIGGER trg_change_log_capture "
            "AFTER INSERT OR UPDATE OR DELETE ON public.tasks "
            "FOR EACH ROW EXECUTE FUNCTION "
            "public.change_log_capture()", self.flat)
        # বিদ্যমান board_notify পথ ছোঁয়া হয়নি (parity পর্যন্ত থাকবে)
        self.assertNotIn("DROP TRIGGER IF EXISTS trg_board_notify",
                         self.flat)
        self.assertNotIn("pg_notify('board_events'", self.flat)

    def test_precondition_and_verify_fail_closed(self):
        self.assertIn("0110 পূর্বশর্ত ব্যর্থ", self.flat)
        self.assertIn("to_regclass('public.tasks')", self.flat)
        self.assertIn("column_name = 'tenant_id'", self.flat)
        self.assertIn("column_name = 'task_key'", self.flat)
        self.assertIn("relrowsecurity", self.flat)
        self.assertIn("relforcerowsecurity", self.flat)
        self.assertIn("idx_change_log_tenant_seq", self.flat)
        self.assertIn("tgname = 'trg_change_log_capture'", self.flat)

    def test_audit_chain_untouched_and_txn_wrapped(self):
        self.assertNotIn("audit_log", self.sql)
        self.assertNotIn("audit_log", self.down)
        for text in (self.sql, self.down):
            self.assertIn("BEGIN;", text)
            self.assertIn("COMMIT;", text)

    def test_down_pair_complete(self):
        self.assertIn(
            "DROP TRIGGER IF EXISTS trg_change_log_capture "
            "ON public.tasks", self.down_flat)
        self.assertIn(
            "DROP FUNCTION IF EXISTS public.change_log_capture()",
            self.down_flat)
        self.assertIn(
            "DROP FUNCTION IF EXISTS "
            "public.change_log_append_only()", self.down_flat)
        self.assertIn("DROP TABLE IF EXISTS public.change_log",
                      self.down_flat)
        self.assertIn(
            "DELETE FROM schema_migrations WHERE version = '0110'",
            self.down_flat)
        # RLS disable করে table রেখে দেওয়া নিষেধ (template নিয়ম);
        # comment-এ উল্লেখ থাকতে পারে, statement নয়
        self.assertNotIn("DISABLE ROW LEVEL SECURITY",
                         self.down_flat.upper().replace(
                             "RLS DISABLE", ""))
        self.assertNotIn("NO FORCE ROW LEVEL SECURITY",
                         self.down_flat)


if __name__ == "__main__":
    unittest.main()
