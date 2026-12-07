-- 0012_tenant_registry.sql — A-to-Z ধাপ ১: tenant registry + backfill
-- (2026-12-05; Alex: DB schema/ঘর Backend-ই তৈরি করে দেবে, বাকিরা শুধু
-- input দেবে; RLS perfect, data cross-match নয়, ভবিষ্যতে conflict নয়)
-- Planning: teams/planning/A-TO-Z-CONTROL-DEEP-PLANNING-2026-12-05.md §৪
--           + Alex সংশোধন ~14:42: default দেয়াল + approval-based sharing
--           grant (total বন্ধ নয়)।
--
-- নকশা:
-- * tenants(slug PK) — tenant_id-র FK লক্ষ্য। শুধু 'adiba' seed; brother
--   onboarding ধাপ ৫-এ (এখানে আগাম tenant তৈরি নয়)।
-- * agents registry বিদ্যমান (0008): agent_key=slug, name=display_name,
--   kind=role; এখানে tenant_id + avatar + status যোগ (duplicate column
--   নয়, drift এড়াতে)।
-- * সব tenant table-এ (34টি) tenant_id TEXT NOT NULL DEFAULT 'adiba'
--   + FK tenants(slug)। ব্যতিক্রম শুধু schema_migrations (control-plane
--   meta, tenant data নেই; 0013-তে সেখানেও FORCE RLS ops-only)।
-- * Cross-match DB-স্তরে অসম্ভব: সব FK composite (tenant_id, fk) ->
--   parent(tenant_id, key); child-এর tenant parent-এর tenant-এর সঙ্গে
--   মিলতেই হবে। ON DELETE SET NULL শুধু fk column-এ (PG15+ column
--   list), tenant_id কখনো NULL হয় না।
-- * ভবিষ্যৎ conflict নয়: global natural-key UNIQUE/PK বদলে composite
--   (tenant_id, key) — দুই tenant একই task_key/team_key/thread_key
--   ব্যবহার করতে পারবে, মিশবে না। Caller ON CONFLICT target হালনাগাদ
--   (board_dispatch.py, device_metrics_collect.py)।
-- * tenant_sharing_grants: Alex-approved sharing (grantee tenant,
--   scope table, read/analysis/export, বাধ্যতামূলক expiry, revoke,
--   audit)। Grant দিয়ে লেখা কখনো নয় — 0013 RLS SELECT-এই grant দেখে।
--   Grant record immutable: শুধু revoke field বদলায়, DELETE নিষেধ।
-- * audit_log hash chain global-ই থাকে (Alex All view-তে পুরো chain
--   যাচাই, planning §১০); tenant_id column কোন tenant-এর ঘটনা বলে।
-- Idempotent-ish: IF NOT EXISTS / DO block guard; runner checksum-tracked।
-- Down: 0012_tenant_registry_down.sql (দ্বিতীয় tenant-এর duplicate-key
-- data থাকলে down ব্যর্থ হবে — সেটাই নিরাপদ, আগে export লাগবে)।

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ======================================================================
-- 1. Tenant registry
-- ======================================================================
CREATE TABLE IF NOT EXISTS tenants (
    slug         TEXT PRIMARY KEY
                 CHECK (slug ~ '^[a-z][a-z0-9-]{1,40}$'),
    display_name TEXT NOT NULL,
    owner_name   TEXT NOT NULL DEFAULT 'Alex',
    kind         TEXT NOT NULL DEFAULT 'alex'
                 CHECK (kind IN ('alex','family','external')),
    status       TEXT NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active','suspended')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO tenants(slug, display_name, owner_name, kind, status)
VALUES ('adiba', 'Adiba', 'Alex', 'alex', 'active')
ON CONFLICT (slug) DO NOTHING;

-- agents registry সম্পূর্ণ করা (0008-এর ওপর): avatar + status
ALTER TABLE agents ADD COLUMN IF NOT EXISTS avatar TEXT;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS status TEXT NOT NULL
    DEFAULT 'active';
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'agents_status_check') THEN
        ALTER TABLE agents ADD CONSTRAINT agents_status_check
            CHECK (status IN ('active','suspended'));
    END IF;
END $$;

