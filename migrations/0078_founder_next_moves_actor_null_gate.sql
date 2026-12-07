-- 0078 — Founder Next Moves actor gate null-safe
-- (2026-12-06 seed import verification-এ ধরা; board
-- founder-next-moves-actor-null-gate-fix-20261206)।
-- Bug (0074): founder_next_moves_actor_ok(true)-এ app.actor
-- unset/'' হলে v_actor NULL; তখন
--   v_actor IS DISTINCT FROM 'Alex'          -> true
--   NOT (true AND v_actor = 'Adiba')         -> NOT NULL -> NULL
--   IF true AND NULL THEN raise              -> IF NULL: raise নয়
-- ফলে upsert/tick/complete/refill দরজা (actor_ok(true)) actor
-- ছাড়াই খুলত, যে DB session EXECUTE + tenant context +
-- tenant-member role পায় তার জন্য। dispatch actor_ok(false)
-- নিরাপদ ছিল (NOT (false AND NULL) = true), HTTP স্তরে
-- _require_owner-ও ছিল — তবু DB দরজা নিজে fail-closed হতে হবে।
-- Fix: explicit NULL check আগে; v_actor non-NULL হলেই
-- তুলনা, তাই three-valued logic আর raise এড়াতে পারে না।
-- p_allow_adiba NULL হলেও coalesce(false) — Adiba ছাড় নয়।
-- আচরণ অপরিবর্তিত বৈধ পথে: Alex সব দরজা, Adiba শুধু
-- actor_ok(true) দরজা (upsert/tick/complete/refill),
-- dispatch Alex-only, owner_view read-only, tenant বাধ্যতামূলক।
-- Idempotent। Down: 0078_..._down.sql (ops মাত্র — bug ফিরবে)।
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
    -- Null-safe whitelist: actor না থাকলেই owner_only।
    -- (0074-এর NOT (p_allow_adiba AND v_actor='Adiba') NULL
    -- actor-এ NULL হয়ে IF raise এড়িয়ে যেত — 0078 fix।)
    IF v_actor IS NULL
       OR (v_actor <> 'Alex'
           AND NOT (coalesce(p_allow_adiba, false)
                    AND v_actor = 'Adiba')) THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    RETURN v_tenant;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Helper সরু দরজার ভেতরের — সরাসরি EXECUTE কারো নয় (0074 হুবহু)।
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
