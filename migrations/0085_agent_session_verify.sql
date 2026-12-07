-- ======================================================================
-- 0085 — Agent dashboard session verify দরজা (Zara Kanban blocked
--        2026-12-06: board sign-in-এ saved login মেলেনি; owner
--        credential sharing নয় — agent নিজের Bearer token বদলে
--        স্বল্পমেয়াদি tenant-scoped read-only session cookie পাবে)
-- Board: zara-report-backend-frontend-db-dev-20261206
--
-- নকশা:
-- * app.py POST /api/v1/agent-session: Bearer token যাচাইয়ের পর
--   HMAC-signed cookie (শুধু token_id + expiry; tenant/agent/scope
--   cookie-তে claim নয়)।
-- * প্রতি request-এ এই দরজা token_id দিয়ে fresh যাচাই: token
--   revoked/expired, tenant/agent suspended হলে সঙ্গে সঙ্গে NULL
--   (401) — cookie-র মেয়াদ থাকলেও নয়। Cache নেই।
-- * token_id জানলেই ডাকা যায় না বাইরে থেকে: EXECUTE শুধু
--   adiba_api, আর app HMAC signature যাচাই ছাড়া এই দরজা ডাকে না।
-- * Scope ছাঁটাই (read:own/brain:read মাত্র) app.py-তে; DB আসল
--   scope ফেরত দেয়, app intersection নেয়।
-- পূর্বশর্ত: 0014 (agent_tokens + verify_agent_token)।
-- ======================================================================

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.agent_tokens') IS NULL THEN
        RAISE EXCEPTION '0085 পূর্বশর্ত ব্যর্থ: আগে 0014 apply করুন';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION verify_agent_session(p_token_id UUID)
RETURNS JSONB AS $$
DECLARE
    r RECORD;
BEGIN
    PERFORM set_config('app.access_door', 'on', true);
    IF p_token_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT t.id, t.tenant_id, t.agent_key, t.scopes,
           t.rate_limit_per_min, t.last_used_at
      INTO r
      FROM agent_tokens t
      JOIN tenants tn ON tn.slug = t.tenant_id AND tn.status = 'active'
      JOIN agents a ON a.tenant_id = t.tenant_id
                   AND a.agent_key = t.agent_key AND a.status = 'active'
     WHERE t.id = p_token_id
       AND t.status = 'active'
       AND t.expires_at > now();
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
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

REVOKE ALL ON FUNCTION verify_agent_session(UUID) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION verify_agent_session(UUID)
            TO adiba_api;
    END IF;
END $$;

COMMIT;
