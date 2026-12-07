-- 0095_pf_guard_assignment_claims.sql — PF Guard B-020 dedup claim
-- (board pf-guard-staging-migrations-20261206-1849, Backend Team,
-- Jamal handover; batch checker
-- pf-guard-staging-checker-20261206-1849, maker≠checker)।
-- উৎস: teams/backend/PF-GUARD-BACKEND-PATCH-DRAFT-2026-12-06-1849.md
-- §১ + checker teams/quality-gate/
-- PF-GUARD-BACKEND-PATCH-CHECKER-2026-12-06-1849.md
-- (PASS WITH CONDITIONS A–F; এই ফাইলে C, E, F1/F2/F5 বাঁধা)।
--
-- ⚠ STAGING ছাড়া LIVE নয়: staging proof (apply → down → re-apply,
-- claim→release→re-claim matrix, cross-tenant REFUSED) + checker
-- PASS ছাড়া live apply নিষেধ। Tier C শুধু Alex, Mama verdict শুধু
-- Mama, Sara info-only, Demo LOCKED, READY 0।
--
-- নকশা: surrogate PK + partial unique শুধু active claim-এ (শর্ত ১) —
-- released row ইতিহাস হিসেবে থাকে, re-claim খোলা। Claim INSERT
-- task create-এর একই transaction-এ CLI করে
-- (ON CONFLICT (tenant_id, dedup_key) WHERE released_at IS NULL
-- DO NOTHING); এই migration DB-স্তরের দেয়াল: constraint + trigger
-- guard + FORCE RLS (receipts-এর 0013+0015 policy ধাঁচ হুবহু)।
-- Down: 0095_pf_guard_assignment_claims_down.sql।
BEGIN;

CREATE TABLE IF NOT EXISTS assignment_claims (
    id                       BIGSERIAL PRIMARY KEY,
    tenant_id                TEXT NOT NULL DEFAULT 'adiba'
                             REFERENCES tenants (slug),
    -- dedup_key = sha256(normalize(team_key)|normalize(rec_id))[:32]
    dedup_key                TEXT NOT NULL
                             CHECK (dedup_key ~ '^[0-9a-f]{32}$'),
    task_key                 TEXT NOT NULL,
    team_key                 TEXT NOT NULL,
    -- namespace বাধ্যতামূলক (checker §৫ক): <source>:<slug>
    recommendation_id        TEXT NOT NULL
                             CHECK (recommendation_id ~
                                 '^[a-z0-9][a-z0-9-]*:[a-z0-9][a-z0-9-]*$'),
    claimed_by               TEXT NOT NULL,
    claimed_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    released_at              TIMESTAMPTZ,
    -- শর্ত E: checker-reject/expired বাদ — active claim অকাল
    -- release-এর পথ নেই, TTL auto-expire নয়।
    release_reason           TEXT
                             CHECK (release_reason IN
                                 ('completed', 'merged-duplicate')),
    release_evidence         TEXT,
    release_checker_task_key TEXT,
    -- release trio একসঙ্গে null (active) বা একসঙ্গে non-null,
    -- evidence অ-শূন্য।
    CHECK ((released_at IS NULL AND release_reason IS NULL
            AND release_evidence IS NULL)
        OR (released_at IS NOT NULL AND release_reason IS NOT NULL
            AND release_evidence IS NOT NULL
            AND btrim(release_evidence) <> '')),
    -- tenantসহ FK: ভুল tenant-এর task/team/checker-এ claim নয়।
    FOREIGN KEY (tenant_id, task_key)
        REFERENCES tasks (tenant_id, task_key),
    FOREIGN KEY (tenant_id, team_key)
        REFERENCES teams (tenant_id, team_key),
    FOREIGN KEY (tenant_id, release_checker_task_key)
        REFERENCES tasks (tenant_id, task_key)
);

-- সক্রিয় claim একটাই (dedup); released ইতিহাস, re-claim খোলা।
CREATE UNIQUE INDEX IF NOT EXISTS assignment_claims_active_uq
    ON assignment_claims (tenant_id, dedup_key)
    WHERE released_at IS NULL;

-- এক task-এর একটাই active claim (upsert-পথে দ্বিতীয় claim নয়, F5)।
CREATE UNIQUE INDEX IF NOT EXISTS assignment_claims_active_task_uq
    ON assignment_claims (tenant_id, task_key)
    WHERE released_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_assignment_claims_task
    ON assignment_claims (tenant_id, task_key);

