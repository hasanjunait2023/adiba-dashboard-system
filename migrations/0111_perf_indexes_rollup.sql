-- 0111 Perf Phase 2 §6.1/6.2/6.4 — tenant-leading index + rollup
-- (Backend Worker C, Jamal handover, Alex 2026-12-07 15:37 +06:
-- parallel, Mama gate নেই, checker শুধু; Demo LOCKED, secret নয়)।
--
-- যাচাইকৃত বিদ্যমান অবস্থা (grep, এই slice-এর আগে):
--   * tasks/chain_events/task_status_events: 0003-তে তৈরি;
--     tenant_id TEXT NOT NULL DEFAULT 'adiba' FK tenants(slug) 0012-তে।
--   * 0012 §6-তে আগেই আছে: idx_tasks_tenant_status_updated
--     (tenant_id, status, updated_at DESC), idx_tasks_tenant_updated
--     (tenant_id, updated_at DESC), idx_tasks_tenant_list_status,
--     idx_chain_events_tenant_task_time
--     (tenant_id, task_id, occurred_at DESC)।
--   * নেই: tasks keyset tiebreak (…, id), chain_events tenant-wide
--     recent feed, task_status_events tenant-leading index, open-task
--     partial index, task_counts_daily, tasks.last_status_at।
--
-- CREATE INDEX CONCURRENTLY নয় — কারণ: apply_migrations.py
-- `psql -v ON_ERROR_STOP=1 -f <file>` চালায় (কোনো
-- --single-transaction নেই); house pattern অনুযায়ী প্রতিটা migration
-- নিজে BEGIN;…COMMIT; করে, আর CONCURRENTLY transaction block-এর
-- ভেতরে চলেই না। BEGIN বাদ দিলে migration non-atomic হতো — মাঝপথে
-- fail হলে অর্ধেক প্রয়োগ + checksum record নেই, আর ব্যর্থ
-- CONCURRENTLY invalid index রেখে গেলে IF NOT EXISTS সেটা skip করে
-- invalid index-ই রেখে দিত। Board table ছোট; সাধারণ
-- CREATE INDEX IF NOT EXISTS-এর সংক্ষিপ্ত lock-ই নিরাপদ পথ।
-- Table বড় হলে ভবিষ্যতে আলাদা ops runbook-এ CONCURRENTLY।
--
-- সীমা: audit_log-এ হাত নয়। Trigger নয় এই slice-এ (Worker A-র
-- trigger-এর সঙ্গে conflict এড়াতে শুধু column + index)।
-- Idempotent: সব IF NOT EXISTS / DROP POLICY IF EXISTS।
-- Down: 0111_perf_indexes_rollup_down.sql (ops মাত্র)।
BEGIN;

-- =====================================================================
-- ১) tasks.last_status_at — denormalized (শুধু column + index)
-- =====================================================================
-- NULL = UNKNOWN (backfill/trigger এখনো বসেনি), বানানো মান নয়।
-- এই slice-এ backfill UPDATE নয়: tasks UPDATE-এ
-- tasks_set_updated_at + board_notify trigger জ্বলবে, updated_at
-- নষ্ট হবে। Backfill Worker A/ops-এর কাজ (trigger disable pattern,
-- 0041/0050-এর মতো) — trigger-ও Worker A-র, এখানে নয়।
ALTER TABLE public.tasks
    ADD COLUMN IF NOT EXISTS last_status_at TIMESTAMPTZ;

COMMENT ON COLUMN public.tasks.last_status_at IS
    'Denormalized last status-change time (0111). NULL=UNKNOWN until '
    'Worker A trigger/backfill lands; readers must fall back to '
    'task_status_events when NULL.';

-- =====================================================================
-- ২) Tenant-leading composite index (§6.1)
-- =====================================================================
-- Keyset pagination (updated_at, id) cursor — বিদ্যমান
-- idx_tasks_tenant_updated-এ id tiebreak নেই, একই updated_at-এ
-- page সীমানা অনিশ্চিত ছিল। পুরনোটা এখনই drop নয়: pg_stat দিয়ে
-- ব্যবহার প্রমাণের পর আলাদা সিদ্ধান্তে।
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_updated_id
    ON public.tasks (tenant_id, updated_at DESC, id DESC);

-- 0012-তেই আছে; IF NOT EXISTS দিয়ে পুনঃনিশ্চিত (থাকলে no-op)।
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status_updated
    ON public.tasks (tenant_id, status, updated_at DESC);

-- Open task partial — সম্পন্ন বাদে সব status (parked/blocked-ও open:
-- board-এ দেখাতে হয়)। Status set ভবিষ্যতে বাড়লেও <> 'সম্পন্ন'
-- নতুন status-কে open হিসেবেই ধরবে (fail-visible)।
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_open_updated
    ON public.tasks (tenant_id, updated_at DESC, id DESC)
    WHERE status <> 'সম্পন্ন';

CREATE INDEX IF NOT EXISTS idx_tasks_tenant_last_status
    ON public.tasks (tenant_id, last_status_at DESC NULLS LAST, id DESC);

-- Tenant-wide recent chain feed — বিদ্যমান
-- idx_chain_events_tenant_task_time task_id-বাঁধা, tenant feed-এ
-- কাজে লাগে না।
CREATE INDEX IF NOT EXISTS idx_chain_events_tenant_occurred
    ON public.chain_events (tenant_id, occurred_at DESC, id DESC);

