-- 0047_voice_call_system_test.sql — create_voice_call actor নিয়ম
-- সংশোধন (board pwa-voice-call-core-20261205, live test call-এর
-- আগে ধরা): Adiba নিজে Alex-কে test/manual call পাঠাতে পারবেন
-- actor='Adiba-system' হিসেবে (audit-এ সত্য actor থাকবে, Alex
-- সাজা নয়)। 'self' শুধু Alex owner session-ই থাকল। Auto source
-- আগের মতোই settings.enabled ছাড়া বন্ধ। বাকি door অপরিবর্তিত।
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

    IF p_source IN ('decision_batch','blocker','mama_verdict') THEN
        IF NOT v_settings.enabled THEN
            RAISE EXCEPTION 'auto_call_disabled';
        END IF;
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

COMMIT;