-- ======================================================================
-- Trigger guard (শর্ত E + F5): DB-স্তরে release শৃঙ্খলা।
-- SECURITY INVOKER (default): ভেতরের SELECT caller-এর RLS মানে —
-- task অদৃশ্য হলে REFUSED (fail-closed), definer bypass নয়।
-- Writer ops/adiba context ধরা (adiba_api শুধু SELECT, নিচে)।
-- ======================================================================
CREATE OR REPLACE FUNCTION pf_guard_assignment_claims_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_task_status   TEXT;
    v_task_team_id  TEXT;
    v_task_evidence TEXT;
    v_chk_status    TEXT;
    v_chk_evidence  TEXT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION
            'REFUSED: assignment_claims ইতিহাস মোছা যায় না (claim %)',
            OLD.id;
    END IF;

    IF TG_OP = 'INSERT' THEN
        -- Claim জন্মেই active; released row সরাসরি ঢুকিয়ে release
        -- guard এড়ানো যাবে না।
        IF NEW.released_at IS NOT NULL THEN
            RAISE EXCEPTION
                'REFUSED: claim INSERT active হতে হবে, released নয়';
        END IF;
        SELECT t.status, t.team_id, t.evidence_link
          INTO v_task_status, v_task_team_id, v_task_evidence
          FROM tasks t
         WHERE t.tenant_id = NEW.tenant_id
           AND t.task_key = NEW.task_key
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION
                'REFUSED: claim task পাওয়া যায়নি (tenant %, task %)',
                NEW.tenant_id, NEW.task_key;
        END IF;
        -- F5: claim-এর team = task-এর আসল team (team_id)।
        IF v_task_team_id IS DISTINCT FROM NEW.team_key THEN
            RAISE EXCEPTION
                'REFUSED: claim team_key % task team_id %-এর সঙ্গে মেলে না',
                NEW.team_key, coalesce(v_task_team_id, '(null)');
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE: শুধু release transition (released_at null -> not null)।
    IF OLD.released_at IS NOT NULL THEN
        RAISE EXCEPTION
            'REFUSED: released claim বদলানো/un-release যায় না (claim %)',
            OLD.id;
    END IF;
    IF NEW.released_at IS NULL THEN
        RAISE EXCEPTION
            'REFUSED: claim UPDATE শুধু release transition-এ অনুমোদিত';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
       OR NEW.dedup_key IS DISTINCT FROM OLD.dedup_key
       OR NEW.task_key IS DISTINCT FROM OLD.task_key
       OR NEW.team_key IS DISTINCT FROM OLD.team_key
       OR NEW.recommendation_id IS DISTINCT FROM OLD.recommendation_id
       OR NEW.claimed_by IS DISTINCT FROM OLD.claimed_by
       OR NEW.claimed_at IS DISTINCT FROM OLD.claimed_at THEN
        RAISE EXCEPTION
            'REFUSED: release-এ claim-এর মূল column বদলানো যায় না';
    END IF;

    -- Release মানেই claimed task সম্পন্ন (evidenceসহ) — দুই
    -- reason-এই; active task-এর claim ছাড়া যাবে না (শর্ত E)।
    SELECT t.status, t.team_id, t.evidence_link
      INTO v_task_status, v_task_team_id, v_task_evidence
      FROM tasks t
     WHERE t.tenant_id = NEW.tenant_id
       AND t.task_key = NEW.task_key
     FOR UPDATE;
    IF NOT FOUND OR v_task_status <> 'সম্পন্ন' THEN
        RAISE EXCEPTION
            'REFUSED: claim release-এ task সম্পন্ন বাধ্যতামূলক (task %, status %)',
            NEW.task_key, coalesce(v_task_status, '(নেই)');
    END IF;

    IF NEW.release_reason = 'completed' THEN
        IF NEW.release_evidence IS DISTINCT FROM v_task_evidence THEN
            RAISE EXCEPTION
                'REFUSED: completed release_evidence task evidence_link-এর হুবহু হতে হবে';
        END IF;
    ELSIF NEW.release_reason = 'merged-duplicate' THEN
        -- Duplicate merge disposition checker task-এ বাঁধা:
        -- checker সম্পন্ন + তার evidence = release_evidence।
        IF NEW.release_checker_task_key IS NULL THEN
            RAISE EXCEPTION
                'REFUSED: merged-duplicate release-এ release_checker_task_key বাধ্যতামূলক';
        END IF;
        IF NEW.release_checker_task_key = NEW.task_key THEN
            RAISE EXCEPTION
                'REFUSED: merged-duplicate checker claimed task নিজে হতে পারে না';
        END IF;
        SELECT t.status, t.evidence_link
          INTO v_chk_status, v_chk_evidence
          FROM tasks t
         WHERE t.tenant_id = NEW.tenant_id
           AND t.task_key = NEW.release_checker_task_key
         FOR UPDATE;
        IF NOT FOUND OR v_chk_status <> 'সম্পন্ন' THEN
            RAISE EXCEPTION
                'REFUSED: merged-duplicate checker task সম্পন্ন বাধ্যতামূলক (task %, status %)',
                NEW.release_checker_task_key,
                coalesce(v_chk_status, '(নেই)');
        END IF;
        IF NEW.release_evidence IS DISTINCT FROM v_chk_evidence THEN
            RAISE EXCEPTION
                'REFUSED: merged-duplicate release_evidence checker evidence_link-এর হুবহু হতে হবে';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assignment_claims_guard ON assignment_claims;
