-- 0111 down (ops মাত্র): Perf Phase 2 index/rollup সরানো।
-- সতর্কতা: task_counts_daily-র সব snapshot ও tasks.last_status_at-এর
-- মান হারাবে। idx_tasks_tenant_status_updated এখানে drop নয় —
-- ওটা 0012-র বিদ্যমান index, 0111 শুধু IF NOT EXISTS দিয়ে
-- পুনঃনিশ্চিত করেছিল; drop করলে 0012-র অবস্থা ভাঙবে।
BEGIN;

DROP TABLE IF EXISTS public.task_counts_daily;

DROP INDEX IF EXISTS public.idx_task_status_events_tenant_occurred;
DROP INDEX IF EXISTS public.idx_chain_events_tenant_occurred;
DROP INDEX IF EXISTS public.idx_tasks_tenant_last_status;
DROP INDEX IF EXISTS public.idx_tasks_tenant_open_updated;
DROP INDEX IF EXISTS public.idx_tasks_tenant_updated_id;

ALTER TABLE public.tasks
    DROP COLUMN IF EXISTS last_status_at;

COMMIT;
