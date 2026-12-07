-- 0100 down (ops মাত্র): Developer Mode backend তুলে ফেলা।
-- সতর্কতা: dev_comments data মুছে যাবে — চালানোর আগে comment
-- export বাধ্যতামূলক (planning §১০)। Board task/checker/chain/
-- receipt থাকে (ইতিহাস); শুধু comment table+দরজা+dev_mode
-- preference যায়, set_ui_preference 0091 অবস্থায় ফেরে।
BEGIN;
UPDATE tasks SET trigger_type=NULL
 WHERE trigger_type IN ('dev_mode_comment','dev_mode_comment_checker');
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_trigger_type_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
    CHECK (trigger_type IS NULL OR trigger_type IN
        ('gate_change','stale','queue_pressure','schedule',
         'quality_fail','quick_dispatch','team_idle',
         'backlog_low','verdict_record','founder_next_move'));
DROP FUNCTION IF EXISTS dispatch_dev_comment(
    TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT);
DROP TABLE IF EXISTS dev_comments;
DROP FUNCTION IF EXISTS dev_comment_redact_context(JSONB);
DELETE FROM ui_preferences WHERE pref_key='dev_mode';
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
        OR (p_key = 'rest_mode'
            AND p_value IN ('on', 'off'))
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

DELETE FROM schema_migrations WHERE version = '0100';
COMMIT;
