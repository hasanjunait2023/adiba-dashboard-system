-- ======================================================================
-- 0016 — A-to-Z ধাপ ৫: cross-task bus (agent ↔ agent কাজ) + pair
--        kill-switch + tenant suspend দরজা
-- তারিখ: 2026-12-05 · Device: new_vps
-- Board: a-to-z-step5-brother-crosstask-20261205 · Gate: Mama
--
-- Alex সংশোধন (ধাপ ৫): Brother read-only নয় — নিজের ঘরে লেখা হ্যাঁ
-- (read:own, write:own, decision:submit, brain:read,
-- brain:write-inbox); অন্যের data শুধু Alex approval grant-এ।
-- task:delegate brother token-এ নেই (planning §৫: ভাই শুধু গ্রহণ) —
-- accept/reject/done write:own scope-এ, নতুন delegate task:delegate-এ।
--
-- নকশা:
-- * cross_tasks: from_tenant/to_tenant/title/body/status
--   (pending/accepted/rejected/done)। সরাসরি অন্যের table-এ লেখা নয়;
--   accept/reject/done শুধু receiver tenant-এর সিদ্ধান্ত।
-- * Tier C trigger কাঠামোগতভাবে অসম্ভব: trading/tier_c/account/cost
--   field-ই নেই, engine/order FK নেই, trading scope catalog-এ নেই
--   (0014), endpoint নেই। অতিরিক্ত CHECK: machine-trigger marker
--   (tier_c:=, execute_trade, place_order, open/close_position)
--   title/body-তে নিষেধ — bus কাজের বার্তা, execution command নয়।
-- * RLS FORCE: sender+receiver শুধু দেখবে (GUC tenant + tenant_<slug>
--   role membership, 0013 ধাঁচ); তৃতীয় tenant ০ row। Owner view
--   scoped (0015 ধাঁচ: 'all' সব, slug হলে সেই tenant জড়িত row)।
--   সরাসরি লেখা ops/definer মাত্র; adiba_api শুধু SELECT + দরজা
--   EXECUTE।
-- * Pair kill-switch: cross_task_pair_blocks — Alex যেকোনো জোড়ার
--   bus বন্ধ করতে পারেন (দুই দিকেই); tenant suspend করলে token
--   verify NULL (0014) → API 401, আর create দরজাও suspended
--   sender/receiver refuse করে।
-- * সব লেখা সরু SECURITY DEFINER দরজা দিয়ে + audit_log hash-chain
--   entry (tenant+actor)। Admin দরজা শুধু app.actor='Alex'।
-- পূর্বশর্ত: 0012/0013/0014/0015।
-- Down: 0016_cross_tasks_down.sql।
-- ======================================================================

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.tenants') IS NULL
       OR to_regclass('public.agent_tokens') IS NULL THEN
        RAISE EXCEPTION '0016 পূর্বশর্ত ব্যর্থ: আগে 0012-0015 apply করুন';
    END IF;
END $$;

