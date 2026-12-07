-- 0040 down (ops মাত্র): task_status_events SELECT grant তোলা
-- (KPI rework হিসাব বন্ধ হবে — আগে app.py KPI route সরানো)।
BEGIN;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'REVOKE SELECT ON task_status_events FROM adiba_api';
    END IF;
END $$;
DELETE FROM schema_migrations WHERE version = '0040';
COMMIT;
