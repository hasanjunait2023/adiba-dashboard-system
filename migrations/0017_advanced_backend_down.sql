-- 0017 down: advanced backend objects সরানো। PgBouncer/PG preload
-- config setup script-এর rollback নোট অনুযায়ী আলাদা করে ফেরত নিতে হবে।
BEGIN;

DROP FUNCTION IF EXISTS owner_pg_stat_snapshot(INTEGER);
DROP FUNCTION IF EXISTS search_evidence(TEXT,INTEGER);
DROP VIEW IF EXISTS evidence_search_documents;
DROP FUNCTION IF EXISTS maintain_evidence_indexes();
DROP FUNCTION IF EXISTS fail_background_job(UUID,TEXT,UUID,TEXT);
DROP FUNCTION IF EXISTS complete_background_job(UUID,TEXT,UUID,JSONB);
DROP FUNCTION IF EXISTS claim_background_job(TEXT,INTEGER);
DROP FUNCTION IF EXISTS
    enqueue_background_job(TEXT,JSONB,TEXT,INTEGER,INTEGER,INTEGER,TEXT);
DROP TABLE IF EXISTS background_jobs;
DROP FUNCTION IF EXISTS refresh_tenant_overview_summary();
DROP TABLE IF EXISTS tenant_overview_summary;

DROP INDEX IF EXISTS idx_chain_events_search_vector;
DROP INDEX IF EXISTS idx_receipts_search_vector;
DROP INDEX IF EXISTS idx_project_milestones_search_vector;
DROP INDEX IF EXISTS idx_mentor_gate_search_vector;
DROP INDEX IF EXISTS idx_blockers_search_vector;
DROP INDEX IF EXISTS idx_decision_requests_search_vector;
DROP INDEX IF EXISTS idx_subtasks_search_vector;
DROP INDEX IF EXISTS idx_tasks_search_vector;

ALTER TABLE chain_events DROP COLUMN IF EXISTS search_vector;
ALTER TABLE receipts DROP COLUMN IF EXISTS search_vector;
ALTER TABLE project_milestones DROP COLUMN IF EXISTS search_vector;
ALTER TABLE mentor_gate_status DROP COLUMN IF EXISTS search_vector;
ALTER TABLE blockers DROP COLUMN IF EXISTS search_vector;
ALTER TABLE decision_requests DROP COLUMN IF EXISTS search_vector;
ALTER TABLE subtasks DROP COLUMN IF EXISTS search_vector;
ALTER TABLE tasks DROP COLUMN IF EXISTS search_vector;

DROP EXTENSION IF EXISTS pg_stat_statements;
DELETE FROM schema_migrations WHERE version = '0017';

COMMIT;
