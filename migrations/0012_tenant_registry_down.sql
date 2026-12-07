-- 0012_tenant_registry_down.sql — tenant registry rollback (শুধু ops)
-- আগে 0013 down চালাতে হবে। দ্বিতীয় tenant-এর duplicate natural-key
-- data থাকলে global UNIQUE ফেরাতে গিয়ে ব্যর্থ হবে (transaction
-- rollback, data অক্ষত) — তখন আগে tenant export/archive লাগবে।
BEGIN;

-- পুরনো view (tenant_id ছাড়া; column ফেলতে DROP+CREATE লাগে)
DROP VIEW IF EXISTS board_task_overview;
CREATE VIEW board_task_overview AS
SELECT s.name AS space, l.name AS list, t.task_key, t.title, t.status,
       t.assignee_team, t.assignee_agent, t.device, t.gate, t.priority,
       t.progress_pct, t.evidence_link, t.source_ref,
       t.created_at, t.updated_at,
       (SELECT count(*) FROM blockers b
         WHERE b.task_id = t.id AND b.status = 'OPEN') AS open_blockers,
       (SELECT count(*) FROM receipts r
         WHERE r.task_id = t.id) AS receipts
FROM tasks t
JOIN lists l ON l.id = t.list_id
JOIN spaces s ON s.id = l.space_id;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON board_task_overview TO adiba_api;
    END IF;
END $$;

DROP TABLE IF EXISTS tenant_sharing_grants;
DROP FUNCTION IF EXISTS sharing_grant_guard();
DROP FUNCTION IF EXISTS sharing_grant_audit();

-- composite FK ফেলা
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT c.conname, c.conrelid::regclass::text AS tbl
          FROM pg_constraint c
         WHERE c.connamespace = 'public'::regnamespace
           AND c.contype = 'f'
    LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',
                       r.tbl, r.conname);
    END LOOP;
END $$;

-- natural PK ফেরানো
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            ('device_metrics','device_key'),('teams','team_key'),
            ('team_aliases','alias_normalized'),('agents','agent_key'),
            ('project_milestones','milestone_key'),
            ('attention_actions','item_id')
        ) AS v(tbl, col)
    LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I',
                       r.tbl, r.tbl || '_pkey');
        EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I PRIMARY KEY (%I)',
                       r.tbl, r.tbl || '_pkey', r.col);
    END LOOP;
END $$;
ALTER TABLE mentor_gate_status DROP CONSTRAINT IF EXISTS mentor_gate_status_pkey;
ALTER TABLE mentor_gate_status ADD CONSTRAINT mentor_gate_status_pkey
    PRIMARY KEY (mentor_id, gate);

-- global natural-key UNIQUE ফেরানো
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            ('mentors','mentor_id'),('trading_rules','rule_id'),
            ('strategies','strategy_id'),('engines','engine_id'),
            ('backtest_runs','run_id'),('signals','signal_id'),
            ('order_records','client_order_id'),
            ('position_records','position_id'),
            ('journal_trades','trade_id'),('jobs','job_id'),
            ('approvals','approval_id'),('decisions','decision_id'),
            ('spaces','space_key'),('lists','list_key'),
            ('tasks','task_key'),('subtasks','subtask_key'),
            ('chain_events','event_key'),('receipts','receipt_key'),
            ('blockers','blocker_key'),
            ('decision_requests','request_key'),
            ('chat_threads','thread_key'),('teams','name')
        ) AS v(tbl, col)
    LOOP
        EXECUTE format(
            'ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (%I)',
            r.tbl, r.tbl || '_' || r.col || '_key', r.col);
    END LOOP;
END $$;
ALTER TABLE receipts ADD CONSTRAINT receipts_recipient_submission_id_key
    UNIQUE (recipient, submission_id);

-- risk partial unique পুরনো রূপে
DROP INDEX IF EXISTS risk_configs_one_global_approved_tenant;
DROP INDEX IF EXISTS risk_configs_one_approved_per_engine_tenant;
CREATE UNIQUE INDEX IF NOT EXISTS risk_configs_one_global_approved
    ON risk_configs ((engine_id IS NULL))
    WHERE engine_id IS NULL AND status = 'APPROVED';
CREATE UNIQUE INDEX IF NOT EXISTS risk_configs_one_approved_per_engine
    ON risk_configs (engine_id)
    WHERE engine_id IS NOT NULL AND status = 'APPROVED';

