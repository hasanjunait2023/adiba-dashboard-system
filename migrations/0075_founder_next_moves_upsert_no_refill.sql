-- 0075 — Founder Next Moves upsert auto-refill সরানো
-- (2026-12-06 rollback proof-এ ধরা: pool card একে একে upsert
-- করলে প্রতিটা upsert refill ডেকে আগে-ঢোকা card active করে
-- দিত, score ক্রম ভাঙত — সর্বোচ্চ score pool-এ থেকে যেত)।
-- Planning: refill trigger dispatch/complete/POST refill;
-- seed 15 active + pool explicit, অথবা pool ভরে refill call
-- (তখন score DESC ক্রমেই উঠবে)। Upsert এখন শুধু card লেখে
-- + সৎ count ফেরত দেয়, promote করে না।
-- Idempotent। Down: 0075_..._down.sql (0074 আচরণ ফেরত)।
BEGIN;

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

REVOKE ALL ON FUNCTION upsert_founder_next_move(JSONB) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION upsert_founder_next_move(JSONB)
            TO adiba_api;
    END IF;
END $$;

COMMIT;
