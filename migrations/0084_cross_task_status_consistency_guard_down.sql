-- 0084 down: guard trigger/function সরানো, blocked→accepted,
-- status CHECK পুরনো, status_note column drop। Mirror 0067 রূপে
-- ফেরত নয় (blocked mapping নিরীহ; পুরনো status-এ ELSE পাওয়া)।
BEGIN;
DROP TRIGGER IF EXISTS trg_cross_tasks_status_guard ON cross_tasks;
DROP FUNCTION IF EXISTS cross_tasks_status_guard();
DROP FUNCTION IF EXISTS cross_task_consistency_check();
DROP FUNCTION IF EXISTS cross_task_decide(UUID,TEXT,TEXT,TEXT);
UPDATE cross_tasks SET status = 'accepted' WHERE status = 'blocked';
ALTER TABLE cross_tasks DROP CONSTRAINT IF EXISTS cross_tasks_status_check;
ALTER TABLE cross_tasks ADD CONSTRAINT cross_tasks_status_check
    CHECK (status IN ('pending','accepted','rejected','done'));
ALTER TABLE cross_tasks DROP COLUMN IF EXISTS status_note;
COMMIT;
