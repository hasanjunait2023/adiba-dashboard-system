-- 0053 down (ops মাত্র): difficulty/expected_minutes তোলা।
-- আগে board_dispatch.py-র বাধ্যতামূলক validation সরানো — নইলে
-- create column খুঁজে ব্যর্থ হবে। View 0050 আকারে ফেরত।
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
    t.escalation_at,
    t.is_ready
   FROM tasks t
     JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
     JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON board_task_overview TO adiba_api;
    END IF;
END $$;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_difficulty_check;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_expected_minutes_check;
ALTER TABLE tasks DROP COLUMN IF EXISTS difficulty;
ALTER TABLE tasks DROP COLUMN IF EXISTS expected_minutes;
DELETE FROM schema_migrations WHERE version = '0053';

COMMIT;