-- ----------------------------------------------------------------------
-- 1. cross_tasks bus
-- ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cross_tasks (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    from_tenant  TEXT NOT NULL REFERENCES tenants(slug)
                 ON DELETE RESTRICT ON UPDATE CASCADE,
    from_agent   TEXT NOT NULL,
    to_tenant    TEXT NOT NULL REFERENCES tenants(slug)
                 ON DELETE RESTRICT ON UPDATE CASCADE,
    to_agent     TEXT,
    title        TEXT NOT NULL
                 CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
    body         TEXT NOT NULL DEFAULT ''
                 CHECK (char_length(body) <= 4000),
    status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','accepted','rejected','done')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at   TIMESTAMPTZ,
    decided_by   TEXT,
    CHECK (from_tenant <> to_tenant),
    CHECK ((status = 'pending') = (decided_at IS NULL)),
    -- Tier C machine-trigger marker নিষেধ (কাঠামোগত সীমার ওপর বাড়তি)
    CHECK (title !~* '(tier[_ -]?c\s*[:=]|execute[_ -]?trade|'
                      'place[_ -]?order|open[_ -]?position|'
                      'close[_ -]?position)'),
    CHECK (body !~* '(tier[_ -]?c\s*[:=]|execute[_ -]?trade|'
                     'place[_ -]?order|open[_ -]?position|'
                     'close[_ -]?position)'),
    FOREIGN KEY (from_tenant, from_agent)
        REFERENCES agents(tenant_id, agent_key)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (to_tenant, to_agent)
        REFERENCES agents(tenant_id, agent_key)
        ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_cross_tasks_from
    ON cross_tasks (from_tenant, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cross_tasks_to_status
    ON cross_tasks (to_tenant, status, created_at DESC);

-- ----------------------------------------------------------------------
-- 2. Pair kill-switch registry (canonical জোড়া: tenant_a < tenant_b)
-- ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cross_task_pair_blocks (
    tenant_a   TEXT NOT NULL REFERENCES tenants(slug)
               ON DELETE RESTRICT ON UPDATE CASCADE,
    tenant_b   TEXT NOT NULL REFERENCES tenants(slug)
               ON DELETE RESTRICT ON UPDATE CASCADE,
    reason     TEXT,
    blocked_by TEXT NOT NULL DEFAULT 'Alex',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_a, tenant_b),
    CHECK (tenant_a < tenant_b)
);

-- ----------------------------------------------------------------------
-- 3. RLS FORCE — sender+receiver শুধু; owner scoped; লেখা ops/definer
-- ----------------------------------------------------------------------
ALTER TABLE cross_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE cross_tasks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select ON cross_tasks;
DROP POLICY IF EXISTS tenant_insert ON cross_tasks;
DROP POLICY IF EXISTS tenant_update ON cross_tasks;
DROP POLICY IF EXISTS tenant_delete ON cross_tasks;
CREATE POLICY tenant_select ON cross_tasks FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR ((SELECT current_setting('app.owner_view', true) = 'on'
            AND pg_has_role(session_user::text, 'adiba_owner_view',
                            'MEMBER'))
        AND ((SELECT nullif(current_setting('app.tenant_id', true), ''))
                 IS NULL
             OR (SELECT nullif(current_setting('app.tenant_id', true), ''))
                 = 'all'
             OR (SELECT nullif(current_setting('app.tenant_id', true), ''))
                 IN (from_tenant, to_tenant)))
    OR ((SELECT nullif(current_setting('app.tenant_id', true), ''))
            IN (from_tenant, to_tenant)
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON cross_tasks FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_update ON cross_tasks FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_delete ON cross_tasks FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')));

ALTER TABLE cross_task_pair_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE cross_task_pair_blocks FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select ON cross_task_pair_blocks;
DROP POLICY IF EXISTS tenant_insert ON cross_task_pair_blocks;
DROP POLICY IF EXISTS tenant_update ON cross_task_pair_blocks;
DROP POLICY IF EXISTS tenant_delete ON cross_task_pair_blocks;
CREATE POLICY tenant_select ON cross_task_pair_blocks FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR current_user = 'adiba'
    OR ((SELECT nullif(current_setting('app.tenant_id', true), ''))
            IN (tenant_a, tenant_b)
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON cross_task_pair_blocks FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_update ON cross_task_pair_blocks FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_delete ON cross_task_pair_blocks FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba');

-- Tenant suspend দরজা (definer) tenants update করতে পারবে; সরাসরি
-- adiba_api session আগের মতোই ops ছাড়া পারবে না (0014 grant ধাঁচ)।
DROP POLICY IF EXISTS tenant_update ON tenants;
CREATE POLICY tenant_update ON tenants FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');

-- ----------------------------------------------------------------------
-- 4. Notify: দুই tenant-এর SSE channel-এই (payload tenant:table:op:id)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cross_task_notify() RETURNS trigger AS $$
DECLARE
    r RECORD;
BEGIN
    r := COALESCE(NEW, OLD);
    PERFORM pg_notify('board_events',
        r.from_tenant || ':cross_tasks:' || TG_OP || ':' || r.id::text);
    PERFORM pg_notify('board_events',
        r.to_tenant || ':cross_tasks:' || TG_OP || ':' || r.id::text);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_cross_task_notify ON cross_tasks;
CREATE TRIGGER trg_cross_task_notify
    AFTER INSERT OR UPDATE ON cross_tasks
    FOR EACH ROW EXECUTE FUNCTION cross_task_notify();

-- ----------------------------------------------------------------------
-- 5. দরজা: create (sender = GUC tenant; scope API স্তরে task:delegate)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cross_task_create(
    p_to_tenant TEXT, p_to_agent TEXT, p_title TEXT, p_body TEXT,
    p_from_agent TEXT, p_actor TEXT)
RETURNS JSONB AS $$
DECLARE
    v_from TEXT := app_current_tenant();
    v_id UUID;
    v_title TEXT := btrim(coalesce(p_title, ''));
    v_body TEXT := coalesce(p_body, '');
BEGIN
    IF v_from IS NULL OR NOT app_tenant_member(v_from) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    PERFORM set_config('app.access_door', 'on', true);
    IF p_to_tenant IS NULL
       OR p_to_tenant !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_to_tenant';
    END IF;
    IF p_to_tenant = v_from THEN
        RAISE EXCEPTION 'same_tenant';
    END IF;
    IF char_length(v_title) NOT BETWEEN 1 AND 200
       OR char_length(v_body) > 4000 THEN
        RAISE EXCEPTION 'invalid_title_body';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = v_from AND status = 'active') THEN
        RAISE EXCEPTION 'tenant_suspended: %', v_from;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = p_to_tenant) THEN
        RAISE EXCEPTION 'tenant_not_found: %', p_to_tenant;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = p_to_tenant AND status = 'active') THEN
        RAISE EXCEPTION 'tenant_suspended: %', p_to_tenant;
    END IF;
    IF p_to_agent IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM agents
             WHERE tenant_id = p_to_tenant AND agent_key = p_to_agent
               AND status = 'active') THEN
        RAISE EXCEPTION 'agent_not_found: %', p_to_agent;
    END IF;
    IF EXISTS (SELECT 1 FROM cross_task_pair_blocks
                WHERE tenant_a = least(v_from, p_to_tenant)
                  AND tenant_b = greatest(v_from, p_to_tenant)) THEN
        RAISE EXCEPTION 'pair_blocked';
    END IF;
    INSERT INTO cross_tasks(from_tenant, from_agent, to_tenant, to_agent,
                            title, body)
    VALUES (v_from, p_from_agent, p_to_tenant, p_to_agent,
            v_title, v_body)
    RETURNING id INTO v_id;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_from,
            coalesce(nullif(btrim(p_actor), ''), p_from_agent),
            'CROSS_TASK_CREATED', 'cross_tasks', v_id::text, NULL,
            jsonb_build_object('from_tenant', v_from,
                               'from_agent', p_from_agent,
                               'to_tenant', p_to_tenant,
                               'to_agent', p_to_agent,
                               'title', v_title, 'status', 'pending'),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('id', v_id, 'from_tenant', v_from,
                              'from_agent', p_from_agent,
                              'to_tenant', p_to_tenant,
                              'to_agent', p_to_agent,
                              'title', v_title, 'status', 'pending');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 6. দরজা: decide — accept/reject/done শুধু receiver tenant