-- পুরনো FK ফেরানো
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            ('trading_rules','mentor_id','mentors','id','NO ACTION'),
            ('strategies','mentor_id','mentors','id','NO ACTION'),
            ('engines','demo_approval_id','approvals','id','NO ACTION'),
            ('engines','mentor_id','mentors','id','NO ACTION'),
            ('engines','risk_config_id','risk_configs','id','NO ACTION'),
            ('engines','strategy_id','strategies','id','NO ACTION'),
            ('risk_configs','engine_id','engines','id','NO ACTION'),
            ('backtest_runs','engine_id','engines','id','NO ACTION'),
            ('signals','demo_approval_id','approvals','id','NO ACTION'),
            ('signals','engine_id','engines','id','NO ACTION'),
            ('order_records','engine_id','engines','id','NO ACTION'),
            ('order_records','signal_id','signals','id','NO ACTION'),
            ('position_records','engine_id','engines','id','NO ACTION'),
            ('position_records','order_record_id','order_records','id',
             'NO ACTION'),
            ('journal_trades','engine_id','engines','id','NO ACTION'),
            ('lists','space_id','spaces','id','RESTRICT'),
            ('tasks','agent_id','agents','agent_key','SET NULL'),
            ('tasks','list_id','lists','id','RESTRICT'),
            ('tasks','team_id','teams','team_key','SET NULL'),
            ('subtasks','task_id','tasks','id','CASCADE'),
            ('subtasks','team_id','teams','team_key','SET NULL'),
            ('chain_events','task_id','tasks','id','CASCADE'),
            ('receipts','task_id','tasks','id','CASCADE'),
            ('blockers','task_id','tasks','id','SET NULL'),
            ('task_status_events','task_id','tasks','id','CASCADE'),
            ('decision_requests','task_id','tasks','id','SET NULL'),
            ('decision_responses','request_id','decision_requests','id',
             'CASCADE'),
            ('teams','parent_team_key','teams','team_key','SET NULL'),
            ('team_aliases','team_key','teams','team_key','CASCADE'),
            ('agents','team_key','teams','team_key','SET NULL'),
            ('mentor_gate_status','mentor_id','mentors','mentor_id',
             'CASCADE'),
            ('mentor_gate_status','owner_team_key','teams','team_key',
             'SET NULL'),
            ('mentor_gate_status','project_key','spaces','space_key',
             'SET NULL'),
            ('project_milestones','owner_team_key','teams','team_key',
             'SET NULL'),
            ('project_milestones','project_key','spaces','space_key',
             'SET NULL'),
            ('chat_messages','reply_to','chat_messages','id','SET NULL'),
            ('chat_messages','thread_id','chat_threads','id','CASCADE')
        ) AS v(child, fk_col, parent, parent_col, on_delete)
    LOOP
        EXECUTE format(
            'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (%I) '
            'REFERENCES %I (%I) ON DELETE %s',
            r.child, r.child || '_' || r.fk_col || '_fkey',
            r.fk_col, r.parent, r.parent_col, r.on_delete);
    END LOOP;
END $$;

-- tenant index + column ফেলা
DO $$
DECLARE
    t TEXT;
    tables TEXT[] := ARRAY[
        'mentors','trading_rules','strategies','engines','risk_configs',
        'backtest_runs','signals','order_records','position_records',
        'journal_trades','jobs','approvals','decisions','audit_log',
        'spaces','lists','tasks','subtasks','chain_events','receipts',
        'blockers','task_status_events','decision_requests',
        'decision_responses','device_metrics','teams','team_aliases',
        'agents','mentor_gate_status','project_milestones',
        'chat_threads','chat_messages','attention_actions',
        'attention_action_events'];
    idx RECORD;
BEGIN
    FOR idx IN
        SELECT indexname FROM pg_indexes
         WHERE schemaname = 'public'
           AND (indexname LIKE 'uq\_%\_tenant\_%'
                OR indexname LIKE 'idx\_%\_tenant\_%')
    LOOP
        EXECUTE format('DROP INDEX IF EXISTS %I', idx.indexname);
    END LOOP;
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %I DROP COLUMN IF EXISTS tenant_id', t);
    END LOOP;
END $$;

ALTER TABLE agents DROP COLUMN IF EXISTS avatar;
ALTER TABLE agents DROP CONSTRAINT IF EXISTS agents_status_check;
ALTER TABLE agents DROP COLUMN IF EXISTS status;
DROP TABLE IF EXISTS tenants;

DROP FUNCTION IF EXISTS resolve_team(TEXT, TEXT);
CREATE OR REPLACE FUNCTION resolve_team(p TEXT) RETURNS TEXT AS $$
    SELECT COALESCE(
        (SELECT team_key FROM team_aliases
          WHERE alias_normalized = normalize_team_name(p)),
        (SELECT team_key FROM teams
          WHERE normalize_team_name(name) = normalize_team_name(p)
             OR team_key = normalize_team_name(p)));
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION board_record_status_change() RETURNS trigger AS $$
BEGIN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO task_status_events(task_id, from_status, to_status, actor)
        VALUES (NEW.id, OLD.status, NEW.status, NEW.created_by);
        IF NEW.status = 'সম্পন্ন' AND NEW.completed_at IS NULL THEN
            NEW.completed_at = now();
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

COMMIT;
