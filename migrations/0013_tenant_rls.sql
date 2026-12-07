-- 0013_tenant_rls.sql — A-to-Z ধাপ ২: FORCE RLS + grant-aware দেয়াল
-- (2026-12-05; Gate: Mama pack বাধ্যতামূলক)
-- Planning: A-TO-Z-CONTROL-DEEP-PLANNING-2026-12-05.md §৪
--           + Alex সংশোধন ~14:42: default দেয়াল, কিন্তু Alex approval
--           দিলে অন্য agent data দেখতে/analysis/report/export করতে
--           পারবে — tenant_sharing_grants (0012) দিয়ে scope-বাঁধা
--           SELECT; grant ছাড়া ০ row, revoke/expiry-তে আবার ০।
--
-- দেয়ালের স্তর (fail-closed):
-- 1. ENABLE + FORCE ROW LEVEL SECURITY সব table-এ (schema_migrations
--    সহ — সেখানে ops-only policy)। Table owner-ও policy-র নিচে।
-- 2. Tenant বাঁধা role membership-এ: session শুধু সেই tenant-এর data
--    দেখে যার tenant_<slug> role-এর সদস্য সে। app.tenant_id ভুল set
--    করলেও অন্য tenant ০ row (GUC একা বিশ্বাস নয়)।
-- 3. Sharing grant: active (revoke হয়নি, expiry পার হয়নি) grant
--    থাকলে grantee শুধু scope_table-এর row SELECT করতে পারে।
--    read/analysis/export সবই DB-তে SELECT-only; লেখা grant দিয়ে
--    কখনো নয়। '*' scope সব table — সুপারিশ explicit scope।
-- 4. Owner All view: app.owner_view='on' + adiba_owner_view role
--    সদস্যপদ দুটোই লাগে, শুধু SELECT (owner_view on থাকলে লেখা
--    policy বন্ধ)। adiba_api ওই role-এর সদস্য নয় — API দিয়ে All
--    অসম্ভব।
-- 5. Ops: adiba account / adiba_ops সদস্য (board CLI, collector,
--    pg_dump backup) — table owner হিসেবে এমনিতেই DDL পারে, RLS
--    owner-কে আটকাতে পারে না; সৎ সীমা। বাইরের কেউ ops নয়।
-- 6. SECURITY DEFINER দরজা tenant-aware: app.tenant_id বাধ্যতামূলক,
--    row-এর tenant মিলতেই হবে, সব insert-এ tenant_id স্পষ্ট।
-- পূর্বশর্ত: backend/deploy/setup_tenant_roles.sh (cluster role)।
-- Down/rollback: 0013_tenant_rls_down.sql (শুধু ops; policy বন্ধ +
-- দরজা আগের রূপে)।

BEGIN;

-- পূর্বশর্ত যাচাই: role না থাকলে অর্ধেক apply নয়, শুরুতেই থামো
DO $$
DECLARE r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['adiba_ops','adiba_owner_view','tenant_adiba']
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            RAISE EXCEPTION
              'role % নেই — আগে backend/deploy/setup_tenant_roles.sh চালাও', r;
        END IF;
    END LOOP;
    IF to_regclass('public.tenants') IS NULL
       OR to_regclass('public.tenant_sharing_grants') IS NULL THEN
        RAISE EXCEPTION '0012 আগে প্রয়োগ করতে হবে (tenants registry নেই)';
    END IF;
END $$;

-- ======================================================================
-- Helper function (policy-তে ব্যবহৃত; সব STABLE, search_path বাঁধা)
-- ======================================================================
CREATE OR REPLACE FUNCTION app_current_tenant() RETURNS TEXT AS $$
    SELECT nullif(current_setting('app.tenant_id', true), '');
$$ LANGUAGE sql STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION app_is_ops() RETURNS BOOLEAN AS $$
    SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER');
$$ LANGUAGE sql STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION app_owner_view() RETURNS BOOLEAN AS $$
    SELECT current_setting('app.owner_view', true) = 'on'
       AND pg_has_role(session_user::text, 'adiba_owner_view', 'MEMBER');