--    (scope API স্তরে write:own; sender নিজের task accept পারে না)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cross_task_decide(
    p_id UUID, p_action TEXT, p_actor TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    r cross_tasks%ROWTYPE;
    v_status TEXT;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF p_action NOT IN ('accept','reject','done') THEN
        RAISE EXCEPTION 'invalid_action: %', p_action;
    END IF;
    PERFORM set_config('app.access_door', 'on', true);
    SELECT * INTO r FROM cross_tasks WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_tenant NOT IN (r.from_tenant, r.to_tenant) THEN
        -- তৃতীয় tenant-এর কাছে অস্তিত্বও ফাঁস নয়
        RAISE EXCEPTION 'cross_task_not_found';
    END IF;
    IF v_tenant <> r.to_tenant THEN
        RAISE EXCEPTION 'not_receiver';
    END IF;
    v_status := CASE p_action
                    WHEN 'accept' THEN 'accepted'
                    WHEN 'reject' THEN 'rejected'
                    ELSE 'done' END;
    IF (p_action IN ('accept','reject') AND r.status <> 'pending')
       OR (p_action = 'done' AND r.status <> 'accepted') THEN
        RAISE EXCEPTION 'invalid_transition: % -> %', r.status, v_status;
    END IF;
    UPDATE cross_tasks
       SET status = v_status, updated_at = now(),
           decided_at = CASE WHEN p_action = 'done'
                             THEN decided_at ELSE now() END,
           decided_by = coalesce(nullif(btrim(p_actor), ''), v_tenant)
     WHERE id = p_id;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor), ''), v_tenant),
            'CROSS_TASK_' || upper(v_status), 'cross_tasks', p_id::text,
            jsonb_build_object('status', r.status),
            jsonb_build_object('status', v_status,
                               'from_tenant', r.from_tenant,
                               'to_tenant', r.to_tenant,
                               'title', r.title),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('id', p_id, 'status', v_status,
                              'from_tenant', r.from_tenant,
                              'to_tenant', r.to_tenant,
                              'title', r.title);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 7. Admin দরজা (শুধু app.actor='Alex'): pair block/unblock + suspend
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_block_cross_pair(
    p_tenant_a TEXT, p_tenant_b TEXT, p_reason TEXT)