-- ======================================================================
-- 2. সব tenant table-এ tenant_id NOT NULL DEFAULT 'adiba' + FK
--    (ADD COLUMN ... DEFAULT — audit_log-এর no-update trigger ছোঁয় না,
--     বিদ্যমান row default মানেই পড়ে, rewrite/update হয় না)
-- ======================================================================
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
BEGIN
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format(
            'ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT '
            'NOT NULL DEFAULT %L', t, 'adiba');
        EXECUTE format(
            'ALTER TABLE %I ALTER COLUMN tenant_id SET DEFAULT %L',
            t, 'adiba');
        EXECUTE format(
            'ALTER TABLE %I ALTER COLUMN tenant_id SET NOT NULL', t);
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
                        WHERE conname = t || '_tenant_fk') THEN
            EXECUTE format(
                'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (tenant_id) '
                'REFERENCES tenants(slug) ON DELETE RESTRICT '
                'ON UPDATE CASCADE', t, t || '_tenant_fk');
        END IF;
    END LOOP;
END $$;

-- ======================================================================
-- 3. Composite UNIQUE (tenant_id, key) — composite FK-র লক্ষ্য +
--    tenant-leading index (RLS query-তে index scan)
-- ======================================================================
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            -- UUID PK table: (tenant_id, id)
            ('mentors','id'),('trading_rules','id'),('strategies','id'),
            ('engines','id'),('risk_configs','id'),('backtest_runs','id'),
            ('signals','id'),('order_records','id'),
            ('position_records','id'),('journal_trades','id'),
            ('jobs','id'),('approvals','id'),('decisions','id'),
            ('audit_log','id'),('spaces','id'),('lists','id'),
            ('tasks','id'),('subtasks','id'),('chain_events','id'),
            ('receipts','id'),('blockers','id'),
            ('task_status_events','id'),('decision_requests','id'),
            ('decision_responses','id'),('chat_threads','id'),
            ('chat_messages','id'),('attention_action_events','id'),
            -- natural key: (tenant_id, key)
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
            ('chat_threads','thread_key'),
            ('teams','team_key'),('teams','name'),
            ('team_aliases','alias_normalized'),
            ('agents','agent_key'),
            ('device_metrics','device_key'),
            ('project_milestones','milestone_key'),
            ('attention_actions','item_id')
        ) AS v(tbl, col)
    LOOP
        EXECUTE format(
            'CREATE UNIQUE INDEX IF NOT EXISTS %I ON %I (tenant_id, %I)',
            'uq_' || r.tbl || '_tenant_' || r.col, r.tbl, r.col);
    END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_tenant_recipient_submission
    ON receipts (tenant_id, recipient, submission_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mentor_gate_tenant_mentor_gate
    ON mentor_gate_status (tenant_id, mentor_id, gate);

-- risk_configs APPROVED partial unique: tenant-প্রতি (global unique বদলি)
DROP INDEX IF EXISTS risk_configs_one_global_approved;
DROP INDEX IF EXISTS risk_configs_one_approved_per_engine;
CREATE UNIQUE INDEX IF NOT EXISTS risk_configs_one_global_approved_tenant
    ON risk_configs (tenant_id, (engine_id IS NULL))
    WHERE engine_id IS NULL AND status = 'APPROVED';
CREATE UNIQUE INDEX IF NOT EXISTS risk_configs_one_approved_per_engine_tenant
    ON risk_configs (tenant_id, engine_id)
    WHERE engine_id IS NOT NULL AND status = 'APPROVED';

-- ======================================================================
-- 4. সব FK composite করা (আগে পুরনো FK ফেলা, তারপর composite যোগ)
--    তালিকা live constraint dump থেকে (2026-12-05), ON DELETE হুবহু।
-- ======================================================================
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT c.conname, c.conrelid::regclass::text AS tbl
          FROM pg_constraint c
         WHERE c.connamespace = 'public'::regnamespace
           AND c.contype = 'f'
           AND c.conname NOT LIKE '%\_tenant\_fk'
    LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',
                       r.tbl, r.conname);
    END LOOP;
END $$;

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            -- child, fk_col, parent, parent_col, on_delete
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
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
                        WHERE conname = r.child || '_' || r.fk_col
                                        || '_tenant_fkey') THEN
            EXECUTE format(
                'ALTER TABLE %I ADD CONSTRAINT %I '
                'FOREIGN KEY (tenant_id, %I) REFERENCES %I (tenant_id, %I) '
                'ON DELETE %s',
                r.child, r.child || '_' || r.fk_col || '_tenant_fkey',
                r.fk_col, r.parent, r.parent_col,
                CASE WHEN r.on_delete = 'SET NULL'
                     THEN 'SET NULL (' || quote_ident(r.fk_col) || ')'
                     ELSE r.on_delete END);
        END IF;
    END LOOP;
