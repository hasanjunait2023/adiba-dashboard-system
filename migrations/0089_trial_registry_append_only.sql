-- ======================================================================
-- 0089 — Trial registry DB append-only + 24-cap enforce
-- Board: hr-wave2-backend-trial-registry-20261206
-- (batch checker আগে: hr-mentor-wave2-batch-checker-20261206)
-- উৎস: teams/deep-analysis/cases/TRADING-ENGINE-NEEDS-2026-12-06
-- P0-3 — trial registry শুধু markdown validator-এ ছিল
-- (teams/software-development/scripts/trial_registry_validator.py);
-- DB-তে append-only + cap enforce ছিল না, ফলে trial লুকানো/
-- মুছে ফেলা/24 পেরোনো যান্ত্রিকভাবে আটকাত না। DSR/PBO-র
-- honest n_trials এই registry থেকেই আসবে।
--
-- নিয়ম (Mama D-শর্ত: strict 24-trial cap, pre-registration
-- hash-lock আলাদা):
--  - এক (tenant, mentor_key, spec_key)-তে সর্বোচ্চ 24 trial;
--    25তম INSERT DB-তেই trial_cap_exceeded raise।
--  - trial_no 1..24, sequential (count+1 ছাড়া নয়), unique।
--  - append-only: UPDATE/DELETE statement trigger-এ বন্ধ
--    (0088 pattern); সংশোধন correction row, ফল result row —
--    মূল trial row কখনো বদলায় না।
--  - লেখা শুধু record_trial_entry() সরু দরজা দিয়ে
--    (actor বাধ্যতামূলক, owner_view read-only, tenant দেয়াল)।
--  - idempotency_key tenant-প্রতি unique: retry-তে double
--    trial নয়।
-- Strategy trial শুরু নয় — এই migration শুধু খাতা, কোনো
-- trial/backtest চালায় না। Tier C নয়, Sara info-only,
-- Demo Gate LOCKED, READY_FOR_TEST 0।
-- Idempotent। Down: 0089_trial_registry_append_only_down.sql
-- ======================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.trial_registry (
    id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    mentor_key TEXT NOT NULL
        CHECK (mentor_key ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
    spec_key TEXT NOT NULL
        CHECK (spec_key ~ '^[a-z0-9][a-z0-9_.-]{1,95}$'),
    entry_kind TEXT NOT NULL DEFAULT 'trial'
        CHECK (entry_kind IN ('trial', 'result', 'correction')),
    trial_no INTEGER CHECK (trial_no BETWEEN 1 AND 24),
    ref_entry_id UUID REFERENCES public.trial_registry(id)
        ON DELETE RESTRICT,
    prereg_hash TEXT CHECK (prereg_hash IS NULL
        OR prereg_hash ~ '^[0-9a-f]{64}$'),
    params JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(params) = 'object'),
    outcome JSONB CHECK (outcome IS NULL
        OR jsonb_typeof(outcome) = 'object'),
    idempotency_key TEXT NOT NULL
        CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
    created_by TEXT NOT NULL
        CHECK (length(btrim(created_by)) BETWEEN 1 AND 128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, idempotency_key),
    -- trial row-এ trial_no বাধ্যতামূলক, ref নয়;
    -- result/correction-এ ref বাধ্যতামূলক, trial_no নয়।
    CHECK ((entry_kind = 'trial') = (trial_no IS NOT NULL)),
    CHECK ((entry_kind = 'trial') = (ref_entry_id IS NULL)),
    CHECK (entry_kind <> 'result' OR outcome IS NOT NULL)
);
-- এক spec-এ এক trial_no একবারই (24-cap-এর দ্বিতীয় দেয়াল)।
CREATE UNIQUE INDEX IF NOT EXISTS uq_trial_registry_trial_no
    ON public.trial_registry (tenant_id, mentor_key, spec_key, trial_no)
    WHERE entry_kind = 'trial';
CREATE INDEX IF NOT EXISTS idx_trial_registry_scope
    ON public.trial_registry (tenant_id, mentor_key, spec_key, created_at);

