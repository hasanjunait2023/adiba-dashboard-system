-- 0036_tenant_seed_role_fix.sql — tenant_seed role তৈরির fix
-- (2026-12-05 রাত, live probe: ALTER ROLE ... NOSUPERUSER শুধু
-- superuser পারে — seed-এর ALTER ব্যর্থ হয়ে subtxn rollback-এ
-- সদ্য তৈরি role মুছে যেত, role_ready=false)। Fix: CREATE-এই
-- সব attribute, ALTER নয়; ধাপে ধাপে আলাদা subtxn; role_error
-- সৎভাবে return-এ (secret নয়)। বাকি seed হুবহু 0032।
BEGIN;

CREATE OR REPLACE FUNCTION tenant_seed(p_slug TEXT)
RETURNS JSONB AS $$
DECLARE
    t tenants%ROWTYPE;
    v_space_id UUID;
    v_list_id UUID;
    v_role_ready BOOLEAN := false;
    v_role_error TEXT;
    v_role TEXT := 'tenant_' || p_slug;
BEGIN
    SELECT * INTO t FROM tenants WHERE slug = p_slug;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', p_slug;
    END IF;
    IF t.status = 'deleted' THEN
        RETURN jsonb_build_object('tenant_id', p_slug,
                                  'seeded', false,
                                  'reason', 'deleted');
    END IF;
    PERFORM set_config('app.access_door', 'on', true);

    -- DB role (RLS tenant membership-এর চাবি): CREATEROLE থাকলে
    -- নিজে তৈরি; না থাকলে fail-closed সৎ report (owner view তবু
    -- চলবে, agent token ops role script-এর পর)। Role সবসময়
    -- NOLOGIN/NOSUPERUSER/NOBYPASSRLS — login/secret পথ নয়।
    -- 0036 fix: ALTER ROLE NOSUPERUSER শুধু superuser পারে (live
    -- probe) — CREATE-এই সব attribute, ALTER নয়; প্রতিটা ধাপ
    -- আলাদা subtxn যাতে একটা ব্যর্থতায় তৈরি role মুছে না যায়।
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER '
                           'NOBYPASSRLS NOCREATEDB NOCREATEROLE '
                           'NOREPLICATION', v_role);
        END IF;
    EXCEPTION WHEN OTHERS THEN
        v_role_error := SQLERRM;
    END;
    BEGIN
        EXECUTE format('GRANT %I TO adiba', v_role);
    EXCEPTION WHEN OTHERS THEN
        v_role_error := coalesce(v_role_error, SQLERRM);
    END;
    BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles
                    WHERE rolname = 'adiba_api') THEN
            EXECUTE format('GRANT %I TO adiba_api', v_role);
        END IF;
    EXCEPTION WHEN OTHERS THEN
        v_role_error := coalesce(v_role_error, SQLERRM);
    END;
    v_role_ready := EXISTS (
        SELECT 1 FROM pg_roles
         WHERE rolname = v_role AND NOT rolcanlogin
           AND NOT rolsuper AND NOT rolbypassrls
           AND pg_has_role('adiba_api', rolname, 'MEMBER'));

    -- Agent registry (avatar switcher-এর পরিচয়)
    INSERT INTO agents(tenant_id, agent_key, name, team_key, kind,
                       status)
    VALUES (p_slug, p_slug, t.display_name, NULL,
            CASE WHEN t.kind = 'family' THEN 'family-agent'
                 WHEN t.kind = 'alex' THEN 'ceo'
                 ELSE 'external-agent' END,
            'active')
    ON CONFLICT (tenant_id, agent_key) DO NOTHING;

    -- Project registry = নিজের space + main list
    INSERT INTO spaces(tenant_id, space_key, name, description,
                       sort_order, created_by)
    VALUES (p_slug, p_slug, t.display_name,
            t.display_name || ' tenant project space', 0, 'Backend')
    ON CONFLICT (tenant_id, space_key) DO NOTHING;
    SELECT id INTO v_space_id FROM spaces
     WHERE tenant_id = p_slug AND space_key = p_slug;

    INSERT INTO lists(tenant_id, list_key, space_id, name, description,
                      sort_order, created_by)
    VALUES (p_slug, p_slug || '-main', v_space_id,
            t.display_name || ' Main',
            t.display_name || ' tenant task list', 0, 'Backend')
    ON CONFLICT (tenant_id, list_key) DO NOTHING;
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = p_slug AND list_key = p_slug || '-main';

    -- নিজের team (org tree / panel-এ খালি নয়)
    INSERT INTO teams(tenant_id, team_key, name, kind, is_standing,
                      sort_order)
    VALUES (p_slug, p_slug || '-team', t.display_name || ' Team',
            'standing', true, 0)
    ON CONFLICT (tenant_id, team_key) DO NOTHING;

    -- Welcome task (board কখনো পুরো খালি নয়; বিদ্যমান থাকলে নয়)
    INSERT INTO tasks(tenant_id, task_key, list_id, title, description,
                      status, assignee_agent, device, gate, priority,
                      created_by, team_id)
    VALUES (p_slug, p_slug || '-welcome', v_list_id,
            'স্বাগতম: ' || t.display_name || ' নিজের dashboard',
            'নিজের space/list/project, cross-task mirror, chat, '
            'presence আর Brain (tenants/' || p_slug || '/) — সব '
            'real-time এই panel-এ। অন্য tenant-এর data শুধু Alex '
            'approval grant-এ।',
            'পাওয়া', p_slug, 'unknown', 'none', 'normal',
            'Backend', p_slug || '-team')
    ON CONFLICT (tenant_id, task_key) DO NOTHING;

    -- Chat thread: external মাত্র (0023 নিয়ম; family read-only —
    -- Brother-এর thread তৈরি করে read-only ভাঙা নয়, alex/Adiba-র
    -- নিজের thread আগের মতোই ops পথে)।
    IF t.kind = 'external' THEN
        INSERT INTO chat_threads(tenant_id, thread_key, name,
                                 agent_name, agent_key, kind,
                                 sort_order, active, last_read_at)
        VALUES (p_slug, p_slug || '-main',
                t.display_name || ' — Main', t.display_name,
                p_slug, 'main', 1, true, now())
        ON CONFLICT (tenant_id, thread_key) DO UPDATE
           SET agent_key = coalesce(chat_threads.agent_key,
                                    EXCLUDED.agent_key);
    END IF;

    -- Presence row: offline + heartbeat NULL (কখনো heartbeat আসেনি —
    -- panel "no heartbeat yet" সৎভাবে দেখাবে; heartbeat এলে online)।
    INSERT INTO agent_presence(tenant_id, agent_key, status,
                               last_heartbeat_at, last_notified_at)
    VALUES (p_slug, p_slug, 'offline', NULL, NULL)
    ON CONFLICT (tenant_id, agent_key) DO NOTHING;

    -- Agent card (capability registry; secret কখনো নয় — 0018 CHECK)
    INSERT INTO agent_cards(tenant_id, agent_key, card)
    VALUES (p_slug, p_slug, jsonb_build_object(
        'card_version', '1.0', 'tenant', p_slug,
        'agent_key', p_slug, 'name', t.display_name,
        'kind', t.kind, 'status', t.status,
        'skills', '[]'::jsonb,
        'security', jsonb_build_object('auth', 'bearer',
            'scopes', '[]'::jsonb, 'rls', 'force',
            'trading', 'none'),
        'endpoints', jsonb_build_object(
            'board', '/api/v1/board',
            'dashboard', '/api/v1/dashboard?tenant=' || p_slug,
            'cross_tasks', '/api/v1/cross-tasks',
            'chat_threads', '/api/v1/chat/threads',
            'presence', '/api/v1/chat/presence',
            'brain', '/api/v1/brain?tenant=' || p_slug,
            'brain_inbox', '/api/v1/brain/inbox'),
        'brain_path', 'tenants/' || p_slug || '/'))
    ON CONFLICT (tenant_id, agent_key) DO NOTHING;

    -- Project milestone (project registry-তে নিজের project দৃশ্যমান)
    INSERT INTO project_milestones(tenant_id, milestone_key,
                                   project_key, title, stage, verdict,
                                   next_action, updated_by)
    VALUES (p_slug, p_slug || '-main', p_slug,
            t.display_name || ' — main project', 'active',
            'UNKNOWN',
            'নিজের কাজ cross-task/board/chat/Brain দিয়ে এগিয়ে নেওয়া',
            'Backend')
    ON CONFLICT (tenant_id, milestone_key) DO NOTHING;

    RETURN jsonb_build_object(
        'tenant_id', p_slug, 'seeded', true, 'kind', t.kind,
        'display_name', t.display_name,
        'status', t.status, 'role_ready', v_role_ready,
        'role_error', v_role_error,
        'space_key', p_slug, 'list_key', p_slug || '-main',
        'chat_thread', CASE WHEN t.kind = 'external'
                            THEN p_slug || '-main' ELSE NULL END,
        'brain_path', 'tenants/' || p_slug || '/');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION tenant_seed(TEXT) FROM PUBLIC;

COMMIT;
