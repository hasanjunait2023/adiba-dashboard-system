-- 0023 down (ops মাত্র): agent reply দরজা সরানো, 0013-র chat দরজা
-- ফেরত, seeded external thread+history মোছা, agent_key column
-- সরানো। সতর্কতা: hermes-main/sara-main-এর chat history যাবে —
-- down-এর আগে export করে নিন। Audit log অপরিবর্তিত থাকে।
BEGIN;

DROP FUNCTION IF EXISTS submit_chat_reply(TEXT,TEXT,TEXT);

-- 0013-র submit_chat_message হুবহু ফেরত
CREATE OR REPLACE FUNCTION submit_chat_message(
    p_thread_key TEXT, p_body TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    mid UUID;
    v_tenant TEXT := app_current_tenant();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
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
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor),''),'Alex'), 'CHAT_MESSAGE_SENT',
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

-- 0013-র mark_chat_read হুবহু ফেরত
CREATE OR REPLACE FUNCTION mark_chat_read(
    p_thread_key TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    t chat_threads%ROWTYPE;
    latest TIMESTAMPTZ;
    n INT;
    v_tenant TEXT := app_current_tenant();
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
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
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor),''),'Alex'), 'CHAT_READ',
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
REVOKE ALL ON FUNCTION mark_chat_read(TEXT,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION mark_chat_read(TEXT,TEXT) TO adiba_api;
    END IF;
END $$;

DELETE FROM chat_threads ct
 USING tenants tn
 WHERE tn.slug = ct.tenant_id AND tn.kind = 'external'
   AND ct.agent_key IS NOT NULL;
ALTER TABLE chat_threads DROP COLUMN IF EXISTS agent_key;
DELETE FROM schema_migrations WHERE version = '0023';

COMMIT;
