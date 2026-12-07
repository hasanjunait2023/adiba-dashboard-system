-- 0055_ui_preferences.sql — UI preference DB-sync (Alex 2026-12-06
-- 00:15 +06; board kanban-density-db-sync-20261206)।
-- Planning: teams/frontend/KANBAN-DENSITY-DB-SYNC-PLANNING-2026-12-06.md
-- * ui_preferences: Alex-এর UI preference (প্রথম: kanban_density
--   compact|comfortable) সব device/browser-এ একই। আগে শুধু
--   localStorage ছিল — device বদলালে পছন্দ হারাত।
-- * Generic key/value, কিন্তু লেখার দরজায় কঠোর allowlist —
--   allowlist-এর বাইরের key/value DB-তেই refuse। নতুন preference
--   যোগ = allowlist-এ এক লাইন (নতুন table নয়)।
-- * FORCE RLS 0033 (learning_progress) pattern; sharing-grant
--   policy ইচ্ছে করে নেই — Alex-এর preference grant দিয়ে দেখা
--   যাবে না, অন্য tenant-এ leak নয়।
-- * লেখা সরু SECURITY DEFINER দরজা set_ui_preference() দিয়ে
--   মাত্র; app.actor='Alex' (owner session) ছাড়া refuse।
--   adiba_api-র সরাসরি write grant নেই, শুধু SELECT + EXECUTE।
-- * board_notify() trigger: বদল SSE দিয়ে অন্য device-এ live
--   পৌঁছায় (payload শুধু table:op:, মান নয়)।
-- Idempotent। Down: 0055_ui_preferences_down.sql (ops মাত্র)।
BEGIN;

CREATE TABLE IF NOT EXISTS ui_preferences (
    tenant_id  TEXT NOT NULL REFERENCES tenants(slug)
               ON DELETE RESTRICT ON UPDATE CASCADE,
    pref_key   TEXT NOT NULL
               CHECK (pref_key ~ '^[a-z][a-z0-9_]{1,60}$'),
    pref_value TEXT NOT NULL
               CHECK (char_length(pref_value) BETWEEN 1 AND 120),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by TEXT NOT NULL DEFAULT 'Alex',
    PRIMARY KEY (tenant_id, pref_key)
);

DO $$
BEGIN
    EXECUTE 'ALTER TABLE ui_preferences ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE ui_preferences FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS tenant_select_own ON ui_preferences';
    EXECUTE 'DROP POLICY IF EXISTS tenant_insert ON ui_preferences';
    EXECUTE 'DROP POLICY IF EXISTS tenant_update ON ui_preferences';
    EXECUTE 'DROP POLICY IF EXISTS tenant_delete ON ui_preferences';
    -- SELECT: ops / scoped owner view / নিজের tenant সদস্য।
    EXECUTE $p$CREATE POLICY tenant_select_own ON ui_preferences
        FOR SELECT
        USING ((SELECT app_is_ops())
            OR ((SELECT app_owner_view())
                AND ((SELECT app_current_tenant()) IN ('all', '')
                     OR tenant_id = (SELECT app_current_tenant())))
            OR (tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    -- লেখা: ops / নিজের tenant (owner_view on = read-only)।
    -- বাস্তবে adiba_api-র সরাসরি write grant নেই (নিচে)।
    EXECUTE $p$CREATE POLICY tenant_insert ON ui_preferences
        FOR INSERT
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_update ON ui_preferences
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
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_delete ON ui_preferences
        FOR DELETE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE 'REVOKE ALL ON ui_preferences FROM PUBLIC';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON ui_preferences TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON ui_preferences '
                'FROM adiba_api';
    END IF;
END $$;

-- SSE live sync: অন্য device reload ছাড়াই নতুন মান পায়।
DROP TRIGGER IF EXISTS trg_board_notify ON ui_preferences;
CREATE TRIGGER trg_board_notify
    AFTER INSERT OR UPDATE OR DELETE ON ui_preferences
    FOR EACH ROW EXECUTE FUNCTION board_notify();

-- ======================================================================
-- লেখার দরজা: শুধু Alex owner session (app.actor='Alex'), নিজের
-- tenant context-এ। Agent token / অন্য actor / owner_view-তে refuse।
-- Allowlist: key অনুযায়ী অনুমোদিত মান — বাইরের কিছু DB-তে ঢুকবে না।
-- ======================================================================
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
