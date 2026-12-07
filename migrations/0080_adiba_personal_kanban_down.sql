-- 0080 down — adiba_personal_tasks + door function + severity
-- column সরানো (ops মাত্র; rollback-এ card/severity data যাবে,
-- আগে dump নিন। Board task থাকে।)
BEGIN;
DROP FUNCTION IF EXISTS create_problem_registry_entry(JSONB);
DROP FUNCTION IF EXISTS record_adiba_kanban_watcher(TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS advance_adiba_personal_task(
    TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS create_adiba_personal_task(JSONB);
DROP FUNCTION IF EXISTS adiba_kanban_actor_ok();
DROP TABLE IF EXISTS adiba_personal_tasks;
DROP INDEX IF EXISTS idx_problem_registry_severity;
ALTER TABLE problem_decision_registry
    DROP COLUMN IF EXISTS severity;
COMMIT;
