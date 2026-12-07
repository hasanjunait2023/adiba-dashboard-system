-- ======================================================================
-- 0087 — FR244 Lane E: V6 search_evidence() production + cost ledger
-- Board: fr244-lane-e-v6-cost-20261206 (checker আগে:
-- fr244-lane-e-v6-cost-checker-20261206)
-- উৎস: backend/FR244-LANE-D-FTS-RANKING-2026-12-06.md (V6 pilot:
-- recall@5 0.8750 বনাম baseline 0.7917, zero-result 3->1; checker
-- PASS teams/quality-gate/FR244-LANE-D-CHECKER-VERDICT-2026-12-06.md)
-- + backend/FR244-LANE-B-RESILIENCE-SLO-COST-2026-12-06.md §৬
-- (cost ledger design; UNKNOWN সৎ, শূন্য সাজানো নয়)।
-- Alex 2026-12-06 খরচ-শূন্য full plan: নতুন dependency/extension/
-- SaaS নয়, Postgres নিজের FTS + নিজের table মাত্র।
--
-- ১) search_evidence() V6: একটাই function বদল, schema/index/
--    signature/RLS (SECURITY INVOKER) অপরিবর্তিত।
--    - weights {0.05,0.2,0.5,1.0} + normalization 32
--    - source prior: task/decision/blocker/mentor_gate/milestone
--      1.0, subtask 0.8, receipt 0.5, chain_event 0.3, অন্য 0.5
--      (corpus-এর 80% chain_event আসল task-কে ঢেকে দিত)
--    - শর্তসাপেক্ষ OR-fallback: AND ফল <5 হলেই OR-union 0.5x;
--      count একবার, LIMIT 5-এ capped (pilot-এর per-row count
--      subquery production-এ নয়; <5 সিদ্ধান্ত হুবহু একই)
--    - dedup tenant+source_type+source_key (owner all-view-তে
--      অন্য tenant-এর একই key মিশবে না; এক tenant-এ pilot-এর
--      GROUP BY-এর হুবহু সমান)
--    Rollback: 0017-এর মূল সংজ্ঞা CREATE OR REPLACE — এক
--    statement (0087 down ফাইলের প্রথম statement), data ঝুঁকি নেই।
--
-- ২) cost_ledger: append-only, tenant FORCE RLS, লেখা শুধু
--    record_cost_event() সরু দরজা দিয়ে (adiba_api SELECT+EXECUTE)।
--    Honesty gate DB-তেই:
--    - usage_status='unknown' => cost_usd NULL (শূন্য নয়)
--    - cost_usd=0 => usage_status='zero_verified' + source
--      estimate/unknown নয় (যাচাইকৃত শূন্যই শূন্য)
--    - source='estimate' আলাদা খাতে যোগ হয়, bill বলে চলে না
--    - UPDATE/DELETE trigger-এ বন্ধ; সংশোধন correction row
--      (entry_kind='correction', corrects_event_id বাধ্যতামূলক,
--      ঋণাত্মক শুধু correction-এ)
--    - idempotency_key (tenant-প্রতি unique): retry-তে double
--      count নয়, আগের row-ই ফেরত (idempotent=true)
--    Ingestion contract: paid call-এর caller provider response
--    পেলেই request_id/task_keyসহ row লিখবে; usage না পেলে
--    UNKNOWN row (ElevenLabs signed-url এভাবেই লেখে — আসল
--    conversation minute provider bill করে, এখানে meter নেই);
--    agent/model token-এর meter backend-এ নেই বলে সেই খাত
--    UNKNOWN-ই থাকবে, বানানো সংখ্যা নয়।
-- Tier C নয়, Mama verdict Mama-র, Sara info-only, Demo LOCKED।
-- Idempotent। Down: 0087_fr244_v6_search_cost_ledger_down.sql।
-- ======================================================================

BEGIN;

-- ----------------------------------------------------------------------
-- ১) search_evidence() V6
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION search_evidence(p_query TEXT, p_limit INTEGER)
RETURNS TABLE (
    tenant_id TEXT, source_type TEXT, source_key TEXT, title TEXT,
    evidence_ref TEXT, snippet TEXT, rank REAL,
    updated_at TIMESTAMPTZ)
