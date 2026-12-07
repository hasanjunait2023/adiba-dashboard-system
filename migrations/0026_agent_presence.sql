-- 0026_agent_presence.sql — Agent presence heartbeat + chat read
-- receipt backend (2026-12-05, board
-- sara-bridge-chat-presence-backend-20261205)।
-- Planning: backend/SARA-BRIDGE-PRESENCE-PLANNING-2026-12-05.md
-- Chat thread/reply 0023-এ live (sara-main/hermes-main); এই
-- migration শুধু ঘাটতি দুটো পূরণ করে:
-- * agent_presence: external agent heartbeat (online/busy/away +
--   last_heartbeat_at)। লেখা সরু SECURITY DEFINER দরজা
--   submit_presence_heartbeat() দিয়ে মাত্র; identity token থেকে
--   (app.actor), অন্যের presence বানানো অসম্ভব। FORCE RLS
--   0022/0024 pattern; sharing-grant policy ইচ্ছে করে নেই।
-- * chat_messages.agent_delivered_at/agent_read_at +
--   mark_agent_chat_read() দরজা: agent poll করে receipt দিলে
--   Alex-এর message delivered/read চিহ্ন পায় (status
--   sent->delivered; replied আলাদা ঘটনা, 0023 অপরিবর্তিত)।
-- Heartbeat churn ঠেকাতে audit/notify শুধু status বদলালে বা শেষ
-- notify-র 60s পেরোলে। Idempotent। Down:
-- 0026_agent_presence_down.sql (ops মাত্র)।
BEGIN;

CREATE TABLE IF NOT EXISTS agent_presence (
    tenant_id         TEXT NOT NULL REFERENCES tenants(slug),
    agent_key         TEXT NOT NULL,
    status            TEXT NOT NULL DEFAULT 'online'
                      CHECK (status IN ('online','busy','away')),
    last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_notified_at  TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, agent_key)
);

ALTER TABLE chat_messages
    ADD COLUMN IF NOT EXISTS agent_delivered_at TIMESTAMPTZ;
ALTER TABLE chat_messages
    ADD COLUMN IF NOT EXISTS agent_read_at TIMESTAMPTZ;

