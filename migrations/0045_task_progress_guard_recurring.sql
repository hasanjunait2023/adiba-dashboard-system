-- 0045_task_progress_guard_recurring.sql — touch != progress
-- (Alex 2026-12-05 23:45 +06; audit
-- teams/monitoring/LONG-RUNNING-WAITING55-AUDIT-2026-12-05.md;
-- board cleanup-umbrella-progress-guard-20261205)।
--
-- সমস্যা: stale guard শুধু updated_at দেখত — heartbeat/touch-এ
-- updated_at এগিয়ে যেত, progress/evidence বদলাত না, তবু alarm
-- বন্ধ। Umbrella task 85-90%-এ ৫-১০ ঘণ্টা "চলছে" দেখাত।
-- Weekly recurring আর cross-task অপেক্ষাও সাধারণ চলছে কাজের
-- মতো দেখাত (stopwatch মিথ্যা বলত)।
--
-- এই migration:
--  * tasks.progress_changed_at — progress_pct / evidence_link /
--    status সত্যিই বদলালেই trigger now() বসায়; শুধু touch
--    (অন্য column update) হলে পুরনো মানই থাকে, হাতে বদলানোও
--    যায় না (trigger OLD মান ফিরিয়ে দেয়)। Backfill =
--    updated_at (শেষ জানা ছোঁয়া; তার আগে progress কখন বদলেছে
--    প্রমাণ নেই — invented নয়, সৎ সীমা)।
--  * tasks.is_recurring / recurrence / next_run_at — weekly
--    জাতীয় recurring কাজের backend flag; frontend badge +
--    next-run তারিখ এই data থেকেই (stopwatch নয়)।
--  * tasks.waiting_on / escalation_at — অপেক্ষার কাজে কার
--    অপেক্ষা + কবে escalation, status অনুমোদন-অপেক্ষা/parked।
--  * board_task_overview-তে নতুন column append (আগের column
--    ক্রম অপরিবর্তিত; CREATE OR REPLACE grant ধরে রাখে)।
-- RLS: tasks-এ FORCE RLS + tenant policy আগেই আছে (0013) —
-- নতুন column একই দেয়ালের ভেতরে। Idempotent।
-- Down: 0045_task_progress_guard_recurring_down.sql।
BEGIN;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS progress_changed_at TIMESTAMPTZ;
UPDATE tasks SET progress_changed_at = updated_at
 WHERE progress_changed_at IS NULL;
ALTER TABLE tasks ALTER COLUMN progress_changed_at SET DEFAULT now();
ALTER TABLE tasks ALTER COLUMN progress_changed_at SET NOT NULL;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN
    NOT NULL DEFAULT false;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS recurrence TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS next_run_at TIMESTAMPTZ;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS waiting_on TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS escalation_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'tasks_recurring_rule_check'
                     AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_recurring_rule_check
            CHECK (NOT is_recurring
                   OR (recurrence IS NOT NULL AND btrim(recurrence) <> ''));
    END IF;
END $$;

CREATE OR REPLACE FUNCTION tasks_progress_changed()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.progress_changed_at := COALESCE(NEW.progress_changed_at, now());
        RETURN NEW;
    END IF;
    -- UPDATE: progress/evidence/status বদলালেই ঘড়ি এগোবে।
    -- শুধু touch হলে OLD মান — হাতে progress_changed_at বসিয়ে
    -- alarm এড়ানো যাবে না।
    IF NEW.progress_pct IS DISTINCT FROM OLD.progress_pct
       OR NEW.evidence_link IS DISTINCT FROM OLD.evidence_link
       OR NEW.status IS DISTINCT FROM OLD.status THEN
        NEW.progress_changed_at := now();
    ELSE
        NEW.progress_changed_at := OLD.progress_changed_at;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_progress_changed ON tasks;
CREATE TRIGGER trg_tasks_progress_changed
    BEFORE INSERT OR UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_progress_changed();

CREATE INDEX IF NOT EXISTS idx_tasks_progress_changed_active
    ON tasks (tenant_id, progress_changed_at)
    WHERE status IN ('চলছে', 'verification');

-- board_task_overview: আগের সব column হুবহু + শেষে নতুনগুলো।
CREATE OR REPLACE VIEW board_task_overview AS
 SELECT s.name AS space,
    l.name AS list,
    t.task_key,
    t.title,
    t.status,
    t.assignee_team,
    t.assignee_agent,
    t.device,
    t.gate,
    t.priority,
    t.progress_pct,
    t.evidence_link,
    t.source_ref,
    t.created_at,
    t.updated_at,
    ( SELECT count(*) AS count
           FROM blockers b
          WHERE b.tenant_id = t.tenant_id AND b.task_id = t.id
            AND b.status = 'OPEN'::text) AS open_blockers,
    ( SELECT count(*) AS count
           FROM receipts r
          WHERE r.tenant_id = t.tenant_id AND r.task_id = t.id) AS receipts,
    t.tenant_id,
    t.is_recurring,
    t.recurrence,
    t.next_run_at,
    t.progress_changed_at,
    t.waiting_on,
    t.escalation_at
   FROM tasks t
     JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
     JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

COMMENT ON COLUMN tasks.progress_changed_at IS
    'progress/evidence/status শেষ বদলের মুহূর্ত (trigger); touch-এ বদলায় না — stale guard এই ঘড়ি দেখে';
COMMENT ON COLUMN tasks.is_recurring IS
    'recurring (weekly ইত্যাদি) কাজের flag — badge + next_run_at, stopwatch নয়';
COMMENT ON COLUMN tasks.recurrence IS
    'recurrence নিয়ম, যেমন weekly';
COMMENT ON COLUMN tasks.next_run_at IS
    'recurring কাজের পরের run-এর সময়';
COMMENT ON COLUMN tasks.waiting_on IS
    'অপেক্ষার কাজে কার/কিসের অপেক্ষা (Sara/Mama/Alex Tier C ইত্যাদি)';
COMMENT ON COLUMN tasks.escalation_at IS
    'অপেক্ষা পেরোলে escalation-এর তারিখ/সময়';

COMMIT;
