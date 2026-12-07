-- ======================================================================
-- 0017 — Redis plan pre-steps (Alex approval 2026-12-05 15:40 +06)
-- PgBouncer app-side pooling-এর DB সঙ্গী: pg_stat_statements, overview
-- materialized summary, PostgreSQL background job queue (SKIP LOCKED),
-- PostgreSQL FTS evidence search। Redis নয়; Tier C/trade path নেই।
--
-- নিরাপত্তা:
-- * Summary/job table FORCE RLS; adiba_api শুধু SELECT + সরু দরজা।
-- * Job handler allowlist মাত্র; payload থেকে shell/SQL/trade চলবে না।
-- * Evidence view security_invoker — মূল table-এর RLS-ই দেয়াল।
-- * pg_stat_statements query text শুধু Alex owner-view দরজায়।
-- পূর্বশর্ত: 0012-0016; setup_advanced_backend.sh pre (worker role +
-- shared_preload_libraries=pg_stat_statements + PG restart)।
-- Down: 0017_advanced_backend_down.sql।
-- ======================================================================

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.tenants') IS NULL
       OR to_regclass('public.cross_tasks') IS NULL THEN
        RAISE EXCEPTION '0017 পূর্বশর্ত ব্যর্থ: আগে 0012-0016 apply করুন';
    END IF;
END $$;

CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- ----------------------------------------------------------------------
-- 1. Tenant overview materialized summary
-- ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tenant_overview_summary (
    tenant_id          TEXT PRIMARY KEY REFERENCES tenants(slug)
                       ON DELETE CASCADE ON UPDATE CASCADE,
    slug               TEXT NOT NULL,
    display_name       TEXT NOT NULL,
    kind               TEXT NOT NULL,
    status             TEXT NOT NULL,
    agents             INTEGER NOT NULL DEFAULT 0,
    agents_active      INTEGER NOT NULL DEFAULT 0,
    tasks_total        INTEGER NOT NULL DEFAULT 0,
    tasks_open         INTEGER NOT NULL DEFAULT 0,
    tasks_running      INTEGER NOT NULL DEFAULT 0,
    tasks_blocked      INTEGER NOT NULL DEFAULT 0,
    tasks_done         INTEGER NOT NULL DEFAULT 0,
    decisions_pending  INTEGER NOT NULL DEFAULT 0,
    blockers_open      INTEGER NOT NULL DEFAULT 0,
    chat_pending       INTEGER NOT NULL DEFAULT 0,
    cross_in_total     INTEGER NOT NULL DEFAULT 0,
    cross_in_pending   INTEGER NOT NULL DEFAULT 0,
    cross_out_total    INTEGER NOT NULL DEFAULT 0,
    cross_out_pending  INTEGER NOT NULL DEFAULT 0,
    refreshed_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tenant_overview_summary ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_overview_summary FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select_own ON tenant_overview_summary;
DROP POLICY IF EXISTS tenant_insert ON tenant_overview_summary;
DROP POLICY IF EXISTS tenant_update ON tenant_overview_summary;
DROP POLICY IF EXISTS tenant_delete ON tenant_overview_summary;
CREATE POLICY tenant_select_own ON tenant_overview_summary FOR SELECT USING (
    current_user = 'adiba'
    OR (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR ((SELECT current_setting('app.owner_view', true) = 'on'
            AND pg_has_role(session_user::text, 'adiba_owner_view',
                            'MEMBER'))
        AND ((SELECT nullif(current_setting('app.tenant_id', true), ''))
                 IS NULL
             OR (SELECT nullif(current_setting('app.tenant_id', true), ''))
                 = 'all'
             OR tenant_id =
                (SELECT nullif(current_setting('app.tenant_id', true), ''))))
    OR (tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON tenant_overview_summary FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_update ON tenant_overview_summary FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_delete ON tenant_overview_summary FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba');

CREATE OR REPLACE FUNCTION refresh_tenant_overview_summary()
RETURNS TIMESTAMPTZ AS $$
DECLARE
    v_refreshed_at TIMESTAMPTZ := clock_timestamp();
BEGIN
    IF session_user NOT IN ('adiba', 'adiba_worker') THEN
        RAISE EXCEPTION 'summary_refresh_forbidden';
    END IF;
    -- Worker adiba_owner_view সদস্য; aggregate পড়া owner-view read-only
    -- policy দিয়ে, লেখা এই definer দরজার current_user=adiba দিয়ে।
    PERFORM set_config('app.tenant_id', 'all', true);
    PERFORM set_config('app.owner_view', 'on', true);
    PERFORM set_config('app.actor', 'adiba-worker', true);

    DELETE FROM tenant_overview_summary;
    INSERT INTO tenant_overview_summary (
        tenant_id, slug, display_name, kind, status, agents,
        agents_active, tasks_total, tasks_open, tasks_running,
        tasks_blocked, tasks_done, decisions_pending, blockers_open,
        chat_pending, cross_in_total, cross_in_pending, cross_out_total,
        cross_out_pending, refreshed_at)
    SELECT
        t.slug, t.slug, t.display_name, t.kind, t.status,
        coalesce(a.agents, 0)::int,
        coalesce(a.agents_active, 0)::int,
        coalesce(k.tasks_total, 0)::int,
        coalesce(k.tasks_open, 0)::int,
        coalesce(k.tasks_running, 0)::int,
        coalesce(k.tasks_blocked, 0)::int,
        coalesce(k.tasks_done, 0)::int,
        coalesce(d.decisions_pending, 0)::int,
        coalesce(b.blockers_open, 0)::int,
        coalesce(c.chat_pending, 0)::int,
        coalesce(ci.cross_in_total, 0)::int,
        coalesce(ci.cross_in_pending, 0)::int,
        coalesce(co.cross_out_total, 0)::int,
        coalesce(co.cross_out_pending, 0)::int,
        v_refreshed_at
    FROM tenants t
    LEFT JOIN (
        SELECT tenant_id, count(*) AS agents,
               count(*) FILTER (WHERE status = 'active') AS agents_active
        FROM agents GROUP BY tenant_id) a ON a.tenant_id = t.slug
    LEFT JOIN (
        SELECT tenant_id, count(*) AS tasks_total,
               count(*) FILTER (WHERE status <> 'সম্পন্ন') AS tasks_open,
               count(*) FILTER (WHERE status = 'চলছে') AS tasks_running,
               count(*) FILTER (WHERE status = 'blocked') AS tasks_blocked,
               count(*) FILTER (WHERE status = 'সম্পন্ন') AS tasks_done
        FROM tasks GROUP BY tenant_id) k ON k.tenant_id = t.slug
    LEFT JOIN (
        SELECT tenant_id, count(*) AS decisions_pending
        FROM decision_requests
        WHERE status IN ('pending', 'deferred')
        GROUP BY tenant_id) d ON d.tenant_id = t.slug
    LEFT JOIN (
        SELECT tenant_id, count(*) AS blockers_open
        FROM blockers WHERE status = 'OPEN'
        GROUP BY tenant_id) b ON b.tenant_id = t.slug
    LEFT JOIN (
        SELECT tenant_id, count(*) AS chat_pending
        FROM chat_messages
        WHERE direction = 'from_alex'
          AND status IN ('sent', 'delivered')
        GROUP BY tenant_id) c ON c.tenant_id = t.slug
    LEFT JOIN (
        SELECT to_tenant, count(*) AS cross_in_total,
               count(*) FILTER (WHERE status = 'pending')
                   AS cross_in_pending
        FROM cross_tasks GROUP BY to_tenant) ci ON ci.to_tenant = t.slug
    LEFT JOIN (
        SELECT from_tenant, count(*) AS cross_out_total,
               count(*) FILTER (WHERE status = 'pending')
                   AS cross_out_pending
        FROM cross_tasks GROUP BY from_tenant) co
        ON co.from_tenant = t.slug;
    RETURN v_refreshed_at;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 2. PostgreSQL background job queue (SKIP LOCKED + lease)
-- ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS background_jobs (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        TEXT NOT NULL REFERENCES tenants(slug)
                     ON DELETE RESTRICT ON UPDATE CASCADE,
    job_type         TEXT NOT NULL CHECK (job_type IN (
                         'overview.refresh', 'evidence.maintain',
                         'diagnostic.noop')),
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb
                     CHECK (jsonb_typeof(payload) = 'object')
                     CHECK (octet_length(payload::text) <= 8192)
                     CHECK (payload::text !~* '(tier[_ -]?c\s*[:=]|'
                            'execute[_ -]?trade|place[_ -]?order|'
                            'open[_ -]?position|close[_ -]?position)'),
    status           TEXT NOT NULL DEFAULT 'queued' CHECK (status IN (
                         'queued', 'running', 'retry', 'succeeded',
                         'dead')),
    priority         INTEGER NOT NULL DEFAULT 50
                     CHECK (priority BETWEEN 0 AND 100),
    run_after        TIMESTAMPTZ NOT NULL DEFAULT now(),
    attempts         INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    max_attempts     INTEGER NOT NULL DEFAULT 3
                     CHECK (max_attempts BETWEEN 1 AND 10),
    dedupe_key       TEXT CHECK (dedupe_key IS NULL OR
                         dedupe_key ~ '^[A-Za-z0-9._:-]{1,160}$'),
    locked_by        TEXT,
    lease_token      UUID,
    locked_at        TIMESTAMPTZ,
    lease_expires_at TIMESTAMPTZ,
    last_error       TEXT CHECK (last_error IS NULL OR
                         char_length(last_error) <= 1000),
    result           JSONB CHECK (result IS NULL OR
                         octet_length(result::text) <= 8192),
    created_by       TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at     TIMESTAMPTZ,
    CHECK ((status = 'running') =
           (locked_by IS NOT NULL AND lease_token IS NOT NULL
            AND lease_expires_at IS NOT NULL)),
    CHECK ((status IN ('succeeded', 'dead')) =
           (completed_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_background_jobs_active_dedupe
    ON background_jobs (tenant_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL
      AND status IN ('queued', 'running', 'retry');
CREATE INDEX IF NOT EXISTS idx_background_jobs_claim
    ON background_jobs (priority DESC, run_after, created_at)
    WHERE status IN ('queued', 'retry', 'running');
CREATE INDEX IF NOT EXISTS idx_background_jobs_tenant_status
    ON background_jobs (tenant_id, status, created_at DESC);

ALTER TABLE background_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE background_jobs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select_own ON background_jobs;
DROP POLICY IF EXISTS tenant_insert ON background_jobs;
DROP POLICY IF EXISTS tenant_update ON background_jobs;
DROP POLICY IF EXISTS tenant_delete ON background_jobs;
CREATE POLICY tenant_select_own ON background_jobs FOR SELECT USING (
    current_user = 'adiba'
    OR (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR ((SELECT current_setting('app.owner_view', true) = 'on'
            AND pg_has_role(session_user::text, 'adiba_owner_view',
                            'MEMBER'))
        AND ((SELECT nullif(current_setting('app.tenant_id', true), ''))
                 IS NULL
             OR (SELECT nullif(current_setting('app.tenant_id', true), ''))
                 = 'all'
             OR tenant_id =
                (SELECT nullif(current_setting('app.tenant_id', true), ''))))
    OR (tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON background_jobs FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_update ON background_jobs FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_delete ON background_jobs FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba');

CREATE OR REPLACE FUNCTION enqueue_background_job(
    p_job_type TEXT, p_payload JSONB, p_dedupe_key TEXT,
    p_priority INTEGER, p_delay_seconds INTEGER,
    p_max_attempts INTEGER, p_actor TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_job background_jobs%ROWTYPE;
    v_deduped BOOLEAN := false;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF p_job_type NOT IN ('overview.refresh', 'evidence.maintain',
                          'diagnostic.noop') THEN
        RAISE EXCEPTION 'invalid_job_type';
    END IF;
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
       OR octet_length(p_payload::text) > 8192 THEN
        RAISE EXCEPTION 'invalid_payload';
    END IF;
    IF coalesce(p_priority, 50) NOT BETWEEN 0 AND 100
       OR coalesce(p_delay_seconds, 0) NOT BETWEEN 0 AND 86400
       OR coalesce(p_max_attempts, 3) NOT BETWEEN 1 AND 10 THEN
        RAISE EXCEPTION 'invalid_job_options';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = v_tenant AND status = 'active') THEN
        RAISE EXCEPTION 'tenant_suspended: %', v_tenant;
    END IF;

    IF p_dedupe_key IS NOT NULL THEN
        SELECT * INTO v_job FROM background_jobs
         WHERE tenant_id = v_tenant AND dedupe_key = p_dedupe_key
           AND status IN ('queued', 'running', 'retry')
         ORDER BY created_at DESC LIMIT 1;
        IF FOUND THEN
            v_deduped := true;
            RETURN jsonb_build_object(
                'id', v_job.id, 'tenant_id', v_job.tenant_id,
                'job_type', v_job.job_type, 'status', v_job.status,
                'deduplicated', v_deduped, 'run_after', v_job.run_after);
        END IF;
    END IF;

    INSERT INTO background_jobs (
        tenant_id, job_type, payload, priority, run_after,
        max_attempts, dedupe_key, created_by)
    VALUES (
        v_tenant, p_job_type, p_payload, coalesce(p_priority, 50),
        now() + make_interval(secs => coalesce(p_delay_seconds, 0)),
        coalesce(p_max_attempts, 3), p_dedupe_key,
        coalesce(nullif(btrim(p_actor), ''), v_tenant))
    RETURNING * INTO v_job;

    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor), ''), v_tenant),
            'BACKGROUND_JOB_ENQUEUED', 'background_jobs', v_job.id::text,
            NULL,
            jsonb_build_object('job_type', v_job.job_type,
                               'priority', v_job.priority,
                               'dedupe_key', v_job.dedupe_key),
            now(), 'background-job-queue');

    RETURN jsonb_build_object(
        'id', v_job.id, 'tenant_id', v_job.tenant_id,
        'job_type', v_job.job_type, 'status', v_job.status,
        'deduplicated', v_deduped, 'run_after', v_job.run_after);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION claim_background_job(
    p_worker_id TEXT, p_lease_seconds INTEGER DEFAULT 120)
RETURNS JSONB AS $$
DECLARE
    v_job background_jobs%ROWTYPE;
BEGIN
    IF session_user NOT IN ('adiba', 'adiba_worker') THEN
        RAISE EXCEPTION 'job_claim_forbidden';
    END IF;
    IF p_worker_id IS NULL
       OR p_worker_id !~ '^[A-Za-z0-9._:-]{1,80}$'
       OR coalesce(p_lease_seconds, 120) NOT BETWEEN 10 AND 3600 THEN
        RAISE EXCEPTION 'invalid_claim_options';
    END IF;

    -- মেয়াদোত্তীর্ণ lease-এ attempts শেষ হলে dead; নইলে আবার claimযোগ্য।
    UPDATE background_jobs
       SET status = 'dead', locked_by = NULL, lease_token = NULL,
           locked_at = NULL, lease_expires_at = NULL,
           last_error = coalesce(last_error, 'lease expired'),
           completed_at = now(), updated_at = now()
     WHERE status = 'running' AND lease_expires_at < now()
       AND attempts >= max_attempts;

    SELECT * INTO v_job
      FROM background_jobs
     WHERE attempts < max_attempts
       AND ((status IN ('queued', 'retry') AND run_after <= now())
            OR (status = 'running' AND lease_expires_at < now()))
     ORDER BY priority DESC, run_after, created_at
     FOR UPDATE SKIP LOCKED
     LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE background_jobs
       SET status = 'running', attempts = attempts + 1,
           locked_by = p_worker_id, lease_token = gen_random_uuid(),
           locked_at = now(),
           lease_expires_at = now() +
               make_interval(secs => coalesce(p_lease_seconds, 120)),
           updated_at = now()
     WHERE id = v_job.id
     RETURNING * INTO v_job;

    RETURN jsonb_build_object(
        'id', v_job.id, 'tenant_id', v_job.tenant_id,
        'job_type', v_job.job_type, 'payload', v_job.payload,
        'attempts', v_job.attempts, 'max_attempts', v_job.max_attempts,
        'lease_token', v_job.lease_token,
        'lease_expires_at', v_job.lease_expires_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION complete_background_job(
    p_id UUID, p_worker_id TEXT, p_lease_token UUID, p_result JSONB)
RETURNS JSONB AS $$
DECLARE v_job background_jobs%ROWTYPE;
BEGIN
    IF session_user NOT IN ('adiba', 'adiba_worker') THEN
        RAISE EXCEPTION 'job_complete_forbidden';
    END IF;
    IF p_result IS NOT NULL
       AND octet_length(p_result::text) > 8192 THEN
        RAISE EXCEPTION 'invalid_result';
    END IF;
    UPDATE background_jobs
       SET status = 'succeeded', result = p_result, last_error = NULL,
           locked_by = NULL, lease_token = NULL, locked_at = NULL,
           lease_expires_at = NULL, completed_at = now(),
           updated_at = now()
     WHERE id = p_id AND status = 'running'
       AND locked_by = p_worker_id AND lease_token = p_lease_token
     RETURNING * INTO v_job;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'job_lease_not_found';
    END IF;
    RETURN jsonb_build_object('id', v_job.id, 'status', v_job.status,
                              'attempts', v_job.attempts);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION fail_background_job(
    p_id UUID, p_worker_id TEXT, p_lease_token UUID, p_error TEXT)
RETURNS JSONB AS $$
DECLARE
    v_job background_jobs%ROWTYPE;
    v_dead BOOLEAN;
    v_delay INTEGER;
BEGIN
    IF session_user NOT IN ('adiba', 'adiba_worker') THEN
        RAISE EXCEPTION 'job_fail_forbidden';
    END IF;
    SELECT * INTO v_job FROM background_jobs
     WHERE id = p_id AND status = 'running'
       AND locked_by = p_worker_id AND lease_token = p_lease_token
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'job_lease_not_found';
    END IF;
    v_dead := v_job.attempts >= v_job.max_attempts;
    v_delay := least(3600,
                     15 * (2 ^ greatest(v_job.attempts - 1, 0))::int);
    UPDATE background_jobs
       SET status = CASE WHEN v_dead THEN 'dead' ELSE 'retry' END,
           run_after = CASE WHEN v_dead THEN run_after
                            ELSE now() + make_interval(secs => v_delay)
                       END,
           last_error = left(coalesce(nullif(btrim(p_error), ''),
                                      'worker error'), 1000),
           locked_by = NULL, lease_token = NULL, locked_at = NULL,
           lease_expires_at = NULL,
           completed_at = CASE WHEN v_dead THEN now() ELSE NULL END,
           updated_at = now()
     WHERE id = p_id
     RETURNING * INTO v_job;
    RETURN jsonb_build_object('id', v_job.id, 'status', v_job.status,
                              'attempts', v_job.attempts,
                              'run_after', v_job.run_after);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION maintain_evidence_indexes()
RETURNS JSONB AS $$
BEGIN
    IF session_user NOT IN ('adiba', 'adiba_worker') THEN
        RAISE EXCEPTION 'evidence_maintain_forbidden';
    END IF;
    ANALYZE tasks;
    ANALYZE subtasks;
    ANALYZE decision_requests;
    ANALYZE blockers;
    ANALYZE mentor_gate_status;
    ANALYZE project_milestones;
    ANALYZE receipts;
    ANALYZE chain_events;
    RETURN jsonb_build_object('analyzed', 8, 'at', now());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 3. FTS evidence search (generated tsvector + GIN + invoker view)
-- ----------------------------------------------------------------------
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(task_key, '') || ' ' || coalesce(title, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(evidence_link, '') || ' ' ||
            coalesce(source_ref, '')), 'B') ||
        setweight(to_tsvector('simple',
            coalesce(description, '') || ' ' || coalesce(status, '') ||
            ' ' || coalesce(assignee_team, '')), 'C')) STORED;
ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(subtask_key, '') || ' ' || coalesce(title, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(evidence_link, '')), 'B') ||
        setweight(to_tsvector('simple',
            coalesce(status, '') || ' ' ||
            coalesce(assignee_team, '')), 'C')) STORED;
ALTER TABLE decision_requests ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(request_key, '') || ' ' || coalesce(title, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(recommendation, '') || ' ' ||
            coalesce(risk_note, '')), 'B') ||
        setweight(to_tsvector('simple',
            coalesce(context, '') || ' ' ||
            coalesce(options::text, '') || ' ' ||
            coalesce(project_key, '')), 'C')) STORED;
ALTER TABLE blockers ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(blocker_key, '') || ' ' || coalesce(title, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(reason, '') || ' ' ||
            coalesce(resolution, '')), 'B') ||
        setweight(to_tsvector('simple',
            coalesce(next_action, '') || ' ' ||
            coalesce(owner, '') || ' ' || coalesce(status, '')), 'C')) STORED;