RETURNS JSONB AS $$
DECLARE
    v_a TEXT := least(p_tenant_a, p_tenant_b);
    v_b TEXT := greatest(p_tenant_a, p_tenant_b);
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_tenant_a IS NULL OR p_tenant_b IS NULL
       OR p_tenant_a = p_tenant_b THEN
        RAISE EXCEPTION 'invalid_pair';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = v_a)
       OR NOT EXISTS (SELECT 1 FROM tenants WHERE slug = v_b) THEN
        RAISE EXCEPTION 'tenant_not_found';
    END IF;
    INSERT INTO cross_task_pair_blocks(tenant_a, tenant_b, reason,
                                       blocked_by)
    VALUES (v_a, v_b, nullif(btrim(coalesce(p_reason, '')), ''), 'Alex')
    ON CONFLICT (tenant_a, tenant_b) DO UPDATE
        SET reason = EXCLUDED.reason, blocked_by = 'Alex',
            created_at = now();
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_a, 'Alex', 'CROSS_PAIR_BLOCKED',
            'cross_task_pair_blocks', v_a || ':' || v_b, NULL,
            jsonb_build_object('tenant_a', v_a, 'tenant_b', v_b,
                               'reason', p_reason),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('tenant_a', v_a, 'tenant_b', v_b,
                              'blocked', true);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_unblock_cross_pair(
    p_tenant_a TEXT, p_tenant_b TEXT)
RETURNS JSONB AS $$
DECLARE
    v_a TEXT := least(p_tenant_a, p_tenant_b);
    v_b TEXT := greatest(p_tenant_a, p_tenant_b);
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    DELETE FROM cross_task_pair_blocks
     WHERE tenant_a = v_a AND tenant_b = v_b;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'pair_block_not_found';
    END IF;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_a, 'Alex', 'CROSS_PAIR_UNBLOCKED',
            'cross_task_pair_blocks', v_a || ':' || v_b,
            jsonb_build_object('blocked', true),
            jsonb_build_object('tenant_a', v_a, 'tenant_b', v_b,
                               'blocked', false),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('tenant_a', v_a, 'tenant_b', v_b,
                              'blocked', false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Tenant kill-switch: suspend হলে ওই tenant-এর সব token verify NULL
-- (0014) → API 401 সঙ্গে সঙ্গে; reactivate-এ আবার চালু। 'adiba'
-- suspend নিষেধ (owner ঘর বন্ধ করা যাবে না এই দরজা দিয়ে)।
CREATE OR REPLACE FUNCTION admin_set_tenant_status(
    p_slug TEXT, p_status TEXT)
RETURNS JSONB AS $$
DECLARE v_old TEXT;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_status NOT IN ('active','suspended') THEN
        RAISE EXCEPTION 'invalid_status: %', p_status;
    END IF;
    IF p_slug = 'adiba' AND p_status = 'suspended' THEN
        RAISE EXCEPTION 'adiba_suspend_forbidden';
    END IF;
    SELECT status INTO v_old FROM tenants WHERE slug = p_slug FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', p_slug;
    END IF;
    UPDATE tenants SET status = p_status, updated_at = now()
     WHERE slug = p_slug;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (p_slug, 'Alex',
            CASE WHEN p_status = 'suspended'
                 THEN 'TENANT_SUSPENDED' ELSE 'TENANT_REACTIVATED' END,
            'tenants', p_slug,
            jsonb_build_object('status', v_old),
            jsonb_build_object('status', p_status),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('tenant_id', p_slug, 'status', p_status,
                              'previous_status', v_old);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 8. Privilege: PUBLIC কিছুই নয়; adiba_api SELECT + দরজা EXECUTE
-- ----------------------------------------------------------------------
REVOKE ALL ON cross_tasks FROM PUBLIC;
REVOKE ALL ON cross_task_pair_blocks FROM PUBLIC;
REVOKE ALL ON FUNCTION cross_task_notify() FROM PUBLIC;
REVOKE ALL ON FUNCTION
    cross_task_create(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION cross_task_decide(UUID,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_block_cross_pair(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_unblock_cross_pair(TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_set_tenant_status(TEXT,TEXT) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON cross_tasks, cross_task_pair_blocks TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON cross_tasks FROM adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON cross_task_pair_blocks
            FROM adiba_api;
        GRANT EXECUTE ON FUNCTION
            cross_task_create(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION cross_task_decide(UUID,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            admin_block_cross_pair(TEXT,TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_unblock_cross_pair(TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_set_tenant_status(TEXT,TEXT)
            TO adiba_api;
    END IF;
END $$;

COMMIT;
