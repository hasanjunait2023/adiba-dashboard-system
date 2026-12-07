-- 0023_tenant_chat_bridge.sql — Tenant-agent chat bridge (2026-12-05)
-- Alex নির্দেশ 18:20 +06: Hermes tenant dashboard interactive; Hermes
-- tenant-এ chat করলে Hermes পাবে ও reply দেবে (Sara একই পথে;
-- Brother family read-only অপরিবর্তিত)।
-- Planning: backend/TENANT-CHAT-BRIDGE-PLANNING-2026-12-05.md
--
-- নকশা (direction অর্থ অপরিবর্তিত: from_alex=Alex->agent,
-- to_alex=agent->Alex):
-- * chat_threads.agent_key — reply identity বাঁধাই (legacy adiba
--   thread-এ NULL; ওদের reply ops watcher পথেই থাকে)।
-- * Seed: active external tenant প্রতি main thread (<slug>-main)।
--   Family seed নয়; deleted/suspended নয়। Idempotent।
-- * submit_chat_message এখন owner-only: app.actor='Alex' ছাড়া
--   from_alex তৈরি অসম্ভব (agent token Alex সাজতে পারবে না);
--   family tenant chat_read_only; owner_view='on' refuse আগের মতো
--   (All view write অসম্ভব)।
-- * submit_chat_reply নতুন সরু দরজা: শুধু external active tenant,
--   thread.agent_key = app.actor (token-এর agent_key) মিললেই
--   to_alex; pending from_alex -> replied+ack; audit থাকে।
-- * mark_chat_read owner-only (badge Alex-এরই read-state)।
-- Idempotent। Down: 0023_tenant_chat_bridge_down.sql (ops মাত্র;
-- seeded thread+history মুছবে — সতর্কতা down ফাইলে)।
BEGIN;

ALTER TABLE chat_threads ADD COLUMN IF NOT EXISTS agent_key TEXT;

-- Active external tenant প্রতি main chat thread। Agent না থাকলে
-- seed নয় (reply identity নেই)। বিদ্যমান thread overwrite নয় —
-- শুধু agent_key ফাঁকা থাকলে বসে।
INSERT INTO chat_threads(tenant_id, thread_key, name, agent_name,
                         agent_key, kind, sort_order, active,
                         last_read_at)
SELECT tn.slug,
       tn.slug || '-main',
       tn.display_name || ' — Main',
       tn.display_name,
       ag.agent_key,
       'main', 1, true, now()
  FROM tenants tn
  JOIN LATERAL (
        SELECT a.agent_key FROM agents a
         WHERE a.tenant_id = tn.slug AND a.status = 'active'
         ORDER BY (a.agent_key = tn.slug) DESC, a.created_at
         LIMIT 1) ag ON true
 WHERE tn.kind = 'external' AND tn.status = 'active'
ON CONFLICT (tenant_id, thread_key) DO UPDATE
   SET agent_key = coalesce(chat_threads.agent_key, EXCLUDED.agent_key);

-- ======================================================================
-- Owner send দরজা (0013-র ওপর owner/family guard)
-- ======================================================================
CREATE OR REPLACE FUNCTION submit_chat_message(
    p_thread_key TEXT, p_body TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    mid UUID;
    v_tenant TEXT := app_current_tenant();
    v_kind TEXT;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    -- from_alex শুধু Alex owner session-এর (API app.actor বাঁধে
    -- principal থেকে; agent token-এ actor=agent_key, এখানে refused)।
    IF current_setting('app.actor', true) IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    SELECT kind INTO v_kind FROM tenants
     WHERE slug = v_tenant AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', v_tenant;
    END IF;
    IF v_kind = 'family' THEN
        RAISE EXCEPTION 'chat_read_only';
    END IF;
    IF coalesce(btrim(p_body),'') = '' OR length(p_body) > 4000 THEN
        RAISE EXCEPTION 'invalid_body';
    END IF;
    SELECT * INTO t FROM chat_threads
     WHERE tenant_id = v_tenant AND thread_key = p_thread_key AND active
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    INSERT INTO chat_messages(tenant_id, thread_id, direction, body, status)
    VALUES (v_tenant, t.id, 'from_alex', btrim(p_body), 'sent')
    RETURNING id INTO mid;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant, 'Alex', 'CHAT_MESSAGE_SENT',
            'chat_messages', mid::text, NULL,
            jsonb_build_object('thread', t.thread_key,
                               'agent', t.agent_name,
                               'tenant_id', v_tenant,
                               'body', left(btrim(p_body), 500)),
            now(), 'dashboard');
    RETURN jsonb_build_object('message_id', mid, 'thread', t.thread_key,
                              'agent', t.agent_name, 'status', 'sent',
                              'tenant_id', v_tenant);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Agent reply দরজা (নতুন): to_alex শুধু thread-এর নিজের agent
