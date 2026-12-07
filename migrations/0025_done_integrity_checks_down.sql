-- 0025 down: CHECK দুটি তোলা (backfill করা completed_at ফেরত নয় —
-- সেটা সঠিক মানের কাছাকাছি, NULL-এ ফেরানো তথ্য নষ্ট করবে)।
BEGIN;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_done_completed_at_check;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_done_evidence_nonempty_check;
COMMIT;
