-- 0015_owner_tenant_view.sql — A-to-Z ধাপ ৪: Dashboard tenant toggle
-- + All view (2026-12-05)। Planning §৬: topbar Tenant card
-- (Adiba/Brother/All), All-এ tenant badge, SSE tenant channel।
--
-- নিরাপত্তা নকশা (owner-kind gate):
-- * app.owner_view='on' API শুধু Alex owner cookie session-এ বসায়
--   (principal kind='owner'); agent Bearer token-এ কখনো নয় —
--   read:all scope থাকলেও নয় (ধাপ ৩ report-এর সতর্কতা)।
-- * এই migration adiba_api-কে adiba_owner_view role-এর member করে,
--   যাতে owner session-এর SELECT owner policy দিয়ে যেতে পারে।
--   GUC off (default + API প্রতি transaction-এ স্পষ্ট off বসায়)
--   থাকলে membership কোনো অতিরিক্ত row খোলে না।
-- * Owner policy এখন tenant-scoped: app.tenant_id='all' (বা খালি)
--   হলে সব tenant, নির্দিষ্ট slug হলে শুধু সেই tenant-এর row।
--   ফলে toggle-এর প্রতিটা view-ই RLS-এ বাঁধা, aggregate-ও ঠিক।
-- * লেখা অপরিবর্তিত: owner_view='on' থাকলে write policy বন্ধ
--   (0013 write_expr) — All/অন্য-tenant view read-only।
-- Down: 0015_owner_tenant_view_down.sql (0013 policy ফেরত + REVOKE)।

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles
                    WHERE rolname = 'adiba_owner_view') THEN
        CREATE ROLE adiba_owner_view NOLOGIN NOBYPASSRLS;
    END IF;
    -- Role membership cluster-level: migration user (adiba)-র ADMIN
    -- option না থাকলে setup_tenant_roles.sh (postgres) grant করে —
    -- এখানে চেষ্টা, ব্যর্থ হলে notice (policy তবু বসে; membership
    -- ছাড়া owner view fail-closed খালি, ফাঁস নয়)।
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api')
       AND NOT pg_has_role('adiba_api', 'adiba_owner_view', 'MEMBER') THEN
        BEGIN
            EXECUTE 'GRANT adiba_owner_view TO adiba_api';
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'adiba_owner_view grant setup_tenant_roles.sh দিয়ে করতে হবে';
        END;
    END IF;
END $$;

-- 34 tenant table-এর tenant_select_own policy নতুন scoped owner
-- expression দিয়ে আবার তৈরি (বাকি policy 0013-এর মতোই অপরিবর্তিত,
-- শুধু SELECT own বদলায় — audit_log-এর বিশেষ রূপসহ)।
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
    ops_expr TEXT :=
        '(SELECT session_user = ''adiba'' OR '
        'pg_has_role(session_user::text, ''adiba_ops'', ''MEMBER''))';
    tenant_expr TEXT :=
        '(SELECT nullif(current_setting(''app.tenant_id'', true), ''''))';
    member_expr TEXT :=
        '(SELECT EXISTS (SELECT 1 FROM pg_roles '
        'WHERE rolname = ''tenant_'' || nullif('
        'current_setting(''app.tenant_id'', true), '''') '
        'AND pg_has_role(session_user::text, rolname, ''MEMBER'')))';
    -- Scoped owner: owner_view on + role membership + tenant মিল
    -- ('all'/খালি = সব tenant; slug = শুধু সেই tenant)।
    owner_expr TEXT :=
        '((SELECT current_setting(''app.owner_view'', true) = ''on'' '
        'AND pg_has_role(session_user::text, ''adiba_owner_view'', '
        '''MEMBER'')) AND (' || tenant_expr || ' IS NULL OR '
        || tenant_expr || ' = ''all'' OR tenant_id = '
        || tenant_expr || '))';
    own_expr TEXT;
BEGIN
    own_expr := ops_expr || ' OR ' || owner_expr
        || ' OR (tenant_id = ' || tenant_expr
        || ' AND ' || member_expr || ')';
    FOREACH t IN ARRAY tables LOOP
        EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
        IF t = 'audit_log' THEN
            EXECUTE format(
                'CREATE POLICY tenant_select_own ON %I FOR SELECT '
                'USING ((%s) OR (current_user = %L AND '
                'current_setting(%L, true) = %L))',
                t, own_expr, 'adiba', 'app.audit_chain', 'on');
            EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
            EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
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
        END IF;
    END LOOP;
END $$;

COMMIT;