-- ======================================================================
CREATE OR REPLACE FUNCTION submit_chat_reply(
    p_thread_key TEXT, p_body TEXT, p_actor TEXT
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    mid UUID;
    src UUID;
    n INT;
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_kind TEXT;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    -- Reply identity token থেকে: app.actor-ই সত্য, p_actor মিলতে হবে;
    -- Alex owner session agent সেজে reply দিতে পারবে না।
    IF v_actor IS NULL OR v_actor = 'Alex'
       OR p_actor IS DISTINCT FROM v_actor THEN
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
        -- Adiba tenant-এর reply ops watcher পথে; API দরজা external
        -- agent-দের জন্য (impersonation surface ছোট রাখা)।
        RAISE EXCEPTION 'chat_reply_forbidden';
    END IF;
    IF coalesce(btrim(p_body),'') = '' OR length(p_body) > 4000 THEN
        RAISE EXCEPTION 'invalid_body';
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
    SELECT id INTO src FROM chat_messages
     WHERE tenant_id = v_tenant AND thread_id = t.id
       AND direction = 'from_alex' AND status IN ('sent','delivered')
     ORDER BY created_at DESC LIMIT 1;
    INSERT INTO chat_messages(tenant_id, thread_id, direction, body,
                              status, reply_to,
                              acknowledged_at, acknowledged_by)
    VALUES (v_tenant, t.id, 'to_alex', btrim(p_body), 'replied', src,
            now(), v_actor)
    RETURNING id INTO mid;
    UPDATE chat_messages
       SET status = 'replied',
           acknowledged_at = coalesce(acknowledged_at, now()),
           acknowledged_by = coalesce(acknowledged_by, v_actor)
     WHERE tenant_id = v_tenant AND thread_id = t.id
       AND direction = 'from_alex' AND status IN ('sent','delivered');
    GET DIAGNOSTICS n = ROW_COUNT;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant, v_actor, 'CHAT_REPLY_SENT',
            'chat_messages', mid::text, NULL,
            jsonb_build_object('thread', t.thread_key,
                               'agent', t.agent_name,
                               'tenant_id', v_tenant,
                               'replied_to', n,
                               'body', left(btrim(p_body), 500)),
            now(), 'chat-bridge');
    RETURN jsonb_build_object('message_id', mid, 'thread', t.thread_key,
                              'agent', t.agent_name, 'status', 'replied',
                              'tenant_id', v_tenant, 'replied_to', n);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Read-state দরজা (0013-র ওপর owner guard)
-- ======================================================================
CREATE OR REPLACE FUNCTION mark_chat_read(
    p_thread_key TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    latest TIMESTAMPTZ;
    n INT;
    v_tenant TEXT := app_current_tenant();
    v_kind TEXT;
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
    SELECT kind INTO v_kind FROM tenants
     WHERE slug = v_tenant AND status = 'active';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', v_tenant;
    END IF;
    IF v_kind = 'family' THEN
        RAISE EXCEPTION 'chat_read_only';
    END IF;
    SELECT * INTO t FROM chat_threads
     WHERE tenant_id = v_tenant AND thread_key = p_thread_key AND active
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    SELECT max(created_at), count(*) INTO latest, n
      FROM chat_messages
     WHERE tenant_id = v_tenant AND thread_id = t.id
       AND direction = 'to_alex'
       AND created_at > coalesce(t.last_read_at, '-infinity'::timestamptz);
    IF n = 0 THEN
        RETURN jsonb_build_object('thread', t.thread_key,
                                  'marked_read', 0,
                                  'tenant_id', v_tenant,
                                  'last_read_at', t.last_read_at);
    END IF;
    UPDATE chat_threads
       SET last_read_at = latest, updated_at = now()
     WHERE tenant_id = v_tenant AND id = t.id;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant, 'Alex', 'CHAT_READ',
            'chat_threads', t.id::text,
            jsonb_build_object('thread', t.thread_key,
                               'last_read_at', t.last_read_at),
            jsonb_build_object('thread', t.thread_key,
                               'tenant_id', v_tenant,
                               'last_read_at', latest,
                               'marked_read', n),
            now(), 'dashboard');
    RETURN jsonb_build_object('thread', t.thread_key,
                              'marked_read', n,
                              'tenant_id', v_tenant,
                              'last_read_at', latest);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION submit_chat_reply(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION mark_chat_read(TEXT,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON chat_threads, chat_messages TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON chat_threads, chat_messages
            FROM adiba_api;
        GRANT EXECUTE ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION submit_chat_reply(TEXT,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION mark_chat_read(TEXT,TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