CREATE TRIGGER trg_assignment_claims_guard
    BEFORE INSERT OR UPDATE OR DELETE ON assignment_claims
    FOR EACH ROW EXECUTE FUNCTION pf_guard_assignment_claims_guard();

REVOKE ALL ON FUNCTION pf_guard_assignment_claims_guard() FROM PUBLIC;

-- ======================================================================
-- RLS (শর্ত C): ENABLE + FORCE + receipts-এর হুবহু policy ধাঁচ
-- (0013 write/grant + 0015 scoped owner select_own: owner_view-এ
-- tenant GUC null/'all' = সব, slug = শুধু সেই tenant)।
-- ======================================================================
ALTER TABLE assignment_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE assignment_claims FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_select_own ON assignment_claims;
CREATE POLICY tenant_select_own ON assignment_claims FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR ((SELECT current_setting('app.owner_view', true) = 'on'
            AND pg_has_role(session_user::text, 'adiba_owner_view',
                            'MEMBER'))
        AND ((SELECT nullif(current_setting('app.tenant_id', true), ''))
                 IS NULL
             OR (SELECT nullif(current_setting('app.tenant_id', true), ''))
                 = 'all'
             OR tenant_id =
                 (SELECT nullif(current_setting('app.tenant_id', true),
                                ''))))
    OR (tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

DROP POLICY IF EXISTS tenant_select_grant ON assignment_claims;
CREATE POLICY tenant_select_grant ON assignment_claims FOR SELECT USING (
    tenant_id = ANY (ARRAY(
        SELECT g.grantor_tenant_id
          FROM tenant_sharing_grants g
         WHERE g.grantee_tenant_id =
                   (SELECT nullif(current_setting('app.tenant_id', true),
                                  ''))
           AND g.scope_table IN ('assignment_claims', '*')
           AND g.revoked_at IS NULL
           AND g.expires_at > now()))
    AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                         WHERE rolname = 'tenant_'
                             || nullif(current_setting(
                                    'app.tenant_id', true), '')
                           AND pg_has_role(session_user::text,
                                           rolname, 'MEMBER')))
);

DROP POLICY IF EXISTS tenant_insert ON assignment_claims;
CREATE POLICY tenant_insert ON assignment_claims FOR INSERT WITH CHECK (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

DROP POLICY IF EXISTS tenant_update ON assignment_claims;
CREATE POLICY tenant_update ON assignment_claims FOR UPDATE
USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
)
WITH CHECK (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

DROP POLICY IF EXISTS tenant_delete ON assignment_claims;
CREATE POLICY tenant_delete ON assignment_claims FOR DELETE USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

-- Grant: PUBLIC কিছু নয়; adiba_api শুধু SELECT (receipts ধাঁচ)।
REVOKE ALL ON assignment_claims FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON assignment_claims TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON assignment_claims '
                'FROM adiba_api';
    END IF;
END $$;

-- Verify fail-closed (G7 template): RLS+FORCE+SELECT policy না
-- থাকলে migration নিজেই বন্ধ — ভাঙা অবস্থা এগোবে না। (F2: staging
-- introspection assert lead-এর staging proof-এ আলাদা করে হবে।)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'assignment_claims'
          AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION 'assignment_claims: RLS ENABLE/FORCE নেই — বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'assignment_claims'
          AND cmd IN ('SELECT', 'ALL')
    ) THEN
        RAISE EXCEPTION 'assignment_claims: SELECT policy নেই — বন্ধ';
    END IF;
END $$;

COMMIT;
