-- 0041 down (ops মাত্র): blocked_at column + trigger + CHECK তোলা
-- (আগে app.py/dashboard.js blocked_at পড়া সরানো — নইলে payload ভাঙবে;
-- clock আবার updated_at ভিত্তিতে ফিরবে)।
BEGIN;
DROP TRIGGER IF EXISTS trg_tasks_blocked_at ON tasks;
DROP FUNCTION IF EXISTS tasks_blocked_at_sync();
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_blocked_at_consistency;
ALTER TABLE tasks DROP COLUMN IF EXISTS blocked_at;
DELETE FROM schema_migrations WHERE version = '0041';
COMMIT;
