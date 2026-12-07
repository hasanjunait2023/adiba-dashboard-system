-- 0074_founder_next_moves.sql — Founder Next Moves page backend
-- (Alex 2026-12-06 04:44 +06; board
-- founder-next-moves-backend-20261206; planning
-- teams/owner-advisory/FOUNDER-NEXT-MOVES-PAGE-PLANNING-2026-12-06.md)।
-- * Card সত্য DB-তে: সবসময় ১৫টা active slot (active+ticked);
--   dispatch/complete হলে pool থেকে score ক্রমে refill।
-- * Dispatch = board task (Jamal handoff), gate field অনুযায়ী
--   board gate; Tier C card auto execution নয় — task
--   অনুমোদন-অপেক্ষা + Alex decision card, dispatch মানেই
--   Tier C অনুমোদন নয়। Mama gate verdict শুধু Mama।
-- * লেখা শুধু সরু SECURITY DEFINER দরজা দিয়ে; adiba_api শুধু
--   SELECT + EXECUTE। RLS/tenant pattern 0069-এর হুবহু —
--   অন্য tenant-এ 0 row।
-- * Seed এই migration-এ নয়: research seed আলাদা ধাপ
--   (upsert_founder_next_move দরজা দিয়ে 15 active + pool)।
--   Pool <10 হলে API pool_low=true (research alarm ভিত্তি)।
-- Idempotent। Down: 0074_founder_next_moves_down.sql।
BEGIN;

CREATE TABLE IF NOT EXISTS founder_next_moves (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    card_key TEXT NOT NULL
        CHECK (card_key ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
    title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 8 AND 220
        AND title !~ '[\u0980-\u09FF\u0900-\u097F\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]'),
    why_now TEXT NOT NULL CHECK (length(btrim(why_now)) >= 20),
    expected_outcome TEXT NOT NULL
        CHECK (length(btrim(expected_outcome)) >= 20),
    category TEXT NOT NULL CHECK (category IN
        ('mentor','strategy','system','ai-capability','founder')),
    owner_team_key TEXT NOT NULL
        CHECK (owner_team_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    owner_team TEXT NOT NULL CHECK (length(btrim(owner_team)) >= 3),
    difficulty TEXT NOT NULL DEFAULT 'medium'
        CHECK (difficulty IN ('light','medium','heavy')),
    expected_minutes INTEGER NOT NULL DEFAULT 60
        CHECK (expected_minutes BETWEEN 1 AND 10080),
    gate TEXT NOT NULL DEFAULT 'none'
        CHECK (gate IN ('none','mama','alex_tier_c')),
    status TEXT NOT NULL DEFAULT 'pool'
        CHECK (status IN ('pool','active','ticked','dispatched',
                          'completed','archived')),
    score INTEGER NOT NULL DEFAULT 50 CHECK (score BETWEEN 0 AND 100),
    source_basis TEXT NOT NULL CHECK (length(btrim(source_basis)) >= 8),
    board_task_key TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    acted_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    PRIMARY KEY (tenant_id, card_key),
    UNIQUE (id),
    CHECK (status <> 'dispatched' OR board_task_key IS NOT NULL),
    CHECK (status <> 'completed' OR completed_at IS NOT NULL),
    FOREIGN KEY (tenant_id, board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_founder_next_moves_status
    ON founder_next_moves (tenant_id, status, score DESC, created_at);

DO $$
DECLARE t TEXT := 'founder_next_moves';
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
    EXECUTE format(
        'CREATE POLICY tenant_update ON %I FOR UPDATE USING ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant()))))) '
        'WITH CHECK ((SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_delete ON %I FOR DELETE USING ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify ON %I', t);
    EXECUTE format(
        'CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE '
        'ON %I FOR EACH ROW EXECUTE FUNCTION board_notify()', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
        EXECUTE format(
            'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
    END IF;
END $$;

-- Refill core (internal): active slot = active+ticked; 15-এর কম
-- হলে pool থেকে score DESC, created_at ASC ক্রমে তোলা। Pool
-- শেষ হলে সৎ সংখ্যা ফেরত (ভুয়া card নয়), pool_low alarm ভিত্তি।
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

-- Actor gate helper: owner session (Alex) অথবা Adiba।
CREATE OR REPLACE FUNCTION founder_next_moves_actor_ok(
    p_allow_adiba BOOLEAN
) RETURNS TEXT AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex'
       AND NOT (p_allow_adiba AND v_actor = 'Adiba') THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    RETURN v_tenant;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Research/Adiba card upsert (seed + weekly refill pool ভরা)।
-- Acted card (ticked/dispatched/completed/archived) overwrite নয়।
CREATE OR REPLACE FUNCTION upsert_founder_next_move(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
    v_key TEXT := p_payload->>'card_key';
    v_team_key TEXT := p_payload->>'owner_team_key';
    v_team_name TEXT;
    v_status TEXT := coalesce(nullif(p_payload->>'status',''), 'pool');
    v_existing TEXT;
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
    RETURN jsonb_build_object('card_key', v_key, 'status', v_status,
        'owner_team', v_team_name, 'owner_team_key', v_team_key,
        'refill', founder_next_moves_refill_internal(v_tenant));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Dispatch: Alex click -> board task (Jamal handoff) + refill।
-- Gate field-ই board gate; mama/alex_tier_c task অনুমোদন-অপেক্ষা,
-- Tier C-তে Alex decision card — execution auto শুরু নয়।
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

-- Tick: Alex call-এ বললে tick mark (active <-> ticked); slot
-- ছাড়ে না, তাই refill নয় — complete/dispatch-এ refill।
CREATE OR REPLACE FUNCTION tick_founder_next_move(
    p_card_key TEXT, p_ticked BOOLEAN DEFAULT true
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := founder_next_moves_actor_ok(true);
    c founder_next_moves%ROWTYPE;
    v_new TEXT := CASE WHEN coalesce(p_ticked, true)
                       THEN 'ticked' ELSE 'active' END;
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
    IF c.status NOT IN ('active','ticked') THEN
        RAISE EXCEPTION 'card_not_active: %', c.status;
    END IF;
    UPDATE founder_next_moves
       SET status = v_new, acted_at = now(), updated_at = now()
     WHERE tenant_id = v_tenant AND card_key = c.card_key;
    RETURN jsonb_build_object('card_key', c.card_key,
        'status', v_new, 'ticked', v_new = 'ticked');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Complete: Adiba related topic শেষ হলে completed-এ সরান + refill।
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

REVOKE ALL ON FUNCTION founder_next_moves_refill_internal(TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION founder_next_moves_actor_ok(BOOLEAN)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION upsert_founder_next_move(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION dispatch_founder_next_move(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION tick_founder_next_move(TEXT, BOOLEAN)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION complete_founder_next_move(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION refill_founder_next_moves() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION upsert_founder_next_move(JSONB)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION dispatch_founder_next_move(TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION tick_founder_next_move(TEXT, BOOLEAN)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION complete_founder_next_move(TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION refill_founder_next_moves()
            TO adiba_api;
        -- Internal helper adiba_api-কে নয় (সরু দরজাই পথ)।
        REVOKE EXECUTE ON FUNCTION
            founder_next_moves_refill_internal(TEXT) FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION
            founder_next_moves_actor_ok(BOOLEAN) FROM adiba_api;
    END IF;
END $$;

COMMIT;
