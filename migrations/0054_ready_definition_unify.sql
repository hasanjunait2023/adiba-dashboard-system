-- 0054_ready_definition_unify.sql — একটাই Ready সংজ্ঞা (2026-12-06;
-- board ready-definition-unify-board-next-steps-20261206, Backend Team,
-- Jamal routing)। Demo Gate LOCKED, Tier C অপরিবর্তিত।
--
-- আগে দুই (আসলে তিন) সংজ্ঞা ছিল:
--   1. Board/Home/Kanban: tasks.is_ready=true + Waiting status (0050)।
--   2. project_next_steps: stage='ready' pipeline item, board task
--      ছাড়াই — live প্রমাণ 2026-12-06: board Ready 7, next-steps
--      Ready 2, সম্পূর্ণ আলাদা (যোগ 9, কোনো surface-এই 9 নয়)।
--   3. Tenant view API: অনুমোদন-অপেক্ষা status মানেই stage='ready'
--      (is_ready না থাকলেও) — app.py-তে একই change-এ ঠিক করা।
--
-- Canonical সংজ্ঞা (একটাই): Ready = প্রস্তুত, dispatchable কাজ যা
-- একবারই board task হিসেবে থাকে — tasks.is_ready=true এবং status
-- Waiting-জাতীয় (পাওয়া/planning/অনুমোদন-অপেক্ষা), queue নয়।
-- project_next_steps stage='ready' এখন সেই একই board task-এর
-- pipeline দৃশ্য: Ready হলেই linked board task (next-<item_key>,
-- is_ready=true) তৈরি/link হয়; Alex dispatch করলে একই task
-- চলছে হয় (trigger is_ready clear করে), duplicate task নয়।
-- Board task সরাসরি চলছে/blocked/parked/সম্পন্ন হলে item stage-ও
-- sync হয়; Waiting+is_ready-তে ফিরলে item আবার ready।
-- RLS/policy/grant বদল নয় — tenant দেয়াল অক্ষুণ্ণ।
BEGIN;

-- Ready board task তৈরি/link করার একমাত্র পথ।
CREATE OR REPLACE FUNCTION ensure_next_step_ready_board_task(
    p_tenant TEXT, p_item_key TEXT
) RETURNS TEXT AS $$
DECLARE
    r project_next_steps%ROWTYPE;
    v_list_id UUID;
    v_key TEXT := 'next-' || p_item_key;
    v_status TEXT;
BEGIN
    SELECT * INTO r FROM project_next_steps
     WHERE tenant_id = p_tenant AND item_key = p_item_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'next_step_not_found: %', p_item_key;
    END IF;
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = p_tenant
       AND list_key = r.space_key || '-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: %', r.space_key || '-main';
    END IF;

    INSERT INTO tasks(tenant_id, task_key, list_id, title, description,
                      status, assignee_team, device, gate, priority,
                      progress_pct, source_ref, created_by, is_ready)
    VALUES (p_tenant, v_key, v_list_id, r.title,
            r.why || E'\n' || r.detail
            || E'\n[Project Next Steps Ready — canonical Ready '
            || '(is_ready) board task; Alex dispatch করলে একই task '
            || 'চলবে। Preparation only; no trade/Demo/money. Tier C '
            || 'stays with Alex. Evidence: ' || r.evidence_ref
            || '. We never give up: blocker হলে BLOCKER-LOG + '
            || 'বিকল্প পথ।]',
            'অনুমোদন-অপেক্ষা', r.owner_team_key, 'new_vps', r.gate,
            r.priority, 0, 'project-next-steps:' || p_item_key,
            'project-next-steps', true)
    ON CONFLICT (tenant_id, task_key) DO NOTHING;

    SELECT status INTO v_status FROM tasks
     WHERE tenant_id = p_tenant AND task_key = v_key
     FOR UPDATE;
    IF v_status IN ('চলছে', 'verification', 'সম্পন্ন') THEN
        RAISE EXCEPTION 'next_step_board_task_active: % is %',
            v_key, v_status;
    END IF;
    -- Waiting/blocked/parked পুরনো task Ready অবস্থায় ফেরে।
    UPDATE tasks
       SET status = 'অনুমোদন-অপেক্ষা', is_ready = true,
           title = r.title, assignee_team = r.owner_team_key,
           gate = r.gate, priority = r.priority,
           source_ref = 'project-next-steps:' || p_item_key,
           updated_at = now()
     WHERE tenant_id = p_tenant AND task_key = v_key;

    UPDATE project_next_steps
       SET board_task_key = v_key, updated_at = now()
     WHERE tenant_id = p_tenant AND item_key = p_item_key;
    RETURN v_key;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION ensure_next_step_ready_board_task(TEXT,TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION
            ensure_next_step_ready_board_task(TEXT,TEXT) FROM adiba_api;
    END IF;
END $$;

-- Backfill: বিদ্যমান stage='ready' item-গুলো canonical Ready board
-- task পায় (বানানো কাজ নয় — item-টাই board-এ দৃশ্যমান হয়)।
DO $$
DECLARE it RECORD;
BEGIN
    FOR it IN SELECT tenant_id, item_key FROM project_next_steps
               WHERE stage = 'ready' ORDER BY tenant_id, item_key
    LOOP
        PERFORM ensure_next_step_ready_board_task(
            it.tenant_id, it.item_key);
    END LOOP;
END $$;

-- Ready ⇒ linked board task (advance আগে task link করে, তারপর
-- stage='ready' বসায় — CHECK প্রতি statement-এই সত্য থাকে)।
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'project_next_steps_ready_board_check'
                     AND conrelid = 'project_next_steps'::regclass) THEN
        ALTER TABLE project_next_steps
            ADD CONSTRAINT project_next_steps_ready_board_check
            CHECK (stage <> 'ready' OR board_task_key IS NOT NULL);
    END IF;