ALTER TABLE mentor_gate_status ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(mentor_id, '') || ' ' || coalesce(stage, '') ||
            ' ' || coalesce(gate, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(evidence_ref, '') || ' ' ||
            coalesce(verdict, '')), 'B') ||
        setweight(to_tsvector('simple',
            coalesce(conditions, '') || ' ' ||
            coalesce(next_action, '') || ' ' ||
            coalesce(project_key, '')), 'C')) STORED;
ALTER TABLE project_milestones ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(milestone_key, '') || ' ' ||
            coalesce(title, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(evidence_ref, '') || ' ' ||
            coalesce(verdict, '')), 'B') ||
        setweight(to_tsvector('simple',
            coalesce(stage, '') || ' ' || coalesce(next_action, '') ||
            ' ' || coalesce(project_key, '')), 'C')) STORED;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(receipt_key, '') || ' ' ||
            coalesce(recipient, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(submission_id, '') || ' ' ||
            coalesce(note, '')), 'B')) STORED;
ALTER TABLE chain_events ADD COLUMN IF NOT EXISTS search_vector TSVECTOR
    GENERATED ALWAYS AS (
        setweight(to_tsvector('simple',
            coalesce(event_key, '') || ' ' ||
            coalesce(event_type, '')), 'A') ||
        setweight(to_tsvector('simple',
            coalesce(note, '') || ' ' || coalesce(from_actor, '') ||
            ' ' || coalesce(to_actor, '')), 'B')) STORED;

