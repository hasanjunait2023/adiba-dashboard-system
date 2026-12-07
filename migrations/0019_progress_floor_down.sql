-- 0019 down: progress floor trigger + function ফেলে দেওয়া।
-- Backfill করা progress মান ফেরত যাবে না (সেগুলো সঠিক floor ছিল)।
BEGIN;
DROP TRIGGER IF EXISTS trg_tasks_progress_floor ON tasks;
DROP FUNCTION IF EXISTS tasks_progress_floor();
COMMIT;