END $$;

-- Advance: 0029 হুবহু + Ready-তে board task link, blocked/parked-এ
-- board task-ও সেই অবস্থায় (Ready count-এ ভুয়া থাকবে না)।
CREATE OR REPLACE FUNCTION advance_project_next_step(
    p_item_key TEXT, p_to_stage TEXT, p_evidence TEXT DEFAULT ''
) RETURNS JSONB AS $$
DECLARE
    r project_next_steps%ROWTYPE;
    v_order TEXT[] := ARRAY['queued','research','analysis','planning',
                            'ready'];
    v_from INT;
    v_to INT;
    v_count INT;
    v_board_key TEXT;
BEGIN
    IF p_item_key IS NULL
       OR p_item_key !~ '^[a-z0-9][a-z0-9-]{1,80}$' THEN
        RAISE EXCEPTION 'invalid_item_key';
    END IF;
    IF p_to_stage IS NULL OR p_to_stage NOT IN
       ('queued','research','analysis','planning','ready',
        'blocked','parked') THEN
        RAISE EXCEPTION 'invalid_stage: %', p_to_stage;
    END IF;
    IF btrim(coalesce(p_evidence, '')) = '' THEN
        RAISE EXCEPTION 'evidence_required';
    END IF;

    SELECT * INTO r FROM project_next_steps
     WHERE tenant_id = 'adiba' AND item_key = p_item_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'next_step_not_found: %', p_item_key;
    END IF;
    IF r.stage IN ('dispatched','running','done') THEN
        RAISE EXCEPTION 'next_step_already_dispatched: % is %',
            p_item_key, r.stage;
    END IF;

    IF p_to_stage IN ('blocked','parked') THEN
        IF r.stage IN ('blocked','parked') THEN
            RAISE EXCEPTION 'next_step_already_held: % is %',
                p_item_key, r.stage;
        END IF;
        UPDATE project_next_steps
           SET stage=p_to_stage, hold_from_stage=r.stage,
               stage_evidence=left(p_evidence, 1000), updated_at=now()
         WHERE tenant_id='adiba' AND item_key=p_item_key;
        IF r.board_task_key IS NOT NULL THEN
            UPDATE tasks SET status=p_to_stage, updated_at=now()
             WHERE tenant_id='adiba'
               AND task_key=r.board_task_key
               AND status IN ('পাওয়া','planning','অনুমোদন-অপেক্ষা');
        END IF;
        RETURN jsonb_build_object('item_key', p_item_key,
            'from_stage', r.stage, 'stage', p_to_stage,
            'board_task_key', r.board_task_key);
    END IF;

    IF r.stage IN ('blocked','parked') THEN
        IF p_to_stage <> r.hold_from_stage THEN
            RAISE EXCEPTION 'next_step_resume_stage: % must return to %',
                p_item_key, r.hold_from_stage;
        END IF;
        IF p_to_stage IN ('research','analysis','planning') THEN
            SELECT count(*) INTO v_count FROM project_next_steps
             WHERE tenant_id='adiba' AND space_key=r.space_key
               AND item_key <> p_item_key
               AND stage IN ('research','analysis','planning');
            IF v_count >= 1 THEN
                RAISE EXCEPTION 'next_step_wip_limit: % pipeline busy',
                    r.space_key;
            END IF;
        END IF;
        IF p_to_stage = 'ready' THEN
            SELECT count(*) INTO v_count FROM project_next_steps
             WHERE tenant_id='adiba' AND space_key=r.space_key
               AND item_key <> p_item_key AND stage='ready';
            IF v_count >= 3 THEN
                RAISE EXCEPTION 'next_step_ready_limit: % ready queue full',
                    r.space_key;
            END IF;
            v_board_key := ensure_next_step_ready_board_task(
                'adiba', p_item_key);
        END IF;
        UPDATE project_next_steps
           SET stage=p_to_stage, hold_from_stage=NULL,
               stage_evidence=left(p_evidence, 1000), updated_at=now()
         WHERE tenant_id='adiba' AND item_key=p_item_key;
        RETURN jsonb_build_object('item_key', p_item_key,
            'from_stage', r.stage, 'stage', p_to_stage,
            'board_task_key', coalesce(v_board_key, r.board_task_key));
    END IF;

    v_from := array_position(v_order, r.stage);
    v_to := array_position(v_order, p_to_stage);
    IF v_to IS NULL OR v_from IS NULL OR v_to <> v_from + 1 THEN
        RAISE EXCEPTION 'next_step_stage_skip: % % -> % not allowed',
            p_item_key, r.stage, p_to_stage;
    END IF;

    IF p_to_stage IN ('research','analysis','planning') THEN
        SELECT count(*) INTO v_count FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=r.space_key
           AND item_key <> p_item_key
           AND stage IN ('research','analysis','planning');
        IF v_count >= 1 THEN
            RAISE EXCEPTION 'next_step_wip_limit: % pipeline busy',
                r.space_key;
        END IF;
    END IF;
    IF p_to_stage = 'ready' THEN
        IF btrim(r.why) = '' OR btrim(r.detail) = ''
           OR btrim(r.evidence_ref) = '' THEN
            RAISE EXCEPTION 'next_step_not_curated: % needs why/detail/'
                'evidence_ref before ready', p_item_key;
        END IF;
        SELECT count(*) INTO v_count FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=r.space_key
           AND item_key <> p_item_key AND stage='ready';
        IF v_count >= 3 THEN
            RAISE EXCEPTION 'next_step_ready_limit: % ready queue full',
                r.space_key;
        END IF;
        v_board_key := ensure_next_step_ready_board_task(
            'adiba', p_item_key);
    END IF;

    UPDATE project_next_steps
       SET stage=p_to_stage, stage_evidence=left(p_evidence, 1000),
           updated_at=now()
     WHERE tenant_id='adiba' AND item_key=p_item_key;
    RETURN jsonb_build_object('item_key', p_item_key,
        'from_stage', r.stage, 'stage', p_to_stage,
        'board_task_key', coalesce(v_board_key, r.board_task_key));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION advance_project_next_step(TEXT,TEXT,TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION
            advance_project_next_step(TEXT,TEXT,TEXT) FROM adiba_api;
    END IF;
END $$;

-- Dispatch: 0031 হুবহু, তবে Ready board task-টাই চলছে হয়
-- (নতুন duplicate নয়); task না থাকলে (পুরনো drift) তৈরি হয়।
CREATE OR REPLACE FUNCTION dispatch_project_next_step(p_item_key TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    r project_next_steps%ROWTYPE;
    v_list_id UUID;
    v_task_id UUID;
    v_new_key TEXT;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF current_setting('app.actor', true) IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_item_key IS NULL
       OR p_item_key !~ '^[a-z0-9][a-z0-9-]{1,80}$' THEN
        RAISE EXCEPTION 'invalid_item_key';
    END IF;

    SELECT * INTO r FROM project_next_steps
     WHERE tenant_id = v_tenant AND item_key = p_item_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'next_step_not_found: %', p_item_key;
    END IF;

    IF r.stage IN ('dispatched','running','done')
       AND r.board_task_key IS NOT NULL THEN
        RETURN jsonb_build_object(
            'item_key', p_item_key, 'stage', r.stage,
            'board_task_key', r.board_task_key,
            'owner_team', r.owner_team_key,
            'already_dispatched', true);
    END IF;
    IF r.stage <> 'ready' THEN
        RAISE EXCEPTION 'next_step_not_ready: % is %',
            p_item_key, r.stage;
    END IF;

    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = v_tenant
       AND list_key = r.space_key || '-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: %', r.space_key || '-main';
    END IF;

    v_new_key := coalesce(r.board_task_key, 'next-' || p_item_key);
    INSERT INTO tasks(tenant_id, task_key, list_id, title, description,
                      status, assignee_team, device, gate, priority,
                      progress_pct, source_ref, created_by)
    VALUES (v_tenant, v_new_key, v_list_id, r.title,
            r.why || E'\n' || r.detail
            || E'\n[Project Next Steps dispatch by Alex — preparation '
            || 'task only; no trade/Demo/money. Tier C stays with '
            || 'Alex. Evidence: ' || r.evidence_ref
            || '. We never give up: blocker হলে BLOCKER-LOG + '
            || 'বিকল্প পথ।]',
            'চলছে', r.owner_team_key, 'new_vps', r.gate, r.priority,
            10, 'project-next-steps:' || p_item_key, 'project-next-steps')
    ON CONFLICT (tenant_id, task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        -- Canonical Ready task-টাই dispatch: চলছে + is_ready clear
        -- (trigger), একই row — duplicate নয়।
        UPDATE tasks
           SET status='চলছে',
               progress_pct=GREATEST(progress_pct, 10),
               updated_at=now()
         WHERE tenant_id = v_tenant AND task_key = v_new_key
           AND status IN ('পাওয়া','planning','অনুমোদন-অপেক্ষা',
                          'blocked','parked')
        RETURNING id INTO v_task_id;
    END IF;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
         WHERE tenant_id = v_tenant AND task_key = v_new_key;
    END IF;

    INSERT INTO chain_events(tenant_id, event_key, task_id, from_actor,
                             to_actor, event_type, note, created_by)
    VALUES
      (v_tenant, 'next-step-dispatch:' || p_item_key || ':alex-adiba',
       v_task_id, 'Alex', 'Adiba', 'dispatch',
       'Project Next Steps click dispatch (' || p_item_key || ')',
       'project-next-steps'),
      (v_tenant, 'next-step-dispatch:' || p_item_key || ':adiba-team',
       v_task_id, 'Adiba', r.owner_team_key, 'dispatch',
       'Adiba routed to owner team ' || r.owner_team_key
       || ' — preparation only, Tier C unchanged',
       'project-next-steps')
    ON CONFLICT (tenant_id, event_key) DO NOTHING;

    UPDATE project_next_steps
       SET stage='running', board_task_key=v_new_key,
           dispatched_at=now(), dispatched_by='Alex', updated_at=now()
     WHERE tenant_id = v_tenant AND item_key = p_item_key;

    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (v_tenant, 'Alex', 'PROJECT_NEXT_STEP_DISPATCHED',
            'project_next_steps', p_item_key,
            jsonb_build_object('stage', r.stage),
            jsonb_build_object('stage', 'running',
                               'board_task_key', v_new_key,
                               'owner_team', r.owner_team_key,
                               'space_key', r.space_key,
                               'tenant_id', v_tenant),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'item_key', p_item_key, 'stage', 'running',
        'board_task_key', v_new_key, 'owner_team', r.owner_team_key,
        'space_key', r.space_key, 'already_dispatched', false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION dispatch_project_next_step(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION dispatch_project_next_step(TEXT)
            TO adiba_api;
    END IF;
END $$;

-- Sync দুই দিকেই: board task-ই canonical Ready/running/blocked/
-- parked/done অবস্থা; item stage তার pipeline প্রতিচ্ছবি।
CREATE OR REPLACE FUNCTION sync_project_next_step_from_task()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'সম্পন্ন'
       AND btrim(coalesce(NEW.evidence_link, '')) <> '' THEN
        UPDATE project_next_steps
           SET stage='done',
               completed_at=coalesce(NEW.completed_at, now()),
               completion_evidence=left(NEW.evidence_link, 500),
               updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage IN ('ready','dispatched','running');
    ELSIF NEW.status IN ('চলছে','verification') THEN
        UPDATE project_next_steps
           SET stage='running', updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage IN ('ready','dispatched');
    ELSIF NEW.status IN ('blocked','parked') THEN
        UPDATE project_next_steps
           SET stage=NEW.status, hold_from_stage='ready',
               updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage='ready';
    ELSIF NEW.is_ready
          AND NEW.status IN ('পাওয়া','planning','অনুমোদন-অপেক্ষা') THEN
        UPDATE project_next_steps
           SET stage='ready', hold_from_stage=NULL, updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage IN ('dispatched','running','blocked','parked');
    ELSIF NOT NEW.is_ready
          AND NEW.status IN ('পাওয়া','planning','অনুমোদন-অপেক্ষা') THEN
        -- Ready flag তুলে নিলে item-ও আর Ready নয়।
        UPDATE project_next_steps
           SET stage='planning', updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage='ready';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_next_step_sync ON tasks;
CREATE TRIGGER trg_next_step_sync
    AFTER UPDATE OF status, is_ready ON tasks
    FOR EACH ROW EXECUTE FUNCTION sync_project_next_step_from_task();

-- Reconcile: drift মেরামত — Ready item-এর board task নিশ্চিত করা
-- + আগের done/running sync।
CREATE OR REPLACE FUNCTION reconcile_project_next_steps()
RETURNS JSONB AS $$
DECLARE
    v_done INT := 0; v_running INT := 0; v_ready INT := 0;
    it RECORD;
BEGIN
    FOR it IN SELECT p.tenant_id, p.item_key
                FROM project_next_steps p
                LEFT JOIN tasks t
                  ON t.tenant_id = p.tenant_id
                 AND t.task_key = p.board_task_key
               WHERE p.stage = 'ready'
                 AND (t.task_key IS NULL OR NOT t.is_ready
                      OR t.status NOT IN ('পাওয়া','planning',
                                          'অনুমোদন-অপেক্ষা'))
    LOOP
        BEGIN
            PERFORM ensure_next_step_ready_board_task(
                it.tenant_id, it.item_key);
            v_ready := v_ready + 1;
        EXCEPTION WHEN OTHERS THEN
            -- active board task থাকলে sync trigger-ই stage ঠিক
            -- করবে; reconcile পুরোটা থামবে না।
            NULL;
        END;
    END LOOP;
    UPDATE project_next_steps p
       SET stage='done',
           completed_at=coalesce(t.completed_at, now()),
           completion_evidence=left(t.evidence_link, 500),
           updated_at=now()
      FROM tasks t
     WHERE t.tenant_id=p.tenant_id AND t.task_key=p.board_task_key
       AND p.stage IN ('ready','dispatched','running')
       AND t.status='সম্পন্ন'
       AND btrim(coalesce(t.evidence_link, '')) <> '';
    GET DIAGNOSTICS v_done = ROW_COUNT;
    UPDATE project_next_steps p
       SET stage='running', updated_at=now()
      FROM tasks t
     WHERE t.tenant_id=p.tenant_id AND t.task_key=p.board_task_key
       AND p.stage IN ('ready','dispatched')
       AND t.status IN ('চলছে','verification');
    GET DIAGNOSTICS v_running = ROW_COUNT;
    RETURN jsonb_build_object('done', v_done, 'running', v_running,
                              'ready_linked', v_ready);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION reconcile_project_next_steps() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION reconcile_project_next_steps()
            FROM adiba_api;
    END IF;
END $$;

COMMENT ON COLUMN project_next_steps.stage IS
    'pipeline stage; ready = canonical board Ready (linked tasks.is_ready=true + Waiting status, 0054) — আলাদা সংজ্ঞা নয়';

COMMIT;
