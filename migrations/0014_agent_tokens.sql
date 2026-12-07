-- ======================================================================
-- 0014 — A-to-Z ধাপ ৩: token per agent + scope matrix + revoke
--        + approval-based sharing grant admin দরজা
-- তারিখ: 2026-12-05 · Device: new_vps · Board: a-to-z-step3-agent-access-20261205
--
-- নকশা:
-- * agent_tokens: DB-তে শুধু SHA256 hash, raw কখনো নয় (একবারই
--   issue/rotate response-এ, Alex/ops-এর কাছে)। মেয়াদ বাধ্যতামূলক
--   (সর্বোচ্চ 366 দিন), revoke সঙ্গে সঙ্গে কার্যকর (verify প্রতি
--   request-এ DB lookup, cache নেই), last-used record, rate-limit
--   প্রতি token (app স্তরে প্রয়োগ, মান এখানে)।
-- * Scope catalog DB CHECK-এ বাঁধা — catalog-এর বাইরের scope issue
--   অসম্ভব। trading:* ইচ্ছাকৃতভাবে catalog-এ নেই: Tier C, কোনো
--   endpoint-ই নেই, agent token-এ issue করা যাবে না (fail-closed)।
-- * সব লেখা সরু SECURITY DEFINER দরজা দিয়ে; admin দরজা শুধু
--   app.actor='Alex' GUC থাকলে চলে (app.py শুধু owner cookie
--   session-এ বসায়; agent token request-এ actor=agent_key, তাই
--   app bug হলেও DB admin কাজ refuse করবে)।
-- * Sharing grant তৈরি/revoke-ও একই admin দরজা দিয়ে (0012-এর
--   grant registry + 0013 RLS grant-aware SELECT অপরিবর্তিত);
--   approved_by='Alex' CHECK আগের মতোই।
-- * Audit: token issue/revoke/rotate hash-chain audit_log-এ,
--   hash/raw কখনো audit-এ নয়।
-- পূর্বশর্ত: 0012 (tenants/agents composite PK) + 0013 (FORCE RLS)।
-- ======================================================================

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.tenants') IS NULL
       OR to_regclass('public.tenant_sharing_grants') IS NULL THEN
        RAISE EXCEPTION '0014 পূর্বশর্ত ব্যর্থ: আগে 0012/0013 apply করুন';
    END IF;
END $$;

-- ----------------------------------------------------------------------
-- 1. agent_tokens registry
-- ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS agent_tokens (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id        TEXT NOT NULL,
    agent_key        TEXT NOT NULL,
    label            TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 120),
    token_hash       TEXT NOT NULL UNIQUE
                     CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    scopes           TEXT[] NOT NULL CHECK (
        cardinality(scopes) >= 1
        AND scopes <@ ARRAY[
            'read:own','write:own','read:all','decision:submit',
            'task:delegate','brain:read','brain:write-inbox',
            'device:control','admin:access']::TEXT[]),
    rate_limit_per_min INT NOT NULL DEFAULT 120
                     CHECK (rate_limit_per_min BETWEEN 1 AND 10000),
    status           TEXT NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active','revoked')),
    expires_at       TIMESTAMPTZ NOT NULL,
    last_used_at     TIMESTAMPTZ,
    rotated_from     UUID REFERENCES agent_tokens(id) ON DELETE RESTRICT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by       TEXT NOT NULL DEFAULT 'Alex',
    revoked_at       TIMESTAMPTZ,
    revoked_by       TEXT,
    revoke_reason    TEXT,
    CHECK (expires_at > created_at),
    CHECK (expires_at <= created_at + interval '366 days'),
    CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
    FOREIGN KEY (tenant_id, agent_key)
        REFERENCES agents(tenant_id, agent_key)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    FOREIGN KEY (tenant_id) REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE
);

-- verify lookup: hash unique index-ই যথেষ্ট; তালিকার জন্য tenant index
CREATE INDEX IF NOT EXISTS idx_agent_tokens_tenant_agent
    ON agent_tokens (tenant_id, agent_key, status);
CREATE INDEX IF NOT EXISTS idx_agent_tokens_expiry
    ON agent_tokens (expires_at) WHERE status = 'active';

