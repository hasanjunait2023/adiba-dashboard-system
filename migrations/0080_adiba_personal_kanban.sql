-- 0080_adiba_personal_kanban.sql — Adiba Personal Kanban backend
-- (Alex 2026-12-06 05:15 + Problem section 05:17 +06; board
-- adiba-kanban-backend-20261206; planning
-- teams/frontend/ADIBA-PERSONAL-KANBAN-PLANNING-2026-12-06.md)।
-- * Alex call/chat-এ Adiba-কে দেওয়া কাজ live card হয়ে ধাপে ধাপে
--   এগোয়: received -> planning -> jamal -> team -> checker ->
--   final -> monitoring। Total Kanban আলাদা; এটা Alex-Adiba
--   sync surface। Card board task-এর সঙ্গে linked
--   (board_task_key) — duplicate সত্য নয়।
-- * Stage transition guard DB দরজাতেই: এক ধাপ করে, skip/back
--   নয়; final-এ evidence বাধ্যতামূলক (CHECK + door দুটোই)।
-- * Watcher: final/monitoring card-এ maintained/broken result
--   record; broken alarm dispatch watcher script-এর কাজ।
-- * Problem section: problem_decision_registry-তে severity
--   column (critical/high/medium/low; পুরনো row default medium
--   — সৎ default, পরে re-level করা যাবে) + create দরজা।
-- * লেখা শুধু সরু SECURITY DEFINER দরজা দিয়ে; adiba_api শুধু
--   SELECT + EXECUTE। RLS pattern 0074-এর হুবহু, FORCE RLS।
-- * Actor gate null-safe (0078 শিক্ষা): Alex/Adiba ছাড়া নয়।
-- * Tier C card advance মানে approval/প্রস্তুতি, execution নয়।
--   Mama verdict শুধু Mama। Sara info-only। Demo LOCKED।
-- Idempotent। Down: 0080_adiba_personal_kanban_down.sql।
BEGIN;

