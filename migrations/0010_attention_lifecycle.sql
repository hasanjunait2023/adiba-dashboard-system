-- 0010_attention_lifecycle.sql — Needs Action acknowledge/snooze (2026-12-05)
-- Planning: teams/planning/live-task-board/NEEDS-ACTION-LIFECYCLE-PLAN-2026-12-05.md
--
-- নকশা (সরু দরজা, decision/chat-এর ধাঁচ):
-- * Needs Action item derived — lifecycle state stable item_id-তে বাঁধা।
-- * attention_actions       — বর্তমান state (acknowledged / snoozed_until)
-- * attention_action_events — append-only ইতিহাস (কে, কখন, কী)
-- * API role adiba_api সরাসরি write পায় না; শুধু
--   submit_attention_action() SECURITY DEFINER EXECUTE।
-- * Acknowledge != resolve; snooze = সময়বাঁধা লুকানো, মেয়াদে ফেরত।
--   Critical item snooze নিষেধ — UI দেয় না, function-ও জানে না
--   severity (derived), তাই নিয়ম UI + test-এ বাঁধা; function শুধু
--   action/hours allowlist যাচাই করে।
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE।
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS attention_actions (
    item_id         TEXT PRIMARY KEY
                    CHECK (item_id ~ '^[A-Za-z0-9:._-]{1,160}$'),
    state           TEXT NOT NULL DEFAULT 'acknowledged'
                    CHECK (state IN ('acknowledged','snoozed')),
    acknowledged_at TIMESTAMPTZ,
    acknowledged_by TEXT,
    snoozed_until   TIMESTAMPTZ,
    snoozed_by      TEXT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attention_action_events (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id    TEXT NOT NULL,
    action     TEXT NOT NULL
               CHECK (action IN ('acknowledge','snooze','clear')),
    actor      TEXT NOT NULL DEFAULT 'Alex',
    snooze_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attention_events_item
    ON attention_action_events(item_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_board_notify ON attention_actions;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON attention_actions FOR EACH ROW EXECUTE FUNCTION board_notify();

CREATE OR REPLACE FUNCTION submit_attention_action(
    p_item_id TEXT,
    p_action TEXT,
    p_snooze_hours INT DEFAULT NULL,
    p_actor TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    actor TEXT := coalesce(nullif(btrim(p_actor), ''), 'Alex');
    until_at TIMESTAMPTZ;
    row_out attention_actions%ROWTYPE;
BEGIN
    IF p_item_id IS NULL OR p_item_id !~ '^[A-Za-z0-9:._-]{1,160}$' THEN
        RAISE EXCEPTION 'invalid_item_id';
    END IF;
    IF p_action NOT IN ('acknowledge','snooze','clear') THEN
        RAISE EXCEPTION 'invalid_action: %', p_action;
    END IF;
    IF p_action = 'snooze' THEN
        IF p_snooze_hours IS NULL
           OR p_snooze_hours NOT IN (1, 4, 24, 72) THEN
            RAISE EXCEPTION 'invalid_snooze_hours';
        END IF;
        until_at := now() + make_interval(hours => p_snooze_hours);
    END IF;

    IF p_action = 'clear' THEN
        DELETE FROM attention_actions WHERE item_id = p_item_id;
    ELSIF p_action = 'acknowledge' THEN
        INSERT INTO attention_actions(item_id, state, acknowledged_at,
                                      acknowledged_by, updated_at)
        VALUES (p_item_id, 'acknowledged', now(), actor, now())
        ON CONFLICT (item_id) DO UPDATE
           SET state = 'acknowledged',
               acknowledged_at = now(),
               acknowledged_by = actor,
               snoozed_until = NULL,
               snoozed_by = NULL,
               updated_at = now()
        RETURNING * INTO row_out;
    ELSE  -- snooze (ack তথ্য থাকলে থেকে যায়)
        INSERT INTO attention_actions(item_id, state, snoozed_until,
                                      snoozed_by, updated_at)
        VALUES (p_item_id, 'snoozed', until_at, actor, now())
        ON CONFLICT (item_id) DO UPDATE
           SET state = 'snoozed',
               snoozed_until = until_at,
               snoozed_by = actor,
               updated_at = now()
        RETURNING * INTO row_out;
    END IF;

    INSERT INTO attention_action_events(item_id, action, actor, snooze_until)
    VALUES (p_item_id, p_action, actor, until_at);

    INSERT INTO audit_log(actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (actor,
            CASE p_action WHEN 'acknowledge' THEN 'ATTENTION_ACK'
                          WHEN 'snooze' THEN 'ATTENTION_SNOOZE'
                          ELSE 'ATTENTION_CLEAR' END,
            'attention_actions', p_item_id, NULL,
            jsonb_build_object('action', p_action,
                               'snooze_until', until_at),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'item_id', p_item_id,
        'action', p_action,
        'state', CASE WHEN p_action = 'clear' THEN NULL
                      ELSE row_out.state END,
        'snoozed_until', until_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON attention_actions, attention_action_events
            TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON attention_actions,
            attention_action_events FROM adiba_api;
        GRANT EXECUTE ON FUNCTION
            submit_attention_action(TEXT,TEXT,INT,TEXT) TO adiba_api;
    ELSE
        RAISE NOTICE 'role adiba_api নেই — deploy/setup_api_user.sh চালাতে হবে';
    END IF;
END $$;
REVOKE ALL ON FUNCTION submit_attention_action(TEXT,TEXT,INT,TEXT)
    FROM PUBLIC;
COMMIT;