AS $$
DECLARE
    v_query TSQUERY;
    v_or_query TSQUERY;
    v_limit INTEGER := least(greatest(coalesce(p_limit, 20), 1), 100);
    v_and_count INTEGER;
    v_fallback BOOLEAN := false;
BEGIN
    IF p_query IS NULL OR char_length(btrim(p_query)) NOT BETWEEN 2 AND 200 THEN
        RAISE EXCEPTION 'invalid_search_query';
    END IF;
    v_query := websearch_to_tsquery('simple', btrim(p_query));
    IF v_query::text = '' THEN
        RETURN;
    END IF;
    -- AND ফল 5-এর কম কিনা একবারই মাপা (capped count)।
    SELECT count(*) INTO v_and_count
      FROM (SELECT 1
              FROM evidence_search_documents d
             WHERE d.search_vector @@ v_query
             LIMIT 5) s;
    IF v_and_count < 5 THEN
        v_or_query := replace(
            plainto_tsquery('simple', btrim(p_query))::text,
            ' & ', ' | ')::tsquery;
        v_fallback := v_or_query::text <> '';
    END IF;
    RETURN QUERY
    WITH branches AS (
        SELECT d.tenant_id, d.source_type, d.source_key, d.title,
               d.evidence_ref, d.body, d.updated_at, d.search_vector,
               v_query AS q, 1.0::real AS factor
          FROM evidence_search_documents d
         WHERE d.search_vector @@ v_query
        UNION ALL
        SELECT d.tenant_id, d.source_type, d.source_key, d.title,
               d.evidence_ref, d.body, d.updated_at, d.search_vector,
               v_or_query AS q, 0.5::real AS factor
          FROM evidence_search_documents d
         WHERE v_fallback
           AND d.search_vector @@ v_or_query
    ), scored AS (
        SELECT b.tenant_id, b.source_type, b.source_key, b.title,
               b.evidence_ref, b.body, b.updated_at,
               (b.factor
                * ts_rank_cd('{0.05,0.2,0.5,1.0}', b.search_vector,
                             b.q, 32)
                * CASE b.source_type
                      WHEN 'task' THEN 1.0
                      WHEN 'decision' THEN 1.0
                      WHEN 'blocker' THEN 1.0
                      WHEN 'mentor_gate' THEN 1.0
                      WHEN 'milestone' THEN 1.0
                      WHEN 'subtask' THEN 0.8
                      WHEN 'receipt' THEN 0.5
                      WHEN 'chain_event' THEN 0.3
                      ELSE 0.5 END)::real AS rank
          FROM branches b
    ), dedup AS (
        SELECT s.tenant_id, s.source_type, s.source_key,
               (array_agg(s.title ORDER BY s.rank DESC))[1] AS title,
               (array_agg(s.evidence_ref
                          ORDER BY s.rank DESC))[1] AS evidence_ref,
               (array_agg(s.body ORDER BY s.rank DESC))[1] AS body,
               max(s.rank) AS rank,
               max(s.updated_at) AS updated_at
          FROM scored s
         GROUP BY s.tenant_id, s.source_type, s.source_key
    )
    SELECT d.tenant_id, d.source_type, d.source_key, d.title,
           d.evidence_ref,
           ts_headline('simple',
               coalesce(nullif(d.body, ''), d.title),
               CASE WHEN v_fallback THEN v_or_query ELSE v_query END,
               'StartSel=<<, StopSel=>>, MaxFragments=2, '
               'MaxWords=28, MinWords=8') AS snippet,
           d.rank,
           d.updated_at
      FROM dedup d
     ORDER BY d.rank DESC, d.updated_at DESC NULLS LAST
     LIMIT v_limit;
END;
$$ LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public;