CREATE TABLE IF NOT EXISTS adiba_personal_tasks (
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    card_key TEXT NOT NULL
        CHECK (card_key ~ '^[a-z0-9][a-z0-9-]{2,80}$'),
    title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 8 AND 220
        AND title !~ '[\u0980-\u09FF\u0900-\u097F\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]'),
    alex_instruction TEXT NOT NULL
        CHECK (length(btrim(alex_instruction)) >= 8),
    stage TEXT NOT NULL DEFAULT 'received'
        CHECK (stage IN ('received','planning','jamal','team',
                         'checker','final','monitoring')),
    board_task_key TEXT,
    owner_team TEXT NOT NULL DEFAULT 'Adiba'
        CHECK (length(btrim(owner_team)) >= 3),
    gate TEXT NOT NULL DEFAULT 'none'
        CHECK (gate IN ('none','mama','alex_tier_c')),
    evidence TEXT NOT NULL DEFAULT '',
    watcher_status TEXT NOT NULL DEFAULT 'unknown'
        CHECK (watcher_status IN ('unknown','maintained','broken')),
    watcher_note TEXT NOT NULL DEFAULT '',
    last_watcher_check_at TIMESTAMPTZ,
    stage_changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, card_key),
    UNIQUE (id),
    -- Honesty gate: evidence ছাড়া Final/Done নয়।
    CHECK (stage NOT IN ('final','monitoring')
           OR length(btrim(evidence)) >= 8),
    CHECK (stage NOT IN ('final','monitoring')
           OR completed_at IS NOT NULL),
    CHECK (watcher_status = 'unknown'
           OR last_watcher_check_at IS NOT NULL),
    FOREIGN KEY (tenant_id, board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_adiba_personal_tasks_stage
    ON adiba_personal_tasks (tenant_id, stage, stage_changed_at);

DO $$
DECLARE t TEXT := 'adiba_personal_tasks';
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

-- Problem section severity (Alex 2026-12-06 05:17): registry-তে
-- severity leveling। পুরনো row default 'medium' (সৎ default)।
ALTER TABLE problem_decision_registry
    ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT 'medium'
    CHECK (severity IN ('critical','high','medium','low'));
CREATE INDEX IF NOT EXISTS idx_problem_registry_severity
    ON problem_decision_registry (tenant_id, kind, severity, status);

-- Actor gate: Alex অথবা Adiba, null-safe (0078 pattern)।
CREATE OR REPLACE FUNCTION adiba_kanban_actor_ok()
RETURNS TEXT AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS NULL OR v_actor NOT IN ('Alex', 'Adiba') THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    RETURN v_tenant;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Create: Alex-এর কাজ Received stage-এ card হয়ে ওঠে।
CREATE OR REPLACE FUNCTION create_adiba_personal_task(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := adiba_kanban_actor_ok();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_key TEXT := p_payload->>'card_key';
    v_board TEXT := nullif(btrim(coalesce(
        p_payload->>'board_task_key', '')), '');
BEGIN
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
       OR v_key IS NULL OR v_key !~ '^[a-z0-9][a-z0-9-]{2,80}$' THEN
        RAISE EXCEPTION 'invalid_card_key';
    END IF;
    IF v_board IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tasks
         WHERE tenant_id = v_tenant AND task_key = v_board) THEN
        RAISE EXCEPTION 'board_task_not_found: %', v_board;
    END IF;
    BEGIN
        INSERT INTO adiba_personal_tasks (
            tenant_id, card_key, title, alex_instruction, stage,
            board_task_key, owner_team, gate)
        VALUES (
            v_tenant, v_key,
            btrim(p_payload->>'title'),
            btrim(p_payload->>'alex_instruction'),
            'received', v_board,
            coalesce(nullif(btrim(coalesce(
                p_payload->>'owner_team', '')), ''), 'Adiba'),
            coalesce(nullif(p_payload->>'gate', ''), 'none'));
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'card_exists: %', v_key;
    END;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, new_value, acted_at, created_by)
    VALUES (v_tenant, v_actor, 'ADIBA_KANBAN_CREATE',
        'adiba_personal_tasks', v_key,
        jsonb_build_object('stage', 'received',
            'board_task_key', v_board),
        now(), 'dashboard');
    RETURN jsonb_build_object('card_key', v_key,
        'stage', 'received', 'board_task_key', v_board);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Advance: এক ধাপ করে; skip/back refuse; Final-এ evidence
