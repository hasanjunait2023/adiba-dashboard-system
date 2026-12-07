-- Down 0079: progress endpoint দরজা সরানো (data অপরিবর্তিত)।
BEGIN;
DROP FUNCTION IF EXISTS update_task_progress(TEXT, INTEGER, TEXT);
DELETE FROM schema_migrations WHERE version = '0079';
COMMIT;
