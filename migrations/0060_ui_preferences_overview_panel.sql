-- 0060_ui_preferences_overview_panel.sql — Overview panel DB-sync
-- (Alex 2026-12-06; board overview-panel-db-sync-shortcuts-20261206)।
-- * Right live overview panel open/min পছন্দ localStorage
--   (adiba-overview-panel) থেকে 0055 ui_preferences দরজায়: সব
--   device/browser-এ একই, SSE live। নতুন table/endpoint নয়।
-- * Migration তবু লাগে: allowlist DB function
--   set_ui_preference()-এর ভিতরে hardcoded — শুধু app.py বদলালে
--   DB invalid_ui_preference দিয়ে refuse করবে। এই migration
--   একই function CREATE OR REPLACE করে allowlist-এ
--   overview_panel=open|min যোগ করে; density/mode আগের মতোই,
--   table, FORCE RLS, policy, board_notify trigger, grant —
--   সব অপরিবর্তিত।
-- * Owner-actor guard (app.actor='Alex'), owner_view read-only,
--   tenant guard — 0055/0057 হুবহু।
-- Idempotent। Down: 0060_ui_preferences_overview_panel_down.sql
-- (density+mode function ফেরত + overview row মোছা; ops মাত্র)।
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
