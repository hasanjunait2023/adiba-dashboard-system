-- 0112 Perf chg hub: tasks.last_status_at trigger + backfill
-- (Alex 2026-12-07 15:37 parallel, checker শুধু; Demo LOCKED)।
-- 0111 column বসিয়েছিল NULL=UNKNOWN রেখে; এই migration trigger
-- (status বদলালেই last_status_at=now) + task_status_events থেকে
-- backfill। Backfill UPDATE-এ board_notify/change_log capture
-- flood এড়াতে trigger সাময়িক disable (একই transaction-এ)।
BEGIN;

CREATE OR REPLACE FUNCTION public.tasks_set_last_status_at()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
        NEW.last_status_at := now();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;
REVOKE ALL ON FUNCTION public.tasks_set_last_status_at() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_tasks_last_status_at ON public.tasks;
CREATE TRIGGER trg_tasks_last_status_at
    BEFORE INSERT OR UPDATE OF status ON public.tasks
    FOR EACH ROW EXECUTE FUNCTION public.tasks_set_last_status_at();

-- Backfill: শুধু NULL row, সর্বশেষ status event-এর সময়; event
-- না থাকলে created_at। Notify/capture trigger disable করে —
-- এটা ঐতিহাসিক মান বসানো, নতুন ঘটনা নয়।
ALTER TABLE public.tasks DISABLE TRIGGER trg_board_notify;
ALTER TABLE public.tasks DISABLE TRIGGER trg_change_log_capture;
UPDATE public.tasks t
   SET last_status_at = coalesce(
       (SELECT max(e.occurred_at) FROM public.task_status_events e
         WHERE e.task_id = t.id),
       t.created_at)
 WHERE t.last_status_at IS NULL;
ALTER TABLE public.tasks ENABLE TRIGGER trg_change_log_capture;
ALTER TABLE public.tasks ENABLE TRIGGER trg_board_notify;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_tasks_last_status_at'
          AND tgrelid = 'public.tasks'::regclass
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION '0112: last_status_at trigger নেই';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tasks
               WHERE last_status_at IS NULL) THEN
        RAISE EXCEPTION '0112: backfill-এর পরও NULL last_status_at';
    END IF;
END $$;

COMMIT;
