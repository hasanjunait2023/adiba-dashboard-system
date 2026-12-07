-- 0070 down — title English-only trigger তোলা। Clone function-এর
-- English title literal ফেরত নয় (Bengali মিশ্র title ফিরিয়ে
-- আনা উদ্দেশ্য নয়)।
BEGIN;
DROP TRIGGER IF EXISTS trg_tasks_title_english ON tasks;
DROP TRIGGER IF EXISTS trg_subtasks_title_english ON subtasks;
DROP FUNCTION IF EXISTS board_title_english_guard();
COMMIT;
