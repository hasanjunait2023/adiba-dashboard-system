-- 0033_learning_progress.sql — Learning page Mark-learned progress
-- DB-sync (Alex 2026-12-05 রাত; board
-- learning-progress-db-sync-20261205)।
-- Planning: backend/LEARNING-PROGRESS-DB-SYNC-PLANNING-2026-12-05.md
-- * learning_progress: প্রতি কার্ডে learned/unlearned অবস্থা।
--   Unmark-এ row মোছে না (learned=false tombstone) — unmark-ও
--   সব device-এ sync হয়, আর "server খালি" বনাম "সব unmark"
--   আলাদা বোঝা যায় (localStorage migration-এর ভিত্তি)।
-- * FORCE RLS 0022/0026 pattern; sharing-grant policy ইচ্ছে করে
--   নেই — Alex-এর নিজের progress grant দিয়ে দেখা যাবে না।
-- * লেখা সরু SECURITY DEFINER দরজা set_learning_progress() দিয়ে
--   মাত্র; app.actor='Alex' (owner session) ছাড়া refuse।
--   adiba_api-র সরাসরি write grant নেই, শুধু SELECT + EXECUTE।
-- Idempotent। Down: 0033_learning_progress_down.sql (ops মাত্র)।
BEGIN;

CREATE TABLE IF NOT EXISTS learning_progress (
    tenant_id  TEXT NOT NULL REFERENCES tenants(slug)
               ON DELETE RESTRICT ON UPDATE CASCADE,
    card_key   TEXT NOT NULL
               CHECK (card_key ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
    learned    BOOLEAN NOT NULL DEFAULT FALSE,
    learned_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by TEXT NOT NULL DEFAULT 'Alex',
    PRIMARY KEY (tenant_id, card_key),
    CHECK (learned = (learned_at IS NOT NULL))
);

DO $$
BEGIN
    EXECUTE 'ALTER TABLE learning_progress ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE learning_progress FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS tenant_select_own ON learning_progress';
    EXECUTE 'DROP POLICY IF EXISTS tenant_insert ON learning_progress';
    EXECUTE 'DROP POLICY IF EXISTS tenant_update ON learning_progress';
    EXECUTE 'DROP POLICY IF EXISTS tenant_delete ON learning_progress';
    -- SELECT: ops / scoped owner view / নিজের tenant সদস্য।
    EXECUTE $p$CREATE POLICY tenant_select_own ON learning_progress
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
    EXECUTE $p$CREATE POLICY tenant_insert ON learning_progress
        FOR INSERT
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_update ON learning_progress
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
    EXECUTE $p$CREATE POLICY tenant_delete ON learning_progress
        FOR DELETE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE 'REVOKE ALL ON learning_progress FROM PUBLIC';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON learning_progress TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON learning_progress '
                'FROM adiba_api';
    END IF;
END $$;

-- ======================================================================
-- লেখার দরজা: শুধু Alex owner session (app.actor='Alex'), নিজের
-- tenant context-এ। Agent token / অন্য actor / owner_view-তে refuse।
-- ======================================================================
CREATE OR REPLACE FUNCTION set_learning_progress(
    p_card_key TEXT, p_learned BOOLEAN
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_row learning_progress%ROWTYPE;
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
    IF p_card_key IS NULL
       OR p_card_key !~ '^[a-z0-9][a-z0-9-]{1,80}$'
       OR p_learned IS NULL THEN
        RAISE EXCEPTION 'invalid_learning_progress';
    END IF;
    INSERT INTO learning_progress
        (tenant_id, card_key, learned, learned_at, updated_at,
         updated_by)
    VALUES (v_tenant, p_card_key, p_learned,
            CASE WHEN p_learned THEN now() END, now(), v_actor)
    ON CONFLICT (tenant_id, card_key) DO UPDATE
        SET learned = EXCLUDED.learned,
            learned_at = CASE WHEN EXCLUDED.learned
                              THEN now() END,
            updated_at = now(),
            updated_by = EXCLUDED.updated_by
    RETURNING * INTO v_row;
    RETURN jsonb_build_object(
        'card_key', v_row.card_key,
        'learned', v_row.learned,
        'learned_at', v_row.learned_at,
        'updated_at', v_row.updated_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION set_learning_progress(TEXT, BOOLEAN)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            set_learning_progress(TEXT, BOOLEAN) TO adiba_api;
    END IF;
END $$;

COMMIT;