CREATE INDEX IF NOT EXISTS idx_tasks_search_vector
    ON tasks USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_subtasks_search_vector
    ON subtasks USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_decision_requests_search_vector
    ON decision_requests USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_blockers_search_vector
    ON blockers USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_mentor_gate_search_vector
    ON mentor_gate_status USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_project_milestones_search_vector
    ON project_milestones USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_receipts_search_vector
    ON receipts USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_chain_events_search_vector
    ON chain_events USING GIN (search_vector);

CREATE OR REPLACE VIEW evidence_search_documents
WITH (security_invoker = true) AS
SELECT tenant_id, 'task'::text AS source_type, task_key AS source_key,
       title, evidence_link AS evidence_ref,
       left(concat_ws(E'\n', description, source_ref, status,
                      assignee_team), 4000) AS body,
       updated_at, search_vector
  FROM tasks
UNION ALL
SELECT st.tenant_id, 'subtask', st.subtask_key, st.title,
       st.evidence_link,
       left(concat_ws(E'\n', t.task_key, st.status, st.assignee_team),
            4000),
       st.updated_at, st.search_vector
  FROM subtasks st JOIN tasks t ON t.id = st.task_id
UNION ALL
SELECT tenant_id, 'decision', request_key, title, NULL,
       left(concat_ws(E'\n', context, recommendation, risk_note,
                      project_key, status), 4000),
       updated_at, search_vector
  FROM decision_requests
