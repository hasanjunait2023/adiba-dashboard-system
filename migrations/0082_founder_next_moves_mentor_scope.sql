-- 0082 — Founder Next Moves Mentor Project toggle
-- (Alex 2026-12-06 05:26 +06; board
-- founder-next-moves-mentor-toggle-20261206; planning
-- teams/owner-advisory/
-- FOUNDER-NEXT-MOVES-MENTOR-TOGGLE-PLANNING-2026-12-06.md)।
-- একই table, আলাদা scope: founder 15 + mentor 15 active slot,
-- আলাদা pool/refill। Mentor card মানেই verified-ready plan:
-- project/roadmap/goal/validation basis DB constraint-এ বাধ্যতামূলক।
-- Verified-ready মানে plan readiness যাচাই; strategy validated/
-- profitable দাবি নয় (READY_FOR_TEST 0, Demo LOCKED অপরিবর্তিত)।
-- Single + multiple dispatch একই Jamal workflow; multiple এক
-- transaction-এ atomic। Mama verdict শুধু Mama; Tier C dispatch
-- approval/preparation মাত্র, execution auto নয়। Sara info-only।
-- Idempotent। Down: 0082_..._down.sql।
BEGIN;

ALTER TABLE founder_next_moves
    ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'founder',
    ADD COLUMN IF NOT EXISTS mentor_project TEXT,
    ADD COLUMN IF NOT EXISTS roadmap_stage TEXT,
    ADD COLUMN IF NOT EXISTS goal_link TEXT,
    ADD COLUMN IF NOT EXISTS validation_status TEXT NOT NULL
        DEFAULT 'researched',
    ADD COLUMN IF NOT EXISTS validation_basis TEXT;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'founder_next_moves_scope_check') THEN
        ALTER TABLE founder_next_moves
            ADD CONSTRAINT founder_next_moves_scope_check
            CHECK (scope IN ('founder','mentor'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname =
                          'founder_next_moves_validation_check') THEN
        ALTER TABLE founder_next_moves
            ADD CONSTRAINT founder_next_moves_validation_check
            CHECK (validation_status IN
                   ('researched','verified_ready'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname =
                          'founder_next_moves_mentor_ready_check') THEN
        ALTER TABLE founder_next_moves
            ADD CONSTRAINT founder_next_moves_mentor_ready_check
            CHECK (
                scope <> 'mentor' OR (
                    category = 'mentor'
                    AND mentor_project IN (
                        'mentor-01','mentor-02','mentor-03',
                        'mentor-trader-dale','mentor-bob-volman')
                    AND length(btrim(coalesce(roadmap_stage,''))) >= 3
                    AND length(btrim(coalesce(goal_link,''))) >= 8
                    AND validation_status = 'verified_ready'
                    AND length(btrim(coalesce(
                        validation_basis,''))) >= 20
                )
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_founder_next_moves_scope_status
    ON founder_next_moves
       (tenant_id, scope, status, score DESC, created_at);

-- Scope-wise refill core: founder pool founder slot, mentor pool
-- mentor slot। প্রতিটা scope-এ ঠিক 15 active slot লক্ষ্য।
CREATE OR REPLACE FUNCTION founder_next_moves_refill_scope_internal(
    p_tenant TEXT, p_scope TEXT
) RETURNS JSONB AS $$
DECLARE
    v_active INT;
    v_need INT;
    v_promoted TEXT[] := '{}';
    v_pool INT;
    r RECORD;
BEGIN
    IF p_scope NOT IN ('founder','mentor') THEN
        RAISE EXCEPTION 'invalid_scope: %', coalesce(p_scope,'');
    END IF;
    PERFORM pg_advisory_xact_lock(
        hashtext('founder_next_moves:' || p_tenant || ':' || p_scope));
    SELECT count(*) INTO v_active FROM founder_next_moves
     WHERE tenant_id = p_tenant AND scope = p_scope
       AND status IN ('active','ticked');
    v_need := 15 - v_active;
    IF v_need > 0 THEN
        FOR r IN
            SELECT card_key FROM founder_next_moves
             WHERE tenant_id = p_tenant AND scope = p_scope
               AND status = 'pool'
             ORDER BY score DESC, created_at ASC, card_key ASC
             LIMIT v_need
             FOR UPDATE
        LOOP
            UPDATE founder_next_moves
               SET status = 'active', updated_at = now()
             WHERE tenant_id = p_tenant AND card_key = r.card_key;
            v_promoted := v_promoted || r.card_key;
        END LOOP;
    END IF;
    SELECT count(*) INTO v_active FROM founder_next_moves
     WHERE tenant_id = p_tenant AND scope = p_scope
       AND status IN ('active','ticked');
    SELECT count(*) INTO v_pool FROM founder_next_moves
     WHERE tenant_id = p_tenant AND scope = p_scope
       AND status = 'pool';
    RETURN jsonb_build_object(
        'scope', p_scope,
        'active_count', v_active,
        'target', 15,
        'promoted', to_jsonb(v_promoted),
        'pool_count', v_pool,
        'pool_low', v_pool < 10,
        'invariant_ok', v_active = 15);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- পুরনো internal signature compatibility: founder scope।
CREATE OR REPLACE FUNCTION founder_next_moves_refill_internal(
    p_tenant TEXT
) RETURNS JSONB AS $$
BEGIN
    RETURN founder_next_moves_refill_scope_internal(p_tenant, 'founder');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Research/Adiba card upsert: scope + mentor ready-plan fieldসহ।
-- Acted card overwrite নয়; scope বদলও নয় (invariant রক্ষা)।
-- 0075 নিয়ম অপরিবর্তিত: upsert promote করে না।
CREATE OR REPLACE FUNCTION upsert_founder_next_move(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
    v_key TEXT := p_payload->>'card_key';
    v_team_key TEXT := p_payload->>'owner_team_key';
    v_team_name TEXT;
    v_status TEXT := coalesce(nullif(p_payload->>'status',''), 'pool');
    v_scope TEXT := coalesce(nullif(p_payload->>'scope',''), 'founder');
    v_existing TEXT;
    v_existing_scope TEXT;
    v_active INT;
    v_pool INT;
BEGIN
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
       OR v_key IS NULL OR v_key !~ '^[a-z0-9][a-z0-9-]{2,80}$' THEN
        RAISE EXCEPTION 'invalid_card_key';
    END IF;
    IF v_status NOT IN ('pool','active') THEN
        RAISE EXCEPTION 'invalid_card_status';
    END IF;
    IF v_scope NOT IN ('founder','mentor') THEN
        RAISE EXCEPTION 'invalid_scope: %', v_scope;
    END IF;
    SELECT name INTO v_team_name FROM teams
     WHERE tenant_id = v_tenant AND team_key = v_team_key;
    IF v_team_name IS NULL THEN
        RAISE EXCEPTION 'team_not_found: %', coalesce(v_team_key,'');
    END IF;
    SELECT status, scope INTO v_existing, v_existing_scope
      FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = v_key FOR UPDATE;
    IF v_existing IS NOT NULL
       AND v_existing NOT IN ('pool','active') THEN
        RAISE EXCEPTION 'card_locked: %', v_existing;
    END IF;
    IF v_existing_scope IS NOT NULL AND v_existing_scope <> v_scope THEN
        RAISE EXCEPTION 'invalid_scope_change: % -> %',
            v_existing_scope, v_scope;
    END IF;
    INSERT INTO founder_next_moves (
        tenant_id, card_key, title, why_now, expected_outcome,
        category, owner_team_key, owner_team, difficulty,
        expected_minutes, gate, status, score, source_basis,
        scope, mentor_project, roadmap_stage, goal_link,
        validation_status, validation_basis)
    VALUES (
        v_tenant, v_key,
        btrim(p_payload->>'title'),
        btrim(p_payload->>'why_now'),
        btrim(p_payload->>'expected_outcome'),
        p_payload->>'category', v_team_key, v_team_name,
        coalesce(nullif(p_payload->>'difficulty',''), 'medium'),
        coalesce((p_payload->>'expected_minutes')::int, 60),
        coalesce(nullif(p_payload->>'gate',''), 'none'),
        v_status,
        coalesce((p_payload->>'score')::int, 50),
        btrim(p_payload->>'source_basis'),
        v_scope,
        nullif(btrim(coalesce(p_payload->>'mentor_project','')), ''),
        nullif(btrim(coalesce(p_payload->>'roadmap_stage','')), ''),
        nullif(btrim(coalesce(p_payload->>'goal_link','')), ''),
        coalesce(nullif(p_payload->>'validation_status',''),
                 CASE WHEN v_scope = 'mentor'
                      THEN 'verified_ready' ELSE 'researched' END),
        nullif(btrim(coalesce(p_payload->>'validation_basis','')), ''))
    ON CONFLICT (tenant_id, card_key) DO UPDATE SET
        title = EXCLUDED.title, why_now = EXCLUDED.why_now,
        expected_outcome = EXCLUDED.expected_outcome,
        category = EXCLUDED.category,
        owner_team_key = EXCLUDED.owner_team_key,
        owner_team = EXCLUDED.owner_team,
        difficulty = EXCLUDED.difficulty,
        expected_minutes = EXCLUDED.expected_minutes,
        gate = EXCLUDED.gate, status = EXCLUDED.status,
        score = EXCLUDED.score, source_basis = EXCLUDED.source_basis,
        mentor_project = EXCLUDED.mentor_project,
        roadmap_stage = EXCLUDED.roadmap_stage,
        goal_link = EXCLUDED.goal_link,
        validation_status = EXCLUDED.validation_status,
        validation_basis = EXCLUDED.validation_basis,
        updated_at = now();
    SELECT count(*) FILTER (WHERE status IN ('active','ticked')),
           count(*) FILTER (WHERE status = 'pool')
      INTO v_active, v_pool
      FROM founder_next_moves
     WHERE tenant_id = v_tenant AND scope = v_scope;
    RETURN jsonb_build_object('card_key', v_key, 'status', v_status,
        'scope', v_scope,
        'owner_team', v_team_name, 'owner_team_key', v_team_key,
        'active_count', v_active, 'pool_count', v_pool,
        'pool_low', v_pool < 10,
        'note', 'upsert does not promote; call refill for '
                || 'score-ordered promotion to 15');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Dispatch: Alex click -> board task (Jamal handoff) + scope refill।
-- Mentor card নিজ mentor list-এ (Dale/Volman strategy-main)।
-- Gate field-ই board gate; Tier C decision card, execution নয়।
CREATE OR REPLACE FUNCTION dispatch_founder_next_move(p_card_key TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(false);
    c founder_next_moves%ROWTYPE;
    v_list TEXT;
    v_list_id UUID;
    v_task_key TEXT;
    v_task_id UUID;
    v_status TEXT;
BEGIN
    IF p_card_key IS NULL
       OR p_card_key !~ '^[a-z0-9][a-z0-9-]{2,80}$' THEN
        RAISE EXCEPTION 'invalid_card_key';
    END IF;
    SELECT * INTO c FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = p_card_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'card_not_found';
    END IF;
    IF c.status = 'dispatched' AND c.board_task_key IS NOT NULL THEN
        RETURN jsonb_build_object('card_key', c.card_key,
            'scope', c.scope, 'mentor_project', c.mentor_project,
            'status', 'dispatched', 'board_task_key', c.board_task_key,
            'gate', c.gate, 'idempotent', true,
            'receipt', 'Already dispatched: ' || c.board_task_key,
            'refill', founder_next_moves_refill_scope_internal(
                v_tenant, c.scope));
    END IF;
    IF c.status NOT IN ('active','ticked') THEN
        RAISE EXCEPTION 'card_not_active: %', c.status;
    END IF;
    v_list := CASE
        WHEN c.scope = 'mentor' AND c.mentor_project = 'mentor-01'
            THEN 'mentor-01-main'
        WHEN c.scope = 'mentor' AND c.mentor_project = 'mentor-02'
            THEN 'mentor-02-main'
        WHEN c.scope = 'mentor' AND c.mentor_project = 'mentor-03'
            THEN 'mentor-03-main'
        WHEN c.scope = 'mentor' THEN 'strategy-main'
        WHEN c.category = 'strategy' THEN 'strategy-main'
        WHEN c.category = 'founder' THEN 'owner-decisions'
        WHEN c.category = 'system' THEN 'backend-main'
        ELSE 'operations-main' END;
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = v_tenant AND list_key = v_list;
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: %', v_list;
    END IF;
    v_task_key := 'next-move-' || c.card_key || '-'
        || to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYYYMMDD');
    IF EXISTS (SELECT 1 FROM tasks WHERE tenant_id = v_tenant
                AND task_key = v_task_key) THEN
        v_task_key := v_task_key || '-'
            || substr(md5(clock_timestamp()::text), 1, 6);
    END IF;
    v_status := CASE WHEN c.gate = 'none' THEN 'পাওয়া'
                     ELSE 'অনুমোদন-অপেক্ষা' END;
    INSERT INTO tasks (
        tenant_id, task_key, list_id, title, description, status,
        assignee_team, assignee_agent, team_id, device, gate,
        priority, progress_pct, source_ref, created_by, origin,
        trigger_type, trigger_reason, difficulty, expected_minutes,
        waiting_on, escalation_at)
    VALUES (
        v_tenant, v_task_key, v_list_id, left(c.title, 220),
        'Founder Next Moves dispatch by Alex (card ' || c.card_key
            || ', scope ' || c.scope
            || coalesce(', mentor project ' || c.mentor_project, '')
            || ', category ' || c.category || ', score ' || c.score
            || '). Why now: ' || c.why_now
            || ' Expected outcome: ' || c.expected_outcome
            || coalesce(' Roadmap stage: ' || c.roadmap_stage, '')
            || coalesce(' Goal link: ' || c.goal_link, '')
            || coalesce(' Validation basis: ' || c.validation_basis, '')
            || ' Source basis: ' || c.source_basis
            || ' [Jamal harness: planning + context, then '
            || c.owner_team || ' executes; evidence required. '
            || 'Verified-ready means plan readiness was checked; '
            || 'it is not a validated/profitable strategy claim. '
            || CASE c.gate
                 WHEN 'alex_tier_c' THEN
                   'Tier C gate: preparation/decision only — '
                   || 'execution waits for Alex explicit Tier C '
                   || 'approval (decision card created). Dispatch '
                   || 'is not Tier C approval; Demo Gate LOCKED.'
                 WHEN 'mama' THEN
                   'Mama gate: verdict only from Mama/clone '
                   || 'rubric before gated execution.'
                 ELSE 'Within approved scope; Tier C stays '
                   || 'with Alex.' END
            || ' Coordination VM, execution new VPS. We never '
            || 'give up: blocker হলে BLOCKER-LOG + বিকল্প পথ।]',
        v_status, c.owner_team, 'Jamal', c.owner_team_key,
        CASE WHEN c.difficulty = 'heavy' THEN 'new_vps'
             ELSE 'multiple' END,
        c.gate, 'high', 0,
        'founder-next-moves:' || c.card_key, 'Alex',
        'alex_dispatch', 'founder_next_move',
        'Alex dispatched Founder Next Moves card ' || c.card_key,
        c.difficulty, c.expected_minutes,
        CASE c.gate
            WHEN 'mama' THEN 'Mama gate verdict'
            WHEN 'alex_tier_c' THEN 'Alex Tier C explicit approval'
        END,
        CASE WHEN c.gate = 'none' THEN NULL
             ELSE now() + interval '1 hour' END)
    RETURNING id INTO v_task_id;
    INSERT INTO chain_events (
        tenant_id, event_key, task_id, from_actor, to_actor,
        event_type, note, created_by)
    VALUES
        (v_tenant, v_task_key || ':alex-adiba', v_task_id,
         'Alex', 'Adiba', 'dispatch',
         'Founder Next Moves card dispatched: ' || c.card_key,
         'dashboard'),
        (v_tenant, v_task_key || ':adiba-jamal', v_task_id,
         'Adiba', 'Jamal', 'handoff',
         'Harness with planning/context, then ' || c.owner_team,
         'dashboard'),
        (v_tenant, v_task_key || ':jamal-team', v_task_id,
         'Jamal', c.owner_team, 'dispatch',
         'Owner team: ' || c.owner_team || ' (gate ' || c.gate
             || ', list ' || v_list || ')', 'dashboard')
    ON CONFLICT (tenant_id, event_key) DO NOTHING;
    INSERT INTO receipts (
        tenant_id, receipt_key, task_id, recipient, submission_id,
        submitted_at, note, created_by)
    VALUES (v_tenant, 'founder-next-move:' || v_task_key, v_task_id,
            'Adiba', v_task_key, now(),
            'Received by Adiba; Jamal handoff to ' || c.owner_team
                || CASE WHEN c.gate = 'none' THEN ''
                        ELSE '; gate ' || c.gate
                             || ' — waiting, not executing' END,
            'dashboard')
    ON CONFLICT (tenant_id, receipt_key) DO NOTHING;
    IF c.gate = 'alex_tier_c' THEN
        INSERT INTO decision_requests (
            tenant_id, request_key, task_id, project_key, title,
            context, recommendation, risk_note, tier, status,
            requested_by, created_by)
        VALUES (v_tenant, 'tierc-' || v_task_key, v_task_id,
                'founder-next-moves',
                'Tier C approval: ' || left(c.title, 160),
                'Founder Next Moves card ' || c.card_key
                    || ' dispatched by Alex. Task ' || v_task_key
                    || ' is parked at the Tier C gate; preparation '
                    || 'only until this decision. Why now: '
                    || left(c.why_now, 800),
                'Adiba recommends: approve only the exact scope, '
                    || 'or reject and keep preparation only.',
                'Demo Gate LOCKED until explicit Tier C approval.',
                'tier_c', 'pending', 'Adiba', 'dashboard')
        ON CONFLICT (tenant_id, request_key) DO NOTHING;
    END IF;
    UPDATE founder_next_moves
       SET status = 'dispatched', board_task_key = v_task_key,
           acted_at = now(), updated_at = now()
     WHERE tenant_id = v_tenant AND card_key = c.card_key;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, new_value, acted_at, created_by)
    VALUES (v_tenant, 'Alex', 'FOUNDER_NEXT_MOVE_DISPATCH',
        'founder_next_moves', c.card_key,
        jsonb_build_object('board_task_key', v_task_key,
            'scope', c.scope, 'mentor_project', c.mentor_project,
            'gate', c.gate, 'team', c.owner_team_key,
            'list_key', v_list),
        now(), 'dashboard');
    RETURN jsonb_build_object('card_key', c.card_key,
        'scope', c.scope, 'mentor_project', c.mentor_project,
        'status', 'dispatched', 'board_task_key', v_task_key,
        'gate', c.gate, 'owner_team', c.owner_team,
        'owner_team_key', c.owner_team_key, 'list_key', v_list,
        'task_status', v_status, 'idempotent', false,
        'decision_request_key',
            CASE WHEN c.gate = 'alex_tier_c'
                 THEN 'tierc-' || v_task_key END,
        'receipt', 'Received by Adiba; Jamal handoff to '
            || c.owner_team,
        'refill', founder_next_moves_refill_scope_internal(
            v_tenant, c.scope));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Multiple dispatch: আগে সব যাচাই, তারপর এক transaction-এ সব।
-- একটি ব্যর্থ হলে API call-এর পুরো transaction rollback।
CREATE OR REPLACE FUNCTION dispatch_many_founder_next_moves(
    p_card_keys TEXT[]
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(false);
    v_count INT;
    v_distinct INT;
    v_found INT;
    v_scopes INT;
    v_scope TEXT;
    v_bad TEXT;
    v_key TEXT;
    v_results JSONB := '[]'::jsonb;
BEGIN
    IF p_card_keys IS NULL OR cardinality(p_card_keys) < 1
       OR cardinality(p_card_keys) > 15 THEN
        RAISE EXCEPTION 'invalid_card_keys';
    END IF;
    SELECT count(*), count(DISTINCT k) INTO v_count, v_distinct
      FROM unnest(p_card_keys) AS k;
    IF v_count <> v_distinct THEN
        RAISE EXCEPTION 'invalid_card_keys_duplicate';
    END IF;
    IF EXISTS (SELECT 1 FROM unnest(p_card_keys) AS k
                WHERE k IS NULL
                   OR k !~ '^[a-z0-9][a-z0-9-]{2,80}$') THEN
        RAISE EXCEPTION 'invalid_card_key';
    END IF;
    -- সব card আগে lock + যাচাই (আংশিক dispatch নয়)।
    PERFORM 1 FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = ANY(p_card_keys)
     ORDER BY card_key FOR UPDATE;
    SELECT count(*), count(DISTINCT scope), min(scope)
      INTO v_found, v_scopes, v_scope
      FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = ANY(p_card_keys);
    IF v_found <> v_count THEN
        RAISE EXCEPTION 'card_not_found';
    END IF;
    IF v_scopes <> 1 THEN
        RAISE EXCEPTION 'invalid_scope_mix';
    END IF;
    SELECT card_key INTO v_bad FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = ANY(p_card_keys)
       AND status NOT IN ('active','ticked','dispatched')
     ORDER BY card_key LIMIT 1;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'card_not_active: %', v_bad;
    END IF;
    FOREACH v_key IN ARRAY p_card_keys LOOP
        v_results := v_results || jsonb_build_array(
            dispatch_founder_next_move(v_key));
    END LOOP;
    RETURN jsonb_build_object(
        'scope', v_scope,
        'dispatched_count', v_count,
        'results', v_results,
        'board_task_keys', (
            SELECT coalesce(jsonb_agg(r->>'board_task_key'
                                      ORDER BY ord), '[]'::jsonb)
              FROM jsonb_array_elements(v_results)
                   WITH ORDINALITY AS e(r, ord)),
        'refill', founder_next_moves_refill_scope_internal(
            v_tenant, v_scope));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Complete: scope refill (mentor complete founder pool ছোঁবে না)।
CREATE OR REPLACE FUNCTION complete_founder_next_move(p_card_key TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
    c founder_next_moves%ROWTYPE;
BEGIN
    IF p_card_key IS NULL
       OR p_card_key !~ '^[a-z0-9][a-z0-9-]{2,80}$' THEN
        RAISE EXCEPTION 'invalid_card_key';
    END IF;
    SELECT * INTO c FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = p_card_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'card_not_found';
    END IF;
    IF c.status = 'completed' THEN
        RETURN jsonb_build_object('card_key', c.card_key,
            'scope', c.scope,
            'status', 'completed', 'idempotent', true,
            'board_task_key', c.board_task_key,
            'refill', founder_next_moves_refill_scope_internal(
                v_tenant, c.scope));
    END IF;
    IF c.status NOT IN ('active','ticked','dispatched') THEN
        RAISE EXCEPTION 'card_not_active: %', c.status;
    END IF;
    UPDATE founder_next_moves
       SET status = 'completed', completed_at = now(),
           acted_at = coalesce(acted_at, now()), updated_at = now()
     WHERE tenant_id = v_tenant AND card_key = c.card_key;
    RETURN jsonb_build_object('card_key', c.card_key,
        'scope', c.scope,
        'status', 'completed', 'idempotent', false,
        'board_task_key', c.board_task_key,
        'refill', founder_next_moves_refill_scope_internal(
            v_tenant, c.scope));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION refill_founder_next_moves_scope(
    p_scope TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
BEGIN
    RETURN founder_next_moves_refill_scope_internal(v_tenant, p_scope);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- পুরনো refill: দুই scope-ই পূরণ, combined সৎ ফল।
CREATE OR REPLACE FUNCTION refill_founder_next_moves()
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
    v_founder JSONB;
    v_mentor JSONB;
BEGIN
    v_founder := founder_next_moves_refill_scope_internal(
        v_tenant, 'founder');
    v_mentor := founder_next_moves_refill_scope_internal(
        v_tenant, 'mentor');
    RETURN jsonb_build_object(
        'founder', v_founder,
        'mentor', v_mentor,
        'active_count', (v_founder->>'active_count')::int,
        'pool_count', (v_founder->>'pool_count')::int,
        'pool_low', (v_founder->>'pool_low')::boolean
                    OR (v_mentor->>'pool_low')::boolean,
        'invariant_ok', (v_founder->>'invariant_ok')::boolean
                        AND (v_mentor->>'invariant_ok')::boolean);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION
    founder_next_moves_refill_scope_internal(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION founder_next_moves_refill_internal(TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION dispatch_many_founder_next_moves(TEXT[])
    FROM PUBLIC;
REVOKE ALL ON FUNCTION refill_founder_next_moves_scope(TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION upsert_founder_next_move(JSONB)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION dispatch_founder_next_move(TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            dispatch_many_founder_next_moves(TEXT[]) TO adiba_api;
        GRANT EXECUTE ON FUNCTION tick_founder_next_move(TEXT, BOOLEAN)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION complete_founder_next_move(TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION refill_founder_next_moves()
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION refill_founder_next_moves_scope(TEXT)
            TO adiba_api;
        REVOKE EXECUTE ON FUNCTION
            founder_next_moves_refill_scope_internal(TEXT, TEXT)
            FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION
            founder_next_moves_refill_internal(TEXT) FROM adiba_api;
    END IF;
END $$;

COMMIT;
