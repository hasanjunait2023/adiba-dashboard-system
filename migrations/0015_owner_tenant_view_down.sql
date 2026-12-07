-- 0015_owner_tenant_view_down.sql — 0015 উল্টানো: 0013-এর unscoped
-- owner policy ফেরত + adiba_api থেকে adiba_owner_view REVOKE
-- (API দিয়ে All আবার অসম্ভব, ধাপ ২-এর অবস্থা)।

BEGIN;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles
                    WHERE rolname = 'adiba_owner_view') THEN
        CREATE ROLE adiba_owner_view NOLOGIN NOBYPASSRLS;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api')
       AND pg_has_role('adiba_api', 'adiba_owner_view', 'MEMBER') THEN
        BEGIN
            EXECUTE 'REVOKE adiba_owner_view FROM adiba_api';
        EXCEPTION WHEN insufficient_privilege THEN
            RAISE NOTICE 'REVOKE postgres দিয়ে করতে হবে (setup script উল্টো)';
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
    owner_expr TEXT :=
        '(SELECT current_setting(''app.owner_view'', true) = ''on'' '
        'AND pg_has_role(session_user::text, ''adiba_owner_view'', '
        '''MEMBER''))';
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