UNION ALL
SELECT tenant_id, 'blocker', blocker_key, title, NULL,
       left(concat_ws(E'\n', reason, next_action, resolution, status),
            4000),
       updated_at, search_vector
  FROM blockers
UNION ALL
SELECT tenant_id, 'mentor_gate', mentor_id || ':' || project_key,
       mentor_id || ' — ' || stage, evidence_ref,
       left(concat_ws(E'\n', gate, verdict, conditions, next_action),
            4000),
       updated_at, search_vector
  FROM mentor_gate_status
UNION ALL
SELECT tenant_id, 'milestone', milestone_key, title, evidence_ref,
       left(concat_ws(E'\n', project_key, stage, verdict, next_action),
            4000),
       updated_at, search_vector
  FROM project_milestones
UNION ALL
SELECT tenant_id, 'receipt', receipt_key,
       'Receipt — ' || recipient, submission_id,
       left(concat_ws(E'\n', note, recipient, submission_id), 4000),
       submitted_at, search_vector
  FROM receipts
UNION ALL
SELECT tenant_id, 'chain_event', event_key, event_type, NULL,
       left(concat_ws(E'\n', note, from_actor, to_actor), 4000),
       occurred_at, search_vector
  FROM chain_events;

CREATE OR REPLACE FUNCTION search_evidence(p_query TEXT, p_limit INTEGER)
RETURNS TABLE (
    tenant_id TEXT, source_type TEXT, source_key TEXT, title TEXT,
    evidence_ref TEXT, snippet TEXT, rank REAL,
    updated_at TIMESTAMPTZ)
