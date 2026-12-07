-- 0045 down — progress guard + recurring/waiting column সরানো।
-- সতর্কতা: progress_changed_at/recurring/waiting data হারাবে;
-- শুধু rollback সিদ্ধান্তে চালানো। View আগে পুরনো আকারে ফেরত
-- (column drop-এর আগে), তারপর trigger/function/index/column।
BEGIN;

-- CREATE OR REPLACE দিয়ে view column কমানো যায় না — drop+create।
-- সতর্কতা: view grant হারাতে পারে; rollback-এর পর grant যাচাই করুন।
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
    t.tenant_id
   FROM tasks t
     JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
     JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

DROP TRIGGER IF EXISTS trg_tasks_progress_changed ON tasks;
DROP FUNCTION IF EXISTS tasks_progress_changed();
DROP INDEX IF EXISTS idx_tasks_progress_changed_active;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_recurring_rule_check;
ALTER TABLE tasks DROP COLUMN IF EXISTS escalation_at;
ALTER TABLE tasks DROP COLUMN IF EXISTS waiting_on;
ALTER TABLE tasks DROP COLUMN IF EXISTS next_run_at;
ALTER TABLE tasks DROP COLUMN IF EXISTS recurrence;
ALTER TABLE tasks DROP COLUMN IF EXISTS is_recurring;
ALTER TABLE tasks DROP COLUMN IF EXISTS progress_changed_at;

COMMIT;
