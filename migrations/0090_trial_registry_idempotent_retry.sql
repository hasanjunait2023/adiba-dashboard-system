-- 0090 — trial registry idempotent retry fix।
-- Board: hr-wave2-backend-trial-registry-20261206
-- 0089 live test-এ ধরা: cap পূর্ণ অবস্থায় একই idempotency_key
-- retry করলে cap guard আগে raise করে, ON CONFLICT পর্যন্ত
-- পৌঁছায় না — retry idempotent না হয়ে error। Fix: দরজায়
-- INSERT-এর আগে existing key যাচাই, থাকলে আগের row ফেরত।
-- Idempotent। Down: 0090_trial_registry_idempotent_retry_down.sql
BEGIN;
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
    -- Idempotent retry আগে: cap পূর্ণ থাকলেও আগের row ফেরত,
    -- নতুন trial নয়।
    SELECT id INTO v_existing FROM public.trial_registry
     WHERE tenant_id = v_tenant
       AND idempotency_key = btrim(p_payload->>'idempotency_key');
    IF v_existing IS NOT NULL THEN
        RETURN jsonb_build_object('id', v_existing,
            'idempotent', true, 'entry_kind', v_kind,
            'trial_no', nullif(p_payload->>'trial_no','')::integer);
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
REVOKE ALL ON FUNCTION record_trial_entry(JSONB) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION record_trial_entry(JSONB) TO adiba_api;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_worker') THEN
        GRANT EXECUTE ON FUNCTION record_trial_entry(JSONB)
            TO adiba_worker;
    END IF;
END $$;
COMMIT;
