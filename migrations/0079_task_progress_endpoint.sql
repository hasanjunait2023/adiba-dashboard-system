-- 0079_task_progress_endpoint.sql — Lightweight progress endpoint
-- (Hermes UI proposal 3, 2026-12-06; board
-- backend-progress-endpoint-hermes-proposal-20261206)।
--
-- Agent token (write:own) SSH/board_dispatch ছাড়াই নিজের tenant-এর
-- চলমান কাজে progress_pct + free-text note দিতে পারবে। লেখা শুধু
-- সরু SECURITY DEFINER দরজা update_task_progress() দিয়ে;
-- adiba_api-র tasks-এ সরাসরি write grant আগের মতোই নেই।
--
-- সৎ সীমা / guard (fail-closed):
--  * tenant দেয়াল: task শুধু app_current_tenant()-এর ভেতরে খোঁজা
--    হয়; অন্য tenant-এর task = task_not_found (অস্তিত্ব ফাঁস নয়)।
--  * owner_view on = read-only refuse (0015 pattern)।
--  * শুধু চলছে/verification অবস্থায় — পাওয়া কাজে progress দিয়ে
--    fake pickup নয়, সম্পন্ন/blocked/parked-এও নয় (409)।
--  * progress_pct 0..99 — 100 এখানে নয়; সম্পন্ন শুধু
--    verification + evidence + checker পথে (0073 guard অপরিবর্তিত)।
--  * monotonic GREATEST (board_dispatch-এর একই নিয়ম): কম pct
--    পাঠালে পুরনো মান থাকে, changed=false ফেরত — মিথ্যা অগ্রগতি নয়।
--  * progress_changed_at হাতে বসানো হয় না: pct সত্যিই বাড়লেই
--    0045 trigger ঘড়ি এগোয়; note-only/touch-এ ঘড়ি নড়ে না
--    (stale alarm এড়ানোর পথ নয়)।
--  * note (<=1000) chain_events 'report' event-এ actorসহ record;
--    secret-ধাঁচের লেখা app layer-এ SECRET_RE দিয়ে refuse হয়।
-- Idempotent। Down: 0079_task_progress_endpoint_down.sql।
BEGIN;

CREATE OR REPLACE FUNCTION update_task_progress(
    p_task_key TEXT,
    p_progress_pct INTEGER,
    p_note TEXT DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_note TEXT := nullif(btrim(coalesce(p_note, '')), '');
    t tasks%ROWTYPE;
    v_new_pct INTEGER;
    v_old_pct INTEGER;
    v_changed BOOLEAN;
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
    IF p_task_key IS NULL
       OR p_task_key !~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,140}$'
       OR p_progress_pct IS NULL
       OR p_progress_pct < 0 OR p_progress_pct > 99
       OR (v_note IS NOT NULL AND length(v_note) > 1000) THEN
        RAISE EXCEPTION 'invalid_progress';
    END IF;

    SELECT * INTO t FROM tasks
     WHERE tenant_id = v_tenant AND task_key = p_task_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'task_not_found';
    END IF;
    IF t.status NOT IN ('চলছে', 'verification') THEN
        RAISE EXCEPTION 'invalid_transition: %', t.status;
    END IF;

    v_old_pct := t.progress_pct;
    v_new_pct := GREATEST(t.progress_pct, p_progress_pct);
    v_changed := v_new_pct > t.progress_pct;

    IF v_changed THEN
        -- progress_changed_at trigger (0045) বসাবে; এখানে নয়।
        UPDATE tasks
           SET progress_pct = v_new_pct,
               updated_at = now()
         WHERE tenant_id = v_tenant AND id = t.id
        RETURNING * INTO t;
    END IF;

    IF v_changed OR v_note IS NOT NULL THEN
        INSERT INTO chain_events(tenant_id, event_key, task_id,
                                 from_actor, to_actor, event_type,
                                 note, created_by)
        VALUES (v_tenant,
                p_task_key || ':progress:' ||
                    substr(gen_random_uuid()::text, 1, 12),
                t.id, v_actor, v_actor, 'report',
                'progress ' || v_new_pct || '%' ||
                CASE WHEN v_note IS NOT NULL
                     THEN ' | ' || v_note ELSE '' END,
                v_actor)
        ON CONFLICT (tenant_id, event_key) DO NOTHING;

        INSERT INTO audit_log(tenant_id, actor, action, table_name,
                              record_id, old_value, new_value,
                              acted_at, created_by)
        VALUES (v_tenant, v_actor, 'TASK_PROGRESS', 'tasks',
                p_task_key,
                jsonb_build_object('progress_pct', v_old_pct),
                jsonb_build_object('progress_pct', v_new_pct,
                                   'changed', v_changed,
                                   'note', v_note,
                                   'tenant_id', v_tenant),
                now(), v_actor);
    END IF;

    RETURN jsonb_build_object(
        'task_key', p_task_key,
        'status', t.status,
        'progress_pct', t.progress_pct,
        'changed', v_changed,
        'note_recorded', v_note IS NOT NULL,
        'progress_changed_at', t.progress_changed_at,
        'tenant_id', v_tenant);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION update_task_progress(TEXT, INTEGER, TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            update_task_progress(TEXT, INTEGER, TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
