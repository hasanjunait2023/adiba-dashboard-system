-- 0032_tenant_autoseed_mirror.sql — Tenant dashboard 100% finalize
-- (2026-12-05 রাত, Boss Alex: বাকি agent Hermes/Sara/Zara/Brother
-- dashboard A-to-Z real-time data দিয়ে finalize; নতুন agent add হলে
-- auto 100% show। Board: tenant-dashboard-100pct-finalize-20261205)
--
-- Audit root cause (TENANT-DATA-AUDIT-2026-12-05-2240 + live যাচাই):
-- data পথ ছিল, কিন্তু (১) tenant তৈরির কোনো দরজা/অটো-সিড ছিল না —
-- প্রতিটা agent হাতে onboard script; একটা ধাপ বাদ গেলেই panel খালি
-- (Zara-র Brain folder-ই ছিল না, Brother chat thread নেই, presence
-- row কারো নেই)। (২) Cross-task receiver-এর নিজের tasks board-এ
-- mirror হতো না — Hermes cross ১২টা, নিজের board-এ মাত্র ১ seed।
-- (৩) tenants/agents/spaces/lists/agent_cards/agent_presence বদলে
-- pg_notify ছিল না — নতুন agent/presence SSE দিয়ে live আসত না।
--
-- এই migration:
-- * tenant_seed(slug): idempotent অটো-সিড — agent + space (project
--   registry) + list + team + welcome task + chat thread (external
--   মাত্র; family/Brother chat read-only অপরিবর্তিত, thread নয়) +
--   presence row (offline, heartbeat NULL = কখনো আসেনি, সৎ) +
--   agent_card + project milestone। বিদ্যমান data overwrite নয়।
-- * admin_create_tenant(slug, display_name, kind): Alex owner দরজা
--   (app_require_alex) — tenant + seed + tenant_<slug> DB role
--   (CREATEROLE থাকলে; না থাকলে role_ready=false সৎভাবে, seed তবু
--   হয়, ops script setup_tenant_roles.sh fallback) + audit + notify।
--   Token এখানে নয় — raw token শুধু access দরজায় একবার (secret নিয়ম)।
-- * admin_seed_tenant(slug): বিদ্যমান tenant repair/re-seed দরজা।
-- * Cross-task own-task mirror trigger + backfill: receiver tenant-এর
--   নিজের board-এ task (pending=পাওয়া, accepted=চলছে,
--   done=সম্পন্ন+evidence cross_task:<id>, rejected=parked)।
--   Mirror শুধু receiver-এর ঘরে; sender-এর board অপরিবর্তিত।
-- * Notify trigger: tenants/agents/spaces/lists/agent_cards/
--   agent_presence — SSE real-time সব tenant-ঘটনায়।
-- * agent_presence: status 'offline' + last_heartbeat_at NULL অনুমতি
--   (seed row); heartbeat/receipt এলে online হয় (receipt দরজা
--   offline->online সহ হালনাগাদ)।
-- * Backfill: সব active tenant seed + সব cross-task mirror।
-- Tier C/Demo Gate অপরিবর্তিত — trade/account/cost পথ এখানে নেই।
-- Down: 0032_tenant_autoseed_mirror_down.sql (mirror task মোছে না —
-- সেগুলো এখন receiver-এর নিজের board ইতিহাস; down শুধু দরজা/trigger)।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.tenants') IS NULL
       OR to_regclass('public.cross_tasks') IS NULL
       OR to_regclass('public.agent_presence') IS NULL THEN
        RAISE EXCEPTION '0032 পূর্বশর্ত ব্যর্থ: আগে 0012-0026 apply করুন';
    END IF;
END $$;

-- ----------------------------------------------------------------------
-- 1. Presence: offline seed অবস্থা (heartbeat কখনো আসেনি = NULL, সৎ)
-- ----------------------------------------------------------------------
ALTER TABLE agent_presence
    ALTER COLUMN last_heartbeat_at DROP NOT NULL;
ALTER TABLE agent_presence
    DROP CONSTRAINT IF EXISTS agent_presence_status_check;
ALTER TABLE agent_presence
    ADD CONSTRAINT agent_presence_status_check
    CHECK (status IN ('online','busy','away','offline'));

