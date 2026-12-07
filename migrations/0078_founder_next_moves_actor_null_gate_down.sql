-- 0078 down — ops মাত্র, সাধারণত চালাবেন না: 0074-এর actor
-- gate ফিরবে, অর্থাৎ app.actor NULL থাকলে upsert/tick/
-- complete/refill দরজা আবার actor ছাড়া খুলবে (জানা security
-- bug)। Rollback দরকার হলে আগে সেই ঝুঁকি মেনে সিদ্ধান্ত নিন।
BEGIN;

CREATE OR REPLACE FUNCTION founder_next_moves_actor_ok(
    p_allow_adiba BOOLEAN
) RETURNS TEXT AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex'
       AND NOT (p_allow_adiba AND v_actor = 'Adiba') THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    RETURN v_tenant;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION founder_next_moves_actor_ok(BOOLEAN)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION
            founder_next_moves_actor_ok(BOOLEAN) FROM adiba_api;
    END IF;
END $$;

COMMIT;