END $$;

-- ======================================================================
-- 5. Global natural-key UNIQUE/PK -> composite (tenant_id, key)
--    (FK আগেই composite, তাই পুরনো PK/unique ফেলা নিরাপদ)
-- ======================================================================
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            ('mentors','mentors_mentor_id_key'),
            ('trading_rules','trading_rules_rule_id_key'),
            ('strategies','strategies_strategy_id_key'),
            ('engines','engines_engine_id_key'),
            ('backtest_runs','backtest_runs_run_id_key'),
            ('signals','signals_signal_id_key'),
            ('order_records','order_records_client_order_id_key'),
            ('position_records','position_records_position_id_key'),
            ('journal_trades','journal_trades_trade_id_key'),
            ('jobs','jobs_job_id_key'),
            ('approvals','approvals_approval_id_key'),
            ('decisions','decisions_decision_id_key'),
            ('spaces','spaces_space_key_key'),
            ('lists','lists_list_key_key'),
            ('tasks','tasks_task_key_key'),
            ('subtasks','subtasks_subtask_key_key'),
            ('chain_events','chain_events_event_key_key'),
            ('receipts','receipts_receipt_key_key'),
            ('receipts','receipts_recipient_submission_id_key'),
            ('blockers','blockers_blocker_key_key'),
            ('decision_requests','decision_requests_request_key_key'),
            ('chat_threads','chat_threads_thread_key_key'),
            ('teams','teams_name_key')
        ) AS v(tbl, con)
    LOOP
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I',
                       r.tbl, r.con);
    END LOOP;
END $$;

-- natural-key PK table: PK composite করা
DO $$
DECLARE
    r RECORD;
    pk_cols TEXT;
BEGIN
    FOR r IN
        SELECT * FROM (VALUES
            ('device_metrics','device_key'),
            ('teams','team_key'),
            ('team_aliases','alias_normalized'),
            ('agents','agent_key'),
            ('project_milestones','milestone_key'),
            ('attention_actions','item_id')
        ) AS v(tbl, col)
    LOOP
        SELECT string_agg(a.attname, ',' ORDER BY k.ord) INTO pk_cols
          FROM pg_constraint c
          JOIN unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
            ON true
          JOIN pg_attribute a
            ON a.attrelid = c.conrelid AND a.attnum = k.attnum
         WHERE c.conrelid = ('public.' || r.tbl)::regclass
           AND c.contype = 'p';
        IF pk_cols IS DISTINCT FROM 'tenant_id,' || r.col THEN
            EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',
                           r.tbl, r.tbl || '_pkey');
            EXECUTE format(
                'ALTER TABLE %I ADD CONSTRAINT %I '
                'PRIMARY KEY (tenant_id, %I)',
                r.tbl, r.tbl || '_pkey', r.col);
        END IF;
    END LOOP;
END $$;

DO $$
DECLARE
    pk_cols TEXT;
BEGIN
    SELECT string_agg(a.attname, ',' ORDER BY k.ord) INTO pk_cols
      FROM pg_constraint c
      JOIN unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
      JOIN pg_attribute a
        ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     WHERE c.conrelid = 'public.mentor_gate_status'::regclass
       AND c.contype = 'p';
    IF pk_cols IS DISTINCT FROM 'tenant_id,mentor_id,gate' THEN
        ALTER TABLE mentor_gate_status
            DROP CONSTRAINT mentor_gate_status_pkey;
        ALTER TABLE mentor_gate_status
            ADD CONSTRAINT mentor_gate_status_pkey
            PRIMARY KEY (tenant_id, mentor_id, gate);
    END IF;
END $$;