-- ----------------------------------------------------------------------
-- 2. tenant_seed(slug) — idempotent অটো-সিড (definer; সরাসরি API নয়,
--    admin দরজা + mirror trigger + backfill ব্যবহার করে)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tenant_seed(p_slug TEXT)
RETURNS JSONB AS $$
DECLARE
    t tenants%ROWTYPE;
    v_space_id UUID;
    v_list_id UUID;
    v_role_ready BOOLEAN := false;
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
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER '
                           'NOBYPASSRLS NOCREATEDB NOCREATEROLE '
                           'NOREPLICATION', v_role);
        END IF;
        EXECUTE format('ALTER ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS '
                       'NOCREATEDB NOCREATEROLE NOREPLICATION', v_role);
        EXECUTE format('GRANT %I TO adiba', v_role);
        IF EXISTS (SELECT 1 FROM pg_roles
                    WHERE rolname = 'adiba_api') THEN
            EXECUTE format('GRANT %I TO adiba_api', v_role);
        END IF;
        v_role_ready := EXISTS (
            SELECT 1 FROM pg_roles
             WHERE rolname = v_role
               AND pg_has_role('adiba_api', rolname, 'MEMBER'));
    EXCEPTION WHEN insufficient_privilege OR undefined_object THEN
        v_role_ready := EXISTS (
            SELECT 1 FROM pg_roles
             WHERE rolname = v_role
               AND pg_has_role('adiba_api', rolname, 'MEMBER'));
    END;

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
        'space_key', p_slug, 'list_key', p_slug || '-main',
        'chat_thread', CASE WHEN t.kind = 'external'
                            THEN p_slug || '-main' ELSE NULL END,
        'brain_path', 'tenants/' || p_slug || '/');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION tenant_seed(TEXT) FROM PUBLIC;

-- ----------------------------------------------------------------------
-- 3. Alex owner দরজা: নতুন tenant তৈরি + বিদ্যমান repair
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION admin_create_tenant(
    p_slug TEXT, p_display_name TEXT, p_kind TEXT)
RETURNS JSONB AS $$
DECLARE
    v_existing TEXT;
    v_seed JSONB;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_slug IS NULL OR p_slug !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_slug';
    END IF;
    IF p_display_name IS NULL
       OR char_length(trim(p_display_name)) NOT BETWEEN 1 AND 80 THEN
        RAISE EXCEPTION 'invalid_display_name';
    END IF;
    IF p_kind NOT IN ('family', 'external') THEN
        -- 'alex' kind শুধু Adiba-র; নতুন agent external/family।
        RAISE EXCEPTION 'invalid_kind: %', p_kind;
    END IF;
    SELECT status INTO v_existing FROM tenants
     WHERE slug = p_slug FOR UPDATE;
    IF FOUND AND v_existing = 'deleted' THEN
        RAISE EXCEPTION 'invalid_slug_deleted: %', p_slug;
    END IF;
    IF NOT FOUND THEN
        INSERT INTO tenants(slug, display_name, owner_name, kind,
                            status)
        VALUES (p_slug, trim(p_display_name), 'Alex', p_kind,
                'active');
    END IF;
    v_seed := tenant_seed(p_slug);
    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (p_slug, 'Alex',
            CASE WHEN v_existing IS NULL THEN 'TENANT_CREATED'
                 ELSE 'TENANT_SEEDED' END,
            'tenants', p_slug, NULL,
            jsonb_build_object('display_name', trim(p_display_name),
                               'kind', p_kind, 'seed', v_seed),
            now(), 'tenant-admin');
    PERFORM pg_notify('board_events',
                      p_slug || ':tenants:INSERT:' || p_slug);
    PERFORM pg_notify('board_events',
                      'adiba:tenants:INSERT:' || p_slug);
    RETURN v_seed || jsonb_build_object(
        'display_name', trim(p_display_name),
        'created', v_existing IS NULL,
        'next_step', 'token issue: POST /api/v1/access/tokens '
                     '(raw একবারই, নিরাপদ জায়গায় রাখুন)');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_seed_tenant(p_slug TEXT)