$$ LANGUAGE sql STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION app_tenant_member(p_tenant TEXT)
RETURNS BOOLEAN AS $$
    SELECT p_tenant IS NOT NULL AND EXISTS (
        SELECT 1 FROM pg_roles
         WHERE rolname = 'tenant_' || p_tenant
           AND pg_has_role(session_user::text, rolname, 'MEMBER'));
$$ LANGUAGE sql STABLE SET search_path = public;

-- ======================================================================
-- FORCE RLS + policy: 34 tenant table
-- Policy expression inline + InitPlan আকারে: ops/owner/membership/
-- grantor-তালিকা প্রতি query-তে একবার হিসাব হয়, per-row function
-- call নয়। Clone প্রমাণ (60k task): count ~13ms, board query ~25ms;
-- আগের per-row function রূপে একই query ~17s ছিল।
-- SELECT দুই permissive policy: own (ops/owner/নিজের tenant) +
-- grant (active sharing grant scope)। লেখায় grant policy নেই।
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
    -- InitPlan অংশ: (SELECT ...) uncorrelated, query-প্রতি একবার
    ops_expr TEXT :=
        '(SELECT session_user = ''adiba'' OR '
        'pg_has_role(session_user::text, ''adiba_ops'', ''MEMBER''))';
    owner_expr TEXT :=
        '(SELECT current_setting(''app.owner_view'', true) = ''on'' '
        'AND pg_has_role(session_user::text, ''adiba_owner_view'', '
        '''MEMBER''))';
    member_expr TEXT :=
        '(SELECT EXISTS (SELECT 1 FROM pg_roles '
        'WHERE rolname = ''tenant_'' || nullif('
        'current_setting(''app.tenant_id'', true), '''') '
        'AND pg_has_role(session_user::text, rolname, ''MEMBER'')))';
    tenant_expr TEXT :=
        '(SELECT nullif(current_setting(''app.tenant_id'', true), ''''))';
    own_expr TEXT;
    write_expr TEXT;
BEGIN
    own_expr := ops_expr || ' OR ' || owner_expr
        || ' OR (tenant_id = ' || tenant_expr
        || ' AND ' || member_expr || ')';
    write_expr := ops_expr
        || ' OR (current_setting(''app.owner_view'', true) '
        || 'IS DISTINCT FROM ''on'' AND tenant_id = ' || tenant_expr
        || ' AND ' || member_expr || ')';
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_select ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_select_grant ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
        IF t = 'audit_log' THEN
            -- Hash chain global: chain trigger/verify owner-context-এ
            -- (current_user=adiba) app.audit_chain GUC দিয়ে আগের row
            -- দেখে। সরাসরি adiba_api/brother session-এ current_user
            -- adiba নয়, তাই GUC set করলেও bypass নয়।
            EXECUTE format(
                'CREATE POLICY tenant_select_own ON %I FOR SELECT '
                'USING ((%s) OR (current_user = %L AND '
                'current_setting(%L, true) = %L))',
                t, own_expr, 'adiba', 'app.audit_chain', 'on');
            -- audit ইতিহাস বদল/মোছা: visible row-এ trigger স্পষ্ট
            -- ব্যর্থ করে (নীরব ০ row নয়); WITH CHECK false অতিরিক্ত
            -- দেয়াল। অদৃশ্য row এমনিতেই ছোঁয়া যায় না।
            EXECUTE format(
                'CREATE POLICY tenant_update ON %I FOR UPDATE '
                'USING (%s) WITH CHECK (false)', t, own_expr);
            EXECUTE format(
                'CREATE POLICY tenant_delete ON %I FOR DELETE '
                'USING (%s)', t, own_expr);
        ELSE
            EXECUTE format(
                'CREATE POLICY tenant_select_own ON %I FOR SELECT '
                'USING (%s)', t, own_expr);
            EXECUTE format(
                'CREATE POLICY tenant_update ON %I FOR UPDATE '
                'USING (%s) WITH CHECK (%s)', t, write_expr, write_expr);
            EXECUTE format(
                'CREATE POLICY tenant_delete ON %I FOR DELETE '
                'USING (%s)', t, write_expr);
        END IF;
        -- Sharing grant: শুধু SELECT, শুধু scope table, active grant।
        -- grantor তালিকা ARRAY subquery InitPlan-এ একবার আসে।
        EXECUTE format(
            'CREATE POLICY tenant_select_grant ON %I FOR SELECT USING ('
            'tenant_id = ANY (ARRAY(SELECT g.grantor_tenant_id '
            'FROM tenant_sharing_grants g '
            'WHERE g.grantee_tenant_id = ' || tenant_expr || ' '
            'AND g.scope_table IN (%L, ''*'') '
            'AND g.revoked_at IS NULL AND g.expires_at > now())) '
            'AND ' || member_expr || ')', t, t);
        EXECUTE format(
            'CREATE POLICY tenant_insert ON %I FOR INSERT '
            'WITH CHECK (%s)', t, write_expr);
    END LOOP;
END $$;

-- tenants registry: নিজের tenant + যারা grant দিয়েছে তাদের নাম; লেখা ops
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select ON tenants;
DROP POLICY IF EXISTS tenant_insert ON tenants;
DROP POLICY IF EXISTS tenant_update ON tenants;
DROP POLICY IF EXISTS tenant_delete ON tenants;
CREATE POLICY tenant_select ON tenants FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (SELECT current_setting('app.owner_view', true) = 'on'
        AND pg_has_role(session_user::text, 'adiba_owner_view', 'MEMBER'))
    OR ((slug = (SELECT nullif(current_setting('app.tenant_id', true), ''))
         OR slug = ANY (ARRAY(SELECT g.grantor_tenant_id
                               FROM tenant_sharing_grants g
                               WHERE g.grantee_tenant_id =
                                     (SELECT nullif(
                                         current_setting('app.tenant_id',
                                                         true), ''))
                                 AND g.revoked_at IS NULL
                                 AND g.expires_at > now())))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON tenants FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
CREATE POLICY tenant_update ON tenants FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')))
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
CREATE POLICY tenant_delete ON tenants FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')));

-- sharing grants: grantor/grantee নিজের grant দেখে; তৈরি/revoke শুধু
-- ops (Alex approval record করে Backend বসায়); delete trigger-এ নিষেধ
ALTER TABLE tenant_sharing_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_sharing_grants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select ON tenant_sharing_grants;
DROP POLICY IF EXISTS tenant_insert ON tenant_sharing_grants;
DROP POLICY IF EXISTS tenant_update ON tenant_sharing_grants;
DROP POLICY IF EXISTS tenant_delete ON tenant_sharing_grants;
CREATE POLICY tenant_select ON tenant_sharing_grants FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (SELECT current_setting('app.owner_view', true) = 'on'
        AND pg_has_role(session_user::text, 'adiba_owner_view', 'MEMBER'))
    OR ((SELECT nullif(current_setting('app.tenant_id', true), ''))
            IN (grantor_tenant_id, grantee_tenant_id)
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON tenant_sharing_grants FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
CREATE POLICY tenant_update ON tenant_sharing_grants FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')))
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
CREATE POLICY tenant_delete ON tenant_sharing_grants FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')));

-- schema_migrations: tenant data নেই, তবু FORCE RLS ops-only
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE schema_migrations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select ON schema_migrations;
DROP POLICY IF EXISTS tenant_insert ON schema_migrations;
DROP POLICY IF EXISTS tenant_update ON schema_migrations;
DROP POLICY IF EXISTS tenant_delete ON schema_migrations;
CREATE POLICY tenant_select ON schema_migrations FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (SELECT current_setting('app.owner_view', true) = 'on'
        AND pg_has_role(session_user::text, 'adiba_owner_view', 'MEMBER')));
CREATE POLICY tenant_insert ON schema_migrations FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
CREATE POLICY tenant_update ON schema_migrations FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')))
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
CREATE POLICY tenant_delete ON schema_migrations FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')));

-- ======================================================================
-- Audit chain: global chain RLS-এর নিচেও অটুট
-- ======================================================================
CREATE OR REPLACE FUNCTION audit_log_chain_insert() RETURNS trigger AS $$
DECLARE
    prev TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(727272);
    -- owner-context (definer দরজা/ops) হলে policy-র audit_chain পথে
    -- global শেষ row দেখা যায়; অন্য session-এ এই GUC bypass দেয় না
    PERFORM set_config('app.audit_chain', 'on', true);
    SELECT row_hash INTO prev FROM audit_log ORDER BY seq DESC LIMIT 1;
    NEW.prev_hash := coalesce(prev, 'GENESIS');
    NEW.row_hash := audit_row_hash(NEW.prev_hash, NEW.actor, NEW.action,
        NEW.table_name, NEW.record_id, NEW.old_value, NEW.new_value,
        NEW.acted_at, NEW.created_by);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE FUNCTION audit_chain_verify()
RETURNS TABLE (ok BOOLEAN, total BIGINT, first_broken_seq BIGINT) AS $$
DECLARE
    r RECORD;
    prev TEXT := 'GENESIS';
    expected TEXT;
    n BIGINT := 0;
BEGIN
    PERFORM set_config('app.audit_chain', 'on', true);
    FOR r IN SELECT * FROM audit_log ORDER BY seq LOOP
        n := n + 1;
        expected := audit_row_hash(prev, r.actor, r.action, r.table_name,
            r.record_id, r.old_value, r.new_value, r.acted_at, r.created_by);
        IF r.prev_hash <> prev OR r.row_hash <> expected THEN
            RETURN QUERY SELECT false, n, r.seq;
            RETURN;
        END IF;
        prev := r.row_hash;
    END LOOP;
    RETURN QUERY SELECT true, n, NULL::BIGINT;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION audit_chain_verify() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION audit_chain_verify() TO adiba_api;
    END IF;
END $$;

-- ======================================================================
-- board_notify: payload tenant:table:op:key (SSE tenant filter-এর জন্য;
-- dashboard.js শুধু refetch করে, format বদলে ভাঙে না)
-- ======================================================================
CREATE OR REPLACE FUNCTION board_notify() RETURNS trigger AS $$
DECLARE
  k TEXT;
  tn TEXT;
BEGIN
  IF TG_TABLE_NAME = 'tasks' THEN
    k := COALESCE(NEW.task_key, OLD.task_key);
  ELSE
    k := '';
  END IF;
  tn := COALESCE(to_jsonb(NEW) ->> 'tenant_id',
                 to_jsonb(OLD) ->> 'tenant_id', '');
  PERFORM pg_notify('board_events',
                    tn || ':' || TG_TABLE_NAME || ':' || TG_OP || ':' || k);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_board_notify ON tenant_sharing_grants;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
  ON tenant_sharing_grants FOR EACH ROW EXECUTE FUNCTION board_notify();

-- ======================================================================
-- SECURITY DEFINER দরজা tenant-aware (decision/chat/attention/read)
-- ======================================================================
CREATE OR REPLACE FUNCTION submit_decision(
    p_request_key TEXT,
    p_verdict     TEXT,
    p_note        TEXT,
    p_actor       TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    r decision_requests%ROWTYPE;
    resp_id UUID;
    new_status TEXT;
    v_tenant TEXT := app_current_tenant();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF p_verdict NOT IN ('approve','reject','defer','note') THEN
        RAISE EXCEPTION 'invalid_verdict: %', p_verdict;
    END IF;
    IF p_note IS NOT NULL AND length(p_note) > 4000 THEN
        RAISE EXCEPTION 'note_too_long';
    END IF;
    IF p_verdict = 'note' AND coalesce(btrim(p_note), '') = '' THEN
        RAISE EXCEPTION 'note_required';
    END IF;

    SELECT * INTO r FROM decision_requests
     WHERE tenant_id = v_tenant AND request_key = p_request_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'request_not_found: %', p_request_key;
    END IF;
    IF r.status NOT IN ('pending','deferred') THEN
        RAISE EXCEPTION 'already_decided: % (%)', p_request_key, r.status;
    END IF;

    new_status := CASE WHEN p_verdict = 'defer'
                       THEN 'deferred' ELSE 'decision_given' END;

    INSERT INTO decision_responses(tenant_id, request_id, verdict, note,
                                   decided_by)
    VALUES (v_tenant, r.id, p_verdict,
            nullif(btrim(coalesce(p_note,'')), ''),
            coalesce(nullif(btrim(p_actor),''), 'Alex'))
    RETURNING id INTO resp_id;

    UPDATE decision_requests
       SET status = new_status,
           deferred_until = CASE WHEN p_verdict = 'defer'
                                 THEN now() + interval '1 day'
                                 ELSE deferred_until END
     WHERE tenant_id = v_tenant AND id = r.id;

    IF r.task_id IS NOT NULL THEN
        INSERT INTO chain_events(tenant_id, event_key, task_id, from_actor,
                                 to_actor, event_type, note, created_by)
        VALUES (v_tenant,
                'decision:' || r.request_key || ':' ||
                substr(resp_id::text, 1, 8),
                r.task_id, coalesce(nullif(btrim(p_actor),''), 'Alex'),
                'Adiba', 'decision',
                'verdict=' || p_verdict ||
                CASE WHEN coalesce(btrim(p_note),'') <> ''
                     THEN ' | ' || left(btrim(p_note), 500) ELSE '' END,
                'dashboard')
        ON CONFLICT (tenant_id, event_key) DO NOTHING;
    END IF;

    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor),''), 'Alex'),
            CASE WHEN p_verdict = 'defer'
                 THEN 'DECISION_DEFERRED' ELSE 'DECISION_GIVEN' END,
            'decision_requests', r.request_key,
            jsonb_build_object('status', r.status),
            jsonb_build_object('status', new_status,
                               'verdict', p_verdict,
                               'note', nullif(btrim(coalesce(p_note,'')),''),
                               'tenant_id', v_tenant),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'request_key', r.request_key,
        'status', new_status,
        'verdict', p_verdict,
        'tenant_id', v_tenant,
        'response_id', resp_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION submit_chat_message(
    p_thread_key TEXT, p_body TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    mid UUID;
    v_tenant TEXT := app_current_tenant();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF coalesce(btrim(p_body),'') = '' OR length(p_body) > 4000 THEN
        RAISE EXCEPTION 'invalid_body';
    END IF;
    SELECT * INTO t FROM chat_threads
     WHERE tenant_id = v_tenant AND thread_key = p_thread_key AND active
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    INSERT INTO chat_messages(tenant_id, thread_id, direction, body, status)
    VALUES (v_tenant, t.id, 'from_alex', btrim(p_body), 'sent')
    RETURNING id INTO mid;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor),''),'Alex'), 'CHAT_MESSAGE_SENT',
            'chat_messages', mid::text, NULL,
            jsonb_build_object('thread', t.thread_key,
                               'agent', t.agent_name,
                               'tenant_id', v_tenant,
                               'body', left(btrim(p_body), 500)),
            now(), 'dashboard');
    RETURN jsonb_build_object('message_id', mid, 'thread', t.thread_key,
                              'agent', t.agent_name, 'status', 'sent',
                              'tenant_id', v_tenant);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION mark_chat_read(
    p_thread_key TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    latest TIMESTAMPTZ;
    n INT;
    v_tenant TEXT := app_current_tenant();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    SELECT * INTO t FROM chat_threads
     WHERE tenant_id = v_tenant AND thread_key = p_thread_key AND active
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    SELECT max(created_at), count(*) INTO latest, n
      FROM chat_messages
     WHERE tenant_id = v_tenant AND thread_id = t.id
       AND direction = 'to_alex'
       AND created_at > coalesce(t.last_read_at, '-infinity'::timestamptz);
    IF n = 0 THEN
        RETURN jsonb_build_object('thread', t.thread_key,
                                  'marked_read', 0,
                                  'tenant_id', v_tenant,
                                  'last_read_at', t.last_read_at);
    END IF;
    UPDATE chat_threads
       SET last_read_at = latest, updated_at = now()
     WHERE tenant_id = v_tenant AND id = t.id;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor),''),'Alex'), 'CHAT_READ',
            'chat_threads', t.id::text,
            jsonb_build_object('thread', t.thread_key,
                               'last_read_at', t.last_read_at),
            jsonb_build_object('thread', t.thread_key,
                               'tenant_id', v_tenant,
                               'last_read_at', latest,
                               'marked_read', n),
            now(), 'dashboard');
    RETURN jsonb_build_object('thread', t.thread_key,
                              'marked_read', n,
                              'tenant_id', v_tenant,
                              'last_read_at', latest);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION submit_attention_action(
    p_item_id TEXT,
    p_action TEXT,
    p_snooze_hours INT DEFAULT NULL,
    p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    actor TEXT := coalesce(nullif(btrim(p_actor), ''), 'Alex');
    until_at TIMESTAMPTZ;
    row_out attention_actions%ROWTYPE;
    v_tenant TEXT := app_current_tenant();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF p_item_id IS NULL OR p_item_id !~ '^[A-Za-z0-9:._-]{1,160}$' THEN
        RAISE EXCEPTION 'invalid_item_id';
    END IF;
    IF p_action NOT IN ('acknowledge','snooze','clear') THEN
        RAISE EXCEPTION 'invalid_action: %', p_action;
    END IF;
    IF p_action = 'snooze' THEN
        IF p_snooze_hours IS NULL
           OR p_snooze_hours NOT IN (1, 4, 24, 72) THEN
            RAISE EXCEPTION 'invalid_snooze_hours';
        END IF;
        until_at := now() + make_interval(hours => p_snooze_hours);
    END IF;

    IF p_action = 'clear' THEN
        DELETE FROM attention_actions
         WHERE tenant_id = v_tenant AND item_id = p_item_id;
    ELSIF p_action = 'acknowledge' THEN
        INSERT INTO attention_actions(tenant_id, item_id, state,
                                      acknowledged_at, acknowledged_by,
                                      updated_at)
        VALUES (v_tenant, p_item_id, 'acknowledged', now(), actor, now())
        ON CONFLICT (tenant_id, item_id) DO UPDATE
           SET state = 'acknowledged',
               acknowledged_at = now(),
               acknowledged_by = actor,
               snoozed_until = NULL,
               snoozed_by = NULL,
               updated_at = now()
        RETURNING * INTO row_out;
    ELSE
        INSERT INTO attention_actions(tenant_id, item_id, state,
                                      snoozed_until, snoozed_by, updated_at)
        VALUES (v_tenant, p_item_id, 'snoozed', until_at, actor, now())
        ON CONFLICT (tenant_id, item_id) DO UPDATE
           SET state = 'snoozed',
               snoozed_until = until_at,
               snoozed_by = actor,
               updated_at = now()
        RETURNING * INTO row_out;
    END IF;

    INSERT INTO attention_action_events(tenant_id, item_id, action, actor,
                                        snooze_until)
    VALUES (v_tenant, p_item_id, p_action, actor, until_at);

    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant, actor,
            CASE p_action WHEN 'acknowledge' THEN 'ATTENTION_ACK'
                          WHEN 'snooze' THEN 'ATTENTION_SNOOZE'
                          ELSE 'ATTENTION_CLEAR' END,
            'attention_actions', p_item_id, NULL,
            jsonb_build_object('action', p_action,
                               'tenant_id', v_tenant,
                               'snooze_until', until_at),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'item_id', p_item_id,
        'action', p_action,
        'tenant_id', v_tenant,
        'state', CASE WHEN p_action = 'clear' THEN NULL
                      ELSE row_out.state END,
        'snoozed_until', until_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- দরজা grant হুবহু আগের মতো: শুধু adiba_api EXECUTE, PUBLIC নয়
REVOKE ALL ON FUNCTION submit_decision(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION mark_chat_read(TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION submit_attention_action(TEXT,TEXT,INT,TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION submit_decision(TEXT,TEXT,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION mark_chat_read(TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            submit_attention_action(TEXT,TEXT,INT,TEXT) TO adiba_api;
        -- policy subquery-র জন্য grant registry পড়া (RLS filter করে)
        GRANT SELECT ON tenant_sharing_grants, tenants TO adiba_api;
    END IF;
END $$;

COMMIT;