-- ======================================================================
-- 6. Dashboard/RLS query-র composite index (tenant-leading)
-- ======================================================================
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_status_updated
    ON tasks (tenant_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_updated
    ON tasks (tenant_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tasks_tenant_list_status
    ON tasks (tenant_id, list_id, status);
CREATE INDEX IF NOT EXISTS idx_spaces_tenant_sort
    ON spaces (tenant_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_lists_tenant_sort
    ON lists (tenant_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_teams_tenant_sort
    ON teams (tenant_id, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_decision_requests_tenant_status_created
    ON decision_requests (tenant_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_decision_responses_tenant_unack
    ON decision_responses (tenant_id, acknowledged_at)
    WHERE acknowledged_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_chat_threads_tenant_sort
    ON chat_threads (tenant_id, sort_order, name)
    WHERE active;
CREATE INDEX IF NOT EXISTS idx_chat_messages_tenant_thread_created
    ON chat_messages (tenant_id, thread_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_chain_events_tenant_task_time
    ON chain_events (tenant_id, task_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_blockers_tenant_status_opened
    ON blockers (tenant_id, status, opened_at);
CREATE INDEX IF NOT EXISTS idx_audit_log_tenant_seq
    ON audit_log (tenant_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_journal_trades_tenant_entry
    ON journal_trades (tenant_id, entry_time DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_signals_tenant_ts
    ON signals (tenant_id, signal_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_tenant_status_created
    ON jobs (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attention_actions_tenant_updated
    ON attention_actions (tenant_id, updated_at DESC);

-- ======================================================================
-- 7. Sharing grant registry (Alex approval; RLS 0013-তে grant-aware)
-- ======================================================================
CREATE TABLE IF NOT EXISTS tenant_sharing_grants (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    grantor_tenant_id TEXT NOT NULL REFERENCES tenants(slug)
                      ON DELETE RESTRICT ON UPDATE CASCADE,
    grantee_tenant_id TEXT NOT NULL REFERENCES tenants(slug)
                      ON DELETE RESTRICT ON UPDATE CASCADE,
    scope_table      TEXT NOT NULL,
    access_level     TEXT NOT NULL DEFAULT 'read'
                     CHECK (access_level IN ('read','analysis','export')),
    approved_by      TEXT NOT NULL CHECK (approved_by = 'Alex'),
    approval_ref     TEXT,
    reason           TEXT,
    expires_at       TIMESTAMPTZ NOT NULL,
    revoked_at       TIMESTAMPTZ,
    revoked_by       TEXT,
    revoke_reason    TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by       TEXT NOT NULL DEFAULT 'Backend',
    CHECK (grantor_tenant_id <> grantee_tenant_id),
    CHECK (expires_at > created_at),
    CHECK (expires_at <= created_at + interval '366 days'),
    CHECK (scope_table IN (
        '*','mentors','trading_rules','strategies','engines',
        'risk_configs','backtest_runs','signals','order_records',
        'position_records','journal_trades','jobs','approvals',
        'decisions','audit_log','spaces','lists','tasks','subtasks',
        'chain_events','receipts','blockers','task_status_events',
        'decision_requests','decision_responses','device_metrics',
        'teams','team_aliases','agents','mentor_gate_status',
        'project_milestones','chat_threads','chat_messages',
        'attention_actions','attention_action_events'))
);

-- একই জোড়া+scope+level-এ একটাই active grant (duplicate নয়)
CREATE UNIQUE INDEX IF NOT EXISTS uq_sharing_grant_active
    ON tenant_sharing_grants
       (grantor_tenant_id, grantee_tenant_id, scope_table, access_level)
    WHERE revoked_at IS NULL;
-- RLS policy lookup: grantee দিক থেকে দ্রুত
CREATE INDEX IF NOT EXISTS idx_sharing_grant_grantee_lookup
    ON tenant_sharing_grants
       (grantee_tenant_id, grantor_tenant_id, scope_table)
    WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_sharing_grant_grantor
    ON tenant_sharing_grants (grantor_tenant_id, grantee_tenant_id);

CREATE OR REPLACE FUNCTION sharing_grant_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'sharing_grant_delete_forbidden: revoke ব্যবহার করুন';
    END IF;
    IF TG_OP = 'UPDATE' THEN
        -- শুধু revoke field বদলাতে পারে; grant-এর মূল শর্ত immutable
        IF NEW.grantor_tenant_id IS DISTINCT FROM OLD.grantor_tenant_id
           OR NEW.grantee_tenant_id IS DISTINCT FROM OLD.grantee_tenant_id
           OR NEW.scope_table IS DISTINCT FROM OLD.scope_table
           OR NEW.access_level IS DISTINCT FROM OLD.access_level
           OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
           OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
           OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
            RAISE EXCEPTION 'sharing_grant_immutable: শুধু revoke করা যায়';
        END IF;
        IF OLD.revoked_at IS NOT NULL
           AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
            RAISE EXCEPTION 'sharing_grant_already_revoked';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sharing_grant_guard ON tenant_sharing_grants;
CREATE TRIGGER trg_sharing_grant_guard
    BEFORE UPDATE OR DELETE ON tenant_sharing_grants
    FOR EACH ROW EXECUTE FUNCTION sharing_grant_guard();

CREATE OR REPLACE FUNCTION sharing_grant_audit() RETURNS trigger AS $$
BEGIN
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (
        NEW.grantor_tenant_id,
        CASE WHEN TG_OP = 'UPDATE'
             THEN coalesce(NEW.revoked_by, 'Alex')
             ELSE NEW.approved_by END,
        CASE WHEN TG_OP = 'UPDATE' THEN 'TENANT_GRANT_REVOKED'
             ELSE 'TENANT_GRANT_CREATED' END,
        'tenant_sharing_grants', NEW.id::text,
        CASE WHEN TG_OP = 'UPDATE'
             THEN jsonb_build_object('revoked_at', OLD.revoked_at)
             ELSE NULL END,
        jsonb_build_object(
            'grantor', NEW.grantor_tenant_id,
            'grantee', NEW.grantee_tenant_id,
            'scope_table', NEW.scope_table,
            'access_level', NEW.access_level,
            'expires_at', NEW.expires_at,
            'revoked_at', NEW.revoked_at,
            'approval_ref', NEW.approval_ref),
        now(), 'migration-0012-sharing-grant');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sharing_grant_audit ON tenant_sharing_grants;
CREATE TRIGGER trg_sharing_grant_audit
    AFTER INSERT OR UPDATE ON tenant_sharing_grants
    FOR EACH ROW EXECUTE FUNCTION sharing_grant_audit();

-- ======================================================================
-- 8. Tenant-aware helper: resolve_team + status event + board view
-- ======================================================================
DROP FUNCTION IF EXISTS resolve_team(TEXT);
CREATE OR REPLACE FUNCTION resolve_team(p TEXT, p_tenant TEXT DEFAULT 'adiba')
RETURNS TEXT AS $$
    SELECT COALESCE(
        (SELECT team_key FROM team_aliases
          WHERE tenant_id = p_tenant
            AND alias_normalized = normalize_team_name(p)),
        (SELECT team_key FROM teams
          WHERE tenant_id = p_tenant
            AND (normalize_team_name(name) = normalize_team_name(p)
                 OR team_key = normalize_team_name(p))));
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION board_record_status_change() RETURNS trigger AS $$
BEGIN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO task_status_events(tenant_id, task_id, from_status,
                                       to_status, actor)
        VALUES (NEW.tenant_id, NEW.id, OLD.status, NEW.status,
                NEW.created_by);
        IF NEW.status = 'সম্পন্ন' AND NEW.completed_at IS NULL THEN
            NEW.completed_at = now();
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- View: tenant_id শেষে (positional consumer ভাঙে না), security_invoker
-- যাতে RLS/grant invoker-এর হয় (view owner দিয়ে bypass নয়)
CREATE OR REPLACE VIEW board_task_overview
    WITH (security_invoker = true) AS
SELECT s.name AS space, l.name AS list, t.task_key, t.title, t.status,
       t.assignee_team, t.assignee_agent, t.device, t.gate, t.priority,
       t.progress_pct, t.evidence_link, t.source_ref,
       t.created_at, t.updated_at,
       (SELECT count(*) FROM blockers b
         WHERE b.tenant_id = t.tenant_id AND b.task_id = t.id
           AND b.status = 'OPEN') AS open_blockers,
       (SELECT count(*) FROM receipts r
         WHERE r.tenant_id = t.tenant_id AND r.task_id = t.id) AS receipts,
       t.tenant_id
FROM tasks t
JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

-- API role: registry পড়া (RLS 0013-তে filter), লেখা নয়
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON tenants, tenant_sharing_grants TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON tenants, tenant_sharing_grants
            FROM adiba_api;
        GRANT SELECT ON board_task_overview TO adiba_api;
    END IF;
END $$;
REVOKE ALL ON tenants, tenant_sharing_grants FROM PUBLIC;

COMMIT;