-- ----------------------------------------------------------------------
-- 2. RLS: FORCE; পড়া ops/owner/নিজের tenant; লেখা ops বা definer
--    দরজা (current_user='adiba') মাত্র। adiba_api সরাসরি লিখতে পারে না।
-- ----------------------------------------------------------------------
ALTER TABLE agent_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_tokens FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select ON agent_tokens;
DROP POLICY IF EXISTS tenant_insert ON agent_tokens;
DROP POLICY IF EXISTS tenant_update ON agent_tokens;
DROP POLICY IF EXISTS tenant_delete ON agent_tokens;
CREATE POLICY tenant_select ON agent_tokens FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (SELECT current_setting('app.owner_view', true) = 'on'
        AND pg_has_role(session_user::text, 'adiba_owner_view', 'MEMBER'))
    OR (tenant_id = (SELECT nullif(
            current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
CREATE POLICY tenant_insert ON agent_tokens FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_update ON agent_tokens FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
CREATE POLICY tenant_delete ON agent_tokens FOR DELETE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')));

-- audit_log insert: definer দরজার audit trigger অন্য tenant-এর row
-- লিখতে পারে (যেমন brother token issue-র audit) — current_user
-- 'adiba' মানে আমাদেরই SECURITY DEFINER function, সরাসরি
-- adiba_api session-এ current_user কখনো 'adiba' নয়।
DROP POLICY IF EXISTS tenant_insert ON audit_log;
CREATE POLICY tenant_insert ON audit_log FOR INSERT WITH CHECK (
    current_user = 'adiba'
    OR (SELECT session_user = 'adiba'
            OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT nullif(
                current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));

-- sharing grant admin দরজা (definer) insert/update করতে পারবে;
-- সরাসরি adiba_api session আগের মতোই ops ছাড়া পারবে না।
DROP POLICY IF EXISTS tenant_insert ON tenant_sharing_grants;
CREATE POLICY tenant_insert ON tenant_sharing_grants FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');
DROP POLICY IF EXISTS tenant_update ON tenant_sharing_grants;
CREATE POLICY tenant_update ON tenant_sharing_grants FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
           OR current_user = 'adiba')
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER'))
                OR current_user = 'adiba');

-- Access definer দরজার SELECT: verify/admin function অন্য tenant-এর
-- token/agent/tenant/grant পড়তে পারবে, কিন্তু শুধু function নিজে
-- transaction-local app.access_door='on' বসালে। সরাসরি adiba_api
-- session-এ current_user কখনো 'adiba' নয়, তাই GUC বসালেও bypass নয়।
-- (INSERT ... RETURNING-এর জন্যও এই SELECT policy লাগে; না হলে
-- অন্য tenant-এর token issue RLS-এ ব্যর্থ হতো — pen-test ধরা।)
DROP POLICY IF EXISTS definer_select ON agent_tokens;
CREATE POLICY definer_select ON agent_tokens FOR SELECT USING (
    current_user = 'adiba'
    AND current_setting('app.access_door', true) = 'on');
DROP POLICY IF EXISTS definer_select ON tenants;
CREATE POLICY definer_select ON tenants FOR SELECT USING (
    current_user = 'adiba'
    AND current_setting('app.access_door', true) = 'on');
DROP POLICY IF EXISTS definer_select ON agents;
CREATE POLICY definer_select ON agents FOR SELECT USING (
    current_user = 'adiba'
    AND current_setting('app.access_door', true) = 'on');
DROP POLICY IF EXISTS definer_select ON tenant_sharing_grants;
CREATE POLICY definer_select ON tenant_sharing_grants FOR SELECT USING (
    current_user = 'adiba'
    AND current_setting('app.access_door', true) = 'on');

-- ----------------------------------------------------------------------
-- 3. Audit trigger (hash/raw কখনো নয়)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION agent_token_audit() RETURNS trigger AS $$
BEGIN
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (
        NEW.tenant_id,
        CASE WHEN TG_OP = 'UPDATE'
             THEN coalesce(NEW.revoked_by, 'Alex')
             ELSE NEW.created_by END,
        CASE WHEN TG_OP = 'UPDATE' THEN 'AGENT_TOKEN_REVOKED'
             WHEN NEW.rotated_from IS NOT NULL
                 THEN 'AGENT_TOKEN_ROTATED_ISSUE'
             ELSE 'AGENT_TOKEN_ISSUED' END,
        'agent_tokens', NEW.id::text,
        CASE WHEN TG_OP = 'UPDATE'
             THEN jsonb_build_object('status', OLD.status)
             ELSE NULL END,
        jsonb_build_object(
            'agent_key', NEW.agent_key,
            'label', NEW.label,
            'scopes', NEW.scopes,
            'rate_limit_per_min', NEW.rate_limit_per_min,
            'expires_at', NEW.expires_at,
            'status', NEW.status,
            'revoke_reason', NEW.revoke_reason),
        now(), 'migration-0014-agent-tokens');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_agent_token_audit ON agent_tokens;
CREATE TRIGGER trg_agent_token_audit
    AFTER INSERT OR UPDATE OF status ON agent_tokens
    FOR EACH ROW EXECUTE FUNCTION agent_token_audit();

-- ----------------------------------------------------------------------
-- 4. Verify দরজা (প্রতি Bearer request; revoke/expire/suspend = NULL)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION verify_agent_token(p_hash TEXT)
RETURNS JSONB AS $$
DECLARE
    r RECORD;
BEGIN
    PERFORM set_config('app.access_door', 'on', true);
    IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN
        RETURN NULL;
    END IF;
    SELECT t.id, t.tenant_id, t.agent_key, t.scopes,
           t.rate_limit_per_min, t.last_used_at
      INTO r
      FROM agent_tokens t
      JOIN tenants tn ON tn.slug = t.tenant_id AND tn.status = 'active'
      JOIN agents a ON a.tenant_id = t.tenant_id
                   AND a.agent_key = t.agent_key AND a.status = 'active'
     WHERE t.token_hash = p_hash
       AND t.status = 'active'
       AND t.expires_at > now();
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    -- last-used: মিনিটে একবারের বেশি update নয় (hot path হালকা)
    IF r.last_used_at IS NULL
       OR r.last_used_at < now() - interval '60 seconds' THEN
        UPDATE agent_tokens SET last_used_at = now() WHERE id = r.id;
    END IF;
    RETURN jsonb_build_object(
        'token_id', r.id, 'tenant_id', r.tenant_id,
        'agent_key', r.agent_key, 'scopes', r.scopes,
        'rate_limit_per_min', r.rate_limit_per_min);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 5. Admin দরজা (শুধু app.actor='Alex'; app.py owner session-এ বসায়)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_require_alex() RETURNS VOID AS $$
BEGIN
    IF current_setting('app.actor', true) IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'admin_forbidden: শুধু Alex owner session';
    END IF;
END;
$$ LANGUAGE plpgsql STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION admin_issue_token(
    p_tenant TEXT, p_agent TEXT, p_label TEXT, p_hash TEXT,
    p_scopes TEXT[], p_expires_days INT, p_rate_limit INT)
RETURNS JSONB AS $$
DECLARE v_id UUID;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'invalid_hash';
    END IF;
    IF p_expires_days IS NULL OR p_expires_days < 1
       OR p_expires_days > 366 THEN
        RAISE EXCEPTION 'invalid_expires_days';
    END IF;
    INSERT INTO agent_tokens(tenant_id, agent_key, label, token_hash,
                             scopes, rate_limit_per_min, expires_at,
                             created_by)
    VALUES (p_tenant, p_agent, p_label, p_hash, p_scopes,
            coalesce(p_rate_limit, 120),
            now() + make_interval(days => p_expires_days), 'Alex')
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('token_id', v_id, 'tenant_id', p_tenant,
                              'agent_key', p_agent);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_rotate_token(
    p_token_id UUID, p_new_hash TEXT, p_expires_days INT)
RETURNS JSONB AS $$
DECLARE
    old RECORD;
    v_id UUID;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_new_hash !~ '^[0-9a-f]{64}$' THEN
        RAISE EXCEPTION 'invalid_hash';
    END IF;
    IF p_expires_days IS NULL OR p_expires_days < 1
       OR p_expires_days > 366 THEN
        RAISE EXCEPTION 'invalid_expires_days';
    END IF;
    SELECT * INTO old FROM agent_tokens
     WHERE id = p_token_id AND status = 'active' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'token_not_found';
    END IF;
    UPDATE agent_tokens
       SET status = 'revoked', revoked_at = now(), revoked_by = 'Alex',
           revoke_reason = 'rotated'
     WHERE id = p_token_id;
    INSERT INTO agent_tokens(tenant_id, agent_key, label, token_hash,
                             scopes, rate_limit_per_min, expires_at,
                             rotated_from, created_by)
    VALUES (old.tenant_id, old.agent_key, old.label, p_new_hash,
            old.scopes, old.rate_limit_per_min,
            now() + make_interval(days => p_expires_days),
            old.id, 'Alex')
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('token_id', v_id,
                              'rotated_from', old.id,
                              'tenant_id', old.tenant_id,
                              'agent_key', old.agent_key);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_revoke_token(
    p_token_id UUID, p_reason TEXT)
RETURNS JSONB AS $$
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    UPDATE agent_tokens
       SET status = 'revoked', revoked_at = now(), revoked_by = 'Alex',
           revoke_reason = coalesce(nullif(trim(p_reason), ''), 'revoked')
     WHERE id = p_token_id AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'token_not_found';
    END IF;
    RETURN jsonb_build_object('token_id', p_token_id, 'status', 'revoked');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_create_sharing_grant(
    p_grantor TEXT, p_grantee TEXT, p_scope_table TEXT,
    p_access_level TEXT, p_expires_days INT,
    p_approval_ref TEXT, p_reason TEXT)
RETURNS JSONB AS $$
DECLARE v_id UUID;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_expires_days IS NULL OR p_expires_days < 1
       OR p_expires_days > 366 THEN
        RAISE EXCEPTION 'invalid_expires_days';
    END IF;
    INSERT INTO tenant_sharing_grants(
        grantor_tenant_id, grantee_tenant_id, scope_table, access_level,
        approved_by, approval_ref, reason, expires_at, created_by)
    VALUES (p_grantor, p_grantee, p_scope_table,
            coalesce(p_access_level, 'read'), 'Alex',
            nullif(trim(coalesce(p_approval_ref, '')), ''),
            nullif(trim(coalesce(p_reason, '')), ''),
            now() + make_interval(days => p_expires_days), 'Alex')
    RETURNING id INTO v_id;
    RETURN jsonb_build_object('grant_id', v_id, 'grantor', p_grantor,
                              'grantee', p_grantee,
                              'scope_table', p_scope_table);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_revoke_sharing_grant(
    p_grant_id UUID, p_reason TEXT)
RETURNS JSONB AS $$
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    UPDATE tenant_sharing_grants
       SET revoked_at = now(), revoked_by = 'Alex',
           revoke_reason = coalesce(nullif(trim(p_reason), ''), 'revoked')
     WHERE id = p_grant_id AND revoked_at IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'grant_not_found';
    END IF;
    RETURN jsonb_build_object('grant_id', p_grant_id, 'status', 'revoked');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Access overview (Alex): hash কখনো বেরোয় না
CREATE OR REPLACE FUNCTION admin_access_overview()
RETURNS JSONB AS $$
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    RETURN jsonb_build_object(
        'tenants', coalesce((SELECT jsonb_agg(row_to_json(x) ORDER BY x.slug)
            FROM (SELECT slug, display_name, owner_name, kind, status
                    FROM tenants) x), '[]'::jsonb),
        'agents', coalesce((SELECT jsonb_agg(row_to_json(x)
                                ORDER BY x.tenant_id, x.agent_key)
            FROM (SELECT tenant_id, agent_key, name, kind, status
                    FROM agents) x), '[]'::jsonb),
        'tokens', coalesce((SELECT jsonb_agg(row_to_json(x)
                                ORDER BY x.created_at DESC)
            FROM (SELECT id, tenant_id, agent_key, label, scopes,
                         rate_limit_per_min, status, expires_at,
                         last_used_at, created_at, created_by,
                         revoked_at, revoked_by, revoke_reason
                    FROM agent_tokens) x), '[]'::jsonb),
        'grants', coalesce((SELECT jsonb_agg(row_to_json(x)
                                ORDER BY x.created_at DESC)
            FROM (SELECT id, grantor_tenant_id, grantee_tenant_id,
                         scope_table, access_level, approved_by,
                         approval_ref, reason, expires_at, revoked_at,
                         revoked_by, revoke_reason, created_at
                    FROM tenant_sharing_grants) x), '[]'::jsonb));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ----------------------------------------------------------------------
-- 6. Privilege: PUBLIC কিছুই নয়; adiba_api শুধু দরজা EXECUTE
-- ----------------------------------------------------------------------
REVOKE ALL ON agent_tokens FROM PUBLIC;
REVOKE ALL ON FUNCTION verify_agent_token(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app_require_alex() FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_issue_token(TEXT,TEXT,TEXT,TEXT,TEXT[],INT,INT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_rotate_token(UUID,TEXT,INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_revoke_token(UUID,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION
    admin_create_sharing_grant(TEXT,TEXT,TEXT,TEXT,INT,TEXT,TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_revoke_sharing_grant(UUID,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_access_overview() FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON agent_tokens TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON agent_tokens FROM adiba_api;
        GRANT EXECUTE ON FUNCTION verify_agent_token(TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            admin_issue_token(TEXT,TEXT,TEXT,TEXT,TEXT[],INT,INT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_rotate_token(UUID,TEXT,INT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_revoke_token(UUID,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            admin_create_sharing_grant(TEXT,TEXT,TEXT,TEXT,INT,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_revoke_sharing_grant(UUID,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_access_overview() TO adiba_api;
    END IF;
END $$;

-- board_notify: token/grant বদল SSE-তে (tenant payload; hash নয়)
DROP TRIGGER IF EXISTS trg_board_notify ON agent_tokens;
CREATE TRIGGER trg_board_notify
    AFTER INSERT OR UPDATE ON agent_tokens
    FOR EACH ROW EXECUTE FUNCTION board_notify();

COMMIT;
