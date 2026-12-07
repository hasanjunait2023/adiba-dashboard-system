-- 0009_chat_bridge.sql — Dashboard Chat Bridge (2026-12-05)
-- Alex নির্দেশ ~14:12-14:13 +06. Planning: CHAT-BRIDGE-PLANNING-2026-12-05.md
-- সরু দরজা: API role শুধু submit_chat_message() EXECUTE; table write নয়।
-- Idempotent.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS chat_threads (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_key TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    chat_id    TEXT,
    kind       TEXT NOT NULL DEFAULT 'branch'
               CHECK (kind IN ('main','advisory','branch','ops','alerts')),
    sort_order INT NOT NULL DEFAULT 100,
    active     BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id       UUID NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    direction       TEXT NOT NULL CHECK (direction IN ('from_alex','to_alex')),
    body            TEXT NOT NULL CHECK (length(btrim(body)) > 0 AND length(body) <= 4000),
    status          TEXT NOT NULL DEFAULT 'sent'
                    CHECK (status IN ('sent','delivered','replied','failed')),
    reply_to        UUID REFERENCES chat_messages(id) ON DELETE SET NULL,
    acknowledged_at TIMESTAMPTZ,
    acknowledged_by TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_thread
    ON chat_messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_messages_unack
    ON chat_messages(acknowledged_at)
    WHERE acknowledged_at IS NULL AND direction = 'from_alex';

DROP TRIGGER IF EXISTS trg_board_notify ON chat_threads;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON chat_threads FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON chat_messages;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON chat_messages FOR EACH ROW EXECUTE FUNCTION board_notify();

CREATE OR REPLACE FUNCTION submit_chat_message(
    p_thread_key TEXT, p_body TEXT, p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE t chat_threads%ROWTYPE; mid UUID;
BEGIN
    IF coalesce(btrim(p_body),'') = '' OR length(p_body) > 4000 THEN
        RAISE EXCEPTION 'invalid_body';
    END IF;
    SELECT * INTO t FROM chat_threads
     WHERE thread_key = p_thread_key AND active FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'thread_not_found: %', p_thread_key;
    END IF;
    INSERT INTO chat_messages(thread_id, direction, body, status)
    VALUES (t.id, 'from_alex', btrim(p_body), 'sent')
    RETURNING id INTO mid;
    INSERT INTO audit_log(actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (coalesce(nullif(btrim(p_actor),''),'Alex'), 'CHAT_MESSAGE_SENT',
            'chat_messages', mid::text, NULL,
            jsonb_build_object('thread', t.thread_key,
                               'agent', t.agent_name,
                               'body', left(btrim(p_body), 500)),
            now(), 'dashboard');
    RETURN jsonb_build_object('message_id', mid, 'thread', t.thread_key,
                              'agent', t.agent_name, 'status', 'sent');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON chat_threads, chat_messages TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON chat_threads, chat_messages
            FROM adiba_api;
        GRANT EXECUTE ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT)
            TO adiba_api;
    END IF;
END $$;
REVOKE ALL ON FUNCTION submit_chat_message(TEXT,TEXT,TEXT) FROM PUBLIC;

INSERT INTO chat_threads(thread_key, name, agent_name, chat_id, kind, sort_order)
VALUES
 ('adiba-main','Adiba — Main','Adiba','4b2a6c01-5538-453f-996a-6f2dc9407739','main',1),
 ('mama','Mama','Mama','92a22558-daeb-4a1d-9521-89e9ec9c0c1e','advisory',2),
 ('mentor-01','Inner Circle Trader — Branch','Mentor 01','cfe3e98c-afb1-4803-96cd-1ace10aa23e9','branch',3),
 ('mentor-02','Rayner Teo — Branch','Mentor 02','8765b339-6ab0-44bf-82fb-08659dcedac9','branch',4),
 ('mentor-03','The Trading Channel — Branch','Mentor 03','99270f41-9ce7-4ca4-8cc6-9397f2fff563','branch',5),
 ('local-pc','লোকাল পিসি','Local PC','b26ca047-1be4-4afb-b0c6-8ecfa6b39219','ops',6),
 ('vps','VPS','VPS','dea88e0f-6241-4f2b-8fb0-120527d782a6','ops',7),
 ('alerts','অ্যালার্ট','Alerts','fe54c067-a65a-42a9-9a63-3fa2ef783fc1','alerts',8)
ON CONFLICT (thread_key) DO UPDATE SET
    name = EXCLUDED.name, agent_name = EXCLUDED.agent_name,
    chat_id = EXCLUDED.chat_id, kind = EXCLUDED.kind,
    sort_order = EXCLUDED.sort_order, active = true;
COMMIT;
