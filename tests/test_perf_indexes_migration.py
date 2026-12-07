"""0111 Perf Phase 2 index/rollup — static structure regression।

আসল DB আচরণ live apply-এর সময় যাচাই হবে (migration-এর নিজের
fail-closed DO verify সহ); এখানে শুধু কাঠামো: tenant-leading
composite index, open-task partial, task_counts_daily + RLS wrap,
last_status_at column-only (trigger নয়), CONCURRENTLY নয়,
audit_log অক্ষত, down শুধু নতুন জিনিস সরায়।
"""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
UP = ROOT / "migrations" / "0111_perf_indexes_rollup.sql"
DOWN = ROOT / "migrations" / "0111_perf_indexes_rollup_down.sql"


def statements(sql: str) -> str:
    """Comment বাদ দিয়ে শুধু statement অংশ (comment-এ লিখে ফাঁকি নয়)।"""
    lines = [ln for ln in sql.splitlines()
             if not ln.lstrip().startswith("--")]
    return "\n".join(lines)


class TestPerfIndexesMigration0111(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = UP.read_text(encoding="utf-8")
        cls.down = DOWN.read_text(encoding="utf-8")
        cls.stmt = statements(cls.sql)
        cls.flat = re.sub(r"\s+", " ", cls.stmt)

    def test_transaction_wrapped_no_concurrently(self):
        # apply_migrations.py psql -f চালায়; house pattern BEGIN/COMMIT,
        # তার ভেতরে CONCURRENTLY চলেই না — সিদ্ধান্ত comment-এ লেখা।
        self.assertIn("\nBEGIN;\n", self.sql)
        self.assertTrue(self.sql.rstrip().endswith("COMMIT;"))
        self.assertNotIn("CONCURRENTLY", self.stmt.upper())
        self.assertIn("CREATE INDEX CONCURRENTLY নয়", self.sql)

    def test_tenant_leading_indexes(self):
        expected = [
            "CREATE INDEX IF NOT EXISTS idx_tasks_tenant_updated_id "
            "ON public.tasks (tenant_id, updated_at DESC, id DESC)",
            # 0012-তে বিদ্যমান — IF NOT EXISTS দিয়ে নিরাপদ পুনঃনিশ্চিত
            "CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status_updated "
            "ON public.tasks (tenant_id, status, updated_at DESC)",
            "CREATE INDEX IF NOT EXISTS idx_chain_events_tenant_occurred "
            "ON public.chain_events (tenant_id, occurred_at DESC, id DESC)",
            "CREATE INDEX IF NOT EXISTS "
            "idx_task_status_events_tenant_occurred "
            "ON public.task_status_events "
            "(tenant_id, occurred_at DESC, id DESC)",
            "CREATE INDEX IF NOT EXISTS idx_tasks_tenant_last_status "
            "ON public.tasks "
            "(tenant_id, last_status_at DESC NULLS LAST, id DESC)",
        ]
        for frag in expected:
            self.assertIn(frag, self.flat)
        # প্রতিটা CREATE INDEX-ই IF NOT EXISTS (idempotent)
        creates = re.findall(r"CREATE (?:UNIQUE )?INDEX\b[^;]*", self.flat)
        self.assertGreaterEqual(len(creates), 6)
        for c in creates:
            self.assertIn("IF NOT EXISTS", c)

    def test_open_tasks_partial_index(self):
        self.assertIn(
            "CREATE INDEX IF NOT EXISTS idx_tasks_tenant_open_updated "
            "ON public.tasks (tenant_id, updated_at DESC, id DESC) "
            "WHERE status <> 'সম্পন্ন'",
            self.flat)

    def test_last_status_at_column_only_no_trigger(self):
        self.assertIn(
            "ALTER TABLE public.tasks "
            "ADD COLUMN IF NOT EXISTS last_status_at TIMESTAMPTZ",
            self.flat)
        # Worker A-র trigger-এর সঙ্গে conflict নয়; backfill UPDATE-ও নয়
        self.assertNotIn("CREATE TRIGGER", self.stmt.upper())
        self.assertNotIn("UPDATE public.tasks", self.flat)
        self.assertIn("NULL = UNKNOWN", self.sql)

    def test_rollup_table_and_reconciliation(self):
        self.assertIn(
            "CREATE TABLE IF NOT EXISTS public.task_counts_daily",
            self.flat)
        self.assertIn("PRIMARY KEY (tenant_id, day, status)", self.flat)
        self.assertIn("REFERENCES public.tenants(slug)", self.flat)
        self.assertIn("CHECK (task_count >= 0)", self.flat)
        # reconciliation পদ্ধতি comment-এ: DELETE+INSERT, drift যাচাই
        self.assertIn("Reconciliation", self.sql)
        self.assertIn("DELETE FROM task_counts_daily", self.sql)
        self.assertIn("sum(task_count)", self.sql)
        # খালি rollup মানেই 0 নয় — fallback নির্দেশ থাকতে হবে
        self.assertIn("fallback", self.sql)

    def test_rollup_rls_wrapped(self):
        self.assertIn(
            "ALTER TABLE public.task_counts_daily "
            "ENABLE ROW LEVEL SECURITY", self.flat)
        self.assertIn(
            "ALTER TABLE public.task_counts_daily "
            "FORCE ROW LEVEL SECURITY", self.flat)
        for policy in ("tenant_select_own", "tenant_insert",
                       "tenant_update", "tenant_delete"):
            self.assertIn(
                f"CREATE POLICY {policy} ON public.task_counts_daily",
                self.flat)
        # §6.2 wrap: helper (SELECT …) InitPlan আকারে
        self.assertIn("(SELECT app_current_tenant())", self.flat)
        self.assertIn("(SELECT app_is_ops())", self.flat)
        self.assertNotIn("USING (true)", self.flat)
        self.assertIn(
            "REVOKE ALL ON public.task_counts_daily FROM PUBLIC",
            self.flat)
        self.assertIn("TO adiba_api", self.flat)

    def test_audit_log_untouched_and_verify_block(self):
        # statement-এ audit_log নেই (comment-এ উল্লেখ থাকতে পারে)
        self.assertNotIn("audit_log", self.stmt)
        self.assertIn("RAISE EXCEPTION '0111:", self.sql)
        self.assertIn("pg_indexes", self.stmt)

    def test_down_removes_only_new_objects(self):
        flat_down = re.sub(r"\s+", " ", statements(self.down))
        self.assertIn("DROP TABLE IF EXISTS public.task_counts_daily",
                      flat_down)
        self.assertIn(
            "ALTER TABLE public.tasks "
            "DROP COLUMN IF EXISTS last_status_at", flat_down)
        for idx in ("idx_tasks_tenant_updated_id",
                    "idx_tasks_tenant_open_updated",
                    "idx_tasks_tenant_last_status",
                    "idx_chain_events_tenant_occurred",
                    "idx_task_status_events_tenant_occurred"):
            self.assertIn(f"DROP INDEX IF EXISTS public.{idx}", flat_down)
        # 0012-র বিদ্যমান index down-এ drop নয়
        self.assertNotIn("DROP INDEX IF EXISTS "
                         "public.idx_tasks_tenant_status_updated",
                         flat_down)
        self.assertTrue(self.down.rstrip().endswith("COMMIT;"))


if __name__ == "__main__":
    unittest.main()