RETURNS JSONB AS $$
DECLARE v_seed JSONB;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    v_seed := tenant_seed(p_slug);
    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (p_slug, 'Alex', 'TENANT_SEEDED', 'tenants', p_slug,
            NULL, v_seed, now(), 'tenant-admin');
    PERFORM pg_notify('board_events',
                      p_slug || ':tenants:UPDATE:' || p_slug);
    PERFORM pg_notify('board_events',
                      'adiba:tenants:UPDATE:' || p_slug);
    RETURN v_seed;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION admin_create_tenant(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_seed_tenant(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            admin_create_tenant(TEXT,TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION admin_seed_tenant(TEXT)
            TO adiba_api;
    END IF;
END $$;

-- ----------------------------------------------------------------------
-- 4. Cross-task own-task mirror (receiver-এর নিজের board)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cross_task_mirror() RETURNS trigger AS $$
DECLARE
    v_list_id UUID;
    v_status TEXT;
    v_progress INTEGER;
BEGIN
    -- Receiver deleted/suspended হলে mirror নয় (ইতিহাস cross-এই থাকে)
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = NEW.to_tenant
                      AND status = 'active') THEN
        RETURN NULL;
    END IF;
    PERFORM tenant_seed(NEW.to_tenant);
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = NEW.to_tenant
       AND list_key = NEW.to_tenant || '-main';
    IF v_list_id IS NULL THEN
        RETURN NULL;
    END IF;
    v_status := CASE NEW.status
        WHEN 'pending' THEN 'পাওয়া'
        WHEN 'accepted' THEN 'চলছে'
        WHEN 'done' THEN 'সম্পন্ন'
        WHEN 'rejected' THEN 'parked'
        ELSE 'পাওয়া' END;
    v_progress := CASE NEW.status
        WHEN 'done' THEN 100
        WHEN 'accepted' THEN 10
        ELSE 0 END;
    INSERT INTO tasks(tenant_id, task_key, list_id, title,
                      description, status, assignee_agent, device,
                      gate, priority, progress_pct, evidence_link,
                      source_ref, completed_at, created_by, team_id,
                      created_at, updated_at)
    VALUES (NEW.to_tenant,
            'cross-' || substr(NEW.id::text, 1, 8),
            v_list_id,
            NEW.title,
            coalesce(nullif(btrim(NEW.body), ''),
                     '(cross-task body খালি)')
                || E'\n\n[cross-task mirror: ' || NEW.from_tenant
                || ' → ' || NEW.to_tenant || ', status '
                || NEW.status || ', id ' || NEW.id::text || ']',
            v_status,
            coalesce(NEW.to_agent, NEW.to_tenant),
            'unknown', 'none', 'normal', v_progress,
            CASE WHEN NEW.status = 'done'
                 THEN 'cross_task:' || NEW.id::text END,
            'cross_task:' || NEW.id::text,
            CASE WHEN NEW.status = 'done'
                 THEN coalesce(NEW.decided_at, now()) END,
            'cross-task-mirror',
            NEW.to_tenant || '-team',
            NEW.created_at, NEW.updated_at)
    ON CONFLICT (tenant_id, task_key) DO UPDATE
       SET title = EXCLUDED.title,
           description = EXCLUDED.description,
           status = EXCLUDED.status,
           progress_pct = EXCLUDED.progress_pct,
           evidence_link = coalesce(EXCLUDED.evidence_link,
                                    tasks.evidence_link),
           completed_at = CASE WHEN EXCLUDED.status = 'সম্পন্ন'
                               THEN coalesce(tasks.completed_at,
                                             EXCLUDED.completed_at)
                               ELSE NULL END,
           updated_at = EXCLUDED.updated_at
     -- হাতে সম্পন্ন করা mirror আবার pending-এ নামবে না: cross status
     ---ই সত্য, কিন্তু done mirror শুধু cross done/rejected-এ বদলায়।
     WHERE tasks.status <> 'সম্পন্ন'
        OR EXCLUDED.status IN ('সম্পন্ন', 'parked');
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_cross_task_mirror ON cross_tasks;
CREATE TRIGGER trg_cross_task_mirror
    AFTER INSERT OR UPDATE OF status, title, body ON cross_tasks
    FOR EACH ROW EXECUTE FUNCTION cross_task_mirror();

-- ----------------------------------------------------------------------
-- 5. Real-time notify: tenant-ঘটনা সব SSE channel-এ
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION tenant_registry_notify() RETURNS trigger AS $$
DECLARE v_slug TEXT;
BEGIN
    v_slug := coalesce(to_jsonb(NEW) ->> 'slug',
                       to_jsonb(OLD) ->> 'slug', '');
    PERFORM pg_notify('board_events',
        v_slug || ':tenants:' || TG_OP || ':' || v_slug);
    -- Owner-এর default (adiba) view client-ও পাবে — নতুন agent
    -- avatar switcher-এ refresh ছাড়াই আসবে।
    PERFORM pg_notify('board_events',
        'adiba:tenants:' || TG_OP || ':' || v_slug);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_tenant_registry_notify ON tenants;
CREATE TRIGGER trg_tenant_registry_notify
    AFTER INSERT OR UPDATE OR DELETE ON tenants
    FOR EACH ROW EXECUTE FUNCTION tenant_registry_notify();

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['agents','spaces','lists','agent_cards',
                             'agent_presence']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify '
                       'ON %I', t);
        EXECUTE format('CREATE TRIGGER trg_board_notify AFTER INSERT '
                       'OR UPDATE OR DELETE ON %I FOR EACH ROW '
                       'EXECUTE FUNCTION board_notify()', t);
    END LOOP;
END $$;

-- Presence heartbeat churn: board_notify প্রতি heartbeat-এ SSE
-- refetch ঘটাত — presence-এর নিজের notify 0026-এ throttled আছে,
-- তাই agent_presence-এ board_notify নয়, শুধু insert/delete।
DROP TRIGGER IF EXISTS trg_board_notify ON agent_presence;
CREATE TRIGGER trg_board_notify
    AFTER INSERT OR DELETE ON agent_presence
    FOR EACH ROW EXECUTE FUNCTION board_notify();

-- ----------------------------------------------------------------------
-- 6. Receipt দরজা: offline seed row receipt-এ online হবে
--    (0026-এর হুবহু, শুধু presence upsert-এ offline->online)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mark_agent_chat_read(
    p_thread_key TEXT
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_kind TEXT;
    n INT;
    latest TIMESTAMPTZ;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS NULL OR v_actor = 'Alex' THEN
        RAISE EXCEPTION 'agent_mismatch';
    END IF;
    SELECT kind INTO v_kind FROM tenants
     WHERE slug = v_tenant AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', v_tenant;
    END IF;
    IF v_kind = 'family' THEN
        RAISE EXCEPTION 'chat_read_only';
    END IF;
    IF v_kind <> 'external' THEN
        RAISE EXCEPTION 'chat_reply_forbidden';
    END IF;
    SELECT * INTO t FROM chat_threads
     WHERE tenant_id = v_tenant AND thread_key = p_thread_key AND active
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    IF t.agent_key IS DISTINCT FROM v_actor THEN
        RAISE EXCEPTION 'agent_mismatch';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM agents
                    WHERE tenant_id = v_tenant
                      AND agent_key = v_actor AND status = 'active') THEN
        RAISE EXCEPTION 'agent_mismatch';
    END IF;
    UPDATE chat_messages
       SET agent_delivered_at = coalesce(agent_delivered_at, v_now),
           agent_read_at = coalesce(agent_read_at, v_now),
           status = CASE WHEN status = 'sent'
                         THEN 'delivered' ELSE status END
     WHERE tenant_id = v_tenant AND thread_id = t.id
       AND direction = 'from_alex'
       AND status IN ('sent','delivered')
       AND agent_read_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    SELECT max(agent_read_at) INTO latest FROM chat_messages
     WHERE tenant_id = v_tenant AND thread_id = t.id
       AND direction = 'from_alex';
    INSERT INTO agent_presence(tenant_id, agent_key, status,
                               last_heartbeat_at, last_notified_at)
    VALUES (v_tenant, v_actor, 'online', v_now, v_now)
    ON CONFLICT (tenant_id, agent_key) DO UPDATE
       SET status = CASE WHEN agent_presence.status = 'offline'
                         THEN 'online' ELSE agent_presence.status END,
           last_heartbeat_at = EXCLUDED.last_heartbeat_at,
           updated_at = v_now;
    IF n > 0 THEN
        INSERT INTO audit_log(tenant_id, actor, action, table_name,
                              record_id, old_value, new_value,
                              acted_at, created_by)
        VALUES (v_tenant, v_actor, 'CHAT_AGENT_READ',
                'chat_threads', t.id::text, NULL,
                jsonb_build_object('thread', t.thread_key,
                                   'tenant_id', v_tenant,
                                   'marked_read', n,
                                   'agent_read_at', v_now),
                v_now, 'chat-bridge');
    END IF;
    RETURN jsonb_build_object('thread', t.thread_key,
                              'tenant_id', v_tenant,
                              'agent_key', v_actor,
                              'marked_read', n,
                              'agent_read_at', latest);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION mark_agent_chat_read(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION mark_agent_chat_read(TEXT)
            TO adiba_api;
    END IF;
END $$;

-- ----------------------------------------------------------------------
-- 7. Backfill: সব active tenant seed + সব cross-task mirror
--    (adiba seed: নিজের space/list/team আগেই আছে — ON CONFLICT
--    DO NOTHING বলে অক্ষত; presence/card/milestone ঘাটতি পূরণ হয়)
-- ----------------------------------------------------------------------
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT slug FROM tenants WHERE status = 'active'
             ORDER BY created_at, slug
    LOOP
        PERFORM tenant_seed(r.slug);
    END LOOP;
END $$;

-- Mirror backfill: trigger-এর একই পথ (status ছুঁয়ে UPDATE নয় —
-- সরাসরি function-এর logic পুনরাবৃত্তি এড়াতে cross row ধরে
-- mirror insert; trigger পরে live রাখবে)।
DO $$
DECLARE c RECORD;
BEGIN
    FOR c IN SELECT * FROM cross_tasks ORDER BY created_at
    LOOP
        -- NEW-আকৃতির row দিয়ে trigger function চালানো যায় না,
        -- তাই একই upsert এখানে (function বদলালে এখানেও বদলাতে হবে
        -- — পরের migration-এ নয়, এই ফাইলেই দুটো একসঙ্গে থাকে)।
        IF EXISTS (SELECT 1 FROM tenants
                    WHERE slug = c.to_tenant AND status = 'active') THEN
            INSERT INTO tasks(tenant_id, task_key, list_id, title,
                              description, status, assignee_agent,
                              device, gate, priority, progress_pct,
                              evidence_link, source_ref, completed_at,
                              created_by, team_id, created_at,
                              updated_at)
            SELECT c.to_tenant,
                   'cross-' || substr(c.id::text, 1, 8),
                   l.id, c.title,
                   coalesce(nullif(btrim(c.body), ''),
                            '(cross-task body খালি)')
                       || E'\n\n[cross-task mirror: '
                       || c.from_tenant || ' → ' || c.to_tenant
                       || ', status ' || c.status || ', id '
                       || c.id::text || ']',
                   CASE c.status WHEN 'pending' THEN 'পাওয়া'
                        WHEN 'accepted' THEN 'চলছে'
                        WHEN 'done' THEN 'সম্পন্ন'
                        WHEN 'rejected' THEN 'parked'
                        ELSE 'পাওয়া' END,
                   coalesce(c.to_agent, c.to_tenant),
                   'unknown', 'none', 'normal',
                   CASE c.status WHEN 'done' THEN 100
                        WHEN 'accepted' THEN 10 ELSE 0 END,
                   CASE WHEN c.status = 'done'
                        THEN 'cross_task:' || c.id::text END,
                   'cross_task:' || c.id::text,
                   CASE WHEN c.status = 'done'
                        THEN coalesce(c.decided_at, c.updated_at) END,
                   'cross-task-mirror', c.to_tenant || '-team',
                   c.created_at, c.updated_at
              FROM lists l
             WHERE l.tenant_id = c.to_tenant
               AND l.list_key = c.to_tenant || '-main'
            ON CONFLICT (tenant_id, task_key) DO NOTHING;
        END IF;
    END LOOP;
END $$;

COMMIT;
