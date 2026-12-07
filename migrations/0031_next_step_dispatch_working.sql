-- 0031_next_step_dispatch_working.sql — dispatch bug fix
-- (Alex 2026-12-05 23:07): "Candidate register gate decision pack"
-- dispatch board-এ গিয়েছিল (23:03:28, next-m01-candidate-register-gate)
-- কিন্তু task 'পাওয়া' 0%-এ পড়ে ছিল আর item একই list-এ থেকে গিয়েছিল
-- — Alex-এর চোখে "dispatch গেল না, item সরল না"। কারণ: dispatch দরজা
-- task পাওয়া/0 + item dispatched বানাত, pickup loop ছিল না।
-- Fix: dispatch মানেই Adiba route করেছে, team কাজ শুরু — board task
-- 'চলছে' 10%, item stage 'running' (Working section)। Idempotent,
-- Ready-only, owner-only, Tier C অপরিবর্তিত। পুরনো dispatched+পাওয়া
-- জোড়া backfill-এ running হয়।
BEGIN;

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
    -- Click শুধু Alex owner session-এর; agent token Alex সাজতে পারবে না।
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

    v_new_key := 'next-' || p_item_key;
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

-- Backfill: আগের dispatch-এ আটকে থাকা জোড়া Working-এ তোলা।
UPDATE tasks t SET status='চলছে', progress_pct=GREATEST(t.progress_pct,10),
       updated_at=now()
  FROM project_next_steps p
 WHERE p.tenant_id=t.tenant_id AND p.board_task_key=t.task_key
   AND p.stage='dispatched' AND t.status='পাওয়া';
UPDATE project_next_steps p SET stage='running', updated_at=now()
  FROM tasks t
 WHERE t.tenant_id=p.tenant_id AND t.task_key=p.board_task_key
   AND p.stage='dispatched' AND t.status IN ('চলছে','verification');

COMMIT;
