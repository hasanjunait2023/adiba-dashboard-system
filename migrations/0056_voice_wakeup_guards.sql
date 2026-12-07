-- 0056_voice_wakeup_guards.sql — Auto wake-up call চালু
-- (Alex অনুমোদন 2026-12-06 ~00:22 +06; planning
-- backend/elevenlabs-voice-2026-12-06/PLANNING-LIVE-VOICE-FIX-
-- 2026-12-06.md; board live-voice-mic-latency-wakeup-20261206)।
--
-- Alex চান প্রয়োজনে Adiba automatic wake-up call করবে
-- (push→tap→call), প্রতিটি call-এর আলাদা purpose/context থাকবে।
-- এই migration:
-- * create_voice_call (0047 ভিত্তি) auto source-এ দুটো guard
--   যোগ করে: cooldown (settings.cooldown_minutes, default 120)
--   আর duplicate purpose (একই source+subject 24h-এ, অথবা
--   decision_batch-এ একই decision_keys overlap 24h-এ)।
-- * Ringing/answered dedupe guard-এর আগে (enabled যাচাইয়ের পর):
--   চলমান call থাকলে নতুন disturbance নয়, আগেরটাই ফেরত।
-- * settings enabled=true (quiet 23:00–07:00, cooldown 120,
--   daily cap 5 অপরিবর্তিত) — Alex Settings থেকে যেকোনো সময়
--   বন্ধ করতে পারেন; বন্ধ থাকলে DB দরজা auto_call_disabled।
-- Tier C voice approval আগের মতোই অসম্ভব; Demo LOCKED।
-- Down: 0056_voice_wakeup_guards_down.sql (0047 ফেরত + enabled
-- false)।
BEGIN;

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
    v_is_auto BOOLEAN := p_source IN ('decision_batch','blocker',
                                      'mama_verdict');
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
    -- 0047: self শুধু Alex; test/manual Adiba-system-ও পারে।
    IF p_source = 'self' AND v_actor IS DISTINCT FROM 'Alex' THEN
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

    IF v_is_auto AND NOT v_settings.enabled THEN
        RAISE EXCEPTION 'auto_call_disabled';
    END IF;

    -- Stale active call expiry (0056): ringing ১৫ মিনিট / answered
    -- ৬০ মিনিট পেরোলে পরিত্যক্ত ধরে বন্ধ — নইলে একটা পুরনো
    -- answered test call চিরকাল সব নতুন (auto-সহ) call dedupe
    -- করে আটকে রাখত (2026-12-06 00:20-এর test call-এ বাস্তব)।
    WITH stale AS (
        UPDATE voice_calls
           SET status = CASE status WHEN 'ringing' THEN 'missed'
                                    ELSE 'completed' END,
               ended_at = now(), updated_at = now()
         WHERE tenant_id = v_tenant
           AND ((status = 'ringing'
                 AND created_at < now() - interval '15 minutes')
                OR (status = 'answered'
                    AND coalesce(answered_at, created_at)
                        < now() - interval '60 minutes'))
        RETURNING id, status)
    INSERT INTO voice_call_events(tenant_id, call_id, event_type,
        detail, actor)
    SELECT v_tenant, id, status,
           jsonb_build_object('reason', 'stale_expiry_0056'),
           'Adiba-system'
      FROM stale;

    -- চলমান call থাকলে সেটাই ফেরত (deduplicated) — quiet/cap/
    -- cooldown guard নতুন call-এর জন্য, চলমানটার জন্য নয়।
    SELECT * INTO v_existing FROM voice_calls
     WHERE tenant_id = v_tenant AND status IN ('ringing','answered')
     ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN
        RETURN jsonb_build_object(
            'call_id', v_existing.id, 'call_key', v_existing.call_key,
            'status', v_existing.status, 'deduplicated', TRUE);
    END IF;

    IF v_is_auto THEN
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
        -- 0056 cooldown: শেষ auto call থেকে cooldown_minutes
        -- না পেরোলে নতুন auto call নয় (status যাই হোক)।
        IF EXISTS (SELECT 1 FROM voice_calls
                    WHERE tenant_id = v_tenant
                      AND trigger_source IN ('decision_batch',
                          'blocker','mama_verdict')
                      AND created_at > now() - make_interval(
                          mins => v_settings.cooldown_minutes)) THEN
            RAISE EXCEPTION 'cooldown_active';
        END IF;
        -- 0056 duplicate purpose: একই source+subject 24h-এ
        -- বারবার নয়; decision_batch-এ একই decision set-এর
        -- overlap-ও duplicate (নতুন decision এলে subject বদলায়,
        -- কিন্তু পুরনো set-এর পুনরাবৃত্তি আটকায়)।
        IF EXISTS (SELECT 1 FROM voice_calls
                    WHERE tenant_id = v_tenant
                      AND trigger_source = p_source
                      AND subject = btrim(p_subject)
                      AND created_at > now() - interval '24 hours')
           OR (p_source = 'decision_batch'
               AND coalesce(array_length(p_decision_keys, 1), 0) > 0
               AND EXISTS (SELECT 1 FROM voice_calls
                            WHERE tenant_id = v_tenant
                              AND trigger_source = 'decision_batch'
                              AND decision_keys && p_decision_keys
                              AND created_at > now()
                                  - interval '24 hours'
                              AND p_decision_keys <@
                                  decision_keys)) THEN
            RAISE EXCEPTION 'duplicate_purpose';
        END IF;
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

REVOKE ALL ON FUNCTION create_voice_call(TEXT,TEXT,JSONB,TEXT[],TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            create_voice_call(TEXT,TEXT,JSONB,TEXT[],TEXT)
            TO adiba_api;
    END IF;
END $$;

-- Alex অনুমোদন 2026-12-06: auto wake-up চালু, guard অপরিবর্তিত
-- (quiet 23:00–07:00, cooldown 120m, daily cap 5)। Settings
-- থেকে Alex বন্ধ করতে পারবেন (set_voice_call_settings দরজা)।
INSERT INTO voice_call_settings(tenant_id, enabled, quiet_start,
    quiet_end, cooldown_minutes, daily_cap, updated_by)
SELECT 'adiba', TRUE, '23:00', '07:00', 120, 5, 'Alex'
 WHERE EXISTS (SELECT 1 FROM tenants WHERE slug = 'adiba')
ON CONFLICT (tenant_id) DO UPDATE
   SET enabled = TRUE, quiet_start = '23:00', quiet_end = '07:00',
       cooldown_minutes = 120, daily_cap = 5,
       updated_at = now(), updated_by = 'Alex';

COMMIT;
