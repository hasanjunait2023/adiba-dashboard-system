-- 0054 down: Ready-board link constraint + helper সরানো।
-- সতর্কতা: backfill-এ তৈরি Ready board task ও board_task_key link
-- data হিসেবে থাকে (কাজ মুছে ফেলা down-এর কাজ নয়); advance/
-- dispatch/sync function 0054 সংস্করণেই থাকে — পুরনো আচরণে
-- ফিরতে 0029/0031/0028 function আবার প্রয়োগ করতে হবে।
BEGIN;
ALTER TABLE project_next_steps
    DROP CONSTRAINT IF EXISTS project_next_steps_ready_board_check;
DROP FUNCTION IF EXISTS ensure_next_step_ready_board_task(TEXT,TEXT);
COMMIT;
