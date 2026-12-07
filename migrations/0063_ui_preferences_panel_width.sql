-- 0063_ui_preferences_panel_width.sql — Panel width DB-sync
-- (Alex 2026-12-06 02:00; board panel-resize-hidden-scrollbar-20261206)।
-- * Left sidebar ও right overview panel drag-resize-এর width
--   (side_panel_width 180–360, overview_panel_width 260–560 px,
--   ৩-অঙ্কের সংখ্যা string) 0055 ui_preferences দরজায়: সব
--   device-এ একই, SSE live। নতুন table/endpoint নয়।
-- * Migration তবু লাগে: allowlist DB function-এর ভিতরে hardcoded।
--   এই migration একই function CREATE OR REPLACE করে allowlist
--   বাড়ায়; আগের ছয় preference, table, FORCE RLS, policy,
--   board_notify trigger, grant — সব অপরিবর্তিত।
-- * Owner-actor guard (app.actor='Alex'), owner_view read-only,
--   tenant guard — 0055/0057/0060/0061 হুবহু।
-- Idempotent। Down: 0063_ui_preferences_panel_width_down.sql
-- (0061 অবস্থা ফেরত + width row মোছা; ops মাত্র)।
BEGIN;

CREATE OR REPLACE FUNCTION set_ui_preference(
    p_key TEXT, p_value TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_row ui_preferences%ROWTYPE;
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
    -- Allowlist (নতুন preference এখানে যোগ হবে, app.py-তেও একই তালিকা)।
    IF NOT (
        (p_key = 'kanban_density'
            AND p_value IN ('compact', 'comfortable'))
        OR (p_key = 'kanban_mode'
            AND p_value IN ('normal', 'interactive'))
        OR (p_key = 'overview_panel'
            AND p_value IN ('open', 'min'))
        OR (p_key = 'theme'
            AND p_value IN ('black', 'sky', 'emerald', 'sunset',
                            'graphite', 'royal'))
        OR (p_key = 'theme_mode'
            AND p_value IN ('light', 'dark'))
        OR (p_key = 'chat_panel'
            AND (p_value = 'closed'
                 OR EXISTS (SELECT 1 FROM chat_threads ct
                             WHERE ct.tenant_id = v_tenant
                               AND ct.thread_key = p_value
                               AND ct.active)))
        OR (p_key = 'side_panel_width'
            AND p_value ~ '^[0-9]{3}$'
            AND p_value::int BETWEEN 180 AND 360)
        OR (p_key = 'overview_panel_width'
            AND p_value ~ '^[0-9]{3}$'
            AND p_value::int BETWEEN 260 AND 560)
    ) THEN
        RAISE EXCEPTION 'invalid_ui_preference';
    END IF;
    INSERT INTO ui_preferences
        (tenant_id, pref_key, pref_value, updated_at, updated_by)
    VALUES (v_tenant, p_key, p_value, now(), v_actor)
    ON CONFLICT (tenant_id, pref_key) DO UPDATE
        SET pref_value = EXCLUDED.pref_value,
            updated_at = now(),
            updated_by = EXCLUDED.updated_by
    RETURNING * INTO v_row;
    RETURN jsonb_build_object(
        'key', v_row.pref_key,
        'value', v_row.pref_value,
        'updated_at', v_row.updated_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION set_ui_preference(TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            set_ui_preference(TEXT, TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