-- ----------------------------------------------------------------------
-- ২) cost_ledger (append-only, honesty gate DB-তে)
-- ----------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cost_ledger (
    id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    provider TEXT NOT NULL
        CHECK (provider ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
    service TEXT NOT NULL
        CHECK (service ~ '^[a-z0-9][a-z0-9_.-]{1,63}$'),
    model TEXT CHECK (model IS NULL
        OR length(btrim(model)) BETWEEN 1 AND 128),
    entry_kind TEXT NOT NULL DEFAULT 'usage'
        CHECK (entry_kind IN
            ('usage', 'correction', 'bill_reconciliation')),
    corrects_event_id UUID REFERENCES cost_ledger(id)
        ON DELETE RESTRICT,
    task_key TEXT CHECK (task_key IS NULL
        OR length(btrim(task_key)) BETWEEN 3 AND 160),
    request_id TEXT CHECK (request_id IS NULL
        OR length(btrim(request_id)) BETWEEN 1 AND 128),
    idempotency_key TEXT NOT NULL
        CHECK (length(btrim(idempotency_key)) BETWEEN 8 AND 200),
    usage_status TEXT NOT NULL
        CHECK (usage_status IN
            ('measured', 'unknown', 'zero_verified')),
    quantity NUMERIC CHECK (quantity IS NULL OR quantity >= 0),
    quantity_unit TEXT CHECK (quantity_unit IS NULL
        OR quantity_unit ~ '^[a-z][a-z0-9_]{1,31}$'),
    input_tokens BIGINT CHECK (input_tokens IS NULL
        OR input_tokens >= 0),
    output_tokens BIGINT CHECK (output_tokens IS NULL
        OR output_tokens >= 0),
    unit_price_usd NUMERIC CHECK (unit_price_usd IS NULL
        OR unit_price_usd >= 0),
    cost_usd NUMERIC,
    source TEXT NOT NULL
        CHECK (source IN ('provider_response', 'provider_bill',
                          'manual_bill', 'estimate', 'unknown')),
    source_ref TEXT CHECK (source_ref IS NULL
        OR length(btrim(source_ref)) BETWEEN 1 AND 200),
    note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
    created_by TEXT NOT NULL
        CHECK (length(btrim(created_by)) BETWEEN 1 AND 128),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, idempotency_key),
    -- Honesty gate: UNKNOWN কখনো শূন্য সাজে না।
    CHECK (usage_status <> 'unknown' OR cost_usd IS NULL),
    CHECK (source <> 'unknown' OR cost_usd IS NULL),
    CHECK (cost_usd IS NULL OR cost_usd <> 0
           OR usage_status = 'zero_verified'),
    CHECK (usage_status <> 'zero_verified'
           OR (cost_usd = 0
               AND source IN ('provider_response',
                              'provider_bill', 'manual_bill'))),
    CHECK ((quantity IS NULL) = (quantity_unit IS NULL)),
    -- ঋণাত্মক শুধু correction-এ, আর correction-এ মূল row লাগবেই।
    CHECK (cost_usd IS NULL OR cost_usd >= 0
           OR entry_kind = 'correction'),
    CHECK (entry_kind <> 'correction'
           OR corrects_event_id IS NOT NULL),
    CHECK (entry_kind = 'correction'
           OR corrects_event_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_cost_ledger_tenant_time
    ON cost_ledger (tenant_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_cost_ledger_provider_time
    ON cost_ledger (tenant_id, provider, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_cost_ledger_task
    ON cost_ledger (tenant_id, task_key)
    WHERE task_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cost_ledger_request
    ON cost_ledger (tenant_id, request_id)
    WHERE request_id IS NOT NULL;

DO $$
DECLARE t TEXT := 'cost_ledger';
BEGIN
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    EXECUTE format(
        'CREATE POLICY tenant_select_own ON %I FOR SELECT USING ('
        '(SELECT app_is_ops()) OR ((SELECT app_owner_view()) AND '
        '((SELECT app_current_tenant()) IN (''all'','''') OR '
        'tenant_id=(SELECT app_current_tenant()))) OR '
        '(tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_insert ON %I FOR INSERT WITH CHECK ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    -- Append-only: UPDATE/DELETE policy-ই নেই (ops-ও নয়);
    -- trigger দ্বিতীয় দেয়াল।
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
        EXECUTE format(
            'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION cost_ledger_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'cost_ledger_append_only: % বন্ধ, '
        'correction row লিখুন', TG_OP;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_cost_ledger_append_only ON cost_ledger;
CREATE TRIGGER trg_cost_ledger_append_only
    BEFORE UPDATE OR DELETE ON cost_ledger
    FOR EACH ROW EXECUTE FUNCTION cost_ledger_append_only();

-- Ingestion দরজা: একমাত্র লেখার পথ। Actor বাধ্যতামূলক (null-safe),
-- owner_view read-only, tenant দেয়াল DB-তে।
CREATE OR REPLACE FUNCTION record_cost_event(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_id UUID;
    v_existing UUID;
    v_cost NUMERIC;
    v_quantity NUMERIC;
    v_unit_price NUMERIC;
    v_input BIGINT;
    v_output BIGINT;
    v_occurred TIMESTAMPTZ;
    v_corrects UUID;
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
       OR coalesce(p_payload->>'provider', '')
          !~ '^[a-z0-9][a-z0-9_.-]{1,63}$'
       OR coalesce(p_payload->>'service', '')
          !~ '^[a-z0-9][a-z0-9_.-]{1,63}$'
       OR length(btrim(coalesce(
              p_payload->>'idempotency_key', ''))) NOT BETWEEN 8 AND 200
       OR coalesce(p_payload->>'usage_status', '')
          NOT IN ('measured', 'unknown', 'zero_verified')
       OR coalesce(p_payload->>'source', '')
          NOT IN ('provider_response', 'provider_bill',
                  'manual_bill', 'estimate', 'unknown')
       OR coalesce(p_payload->>'entry_kind', 'usage')
          NOT IN ('usage', 'correction', 'bill_reconciliation') THEN
        RAISE EXCEPTION 'invalid_cost_event';
    END IF;
    -- সংখ্যা regex যাচাই করে cast (ভুল মানে invalid, চুপচাপ 0 নয়)।
    IF p_payload->>'cost_usd' IS NOT NULL THEN
        IF p_payload->>'cost_usd' !~ '^-?[0-9]+(\.[0-9]+)?$' THEN
            RAISE EXCEPTION 'invalid_cost_event: cost_usd';
        END IF;
        v_cost := (p_payload->>'cost_usd')::numeric;
    END IF;
    IF p_payload->>'quantity' IS NOT NULL THEN
        IF p_payload->>'quantity' !~ '^[0-9]+(\.[0-9]+)?$' THEN
            RAISE EXCEPTION 'invalid_cost_event: quantity';
        END IF;
        v_quantity := (p_payload->>'quantity')::numeric;
    END IF;
    IF p_payload->>'unit_price_usd' IS NOT NULL THEN
        IF p_payload->>'unit_price_usd' !~ '^[0-9]+(\.[0-9]+)?$' THEN
            RAISE EXCEPTION 'invalid_cost_event: unit_price_usd';
        END IF;
        v_unit_price := (p_payload->>'unit_price_usd')::numeric;
    END IF;
    IF p_payload->>'input_tokens' IS NOT NULL THEN
        IF p_payload->>'input_tokens' !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'invalid_cost_event: input_tokens';
        END IF;
        v_input := (p_payload->>'input_tokens')::bigint;
    END IF;
    IF p_payload->>'output_tokens' IS NOT NULL THEN
        IF p_payload->>'output_tokens' !~ '^[0-9]+$' THEN
            RAISE EXCEPTION 'invalid_cost_event: output_tokens';
        END IF;
        v_output := (p_payload->>'output_tokens')::bigint;
    END IF;
    IF p_payload->>'occurred_at' IS NOT NULL THEN
        BEGIN
            v_occurred := (p_payload->>'occurred_at')::timestamptz;
        EXCEPTION WHEN others THEN
            RAISE EXCEPTION 'invalid_cost_event: occurred_at';
        END;
        IF v_occurred > now() + interval '1 day' THEN
            RAISE EXCEPTION 'invalid_cost_event: occurred_at future';
        END IF;
    END IF;
    IF coalesce(p_payload->>'entry_kind', 'usage') = 'correction' THEN
        IF coalesce(p_payload->>'corrects_event_id', '')
           !~ '^[0-9a-fA-F-]{36}$' THEN
            RAISE EXCEPTION 'invalid_cost_event: corrects_event_id';
        END IF;
        v_corrects := (p_payload->>'corrects_event_id')::uuid;
        IF NOT EXISTS (SELECT 1 FROM cost_ledger
                        WHERE id = v_corrects
                          AND tenant_id = v_tenant) THEN
            RAISE EXCEPTION 'cost_event_not_found';
        END IF;
    END IF;
    INSERT INTO cost_ledger (
        tenant_id, occurred_at, provider, service, model,
        entry_kind, corrects_event_id, task_key, request_id,
        idempotency_key, usage_status, quantity, quantity_unit,
        input_tokens, output_tokens, unit_price_usd, cost_usd,
        source, source_ref, note, created_by)
    VALUES (
        v_tenant, coalesce(v_occurred, now()),
        p_payload->>'provider', p_payload->>'service',
        nullif(btrim(coalesce(p_payload->>'model', '')), ''),
        coalesce(p_payload->>'entry_kind', 'usage'), v_corrects,
        nullif(btrim(coalesce(p_payload->>'task_key', '')), ''),
        nullif(btrim(coalesce(p_payload->>'request_id', '')), ''),
        btrim(p_payload->>'idempotency_key'),
        p_payload->>'usage_status', v_quantity,
        nullif(btrim(coalesce(p_payload->>'quantity_unit', '')), ''),
        v_input, v_output, v_unit_price, v_cost,
        p_payload->>'source',
        nullif(btrim(coalesce(p_payload->>'source_ref', '')), ''),
        left(coalesce(p_payload->>'note', ''), 1000), v_actor)
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
        SELECT id INTO v_existing FROM cost_ledger
         WHERE tenant_id = v_tenant
           AND idempotency_key = btrim(p_payload->>'idempotency_key');
        RETURN jsonb_build_object('id', v_existing,
            'idempotent', true,
            'provider', p_payload->>'provider',
            'usage_status', p_payload->>'usage_status',
            'cost_usd', v_cost);
    END IF;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, new_value, acted_at, created_by)
    VALUES (v_tenant, v_actor, 'COST_EVENT_RECORD', 'cost_ledger',
        v_id::text,
        jsonb_build_object('provider', p_payload->>'provider',
            'service', p_payload->>'service',
            'usage_status', p_payload->>'usage_status',
            'source', p_payload->>'source',
            'cost_usd', v_cost,
            'task_key', p_payload->>'task_key'),
        now(), 'dashboard');
    RETURN jsonb_build_object('id', v_id, 'idempotent', false,
        'provider', p_payload->>'provider',
        'usage_status', p_payload->>'usage_status',
        'cost_usd', v_cost);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- মাসিক/সময়ভিত্তিক সারাংশ: measured (bill/provider) আর estimate
-- আলাদা খাত, UNKNOWN গোনা হয় — যোগফলে শূন্য ধরা হয় না।
-- Token যোগফল: কোনো token data না থাকলে NULL (শূন্য নয়)।
CREATE OR REPLACE FUNCTION cost_ledger_summary(
    p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS TABLE (
    provider TEXT, events BIGINT,
    measured_cost_usd NUMERIC, estimate_cost_usd NUMERIC,
    unknown_events BIGINT, zero_verified_events BIGINT,
    input_tokens BIGINT, output_tokens BIGINT)
AS $$
    SELECT c.provider, count(*),
           sum(c.cost_usd) FILTER (WHERE c.source IN
               ('provider_response', 'provider_bill',
                'manual_bill')),
           sum(c.cost_usd) FILTER (WHERE c.source = 'estimate'),
           count(*) FILTER (WHERE c.usage_status = 'unknown'),
           count(*) FILTER (WHERE c.usage_status = 'zero_verified'),
           sum(c.input_tokens), sum(c.output_tokens)
      FROM cost_ledger c
     WHERE c.occurred_at >= p_from AND c.occurred_at < p_to
     GROUP BY c.provider
     ORDER BY c.provider;
$$ LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public;

REVOKE ALL ON FUNCTION search_evidence(TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION cost_ledger_append_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION record_cost_event(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION cost_ledger_summary(TIMESTAMPTZ, TIMESTAMPTZ)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION search_evidence(TEXT, INTEGER)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION record_cost_event(JSONB)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            cost_ledger_summary(TIMESTAMPTZ, TIMESTAMPTZ) TO adiba_api;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_worker') THEN
        GRANT EXECUTE ON FUNCTION search_evidence(TEXT, INTEGER)
            TO adiba_worker;
        GRANT EXECUTE ON FUNCTION record_cost_event(JSONB)
            TO adiba_worker;
    END IF;
END $$;

COMMIT;
