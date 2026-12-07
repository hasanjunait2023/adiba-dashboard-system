-- 0103 Agent communication hub Phase 1 skeleton (board cross-5bf184a4,
-- Adiba Team, 2026-12-07). Planning:
-- teams/planning/ALL-AGENTS-INTERACTIVE-HUB-PLANNING-2026-12-05.md §৪.২
-- (agent_functions catalog) + §৪.১/§৫.২ gap যাচাই: agents.avatar/status
-- 0012-তে, chat_threads.agent_key 0023-তে ইতিমধ্যে আছে — duplicate
-- column নয়, শুধু অনুপস্থিত catalog table-টাই Phase 1।
-- SKELETON ONLY: এই ফাইল apply_migrations.py-তে register করা হয়নি,
-- production DB-তে apply/DDL চালানো হয়নি। Register+apply আলাদা
-- gate/যাচাই (checker + agents composite PK/FK যাচাই) ছাড়া নয়।
-- Tier C function catalog-এ থাকলেও channel='view_only' বাধ্যতামূলক
-- (DB CHECK) — Hub থেকে Tier C trigger-এর পথ নেই; Tier C শুধু Alex
-- explicit, Mama verdict শুধু Mama, Sara info-only, Demo LOCKED।
-- RLS template (template_table_rls.sql.example) হুবহু; adiba_api
-- শুধু SELECT। Idempotent। Down: 0103_agent_hub_functions_down.sql।
BEGIN;

CREATE TABLE IF NOT EXISTS public.agent_functions (
    tenant_id      TEXT NOT NULL DEFAULT 'adiba'
                   REFERENCES tenants(slug)
                   ON DELETE RESTRICT ON UPDATE CASCADE,
    agent_key      TEXT NOT NULL
                   CHECK (agent_key ~ '^[a-z][a-z0-9_-]{1,63}$'),
    function_key   TEXT NOT NULL
                   CHECK (function_key ~ '^[a-z][a-z0-9_-]{1,63}$'),
    label          TEXT NOT NULL
                   CHECK (char_length(btrim(label)) BETWEEN 3 AND 120),
    description    TEXT
                   CHECK (description IS NULL
                          OR char_length(description) <= 500),
    channel        TEXT NOT NULL
                   CHECK (channel IN ('chat','cross_task','view_only')),
    required_scope TEXT
                   CHECK (required_scope IS NULL
                          OR required_scope ~ '^[a-z][a-z0-9_:.-]{1,63}$'),
    tier           TEXT NOT NULL DEFAULT 'normal'
                   CHECK (tier IN ('normal','tier_c')),
    enabled        BOOLEAN NOT NULL DEFAULT true,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, agent_key, function_key),
    CHECK (tier <> 'tier_c' OR channel = 'view_only')
);

CREATE INDEX IF NOT EXISTS idx_agent_functions_agent
    ON public.agent_functions (tenant_id, agent_key, sort_order);

ALTER TABLE public.agent_functions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_functions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_select_own ON public.agent_functions;
CREATE POLICY tenant_select_own ON public.agent_functions
FOR SELECT USING (
    (SELECT app_is_ops())
    OR ((SELECT app_owner_view())
        AND ((SELECT app_current_tenant()) IN ('all', '')
             OR tenant_id = (SELECT app_current_tenant())))
    OR (tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_insert ON public.agent_functions;
CREATE POLICY tenant_insert ON public.agent_functions
FOR INSERT WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_update ON public.agent_functions;
CREATE POLICY tenant_update ON public.agent_functions
FOR UPDATE
USING (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
)
WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_delete ON public.agent_functions;
CREATE POLICY tenant_delete ON public.agent_functions
FOR DELETE USING (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

REVOKE ALL ON public.agent_functions FROM PUBLIC;
GRANT SELECT ON public.agent_functions TO adiba_api;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'board_notify') THEN
        DROP TRIGGER IF EXISTS trg_board_notify
            ON public.agent_functions;
        CREATE TRIGGER trg_board_notify
            AFTER INSERT OR UPDATE OR DELETE
            ON public.agent_functions
            FOR EACH ROW EXECUTE FUNCTION board_notify();
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'agent_functions'
          AND c.relkind IN ('r', 'p')
          AND c.relrowsecurity
          AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION 'table agent_functions: RLS ENABLE/FORCE নেই — migration বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'agent_functions'
          AND cmd IN ('SELECT', 'ALL')
    ) THEN
        RAISE EXCEPTION 'table agent_functions: SELECT policy নেই — migration বন্ধ';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'agent_functions'
          AND (btrim(lower(coalesce(qual, ''))) = 'true'
               OR btrim(lower(coalesce(with_check, ''))) = 'true')
    ) THEN
        RAISE EXCEPTION 'table agent_functions: খোলা policy (true) — migration বন্ধ';
    END IF;
END $$;

COMMIT;
