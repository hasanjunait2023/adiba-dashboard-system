-- 0064 down (ops মাত্র)
BEGIN;
DROP TRIGGER IF EXISTS trg_board_notify ON cross_task_pair_blocks;
DELETE FROM schema_migrations WHERE version = '0064';
COMMIT;