-- task_status_events-এ এতদিন শুধু (task_id, occurred_at) ছিল
-- (0003); tenant-leading নেই — rollup reconciliation ও tenant
-- recent-status query-র জন্য।
CREATE INDEX IF NOT EXISTS idx_task_status_events_tenant_occurred
    ON public.task_status_events (tenant_id, occurred_at DESC, id DESC);

-- =====================================================================
-- ৩) task_counts_daily rollup (§6.4) + RLS wrap (§6.2)
-- =====================================================================
-- অর্থ: (tenant_id, day, status) প্রতি row = ওই দিনে শেষ compute-এর
-- মুহূর্তে ওই tenant-এর ওই status-এ থাকা task সংখ্যা (snapshot)।
-- status-এ CHECK enum নয় — status set বাড়লে rollup-ও ধরবে।
-- Writer job এই slice-এ নয়: writer না বসা পর্যন্ত table খালি,
-- reader-কে row না থাকলে/computed_at stale হলে live count-এ
-- fallback করতে হবে (খালি rollup = 0 ধরা যাবে না)।
--
-- Reconciliation (writer/ops, প্রতি tenant+day এক transaction-এ;
-- শুধু INSERT-এ হবে না — status থেকে সরে যাওয়া row মুছতে হবে,
-- নইলে পুরনো status-এ ভূত count থেকে যাবে):
--   BEGIN;
--   DELETE FROM task_counts_daily
--    WHERE tenant_id = $1 AND day = $2;
--   INSERT INTO task_counts_daily (tenant_id, day, status, task_count)
--   SELECT tenant_id, $2, status, count(*)
--     FROM tasks WHERE tenant_id = $1
--    GROUP BY tenant_id, status;
--   COMMIT;
-- যাচাই: rollup-এর sum(task_count) == (SELECT count(*) FROM tasks
-- WHERE tenant_id = $1) — অমিল মানেই drift, উপরের reconciliation
-- আবার চালাতে হবে। অতীত দিনের row snapshot হিসেবে অপরিবর্তিত;
-- reconciliation শুধু চলতি দিনে অর্থবহ।
CREATE TABLE IF NOT EXISTS public.task_counts_daily (
    tenant_id   TEXT NOT NULL REFERENCES public.tenants(slug)
                ON DELETE CASCADE,
    day         DATE NOT NULL,
    status      TEXT NOT NULL,
    task_count  BIGINT NOT NULL DEFAULT 0 CHECK (task_count >= 0),
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, day, status)
);

-- RLS ENABLE + FORCE + policy (template_table_rls pattern, G7)।
-- Helper call (SELECT …)-এ wrap করা (§6.2): planner InitPlan হিসেবে
-- একবার evaluate করে, প্রতি row-তে নয়।
ALTER TABLE public.task_counts_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_counts_daily FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_select_own ON public.task_counts_daily;
CREATE POLICY tenant_select_own ON public.task_counts_daily
    FOR SELECT USING (
    (SELECT app_is_ops())
    OR ((SELECT app_owner_view())
        AND ((SELECT app_current_tenant()) IN ('all', '')
             OR tenant_id = (SELECT app_current_tenant())))
    OR (tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_insert ON public.task_counts_daily;
CREATE POLICY tenant_insert ON public.task_counts_daily
    FOR INSERT WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_update ON public.task_counts_daily;
CREATE POLICY tenant_update ON public.task_counts_daily
    FOR UPDATE
USING (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
)
WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_delete ON public.task_counts_daily;
CREATE POLICY tenant_delete ON public.task_counts_daily
    FOR DELETE USING (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

-- PUBLIC-এর অধিকার নয়। adiba_api-কে লেখাও: rollup writer ওই
-- role-এই চলবে (reconciliation DELETE+INSERT); tenant দেয়াল RLS-ই।
REVOKE ALL ON public.task_counts_daily FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE
    ON public.task_counts_daily TO adiba_api;

-- =====================================================================
-- ৪) Verify (fail-closed): RLS/policy/index না থাকলে migration বন্ধ
-- =====================================================================
DO $$
DECLARE
    idx TEXT;
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'task_counts_daily'
          AND c.relkind IN ('r', 'p')
          AND c.relrowsecurity
          AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION '0111: task_counts_daily RLS ENABLE/FORCE নেই';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'task_counts_daily'
          AND cmd IN ('SELECT', 'ALL')
    ) THEN
        RAISE EXCEPTION '0111: task_counts_daily SELECT policy নেই';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'task_counts_daily'
          AND (btrim(lower(coalesce(qual, ''))) = 'true'
               OR btrim(lower(coalesce(with_check, ''))) = 'true')
    ) THEN
        RAISE EXCEPTION '0111: task_counts_daily খোলা policy (true)';
    END IF;
    FOREACH idx IN ARRAY ARRAY[
        'idx_tasks_tenant_updated_id',
        'idx_tasks_tenant_status_updated',
        'idx_tasks_tenant_open_updated',
        'idx_tasks_tenant_last_status',
        'idx_chain_events_tenant_occurred',
        'idx_task_status_events_tenant_occurred'
    ] LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_indexes
            WHERE schemaname = 'public' AND indexname = idx
        ) THEN
            RAISE EXCEPTION '0111: index % নেই', idx;
        END IF;
    END LOOP;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'tasks'
          AND column_name = 'last_status_at'
    ) THEN
        RAISE EXCEPTION '0111: tasks.last_status_at নেই';
    END IF;
END $$;

COMMIT;
