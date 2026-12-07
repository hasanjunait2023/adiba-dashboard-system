-- 0082 down — Mentor scope সরানো (ops মাত্র; আগে dump নিন।
-- Mentor card data যাবে, dispatch করা board task থাকবে।
-- Founder function 0074/0075 আচরণে ফিরবে।)
BEGIN;
DELETE FROM founder_next_moves WHERE scope = 'mentor';
DROP FUNCTION IF EXISTS dispatch_many_founder_next_moves(TEXT[]);
DROP FUNCTION IF EXISTS refill_founder_next_moves_scope(TEXT);
DROP FUNCTION IF EXISTS founder_next_moves_refill_scope_internal(TEXT, TEXT);
CREATE OR REPLACE FUNCTION founder_next_moves_refill_internal(
    p_tenant TEXT
) RETURNS JSONB AS $$
DECLARE
    v_active INT;
    v_need INT;
    v_promoted TEXT[] := '{}';
    v_pool INT;
    r RECORD;
BEGIN
    -- একই tenant-এ parallel refill serialize (advisory xact lock)।
    PERFORM pg_advisory_xact_lock(
        hashtext('founder_next_moves:' || p_tenant));
    SELECT count(*) INTO v_active FROM founder_next_moves
     WHERE tenant_id = p_tenant AND status IN ('active','ticked');
    v_need := 15 - v_active;
    IF v_need > 0 THEN
        FOR r IN
            SELECT card_key FROM founder_next_moves
             WHERE tenant_id = p_tenant AND status = 'pool'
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
     WHERE tenant_id = p_tenant AND status IN ('active','ticked');
    SELECT count(*) INTO v_pool FROM founder_next_moves
     WHERE tenant_id = p_tenant AND status = 'pool';
    RETURN jsonb_build_object(
        'active_count', v_active,
        'target', 15,
        'promoted', to_jsonb(v_promoted),
        'pool_count', v_pool,
        'pool_low', v_pool < 10,
        'invariant_ok', v_active = 15);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION upsert_founder_next_move(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
    v_key TEXT := p_payload->>'card_key';
    v_team_key TEXT := p_payload->>'owner_team_key';
    v_team_name TEXT;
    v_status TEXT := coalesce(nullif(p_payload->>'status',''), 'pool');
    v_existing TEXT;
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
    SELECT name INTO v_team_name FROM teams
     WHERE tenant_id = v_tenant AND team_key = v_team_key;
    IF v_team_name IS NULL THEN
        RAISE EXCEPTION 'team_not_found: %', coalesce(v_team_key,'');
    END IF;
    SELECT status INTO v_existing FROM founder_next_moves
     WHERE tenant_id = v_tenant AND card_key = v_key FOR UPDATE;
    IF v_existing IS NOT NULL
       AND v_existing NOT IN ('pool','active') THEN
        RAISE EXCEPTION 'card_locked: %', v_existing;
    END IF;
    INSERT INTO founder_next_moves (
        tenant_id, card_key, title, why_now, expected_outcome,
        category, owner_team_key, owner_team, difficulty,
        expected_minutes, gate, status, score, source_basis)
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
        btrim(p_payload->>'source_basis'))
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
        updated_at = now();
    SELECT count(*) FILTER (WHERE status IN ('active','ticked')),
           count(*) FILTER (WHERE status = 'pool')
      INTO v_active, v_pool
      FROM founder_next_moves WHERE tenant_id = v_tenant;
    RETURN jsonb_build_object('card_key', v_key, 'status', v_status,
        'owner_team', v_team_name, 'owner_team_key', v_team_key,
        'active_count', v_active, 'pool_count', v_pool,
        'pool_low', v_pool < 10,
        'note', 'upsert does not promote; call refill for '
                || 'score-ordered promotion to 15');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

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
            'status', 'dispatched', 'board_task_key', c.board_task_key,
            'gate', c.gate, 'idempotent', true,
            'receipt', 'Already dispatched: ' || c.board_task_key,
            'refill', founder_next_moves_refill_internal(v_tenant));
    END IF;
    IF c.status NOT IN ('active','ticked') THEN
        RAISE EXCEPTION 'card_not_active: %', c.status;
    END IF;
    v_list := CASE c.category
        WHEN 'strategy' THEN 'strategy-main'
        WHEN 'founder' THEN 'owner-decisions'
        WHEN 'system' THEN 'backend-main'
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
            || ', category ' || c.category || ', score ' || c.score
            || '). Why now: ' || c.why_now
            || ' Expected outcome: ' || c.expected_outcome
            || ' Source basis: ' || c.source_basis
            || ' [Jamal harness: planning + context, then '
            || c.owner_team || ' executes; evidence required. '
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
             ELSE now() + interval '24 hours' END)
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
             || ')', 'dashboard')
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
            'gate', c.gate, 'team', c.owner_team_key),
        now(), 'dashboard');
    RETURN jsonb_build_object('card_key', c.card_key,
        'status', 'dispatched', 'board_task_key', v_task_key,
        'gate', c.gate, 'owner_team', c.owner_team,
        'owner_team_key', c.owner_team_key, 'list_key', v_list,
        'task_status', v_status, 'idempotent', false,
        'decision_request_key',
            CASE WHEN c.gate = 'alex_tier_c'
                 THEN 'tierc-' || v_task_key END,
        'receipt', 'Received by Adiba; Jamal handoff to '
            || c.owner_team,
        'refill', founder_next_moves_refill_internal(v_tenant));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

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
            'status', 'completed', 'idempotent', true,
            'board_task_key', c.board_task_key,
            'refill', founder_next_moves_refill_internal(v_tenant));
    END IF;
    IF c.status NOT IN ('active','ticked','dispatched') THEN
        RAISE EXCEPTION 'card_not_active: %', c.status;
    END IF;
    UPDATE founder_next_moves
       SET status = 'completed', completed_at = now(),
           acted_at = coalesce(acted_at, now()), updated_at = now()
     WHERE tenant_id = v_tenant AND card_key = c.card_key;
    RETURN jsonb_build_object('card_key', c.card_key,
        'status', 'completed', 'idempotent', false,
        'board_task_key', c.board_task_key,
        'refill', founder_next_moves_refill_internal(v_tenant));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION refill_founder_next_moves()
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
BEGIN
    RETURN founder_next_moves_refill_internal(v_tenant);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION founder_next_moves_refill_internal(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION upsert_founder_next_move(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION dispatch_founder_next_move(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION complete_founder_next_move(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION refill_founder_next_moves() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION upsert_founder_next_move(JSONB) TO adiba_api;
        GRANT EXECUTE ON FUNCTION dispatch_founder_next_move(TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION complete_founder_next_move(TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION refill_founder_next_moves() TO adiba_api;
        REVOKE EXECUTE ON FUNCTION founder_next_moves_refill_internal(TEXT) FROM adiba_api;
    END IF;
END $$;
DROP INDEX IF EXISTS idx_founder_next_moves_scope_status;
ALTER TABLE founder_next_moves
    DROP CONSTRAINT IF EXISTS founder_next_moves_mentor_ready_check,
    DROP CONSTRAINT IF EXISTS founder_next_moves_validation_check,
    DROP CONSTRAINT IF EXISTS founder_next_moves_scope_check,
    DROP COLUMN IF EXISTS validation_basis,
    DROP COLUMN IF EXISTS validation_status,
    DROP COLUMN IF EXISTS goal_link,
    DROP COLUMN IF EXISTS roadmap_stage,
    DROP COLUMN IF EXISTS mentor_project,
    DROP COLUMN IF EXISTS scope;
COMMIT;
