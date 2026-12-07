-- 0018_agent_cards_figure_checks.sql — Similar-systems roadmap
-- (2026-12-05, Alex অনুমোদন; KB teams/research/
-- SIMILAR-SYSTEMS-KNOWLEDGE-BASE-2026-12-05.md §৯ ধাপ ১+৪)
-- * agent_cards: A2A-pattern capability registry (identity/skills/
--   security JSON)। Secret কখনো নয় — token hash-ও নয়।
-- * figure_checks: figure-check + refusal log (model-এর সংখ্যা
--   brief-এর সঙ্গে না মিললে refuse, log থাকে)। Trade path নয়।
-- দুটোতেই FORCE RLS, tenant দেয়াল 0014 pattern-এ।

BEGIN;

CREATE TABLE IF NOT EXISTS agent_cards (
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    agent_key   TEXT NOT NULL,
    card        JSONB NOT NULL,
    card_version TEXT NOT NULL DEFAULT '1.0',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, agent_key),
    CHECK (card->>'tenant' = tenant_id),
    CHECK (card->>'agent_key' = agent_key),
    CHECK (card::text !~* '(token|secret|password|private[_-]?key)')
);

CREATE TABLE IF NOT EXISTS figure_checks (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    subject     TEXT NOT NULL,
    claimed     JSONB NOT NULL DEFAULT '{}'::jsonb,
    brief       JSONB NOT NULL DEFAULT '{}'::jsonb,
    verdict     TEXT NOT NULL CHECK (verdict IN ('pass','refuse')),
    mismatches  JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by  TEXT NOT NULL DEFAULT 'Backend',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_figure_checks_tenant_created
    ON figure_checks (tenant_id, created_at DESC);

-- Seed: বিদ্যমান agent-দের card (skills পরে Ecosystem Team ভরবে)।
INSERT INTO agent_cards (tenant_id, agent_key, card)
SELECT a.tenant_id, a.agent_key, jsonb_build_object(
    'card_version', '1.0', 'tenant', a.tenant_id,
    'agent_key', a.agent_key, 'name', a.name, 'kind', a.kind,
    'status', a.status, 'skills', '[]'::jsonb,
    'security', jsonb_build_object('auth', 'bearer', 'scopes',
        '[]'::jsonb, 'rls', 'force', 'trading', 'none'),
    'endpoints', jsonb_build_object(
        'board', '/api/v1/board',
        'cross_tasks', '/api/v1/cross-tasks',
        'brain', '/api/v1/brain',
        'brain_inbox', '/api/v1/brain/inbox'))
FROM agents a
ON CONFLICT (tenant_id, agent_key) DO NOTHING;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['agent_cards','figure_checks'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_select ON %I FOR SELECT USING (
        (SELECT session_user = 'adiba'
            OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
        OR (SELECT current_setting('app.owner_view', true) = 'on'
            AND pg_has_role(session_user::text,
                            'adiba_owner_view', 'MEMBER')
            AND (nullif(current_setting('app.tenant_id', true), '')
                     IN ('all', '')
                 OR tenant_id = nullif(
                     current_setting('app.tenant_id', true), '')))
        OR (tenant_id = (SELECT nullif(
                current_setting('app.tenant_id', true), ''))
            AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                                 WHERE rolname = 'tenant_' || nullif(
                                           current_setting(
                                               'app.tenant_id', true), '')
                                   AND pg_has_role(session_user::text,
                                                   rolname, 'MEMBER')))))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_insert ON %I FOR INSERT
        WITH CHECK ((SELECT session_user = 'adiba'
                         OR pg_has_role(session_user::text,
                                        'adiba_ops', 'MEMBER'))
                    OR (tenant_id = (SELECT nullif(
                            current_setting('app.tenant_id', true), ''))
                        AND (SELECT current_setting(
                                'app.owner_view', true)
                             IS DISTINCT FROM 'on')))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_update ON %I FOR UPDATE
        USING ((SELECT session_user = 'adiba'
                    OR pg_has_role(session_user::text,
                                   'adiba_ops', 'MEMBER')))
        WITH CHECK ((SELECT session_user = 'adiba'
                         OR pg_has_role(session_user::text,
                                        'adiba_ops', 'MEMBER')))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_delete ON %I FOR DELETE
        USING ((SELECT session_user = 'adiba'
                    OR pg_has_role(session_user::text,
                                   'adiba_ops', 'MEMBER')))$p$, t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO adiba_api', t);
        EXECUTE format('REVOKE UPDATE, DELETE ON %I FROM adiba_api', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