-- বাধ্যতামূলক; একই stage idempotent (board link/team update
-- হতে পারে)। Tier C advance = প্রস্তুতি, execution নয়।
CREATE OR REPLACE FUNCTION advance_adiba_personal_task(
    p_card_key TEXT, p_to_stage TEXT,
    p_evidence TEXT DEFAULT NULL,
    p_board_task_key TEXT DEFAULT NULL,
    p_owner_team TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := adiba_kanban_actor_ok();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_stages TEXT[] := ARRAY['received','planning','jamal','team',
                             'checker','final','monitoring'];
    c adiba_personal_tasks%ROWTYPE;
    v_from INT;
    v_to INT;
    v_evidence TEXT;
    v_board TEXT := nullif(btrim(coalesce(p_board_task_key, '')), '');
BEGIN
    IF p_card_key IS NULL
       OR p_card_key !~ '^[a-z0-9][a-z0-9-]{2,80}$'
       OR p_to_stage IS NULL
       OR NOT (p_to_stage = ANY (v_stages)) THEN
        RAISE EXCEPTION 'invalid_stage';
    END IF;
    SELECT * INTO c FROM adiba_personal_tasks
     WHERE tenant_id = v_tenant AND card_key = p_card_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'card_not_found';
    END IF;
    v_from := array_position(v_stages, c.stage);
    v_to := array_position(v_stages, p_to_stage);
    IF v_to < v_from OR v_to > v_from + 1 THEN
        RAISE EXCEPTION 'invalid_transition: % -> %',
            c.stage, p_to_stage;
    END IF;
    v_evidence := coalesce(
        nullif(btrim(coalesce(p_evidence, '')), ''), c.evidence);
    IF p_to_stage IN ('final', 'monitoring')
       AND length(btrim(coalesce(v_evidence, ''))) < 8 THEN
        RAISE EXCEPTION 'evidence_required';
    END IF;
    IF v_board IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM tasks
         WHERE tenant_id = v_tenant AND task_key = v_board) THEN
        RAISE EXCEPTION 'board_task_not_found: %', v_board;
    END IF;
    UPDATE adiba_personal_tasks
       SET stage = p_to_stage,
           evidence = v_evidence,
           board_task_key = coalesce(v_board, board_task_key),
           owner_team = coalesce(
               nullif(btrim(coalesce(p_owner_team, '')), ''),
               owner_team),
           completed_at = CASE
               WHEN p_to_stage IN ('final', 'monitoring')
               THEN coalesce(completed_at, now())
               ELSE completed_at END,
           stage_changed_at = CASE WHEN p_to_stage <> c.stage
               THEN now() ELSE stage_changed_at END,
           updated_at = now()
     WHERE tenant_id = v_tenant AND card_key = p_card_key;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, old_value, new_value, acted_at, created_by)
    VALUES (v_tenant, v_actor, 'ADIBA_KANBAN_ADVANCE',
        'adiba_personal_tasks', p_card_key,
        jsonb_build_object('stage', c.stage),
        jsonb_build_object('stage', p_to_stage,
            'evidence', v_evidence),
        now(), 'dashboard');
    RETURN jsonb_build_object('card_key', p_card_key,
        'from_stage', c.stage, 'stage', p_to_stage,
        'idempotent', p_to_stage = c.stage,
        'evidence', v_evidence);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Watcher result: শুধু final/monitoring card re-verify ফল।
CREATE OR REPLACE FUNCTION record_adiba_kanban_watcher(
    p_card_key TEXT, p_status TEXT, p_note TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := adiba_kanban_actor_ok();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    c adiba_personal_tasks%ROWTYPE;
BEGIN
    IF p_card_key IS NULL
       OR p_card_key !~ '^[a-z0-9][a-z0-9-]{2,80}$'
       OR p_status IS NULL
       OR p_status NOT IN ('maintained', 'broken') THEN
        RAISE EXCEPTION 'invalid_watcher_status';
    END IF;
    SELECT * INTO c FROM adiba_personal_tasks
     WHERE tenant_id = v_tenant AND card_key = p_card_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'card_not_found';
    END IF;
    IF c.stage NOT IN ('final', 'monitoring') THEN
        RAISE EXCEPTION 'invalid_transition: watcher on %', c.stage;
    END IF;
    UPDATE adiba_personal_tasks
       SET watcher_status = p_status,
           watcher_note = left(coalesce(p_note, ''), 1000),
           last_watcher_check_at = now(),
           updated_at = now()
     WHERE tenant_id = v_tenant AND card_key = p_card_key;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, old_value, new_value, acted_at, created_by)
    VALUES (v_tenant, v_actor, 'ADIBA_KANBAN_WATCHER',
        'adiba_personal_tasks', p_card_key,
        jsonb_build_object('watcher_status', c.watcher_status),
        jsonb_build_object('watcher_status', p_status,
            'note', left(coalesce(p_note, ''), 1000)),
        now(), 'dashboard');
    RETURN jsonb_build_object('card_key', p_card_key,
        'stage', c.stage, 'watcher_status', p_status);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Problem create: severityসহ registry-তে open problem ঢোকে;