AS $$
DECLARE
    v_query TSQUERY;
    v_limit INTEGER := least(greatest(coalesce(p_limit, 20), 1), 100);
BEGIN
    IF p_query IS NULL OR char_length(btrim(p_query)) NOT BETWEEN 2 AND 200 THEN
        RAISE EXCEPTION 'invalid_search_query';
    END IF;
    v_query := websearch_to_tsquery('simple', btrim(p_query));
    IF v_query::text = '' THEN
        RETURN;
    END IF;
    RETURN QUERY
    SELECT d.tenant_id, d.source_type, d.source_key, d.title,
           d.evidence_ref,
           ts_headline('simple',
               coalesce(nullif(d.body, ''), d.title), v_query,
               'StartSel=<<, StopSel=>>, MaxFragments=2, '
               'MaxWords=28, MinWords=8') AS snippet,
           ts_rank_cd(d.search_vector, v_query) AS rank,
           d.updated_at
      FROM evidence_search_documents d
     WHERE d.search_vector @@ v_query
     ORDER BY rank DESC, d.updated_at DESC NULLS LAST
     LIMIT v_limit;
END;
$$ LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public;

-- ----------------------------------------------------------------------
-- 4. pg_stat_statements owner-only snapshot
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION owner_pg_stat_snapshot(p_limit INTEGER)
RETURNS JSONB AS $$
DECLARE v_rows JSONB;
BEGIN
    IF current_setting('app.actor', true) IS DISTINCT FROM 'Alex'
       OR current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
       OR session_user NOT IN ('adiba', 'adiba_api') THEN
        RAISE EXCEPTION 'admin_forbidden';
    END IF;
    SELECT coalesce(jsonb_agg(row_to_json(q)::jsonb
                              ORDER BY q.total_exec_time_ms DESC),
                    '[]'::jsonb)
      INTO v_rows
      FROM (
        SELECT queryid::text AS queryid, calls,
               round(total_exec_time::numeric, 3) AS total_exec_time_ms,
               round(mean_exec_time::numeric, 3) AS mean_exec_time_ms,
               round(max_exec_time::numeric, 3) AS max_exec_time_ms,
               rows, shared_blks_hit, shared_blks_read,
               left(query, 500) AS query
          FROM pg_stat_statements
         WHERE dbid = (SELECT oid FROM pg_database
                        WHERE datname = current_database())
         ORDER BY total_exec_time DESC
         LIMIT least(greatest(coalesce(p_limit, 20), 1), 100)
      ) q;
    RETURN jsonb_build_object(
        'database', current_database(),
        'stats_reset', (SELECT stats_reset
                          FROM pg_stat_statements_info),
        'queries', v_rows);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 5. Privilege: PUBLIC কিছুই নয়; API SELECT/দরজা, worker claim/refresh
