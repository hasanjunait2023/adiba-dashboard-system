-- 0042_voice_calls.sql — PWA voice call core (Alex অনুমোদন
-- 2026-12-05 23:40 +06; planning
-- teams/planning/PWA-VOICE-CALL-PLANNING-2026-12-05.md ধাপ ২+৩;
-- board pwa-voice-call-core-20261205)।
--
-- নকশা (engine-agnostic core; ElevenLabs key এখনো আসেনি):
-- * voice_calls          — প্রতিটা call: trigger source, বিষয়,
--   briefing snapshot, status, engine, transcript, summary।
-- * voice_call_settings  — quiet hours / cooldown / daily cap /
--   enabled (auto trigger default OFF — Alex অভিজ্ঞতা যাচাইয়ের
--   পরেই চালু; self/test call সবসময় চলবে)।
-- * voice_call_events    — call action + scoped tool call audit।
-- * FORCE RLS 0022/0033 pattern; sharing-grant policy ইচ্ছে করে
--   নেই — Alex-এর call/transcript অন্য tenant/agent দেখতে পাবে না।
-- * লেখা সরু SECURITY DEFINER দরজা দিয়ে মাত্র; adiba_api-র
--   সরাসরি write grant নেই, শুধু SELECT + EXECUTE।
-- * Tier C (tier='tier_c') decision voice পথে submit অসম্ভব —
--   voice_submit_decision() DB-তেই refuse করে; call-এ শুধু
--   জানানো যাবে, approval Decision Inbox-এ লিখিত confirm।
-- * submit-এ confirm=true বাধ্যতামূলক (পড়ে শোনানো + tap/voice
--   confirm-এর DB প্রমাণ); call answered না হলে submit নয়।
-- Idempotent। Down: 0042_voice_calls_down.sql (ops মাত্র)।
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS voice_calls (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id      TEXT NOT NULL REFERENCES tenants(slug)
                   ON DELETE RESTRICT ON UPDATE CASCADE,
    call_key       TEXT NOT NULL UNIQUE
                   CHECK (call_key ~ '^vc-[a-z0-9][a-z0-9-]{2,60}$'),
    trigger_source TEXT NOT NULL
                   CHECK (trigger_source IN ('self','test',
                       'decision_batch','blocker','mama_verdict',
                       'manual')),
    subject        TEXT NOT NULL CHECK (length(subject) BETWEEN 1 AND 300),
    status         TEXT NOT NULL DEFAULT 'ringing'
                   CHECK (status IN ('ringing','answered','snoozed',
                       'declined','missed','completed','failed')),
    engine         TEXT NOT NULL DEFAULT 'text'
                   CHECK (engine IN ('text','elevenlabs',
                       'openai_realtime','gemini_live','self_hosted',
                       'browser')),
    briefing       JSONB NOT NULL DEFAULT '{}'::jsonb,
    decision_keys  TEXT[] NOT NULL DEFAULT '{}',
    snooze_until   TIMESTAMPTZ,
    snooze_count   INTEGER NOT NULL DEFAULT 0 CHECK (snooze_count >= 0),
    push_sent_at   TIMESTAMPTZ,
    push_sent_count INTEGER NOT NULL DEFAULT 0
                   CHECK (push_sent_count >= 0),
    answered_at    TIMESTAMPTZ,
    ended_at       TIMESTAMPTZ,
    duration_sec   INTEGER CHECK (duration_sec IS NULL
                                  OR duration_sec >= 0),
    transcript     JSONB,
    summary        TEXT CHECK (summary IS NULL
                               OR length(summary) <= 4000),
    created_by     TEXT NOT NULL DEFAULT 'Alex',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (status <> 'snoozed' OR snooze_until IS NOT NULL),
    CHECK (status NOT IN ('declined','missed','completed','failed')
           OR ended_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_voice_calls_tenant_status
    ON voice_calls(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_voice_calls_tenant_created
    ON voice_calls(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS voice_call_settings (
    tenant_id       TEXT PRIMARY KEY REFERENCES tenants(slug)
                    ON DELETE RESTRICT ON UPDATE CASCADE,
    -- Auto trigger (decision_batch/blocker/mama_verdict) default
    -- OFF: planning ধাপ ৫ অনুযায়ী Alex-এর অভিজ্ঞতা যাচাইয়ের পর
    -- ধাপে ধাপে চালু। Self/test call এই switch-এর বাইরে।
    enabled         BOOLEAN NOT NULL DEFAULT FALSE,
    quiet_start     TIME NOT NULL DEFAULT '23:00',
    quiet_end       TIME NOT NULL DEFAULT '07:00',
    cooldown_minutes INTEGER NOT NULL DEFAULT 120
                    CHECK (cooldown_minutes BETWEEN 0 AND 10080),
    daily_cap       INTEGER NOT NULL DEFAULT 5
                    CHECK (daily_cap BETWEEN 0 AND 50),
    snooze_default_minutes INTEGER NOT NULL DEFAULT 30
                    CHECK (snooze_default_minutes BETWEEN 5 AND 1440),
    transcript_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by      TEXT NOT NULL DEFAULT 'Alex'
);

CREATE TABLE IF NOT EXISTS voice_call_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    call_id     UUID NOT NULL REFERENCES voice_calls(id)
                ON DELETE CASCADE,
    event_type  TEXT NOT NULL
                CHECK (event_type ~ '^[a-z][a-z0-9_:]{1,60}$'),
    detail      JSONB NOT NULL DEFAULT '{}'::jsonb,
    actor       TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_voice_call_events_call
    ON voice_call_events(call_id, created_at);

-- Alex-এর tenant-এর default settings (auto OFF, planning §৪.১)।
INSERT INTO voice_call_settings(tenant_id)
SELECT 'adiba' WHERE EXISTS (SELECT 1 FROM tenants WHERE slug = 'adiba')
ON CONFLICT (tenant_id) DO NOTHING;

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['voice_calls','voice_call_settings',
                             'voice_call_events'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
        -- SELECT: ops / scoped owner view / নিজের tenant সদস্য।
        -- Sharing grant ইচ্ছে করে নেই (call transcript ব্যক্তিগত)।
        EXECUTE format($p$CREATE POLICY tenant_select_own ON %I
            FOR SELECT
            USING ((SELECT app_is_ops())
                OR ((SELECT app_owner_view())
                    AND ((SELECT app_current_tenant()) IN ('all','')
                         OR tenant_id = (SELECT app_current_tenant())))
                OR (tenant_id = (SELECT app_current_tenant())
                    AND (SELECT app_tenant_member(
                        (SELECT app_current_tenant())))))$p$, t);
        -- লেখা: ops / নিজের tenant (owner_view on = read-only)।
        -- বাস্তবে adiba_api-র সরাসরি write grant নেই (নিচে)।
        EXECUTE format($p$CREATE POLICY tenant_insert ON %I
            FOR INSERT
            WITH CHECK ((SELECT app_is_ops())
                OR (current_setting('app.owner_view', true)
                        IS DISTINCT FROM 'on'
                    AND tenant_id = (SELECT app_current_tenant())
                    AND (SELECT app_tenant_member(
                        (SELECT app_current_tenant())))))$p$, t);
        EXECUTE format($p$CREATE POLICY tenant_update ON %I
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
                        (SELECT app_current_tenant())))))$p$, t);
        EXECUTE format($p$CREATE POLICY tenant_delete ON %I
            FOR DELETE
            USING ((SELECT app_is_ops())
                OR (current_setting('app.owner_view', true)
                        IS DISTINCT FROM 'on'
                    AND tenant_id = (SELECT app_current_tenant())
                    AND (SELECT app_tenant_member(
                        (SELECT app_current_tenant())))))$p$, t);
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
            EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
            EXECUTE format(
                'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
        END IF;
    END LOOP;
END $$;

-- ======================================================================
-- দরজা ১: call তৈরি। Actor: 'Alex' (owner session, self/test) অথবা
-- 'Adiba-system' (trigger service, ভবিষ্যৎ)। Agent token actor
-- (agent_key) কখনো নয়। Auto source-এ settings.enabled + daily cap
-- + quiet hours (Asia/Dhaka) DB-তেই যাচাই; একসঙ্গে একটার বেশি
-- ringing/answered call নয় (আগেরটা ফেরত, deduplicated=true)।
-- ======================================================================
CREATE OR REPLACE FUNCTION create_voice_call(
    p_source TEXT, p_subject TEXT, p_briefing JSONB,
    p_decision_keys TEXT[], p_engine TEXT DEFAULT 'text'
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_settings voice_call_settings%ROWTYPE;
    v_existing voice_calls%ROWTYPE;
    v_row voice_calls%ROWTYPE;
    v_today_count INTEGER;
    v_now_dhaka TIMESTAMP := (now() AT TIME ZONE 'Asia/Dhaka');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex'
       AND v_actor IS DISTINCT FROM 'Adiba-system' THEN
        RAISE EXCEPTION 'owner_or_system_only';
    END IF;
    IF p_source NOT IN ('self','test','decision_batch','blocker',
                        'mama_verdict','manual') THEN
        RAISE EXCEPTION 'invalid_source';
    END IF;
    IF p_source IN ('self','test','manual')
       AND v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only_source';
    END IF;
    IF coalesce(btrim(p_subject), '') = ''
       OR length(p_subject) > 300 THEN
        RAISE EXCEPTION 'invalid_subject';
    END IF;
    IF p_engine NOT IN ('text','elevenlabs','openai_realtime',
                        'gemini_live','self_hosted','browser') THEN
        RAISE EXCEPTION 'invalid_engine';
    END IF;

    INSERT INTO voice_call_settings(tenant_id) VALUES (v_tenant)
    ON CONFLICT (tenant_id) DO NOTHING;
    SELECT * INTO v_settings FROM voice_call_settings
     WHERE tenant_id = v_tenant;

    IF p_source IN ('decision_batch','blocker','mama_verdict') THEN
        IF NOT v_settings.enabled THEN
            RAISE EXCEPTION 'auto_call_disabled';
        END IF;
        -- Quiet hours: start>end হলে রাত পেরোনো window।
        IF (v_settings.quiet_start > v_settings.quiet_end
            AND (v_now_dhaka::time >= v_settings.quiet_start
                 OR v_now_dhaka::time < v_settings.quiet_end))
           OR (v_settings.quiet_start <= v_settings.quiet_end
               AND v_now_dhaka::time >= v_settings.quiet_start
               AND v_now_dhaka::time < v_settings.quiet_end) THEN
            RAISE EXCEPTION 'quiet_hours';
        END IF;
        SELECT count(*) INTO v_today_count FROM voice_calls
         WHERE tenant_id = v_tenant
           AND trigger_source IN ('decision_batch','blocker',
                                  'mama_verdict')
           AND (created_at AT TIME ZONE 'Asia/Dhaka')::date
               = v_now_dhaka::date;
        IF v_today_count >= v_settings.daily_cap THEN
            RAISE EXCEPTION 'daily_cap_reached';
        END IF;
    END IF;

    -- একসঙ্গে একটা সক্রিয় call: আগের ringing/answered থাকলে
    -- নতুন নয়, ওইটাই ফেরত (batch নীতি, planning §৪.১)।
    SELECT * INTO v_existing FROM voice_calls
     WHERE tenant_id = v_tenant AND status IN ('ringing','answered')
     ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN
        RETURN jsonb_build_object(
            'call_id', v_existing.id, 'call_key', v_existing.call_key,
            'status', v_existing.status, 'deduplicated', TRUE);
    END IF;

    INSERT INTO voice_calls(tenant_id, call_key, trigger_source,
        subject, engine, briefing, decision_keys, created_by)
    VALUES (v_tenant,
        'vc-' || to_char(now() AT TIME ZONE 'Asia/Dhaka',
                         'yyyymmdd-hh24miss')
              || '-' || substr(md5(random()::text
                                   || clock_timestamp()::text), 1, 6),
        p_source, btrim(p_subject), p_engine,
        coalesce(p_briefing, '{}'::jsonb),
        coalesce(p_decision_keys, '{}'), v_actor)
    RETURNING * INTO v_row;

    INSERT INTO voice_call_events(tenant_id, call_id, event_type,
        detail, actor)
    VALUES (v_tenant, v_row.id, 'created',
        jsonb_build_object('source', p_source, 'engine', p_engine),
        v_actor);
    INSERT INTO audit_log(actor, action, table_name, record_id,
        new_value, acted_at, created_by, tenant_id)
    VALUES (v_actor, 'VOICE_CALL_CREATED', 'voice_calls',
        v_row.call_key,
        jsonb_build_object('source', p_source,
                           'subject', left(v_row.subject, 200)),
        now(), 'voice-call', v_tenant);

    RETURN jsonb_build_object(
        'call_id', v_row.id, 'call_key', v_row.call_key,
        'status', v_row.status, 'deduplicated', FALSE);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- দরজা ২: call action (answer/later/decline/end/missed/push_sent)।
-- answer/later/decline/end শুধু Alex owner session; missed/push_sent
-- system-ও পারে। ভুল transition refuse — status machine DB-তেই।
-- ======================================================================
CREATE OR REPLACE FUNCTION voice_call_action(
    p_call_id UUID, p_action TEXT,
    p_snooze_minutes INTEGER DEFAULT NULL,
    p_summary TEXT DEFAULT NULL,
    p_transcript JSONB DEFAULT NULL
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_row voice_calls%ROWTYPE;
    v_snooze INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF p_action IN ('answer','later','decline','end')
       AND v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_action IN ('missed','push_sent')
       AND v_actor IS DISTINCT FROM 'Alex'
       AND v_actor IS DISTINCT FROM 'Adiba-system' THEN
        RAISE EXCEPTION 'owner_or_system_only';
    END IF;
    IF p_action NOT IN ('answer','later','decline','end','missed',
                        'push_sent') THEN
        RAISE EXCEPTION 'invalid_action';
    END IF;
    IF p_summary IS NOT NULL AND length(p_summary) > 4000 THEN
        RAISE EXCEPTION 'summary_too_long';
    END IF;

    SELECT * INTO v_row FROM voice_calls
     WHERE id = p_call_id AND tenant_id = v_tenant FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'call_not_found';
    END IF;

    IF p_action = 'answer' THEN
        IF v_row.status NOT IN ('ringing','snoozed') THEN
            RAISE EXCEPTION 'invalid_transition:%->answered',
                v_row.status;
        END IF;
        UPDATE voice_calls SET status = 'answered',
            answered_at = coalesce(answered_at, now()),
            snooze_until = NULL, updated_at = now()
         WHERE id = v_row.id RETURNING * INTO v_row;
    ELSIF p_action = 'later' THEN
        IF v_row.status NOT IN ('ringing','answered','snoozed') THEN
            RAISE EXCEPTION 'invalid_transition:%->snoozed',
                v_row.status;
        END IF;
        v_snooze := coalesce(p_snooze_minutes, 30);
        IF v_snooze NOT BETWEEN 5 AND 1440 THEN
            RAISE EXCEPTION 'invalid_snooze';
        END IF;
        UPDATE voice_calls SET status = 'snoozed',
            snooze_until = now() + make_interval(mins => v_snooze),
            snooze_count = snooze_count + 1, updated_at = now()
         WHERE id = v_row.id RETURNING * INTO v_row;
    ELSIF p_action = 'decline' THEN
        IF v_row.status NOT IN ('ringing','snoozed') THEN
            RAISE EXCEPTION 'invalid_transition:%->declined',
                v_row.status;
        END IF;
        UPDATE voice_calls SET status = 'declined', ended_at = now(),
            snooze_until = NULL, updated_at = now()
         WHERE id = v_row.id RETURNING * INTO v_row;
    ELSIF p_action = 'end' THEN
        IF v_row.status NOT IN ('answered','ringing','snoozed') THEN
            RAISE EXCEPTION 'invalid_transition:%->completed',
                v_row.status;
        END IF;
        UPDATE voice_calls SET status = 'completed', ended_at = now(),
            snooze_until = NULL,
            duration_sec = CASE WHEN answered_at IS NOT NULL
                THEN greatest(0, extract(epoch FROM
                    (now() - answered_at))::integer) END,
            summary = coalesce(nullif(btrim(coalesce(p_summary,'')),''),
                               summary),
            transcript = coalesce(p_transcript, transcript),
            updated_at = now()
         WHERE id = v_row.id RETURNING * INTO v_row;
    ELSIF p_action = 'missed' THEN
        IF v_row.status <> 'ringing' THEN
            RAISE EXCEPTION 'invalid_transition:%->missed', v_row.status;
        END IF;
        UPDATE voice_calls SET status = 'missed', ended_at = now(),
            updated_at = now()
         WHERE id = v_row.id RETURNING * INTO v_row;
    ELSIF p_action = 'push_sent' THEN
        UPDATE voice_calls SET push_sent_at = now(),
            push_sent_count = push_sent_count + 1, updated_at = now()
         WHERE id = v_row.id RETURNING * INTO v_row;
    END IF;

    INSERT INTO voice_call_events(tenant_id, call_id, event_type,
        detail, actor)
    VALUES (v_tenant, v_row.id, p_action,
        jsonb_build_object('status', v_row.status,
            'snooze_minutes', p_snooze_minutes), v_actor);
    INSERT INTO audit_log(actor, action, table_name, record_id,
        new_value, acted_at, created_by, tenant_id)
    VALUES (v_actor, 'VOICE_CALL_' || upper(p_action), 'voice_calls',
        v_row.call_key,
        jsonb_build_object('status', v_row.status),
        now(), 'voice-call', v_tenant);

    RETURN jsonb_build_object(
        'call_id', v_row.id, 'call_key', v_row.call_key,
        'status', v_row.status, 'snooze_until', v_row.snooze_until,
        'answered_at', v_row.answered_at, 'ended_at', v_row.ended_at,
        'duration_sec', v_row.duration_sec);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- দরজা ৩: voice/text-mode decision submit — একমাত্র write tool।
-- শর্ত সব DB-তে: Alex owner, call answered, confirm=true, Tier C
-- হলে refuse (voice-এ শুধু জানানো; approval লিখিত Inbox-এ)।
-- আসল লেখা বিদ্যমান submit_decision() দরজা দিয়েই (audit/chain সহ)।
-- ======================================================================
CREATE OR REPLACE FUNCTION voice_submit_decision(
    p_call_id UUID, p_request_key TEXT, p_verdict TEXT,
    p_note TEXT, p_confirm BOOLEAN
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_call voice_calls%ROWTYPE;
    v_tier TEXT;
    v_result JSONB;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_confirm IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION 'confirm_required';
    END IF;
    SELECT * INTO v_call FROM voice_calls
     WHERE id = p_call_id AND tenant_id = v_tenant FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'call_not_found';
    END IF;
    IF v_call.status <> 'answered' THEN
        RAISE EXCEPTION 'call_not_answered:%', v_call.status;
    END IF;
    SELECT tier INTO v_tier FROM decision_requests
     WHERE request_key = p_request_key AND tenant_id = v_tenant;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'request_not_found';
    END IF;
    IF v_tier = 'tier_c' THEN
        RAISE EXCEPTION 'tier_c_voice_forbidden';
    END IF;

    v_result := submit_decision(p_request_key, p_verdict, p_note,
                                'Alex');

    UPDATE voice_calls
       SET decision_keys = CASE
               WHEN p_request_key = ANY(decision_keys)
               THEN decision_keys
               ELSE decision_keys || p_request_key END,
           updated_at = now()
     WHERE id = v_call.id;
    INSERT INTO voice_call_events(tenant_id, call_id, event_type,
        detail, actor)
    VALUES (v_tenant, v_call.id, 'decision_submitted',
        jsonb_build_object('request_key', p_request_key,
                           'verdict', p_verdict), v_actor);

    RETURN jsonb_build_object('ok', TRUE, 'call_id', v_call.id,
        'decision', v_result);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- দরজা ৪: scoped tool call audit (engine সংযোগের ভিত্তি; এখন
-- text-mode tool-ও একই পথে record হয়)।
-- ======================================================================
CREATE OR REPLACE FUNCTION record_voice_tool_call(
    p_call_id UUID, p_tool TEXT, p_detail JSONB DEFAULT '{}'::jsonb
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_call_id UUID;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex'
       AND v_actor IS DISTINCT FROM 'Adiba-system' THEN
        RAISE EXCEPTION 'owner_or_system_only';
    END IF;
    IF p_tool NOT IN ('get_pending_decisions','get_project_status',
                      'get_system_status','submit_decision',
                      'snooze_call','end_call') THEN
        RAISE EXCEPTION 'invalid_tool';
    END IF;
    SELECT id INTO v_call_id FROM voice_calls
     WHERE id = p_call_id AND tenant_id = v_tenant;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'call_not_found';
    END IF;
    INSERT INTO voice_call_events(tenant_id, call_id, event_type,
        detail, actor)
    VALUES (v_tenant, v_call_id, 'tool:' || p_tool,
        coalesce(p_detail, '{}'::jsonb), v_actor);
    RETURN jsonb_build_object('ok', TRUE, 'tool', p_tool);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- দরজা ৫: settings update (শুধু Alex owner session)।
-- ======================================================================
CREATE OR REPLACE FUNCTION set_voice_call_settings(
    p_enabled BOOLEAN, p_quiet_start TIME, p_quiet_end TIME,
    p_cooldown_minutes INTEGER, p_daily_cap INTEGER,
    p_snooze_default_minutes INTEGER, p_transcript_enabled BOOLEAN
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_row voice_call_settings%ROWTYPE;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    INSERT INTO voice_call_settings(tenant_id, enabled, quiet_start,
        quiet_end, cooldown_minutes, daily_cap,
        snooze_default_minutes, transcript_enabled, updated_by)
    VALUES (v_tenant, coalesce(p_enabled, FALSE),
        coalesce(p_quiet_start, '23:00'), coalesce(p_quiet_end, '07:00'),
        coalesce(p_cooldown_minutes, 120), coalesce(p_daily_cap, 5),
        coalesce(p_snooze_default_minutes, 30),
        coalesce(p_transcript_enabled, TRUE), v_actor)
    ON CONFLICT (tenant_id) DO UPDATE SET
        enabled = EXCLUDED.enabled,
        quiet_start = EXCLUDED.quiet_start,
        quiet_end = EXCLUDED.quiet_end,
        cooldown_minutes = EXCLUDED.cooldown_minutes,
        daily_cap = EXCLUDED.daily_cap,
        snooze_default_minutes = EXCLUDED.snooze_default_minutes,
        transcript_enabled = EXCLUDED.transcript_enabled,
        updated_at = now(), updated_by = EXCLUDED.updated_by
    RETURNING * INTO v_row;
    RETURN to_jsonb(v_row);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION create_voice_call(TEXT,TEXT,JSONB,TEXT[],TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION voice_call_action(UUID,TEXT,INTEGER,TEXT,JSONB)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION voice_submit_decision(UUID,TEXT,TEXT,TEXT,BOOLEAN)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION record_voice_tool_call(UUID,TEXT,JSONB)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION set_voice_call_settings(
    BOOLEAN,TIME,TIME,INTEGER,INTEGER,INTEGER,BOOLEAN) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            create_voice_call(TEXT,TEXT,JSONB,TEXT[],TEXT),
            voice_call_action(UUID,TEXT,INTEGER,TEXT,JSONB),
            voice_submit_decision(UUID,TEXT,TEXT,TEXT,BOOLEAN),
            record_voice_tool_call(UUID,TEXT,JSONB),
            set_voice_call_settings(
                BOOLEAN,TIME,TIME,INTEGER,INTEGER,INTEGER,BOOLEAN)
            TO adiba_api;
    END IF;
END $$;

COMMIT;
