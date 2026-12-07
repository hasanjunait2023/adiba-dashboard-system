-- 0083 down — auto-sync trigger/function/index তুলে নেওয়া।
-- Card data থাকে (manual Move/watcher আগের মতো); auto-create/
-- stage-sync বন্ধ হয়ে যায় — audit gap ফিরে আসে, সৎ অবস্থা।
BEGIN;
DROP TRIGGER IF EXISTS trg_adiba_kanban_auto_sync ON tasks;
DROP FUNCTION IF EXISTS adiba_kanban_auto_sync_trigger();
DROP FUNCTION IF EXISTS adiba_kanban_sync_from_task(TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS adiba_kanban_evidence(TEXT);
DROP FUNCTION IF EXISTS adiba_kanban_target_stage(TEXT);
DROP FUNCTION IF EXISTS adiba_kanban_task_eligible(tasks);
DROP INDEX IF EXISTS uq_adiba_personal_tasks_board_task;
COMMIT;