-- ----------------------------------------------------------------------
REVOKE ALL ON tenant_overview_summary FROM PUBLIC;
REVOKE ALL ON background_jobs FROM PUBLIC;
REVOKE ALL ON evidence_search_documents FROM PUBLIC;
REVOKE ALL ON FUNCTION refresh_tenant_overview_summary() FROM PUBLIC;
REVOKE ALL ON FUNCTION
    enqueue_background_job(TEXT,JSONB,TEXT,INTEGER,INTEGER,INTEGER,TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION claim_background_job(TEXT,INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION
    complete_background_job(UUID,TEXT,UUID,JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION fail_background_job(UUID,TEXT,UUID,TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION maintain_evidence_indexes() FROM PUBLIC;
REVOKE ALL ON FUNCTION search_evidence(TEXT,INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION owner_pg_stat_snapshot(INTEGER) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON tenant_overview_summary, background_jobs,
            evidence_search_documents TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON tenant_overview_summary
            FROM adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON background_jobs FROM adiba_api;
        GRANT EXECUTE ON FUNCTION
            enqueue_background_job(TEXT,JSONB,TEXT,INTEGER,INTEGER,
                                   INTEGER,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION search_evidence(TEXT,INTEGER)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION owner_pg_stat_snapshot(INTEGER)
            TO adiba_api;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_worker') THEN
        GRANT SELECT ON tenant_overview_summary, background_jobs,
            evidence_search_documents TO adiba_worker;
        GRANT EXECUTE ON FUNCTION refresh_tenant_overview_summary()
            TO adiba_worker;
        GRANT EXECUTE ON FUNCTION
            enqueue_background_job(TEXT,JSONB,TEXT,INTEGER,INTEGER,
                                   INTEGER,TEXT) TO adiba_worker;
        GRANT EXECUTE ON FUNCTION claim_background_job(TEXT,INTEGER)
            TO adiba_worker;
        GRANT EXECUTE ON FUNCTION
            complete_background_job(UUID,TEXT,UUID,JSONB)
            TO adiba_worker;
        GRANT EXECUTE ON FUNCTION
            fail_background_job(UUID,TEXT,UUID,TEXT) TO adiba_worker;
        GRANT EXECUTE ON FUNCTION maintain_evidence_indexes()
            TO adiba_worker;
        GRANT EXECUTE ON FUNCTION search_evidence(TEXT,INTEGER)
            TO adiba_worker;
    END IF;
END $$;

COMMIT;