-- RLS ENABLE+FORCE+SELECT/INSERT policy (G7 template);
-- append-only বলে UPDATE/DELETE policy নেই — কারণ উপরে লেখা।
ALTER TABLE public.trial_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trial_registry FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select_own ON public.trial_registry;
CREATE POLICY tenant_select_own ON public.trial_registry FOR SELECT USING (
    (SELECT app_is_ops())
    OR ((SELECT app_owner_view())
        AND ((SELECT app_current_tenant()) IN ('all', '')
             OR tenant_id = (SELECT app_current_tenant())))
    OR (tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);
DROP POLICY IF EXISTS tenant_insert ON public.trial_registry;
CREATE POLICY tenant_insert ON public.trial_registry FOR INSERT WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);
REVOKE ALL ON public.trial_registry FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON public.trial_registry TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON public.trial_registry
            FROM adiba_api;
    END IF;
END $$;

-- Append-only statement trigger (0088 pattern: RLS 0-row হলেও
-- UPDATE/DELETE চেষ্টায়ই স্পষ্ট refuse, নীরব no-op নয়)।
CREATE OR REPLACE FUNCTION trial_registry_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'trial_registry_append_only: % বন্ধ, '
        'correction/result row লিখুন', TG_OP;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_trial_registry_append_only
    ON public.trial_registry;
CREATE TRIGGER trg_trial_registry_append_only
    BEFORE UPDATE OR DELETE ON public.trial_registry
    FOR EACH STATEMENT EXECUTE FUNCTION trial_registry_append_only();

-- 24-cap + sequential guard: trial INSERT-এর আগেই count যাচাই।
-- advisory lock scope-প্রতি — parallel INSERT-এ race-এ 25তম
-- ঢুকতে পারবে না।
CREATE OR REPLACE FUNCTION trial_registry_cap_guard()
RETURNS TRIGGER AS $$
DECLARE
    v_count INTEGER;
BEGIN
    IF NEW.entry_kind <> 'trial' THEN
        RETURN NEW;
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(
        NEW.tenant_id || '|' || NEW.mentor_key || '|' || NEW.spec_key, 0));
    SELECT count(*) INTO v_count FROM public.trial_registry
     WHERE tenant_id = NEW.tenant_id
       AND mentor_key = NEW.mentor_key
       AND spec_key = NEW.spec_key
       AND entry_kind = 'trial';
    IF v_count >= 24 THEN
        RAISE EXCEPTION 'trial_cap_exceeded: %/% cap 24 পূর্ণ',
            NEW.mentor_key, NEW.spec_key;
    END IF;
    IF NEW.trial_no <> v_count + 1 THEN
        RAISE EXCEPTION 'trial_no_not_sequential: আশা %, পেয়েছি %',
            v_count + 1, NEW.trial_no;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_trial_registry_cap_guard
    ON public.trial_registry;
CREATE TRIGGER trg_trial_registry_cap_guard
    BEFORE INSERT ON public.trial_registry
    FOR EACH ROW EXECUTE FUNCTION trial_registry_cap_guard();

