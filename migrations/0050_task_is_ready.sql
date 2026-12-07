-- 0050_task_is_ready.sql — explicit Ready flag (Alex অনুমোদন
-- 2026-12-05 ~23:54 +06; board
-- backend-is-ready-home-ready-line-20261205; cleanup report
-- teams/frontend/CLEANUP-READY-COLUMN-AGE-COLOR-REPORT-2026-12-05.md)।
--
-- সমস্যা: Kanban Ready column task_key convention
-- (m01/m02/m03-ready-*) দিয়ে চিনত — convention না মানা Ready কাজ
-- Waiting-এ লুকিয়ে যেত, Home pipeline মোটে Ready ধরা থাকত।
-- এই migration: tasks.is_ready explicit BOOLEAN — সত্যের উৎস
-- এখন DB field, frontend শুধু এই field পড়ে।
--
-- Backfill সৎ: শুধু যাচাইকৃত convention-এর বিদ্যমান Waiting-জাতীয়
-- (পাওয়া/planning/অনুমোদন-অপেক্ষা) task true হয় — বানানো data
-- নয়। project_next_steps stage=ready item-এর board task নেই,
-- তাই backfill-এ আসে না।
-- Trigger (tasks_is_ready_sync):
--   * Waiting-জাতীয় status-এর বাইরে গেলেই is_ready=false
--     (dispatch হয়ে চলছে হলে আর Ready backlog নয়)।
--   * INSERT-এ convention key + Waiting status হলে true
--     (পুরনো creator-দের পথও cover; explicit --no-ready
--     board_dispatch পরে UPDATE দিয়ে বসায়, সেটা সম্মানিত)।
--   * অন্য UPDATE-এ explicit মানই থাকে — হাতে true/false দুটোই
--     বসানো যায়, trigger ফিরিয়ে দেয় না।
-- CHECK: is_ready=true ⇒ status Waiting-জাতীয় (trigger-বাইরের
-- সরাসরি লেখাও অসঙ্গতি তৈরি করতে পারবে না)।
-- RLS অক্ষুণ্ণ: column যোগ, policy/grant বদল নয় — FORCE RLS
-- tenant দেয়াল একই (0013)। board_task_overview-তে is_ready
-- append (আগের column ক্রম অপরিবর্তিত)।
-- Idempotent। Down: 0050_task_is_ready_down.sql।
BEGIN;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS is_ready BOOLEAN
    NOT NULL DEFAULT false;

-- Backfill: updated_at/notify trigger সাময়িক বন্ধ — backfill নিজে
-- "শেষ update" সাজাবে না, SSE-তে ভুয়া ঘটনাও যাবে না (0041 pattern)।
ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
ALTER TABLE tasks DISABLE TRIGGER trg_board_notify;

UPDATE tasks
SET is_ready = true
WHERE status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা')
  AND task_key ~ '^m0[123]-ready-'
  AND NOT is_ready;

ALTER TABLE tasks ENABLE TRIGGER trg_board_notify;
ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;

CREATE OR REPLACE FUNCTION tasks_is_ready_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') THEN
        NEW.is_ready := false;
    ELSIF TG_OP = 'INSERT'
          AND NEW.task_key ~ '^m0[123]-ready-' THEN
        NEW.is_ready := true;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_is_ready ON tasks;
CREATE TRIGGER trg_tasks_is_ready
    BEFORE INSERT OR UPDATE OF status, is_ready, task_key ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_is_ready_sync();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'tasks_is_ready_waiting_check'
                     AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_is_ready_waiting_check
            CHECK (NOT is_ready
                   OR status IN ('পাওয়া', 'planning',
                                 'অনুমোদন-অপেক্ষা'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_tasks_is_ready
    ON tasks (tenant_id) WHERE is_ready;

-- board_task_overview: 0045-এর সব column হুবহু + শেষে is_ready।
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
    t.escalation_at,
    t.is_ready
   FROM tasks t
     JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
     JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

COMMENT ON COLUMN tasks.is_ready IS
    'explicit Ready backlog flag (0050): prepared work, queue নয়; Waiting-জাতীয় status-এই true থাকতে পারে, dispatch হলে trigger false করে';

COMMIT;
