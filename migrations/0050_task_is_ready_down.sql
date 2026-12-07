-- 0050 down (ops মাত্র): is_ready column + trigger + CHECK তোলা।
-- আগে app.py/dashboard.js is_ready পড়া সরানো — নইলে payload
-- ভাঙবে; Ready আবার task_key convention-এ ফিরবে (frontend
-- fallback ফেরত আনতে হবে)। View আগে 0045 আকারে ফেরত
-- (column drop-এর আগে), grant ফেরত দেওয়া হয়।
BEGIN;

DROP VIEW IF EXISTS board_task_overview;
CREATE VIEW board_task_overview AS
 SELECT s.name AS space,
    l.name AS list,
    t.task_key,
    t.title,
    t.status,
    t.assignee_team,
    t.assignee_agent,
    t.device,
    t.gate,
    t.priority,
    t.progress_pct,
    t.evidence_link,
    t.source_ref,
    t.created_at,
    t.updated_at,
    ( SELECT count(*) AS count
           FROM blockers b
          WHERE b.tenant_id = t.tenant_id AND b.task_id = t.id
            AND b.status = 'OPEN'::text) AS open_blockers,
    ( SELECT count(*) AS count
           FROM receipts r
          WHERE r.tenant_id = t.tenant_id AND r.task_id = t.id) AS receipts,
    t.tenant_id,
    t.is_recurring,
    t.recurrence,
    t.next_run_at,
    t.progress_changed_at,
    t.waiting_on,
    t.escalation_at
   FROM tasks t
     JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
     JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON board_task_overview TO adiba_api;
    END IF;
END $$;

DROP TRIGGER IF EXISTS trg_tasks_is_ready ON tasks;
DROP FUNCTION IF EXISTS tasks_is_ready_sync();
DROP INDEX IF EXISTS idx_tasks_is_ready;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_is_ready_waiting_check;
ALTER TABLE tasks DROP COLUMN IF EXISTS is_ready;
DELETE FROM schema_migrations WHERE version = '0050';

COMMIT;
