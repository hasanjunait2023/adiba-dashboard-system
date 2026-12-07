-- 0020 down: 100%/done consistency CHECK ফেলে দেওয়া।
BEGIN;
ALTER TABLE tasks
    DROP CONSTRAINT IF EXISTS tasks_progress_done_consistency;
COMMIT;
