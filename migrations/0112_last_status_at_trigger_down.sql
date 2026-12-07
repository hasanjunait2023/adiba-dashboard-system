-- 0112 down (ops মাত্র): trigger/function সরানো; column 0111-এর,
-- backfill মান মোছা নয় (ঐতিহাসিক তথ্য)।
BEGIN;
DROP TRIGGER IF EXISTS trg_tasks_last_status_at ON public.tasks;
DROP FUNCTION IF EXISTS public.tasks_set_last_status_at();
COMMIT;