-- FORCE RLS (0022/0024 pattern): SELECT ops / scoped owner view /
-- নিজের tenant; লেখা ops / নিজের tenant (owner_view on = read-only)।
-- বাস্তবে adiba_api-র সরাসরি write grant নেই (নিচে) — লেখা শুধু
-- SECURITY DEFINER দরজা দিয়ে।
DO $$
BEGIN
    EXECUTE 'ALTER TABLE agent_presence ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE agent_presence FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS tenant_select_own ON agent_presence';
    EXECUTE 'DROP POLICY IF EXISTS tenant_insert ON agent_presence';
    EXECUTE 'DROP POLICY IF EXISTS tenant_update ON agent_presence';
    EXECUTE 'DROP POLICY IF EXISTS tenant_delete ON agent_presence';
    EXECUTE $p$CREATE POLICY tenant_select_own ON agent_presence
        FOR SELECT
        USING ((SELECT app_is_ops())
            OR ((SELECT app_owner_view())
                AND ((SELECT app_current_tenant()) IN ('all', '')
                     OR tenant_id = (SELECT app_current_tenant())))
            OR (tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_insert ON agent_presence
        FOR INSERT
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_update ON agent_presence
        FOR UPDATE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_delete ON agent_presence
        FOR DELETE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE 'REVOKE ALL ON agent_presence FROM PUBLIC';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON agent_presence TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON agent_presence '
                'FROM adiba_api';
    END IF;
END $$;

-- ======================================================================
-- Presence heartbeat দরজা: শুধু external active tenant-এর active
-- agent নিজের presence (reply দরজার একই guard ধাঁচ, 0023)।
-- ======================================================================
CREATE OR REPLACE FUNCTION submit_presence_heartbeat(
    p_status TEXT DEFAULT 'online'
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_kind TEXT;
    v_status TEXT := coalesce(nullif(btrim(p_status), ''), 'online');
    old agent_presence%ROWTYPE;
    v_pending INT;
    v_notify BOOLEAN;
    v_now TIMESTAMPTZ := now();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    -- Identity token থেকে: Alex owner session agent সেজে presence
    -- দিতে পারবে না।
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
        RAISE EXCEPTION 'presence_forbidden';
    END IF;
    IF v_status NOT IN ('online','busy','away') THEN
        RAISE EXCEPTION 'invalid_status';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM agents
                    WHERE tenant_id = v_tenant
                      AND agent_key = v_actor AND status = 'active') THEN
        RAISE EXCEPTION 'agent_mismatch';
    END IF;
    SELECT * INTO old FROM agent_presence
     WHERE tenant_id = v_tenant AND agent_key = v_actor
     FOR UPDATE;
    v_notify := NOT FOUND
        OR old.status IS DISTINCT FROM v_status
        OR old.last_notified_at IS NULL
        OR old.last_notified_at < v_now - interval '60 seconds';
    INSERT INTO agent_presence(tenant_id, agent_key, status,
                               last_heartbeat_at, last_notified_at)
    VALUES (v_tenant, v_actor, v_status, v_now,
            CASE WHEN v_notify THEN v_now END)
    ON CONFLICT (tenant_id, agent_key) DO UPDATE
       SET status = EXCLUDED.status,
           last_heartbeat_at = EXCLUDED.last_heartbeat_at,
           last_notified_at = coalesce(EXCLUDED.last_notified_at,
                                       agent_presence.last_notified_at),
           updated_at = v_now;
    IF old.agent_key IS NOT NULL
       AND old.status IS DISTINCT FROM v_status THEN
        INSERT INTO audit_log(tenant_id, actor, action, table_name,
                              record_id, old_value, new_value,
                              acted_at, created_by)
        VALUES (v_tenant, v_actor, 'PRESENCE_CHANGED',
                'agent_presence', v_actor,
                jsonb_build_object('status', old.status),
                jsonb_build_object('status', v_status,
                                   'tenant_id', v_tenant),
                v_now, 'chat-bridge');
    END IF;
    IF v_notify THEN
        PERFORM pg_notify('board_events',
            v_tenant || ':agent_presence:UPDATE:' || v_actor);
    END IF;
    SELECT count(*) INTO v_pending FROM chat_messages
     WHERE tenant_id = v_tenant AND direction = 'from_alex'
       AND status IN ('sent','delivered');
    RETURN jsonb_build_object('tenant_id', v_tenant,
                              'agent_key', v_actor,
                              'status', v_status,
                              'last_heartbeat_at', v_now,
                              'pending_count', v_pending);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Agent read-receipt দরজা: নিজের thread-এর from_alex message
-- delivered/read (প্রথম receipt-ই থাকে; no-op হলে churn নয়)।
-- একই call-এ presence online refresh — Sara-র poll loop ছোট।
-- ======================================================================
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
    -- Receipt মানেই agent জীবিত: presence online heartbeat refresh
    -- (status busy/away থাকলে সেটাই থাকে, শুধু heartbeat এগোয়)।
    INSERT INTO agent_presence(tenant_id, agent_key, status,
                               last_heartbeat_at, last_notified_at)
    VALUES (v_tenant, v_actor, 'online', v_now, v_now)
    ON CONFLICT (tenant_id, agent_key) DO UPDATE
       SET last_heartbeat_at = EXCLUDED.last_heartbeat_at,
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

REVOKE ALL ON FUNCTION submit_presence_heartbeat(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION mark_agent_chat_read(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION submit_presence_heartbeat(TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION mark_agent_chat_read(TEXT)
            TO adiba_api;
    END IF;
END $$;

COMMIT;