-- লেখার একমাত্র দরজা।
CREATE OR REPLACE FUNCTION record_trial_entry(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_id UUID;
    v_existing UUID;
    v_kind TEXT := coalesce(p_payload->>'entry_kind', 'trial');
    v_ref UUID;
    v_trial_no INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS NULL THEN
        RAISE EXCEPTION 'actor_required';
    END IF;
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
       OR coalesce(p_payload->>'mentor_key', '')
          !~ '^[a-z0-9][a-z0-9_.-]{1,63}$'
       OR coalesce(p_payload->>'spec_key', '')
          !~ '^[a-z0-9][a-z0-9_.-]{1,95}$'
       OR v_kind NOT IN ('trial', 'result', 'correction')
       OR length(btrim(coalesce(
              p_payload->>'idempotency_key', ''))) NOT BETWEEN 8 AND 200
       OR (p_payload->'params' IS NOT NULL
           AND jsonb_typeof(p_payload->'params') <> 'object')
       OR (p_payload->'outcome' IS NOT NULL
           AND jsonb_typeof(p_payload->'outcome') <> 'object')
       OR (p_payload->>'prereg_hash' IS NOT NULL
           AND p_payload->>'prereg_hash' !~ '^[0-9a-f]{64}$') THEN
        RAISE EXCEPTION 'invalid_trial_entry';
    END IF;
    IF v_kind = 'trial' THEN
        IF coalesce(p_payload->>'trial_no', '') !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'invalid_trial_entry: trial_no';
        END IF;
        v_trial_no := (p_payload->>'trial_no')::integer;
    ELSE
        IF coalesce(p_payload->>'ref_entry_id', '')
           !~ '^[0-9a-fA-F-]{36}$' THEN
            RAISE EXCEPTION 'invalid_trial_entry: ref_entry_id';
        END IF;
        v_ref := (p_payload->>'ref_entry_id')::uuid;
        IF NOT EXISTS (SELECT 1 FROM public.trial_registry
                        WHERE id = v_ref AND tenant_id = v_tenant
                          AND mentor_key = p_payload->>'mentor_key'
                          AND spec_key = p_payload->>'spec_key') THEN
            RAISE EXCEPTION 'trial_entry_not_found';
        END IF;
        IF v_kind = 'result' AND p_payload->'outcome' IS NULL THEN
            RAISE EXCEPTION 'invalid_trial_entry: outcome';
        END IF;
    END IF;
    INSERT INTO public.trial_registry (
        tenant_id, mentor_key, spec_key, entry_kind, trial_no,
        ref_entry_id, prereg_hash, params, outcome,
        idempotency_key, note, created_by)
    VALUES (
        v_tenant, p_payload->>'mentor_key', p_payload->>'spec_key',
        v_kind, v_trial_no, v_ref,
        p_payload->>'prereg_hash',
        coalesce(p_payload->'params', '{}'::jsonb),
        p_payload->'outcome',
        btrim(p_payload->>'idempotency_key'),
        left(coalesce(p_payload->>'note', ''), 1000), v_actor)
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
        SELECT id INTO v_existing FROM public.trial_registry
         WHERE tenant_id = v_tenant
           AND idempotency_key = btrim(p_payload->>'idempotency_key');
        RETURN jsonb_build_object('id', v_existing,
            'idempotent', true, 'entry_kind', v_kind,
            'trial_no', v_trial_no);
    END IF;
    RETURN jsonb_build_object('id', v_id, 'idempotent', false,
        'entry_kind', v_kind, 'trial_no', v_trial_no);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- honest n_trials: DSR/PBO এখান থেকে পড়বে।
CREATE OR REPLACE FUNCTION trial_registry_count(
    p_mentor_key TEXT, p_spec_key TEXT)
RETURNS INTEGER AS $$
    SELECT count(*)::integer FROM public.trial_registry
     WHERE mentor_key = p_mentor_key AND spec_key = p_spec_key
       AND entry_kind = 'trial';
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION trial_registry_append_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION trial_registry_cap_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION record_trial_entry(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION trial_registry_count(TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION record_trial_entry(JSONB) TO adiba_api;
        GRANT EXECUTE ON FUNCTION trial_registry_count(TEXT, TEXT)
            TO adiba_api;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_worker') THEN
        GRANT EXECUTE ON FUNCTION record_trial_entry(JSONB)
            TO adiba_worker;
        GRANT EXECUTE ON FUNCTION trial_registry_count(TEXT, TEXT)
            TO adiba_worker;
    END IF;
END $$;

-- Verify fail-closed: RLS+FORCE+SELECT policy না থাকলে বন্ধ।
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname = 'trial_registry'
          AND c.relrowsecurity AND c.relforcerowsecurity) THEN
        RAISE EXCEPTION 'trial_registry: RLS ENABLE/FORCE নেই';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = 'trial_registry'
          AND cmd IN ('SELECT', 'ALL')) THEN
        RAISE EXCEPTION 'trial_registry: SELECT policy নেই';
    END IF;
END $$;

COMMIT;
