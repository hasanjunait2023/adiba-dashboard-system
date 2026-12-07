-- 0028 down (ops মাত্র): project next steps table + function সরানো।
-- সতর্কতা: dispatch হয়ে যাওয়া board task/chain/audit থাকে (ইতিহাস
-- মোছা হয় না); শুধু next-steps curated data যাবে।
BEGIN;
DROP TRIGGER IF EXISTS trg_next_step_sync ON tasks;
DROP FUNCTION IF EXISTS dispatch_project_next_step(TEXT);
DROP FUNCTION IF EXISTS advance_project_next_step(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS reconcile_project_next_steps();
DROP FUNCTION IF EXISTS generate_project_next_steps();
DROP FUNCTION IF EXISTS sync_project_next_step_from_task();
DROP TABLE IF EXISTS project_next_steps;
DELETE FROM schema_migrations WHERE version = '0028';
COMMIT;
