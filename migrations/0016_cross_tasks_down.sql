-- 0016_cross_tasks_down.sql — ধাপ ৫ rollback (শুধু ops)।
-- cross_tasks/pair-block data থাকলে আগে export — এই script table
-- ফেলে দেয়। tenants update policy 0013 রূপে ফেরত যায়।
BEGIN;

DROP TRIGGER IF EXISTS trg_cross_task_notify ON cross_tasks;
DROP FUNCTION IF EXISTS cross_task_create(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS cross_task_decide(UUID,TEXT,TEXT);
DROP FUNCTION IF EXISTS admin_block_cross_pair(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS admin_unblock_cross_pair(TEXT,TEXT);
DROP FUNCTION IF EXISTS admin_set_tenant_status(TEXT,TEXT);
DROP FUNCTION IF EXISTS cross_task_notify();
DROP TABLE IF EXISTS cross_task_pair_blocks;
DROP TABLE IF EXISTS cross_tasks;

-- tenants update policy আগের (0013) ops-only রূপে
DROP POLICY IF EXISTS tenant_update ON tenants;
CREATE POLICY tenant_update ON tenants FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')))
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));

DELETE FROM schema_migrations WHERE version = '0016';

COMMIT;
