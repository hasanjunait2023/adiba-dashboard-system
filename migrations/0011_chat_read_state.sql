-- 0011_chat_read_state.sql — Chat unread badge backend read-state
-- (2026-12-05, Alex bug ~14:22 +06: thread খোলার পরও badge থাকে)
--
-- মূল কারণ: badge pending_count দেখাত (Alex-এর message যার reply
-- আসেনি) — thread খুললেও status বদলায় না, তাই badge clear হতো না।
-- ঠিক নকশা: badge = unread reply (to_alex, last_read_at-এর পরে)।
-- * chat_threads.last_read_at — Alex শেষ কখন thread পড়েছেন (backend
--   truth; reload/অন্য device-এও badge ঠিক থাকে)।
-- * mark_chat_read() SECURITY DEFINER সরু দরজা — API role সরাসরি
--   write পায় না (0009-এর ধাঁচ)। Unread না থাকলে no-op (notify churn
--   নয়); থাকলে last_read_at = সর্বশেষ to_alex-এর created_at
--   (clock skew-এ ভবিষ্যৎ message হারায় না)।
-- * Backfill: বিদ্যমান thread-এ last_read_at = now() — পুরনো reply
--   হঠাৎ unread হয়ে badge ফুলবে না (Alex সেগুলো দেখেছেন)।
-- Idempotent.
BEGIN;

ALTER TABLE chat_threads
    ADD COLUMN IF NOT EXISTS last_read_at TIMESTAMPTZ;

UPDATE chat_threads SET last_read_at = now()
 WHERE last_read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_chat_messages_unread
    ON chat_messages(thread_id, created_at)
    WHERE direction = 'to_alex';

CREATE OR REPLACE FUNCTION mark_chat_read(
    p_thread_key TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE t chat_threads%ROWTYPE; latest TIMESTAMPTZ; n INT;
BEGIN
    SELECT * INTO t FROM chat_threads
     WHERE thread_key = p_thread_key AND active FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    SELECT max(created_at), count(*) INTO latest, n
      FROM chat_messages
     WHERE thread_id = t.id AND direction = 'to_alex'
       AND created_at > coalesce(t.last_read_at, '-infinity'::timestamptz);
    IF n = 0 THEN
        RETURN jsonb_build_object('thread', t.thread_key,
                                  'marked_read', 0,
                                  'last_read_at', t.last_read_at);
    END IF;
    UPDATE chat_threads
       SET last_read_at = latest, updated_at = now()
     WHERE id = t.id;
    INSERT INTO audit_log(actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (coalesce(nullif(btrim(p_actor),''),'Alex'), 'CHAT_READ',
            'chat_threads', t.id::text,
            jsonb_build_object('thread', t.thread_key,
                               'last_read_at', t.last_read_at),
            jsonb_build_object('thread', t.thread_key,
                               'last_read_at', latest,
                               'marked_read', n),
            now(), 'dashboard');
    RETURN jsonb_build_object('thread', t.thread_key,
                              'marked_read', n,
                              'last_read_at', latest);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON chat_threads, chat_messages TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON chat_threads, chat_messages
            FROM adiba_api;
        GRANT EXECUTE ON FUNCTION mark_chat_read(TEXT,TEXT)
            TO adiba_api;
    END IF;
END $$;
REVOKE ALL ON FUNCTION mark_chat_read(TEXT,TEXT) FROM PUBLIC;

COMMIT;
