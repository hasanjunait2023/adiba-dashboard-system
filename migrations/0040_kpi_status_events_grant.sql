-- 0040_kpi_status_events_grant.sql — KPI rework হিসাবের জন্য
-- adiba_api-কে task_status_events SELECT (KPI ধাপ ১ live check:
-- grant না থাকায় fetch_kpi InsufficientPrivilege)। Table-এ
-- FORCE RLS আগেই আছে (0013) — grant শুধু পড়ার দরজা, tenant
-- দেয়াল policy-তেই। Write grant নয়।
-- Idempotent। Down: 0040_kpi_status_events_grant_down.sql।
BEGIN;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON task_status_events TO adiba_api';
    END IF;
END $$;
COMMIT;
