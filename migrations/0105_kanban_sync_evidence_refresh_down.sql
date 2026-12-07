-- 0105 down — 0083 adiba_kanban_sync_from_task হুবহু ফেরত।
-- Evidence refresh-এ ঠিক হওয়া card evidence ফেরত নয় (সত্য
-- board evidence-ই থাকে; stale পুনর্জন্ম ঠেকাতে)। schema_migrations
-- 0105 row সরে।
BEGIN;

-- Sync দরজা: card না থাকলে Received তৈরি (eligible/force হলে),
-- তারপর target stage পর্যন্ত এক ধাপ করে walk। Card থাকলে
-- eligibility যাই হোক stage sync হয় (tracked কাজ)। পেছনে নয়।
CREATE OR REPLACE FUNCTION adiba_kanban_sync_from_task(
    p_task_key TEXT, p_force BOOLEAN DEFAULT false
) RETURNS JSONB AS $$
DECLARE
    t tasks%ROWTYPE;
    c adiba_personal_tasks%ROWTYPE;
    v_stages TEXT[] := ARRAY['received','planning','jamal','team',
                             'checker','final','monitoring'];
    v_target TEXT;
    v_from INT;
    v_to INT;
    v_i INT;
    v_card_key TEXT;
    v_title TEXT;
    v_instruction TEXT;
    v_evidence TEXT;
    v_created BOOLEAN := false;
BEGIN
    SELECT * INTO t FROM tasks
     WHERE tenant_id = 'adiba' AND task_key = p_task_key;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false,
            'reason', 'board_task_not_found',
            'board_task_key', p_task_key);
    END IF;
    SELECT * INTO c FROM adiba_personal_tasks
     WHERE tenant_id = 'adiba' AND board_task_key = p_task_key
     FOR UPDATE;
    IF NOT FOUND THEN
        IF NOT p_force AND NOT adiba_kanban_task_eligible(t) THEN
            RETURN jsonb_build_object('ok', false,
                'reason', 'not_eligible',
                'board_task_key', p_task_key);
        END IF;
        v_card_key := CASE
            WHEN t.task_key ~ '^[a-z0-9][a-z0-9-]{2,80}$'
            THEN t.task_key
            ELSE left(regexp_replace(lower(t.task_key),
                     '[^a-z0-9-]', '-', 'g'), 72)
                 || '-' || substr(md5(t.task_key), 1, 8) END;
        v_title := left(btrim(t.title), 220);
        IF length(v_title) < 8 THEN
            v_title := v_title || ' (board task)';
        END IF;
        v_instruction := btrim(coalesce(
            nullif(btrim(coalesce(t.description, '')), ''),
            nullif(btrim(coalesce(t.source_ref, '')), ''),
            t.title));
        IF length(v_instruction) < 8 THEN
            v_instruction := v_instruction || ' — ' || t.title;
        END IF;
        INSERT INTO adiba_personal_tasks (
            tenant_id, card_key, title, alex_instruction, stage,
            board_task_key, owner_team, gate)
        VALUES (
            'adiba', v_card_key, v_title, left(v_instruction, 2000),
            'received', t.task_key,
            CASE WHEN length(btrim(coalesce(
                        t.assignee_team, ''))) >= 3
                 THEN btrim(t.assignee_team) ELSE 'Adiba' END,
            CASE t.gate WHEN 'mama_then_alex' THEN 'mama'
                        WHEN 'mama' THEN 'mama'
                        WHEN 'alex_tier_c' THEN 'alex_tier_c'
                        ELSE 'none' END)
        ON CONFLICT (tenant_id, board_task_key)
            WHERE board_task_key IS NOT NULL DO NOTHING;
        v_created := FOUND;
        SELECT * INTO c FROM adiba_personal_tasks
         WHERE tenant_id = 'adiba' AND board_task_key = p_task_key
         FOR UPDATE;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', false,
                'reason', 'card_create_conflict',
                'board_task_key', p_task_key);
        END IF;
        IF v_created THEN
            INSERT INTO audit_log (tenant_id, actor, action,
                table_name, record_id, new_value, acted_at,
                created_by)
            VALUES ('adiba', 'kanban-auto-sync',
                'ADIBA_KANBAN_AUTO_CREATE', 'adiba_personal_tasks',
                c.card_key,
                jsonb_build_object('stage', 'received',
                    'board_task_key', p_task_key,
                    'board_status', t.status,
                    'force', p_force),
                now(), 'system');
        END IF;
    END IF;
    v_target := adiba_kanban_target_stage(t.status);
    IF v_target IS NULL THEN
        RETURN jsonb_build_object('ok', true,
            'card_key', c.card_key, 'stage', c.stage,
            'created', v_created, 'moved', false,
            'board_status', t.status);
    END IF;
    v_from := array_position(v_stages, c.stage);
    v_to := array_position(v_stages, v_target);
    IF v_to <= v_from THEN
        RETURN jsonb_build_object('ok', true,
            'card_key', c.card_key, 'stage', c.stage,
            'created', v_created, 'moved', false,
            'board_status', t.status);
    END IF;
    v_evidence := adiba_kanban_evidence(t.evidence_link);
    IF v_target = 'final' AND length(v_evidence) < 8 THEN
        -- Evidence ছাড়া Final নয় (honesty gate): card Checker-এ
        -- থামবে, board evidence এলে পরের sync-এ Final হবে।
        v_to := array_position(v_stages, 'checker');
        IF v_to <= v_from THEN
            RETURN jsonb_build_object('ok', true,
                'card_key', c.card_key, 'stage', c.stage,
                'created', v_created, 'moved', false,
                'reason', 'evidence_required',
                'board_status', t.status);
        END IF;
    END IF;
    -- এক ধাপ করে walk (skip নয়, guard-এর আত্মা অটুট)।
    FOR v_i IN v_from + 1 .. v_to LOOP
        UPDATE adiba_personal_tasks
           SET stage = v_stages[v_i],
               evidence = CASE
                   WHEN v_stages[v_i] IN ('final', 'monitoring')
                   THEN v_evidence ELSE evidence END,
               completed_at = CASE
                   WHEN v_stages[v_i] IN ('final', 'monitoring')
                   THEN coalesce(completed_at, now())
                   ELSE completed_at END,
               owner_team = CASE
                   WHEN length(btrim(coalesce(
                            t.assignee_team, ''))) >= 3
                   THEN btrim(t.assignee_team)
                   ELSE owner_team END,
               stage_changed_at = now(),
               updated_at = now()
         WHERE tenant_id = 'adiba' AND card_key = c.card_key;
    END LOOP;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, old_value, new_value, acted_at, created_by)
    VALUES ('adiba', 'kanban-auto-sync', 'ADIBA_KANBAN_AUTO_SYNC',
        'adiba_personal_tasks', c.card_key,
        jsonb_build_object('stage', c.stage),
        jsonb_build_object('stage', v_stages[v_to],
            'board_task_key', p_task_key,
            'board_status', t.status),
        now(), 'system');
    RETURN jsonb_build_object('ok', true,
        'card_key', c.card_key, 'from_stage', c.stage,
        'stage', v_stages[v_to], 'created', v_created,
        'moved', true, 'board_status', t.status);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DELETE FROM schema_migrations WHERE version = '0105';

COMMIT;