-- Permanent Fixer / re-verify process সেখান থেকে track করে।
CREATE OR REPLACE FUNCTION create_problem_registry_entry(
    p_payload JSONB
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := adiba_kanban_actor_ok();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_key TEXT := nullif(btrim(coalesce(
        p_payload->>'entry_key', '')), '');
    v_severity TEXT := p_payload->>'severity';
BEGIN
    IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
       OR v_severity IS NULL
       OR v_severity NOT IN ('critical','high','medium','low')
       OR length(btrim(coalesce(p_payload->>'title', ''))) < 8 THEN
        RAISE EXCEPTION 'invalid_problem';
    END IF;
    IF v_key IS NULL THEN
        v_key := 'problem-'
            || to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYYYMMDD')
            || '-' || substr(md5(clock_timestamp()::text
                || (p_payload->>'title')), 1, 8);
    END IF;
    IF v_key !~ '^[a-z0-9][a-z0-9-]{2,80}$' THEN
        RAISE EXCEPTION 'invalid_problem_key';
    END IF;
    BEGIN
        INSERT INTO problem_decision_registry (
            tenant_id, entry_key, kind, title, source, description,
            owner_team, status, severity, verify_due_at)
        VALUES (
            v_tenant, v_key, 'problem',
            btrim(p_payload->>'title'),
            coalesce(nullif(btrim(coalesce(
                p_payload->>'source', '')), ''),
                v_actor || ' reported via Adiba Kanban Problem '
                || 'section ' || to_char(
                    now() AT TIME ZONE 'Asia/Dhaka',
                    'YYYY-MM-DD HH24:MI') || ' +06'),
            coalesce(p_payload->>'description', ''),
            coalesce(nullif(btrim(coalesce(
                p_payload->>'owner_team', '')), ''),
                'Permanent Fixer Team'),
            'open', v_severity,
            now() + CASE v_severity
                WHEN 'critical' THEN interval '6 hours'
                WHEN 'high' THEN interval '1 day'
                WHEN 'medium' THEN interval '2 days'
                ELSE interval '7 days' END);
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'problem_exists: %', v_key;
    END;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, new_value, acted_at, created_by)
    VALUES (v_tenant, v_actor, 'PROBLEM_REGISTRY_CREATE',
        'problem_decision_registry', v_key,
        jsonb_build_object('severity', v_severity,
            'status', 'open'),
        now(), 'dashboard');
    RETURN jsonb_build_object('entry_key', v_key,
        'kind', 'problem', 'status', 'open',
        'severity', v_severity);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION adiba_kanban_actor_ok() FROM PUBLIC;
REVOKE ALL ON FUNCTION create_adiba_personal_task(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION advance_adiba_personal_task(
    TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION record_adiba_kanban_watcher(
    TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION create_problem_registry_entry(JSONB)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION create_adiba_personal_task(JSONB)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION advance_adiba_personal_task(
            TEXT, TEXT, TEXT, TEXT, TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION record_adiba_kanban_watcher(
            TEXT, TEXT, TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            create_problem_registry_entry(JSONB) TO adiba_api;
        REVOKE EXECUTE ON FUNCTION adiba_kanban_actor_ok()
            FROM adiba_api;
    END IF;
END $$;

-- প্রথম card: board creation নিজেই, live stage team (planning +
-- Jamal handoff শেষ, team কাজ চলছে)। Board task না থাকলে
-- (fresh test DB) seed skip — FK ভাঙবে না। Re-run-এ live stage
-- overwrite নয় (DO NOTHING)।
INSERT INTO adiba_personal_tasks (
    tenant_id, card_key, title, alex_instruction, stage,
    board_task_key, owner_team, gate)
SELECT 'adiba', 'adiba-kanban-board-creation',
    'Adiba Kanban Board Creation',
    'Alex 2026-12-06 05:15 +06: Adiba personal Kanban Overview-এ '
    || 'live card — Received থেকে Monitoring, watcher re-verify; '
    || '05:17 Problem section severityসহ যোগ।',
    'team', 'adiba-personal-kanban-20261206',
    'Frontend Team', 'none'
 WHERE EXISTS (SELECT 1 FROM tenants WHERE slug = 'adiba')
   AND EXISTS (SELECT 1 FROM tasks
                WHERE tenant_id = 'adiba'
                  AND task_key = 'adiba-personal-kanban-20261206')
ON CONFLICT (tenant_id, card_key) DO NOTHING;

COMMIT;
