-- ============================================================================
-- 0002_hardening.sql — Backend v1 review-এর ৬ MAJOR বন্ধ (M1–M6-এর DB অংশ)
-- Adiba Trading Company | Alex + Adiba
-- ভিত্তি: teams/software-development/REVIEW-BACKEND-V1-2026-12-05.md
--        (PASS WITH CONDITIONS, CRITICAL 0, MAJOR 6, MINOR 8)
-- অনুমোদন: Alex backend implementation go-ahead 2026-12-05 ~05:08 +06;
--          hardening সেই কাজেরই অংশ, frontend/data migration-এর আগে বাধ্যতামূলক।
--
-- M1: API read-only role adiba_api-তে শুধু SELECT grant (role তৈরি deploy
--     script-এ: backend/deploy/setup_api_user.sh — cluster-level কাজ)।
-- M2: audit_log hash chain + TRUNCATE trigger + verify function।
-- M3: risk_pct ≤ 0.02 (Alex-এর ২% নিয়ম DB স্তরে), APPROVED হলে approver
--     বাধ্যতামূলক, APPROVED config partial unique।
-- M5: schema_migrations tracking table (runner: apply_migrations.py)।
-- M6: DEMO mode-এ Tier C approval বাধ্যতামূলক (Demo Gate LOCKED);
--     SHADOW পরিভাষা একটিতে স্থির (নিচে সংজ্ঞা)।
--
-- SHADOW সংজ্ঞা (M6, চূড়ান্ত): SHADOW = live-market data দিয়ে simulated
-- execution, কোনো order submit হয় না। ঐতিহাসিক data replay = BACKTEST।
-- OFFLINE_SHADOW নামটি বাতিল — engines/signals দুটোতেই শুধু SHADOW।
--
-- Idempotent: আবার চালানো যায় (IF NOT EXISTS / DO block / DROP IF EXISTS)।
-- Down: 0002_hardening_down.sql
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- M5: schema_migrations — কোন migration কখন, কোন checksum-এ প্রয়োগ হয়েছে
-- ============================================================================
CREATE TABLE IF NOT EXISTS schema_migrations (
    version     TEXT PRIMARY KEY,               -- যেমন 0001, seed_0001, 0002
    name        TEXT NOT NULL,
    checksum    TEXT NOT NULL,                  -- ফাইলের SHA256 hex
    applied_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    applied_by  TEXT NOT NULL DEFAULT current_user
);

-- ============================================================================
-- M3: risk_configs — ২% সীমা DB স্তরে + approver বাধ্যতামূলক + unique APPROVED
-- ============================================================================
ALTER TABLE risk_configs DROP CONSTRAINT IF EXISTS risk_configs_risk_pct_check;
ALTER TABLE risk_configs ADD CONSTRAINT risk_configs_risk_pct_check
    CHECK (risk_pct > 0 AND risk_pct <= 0.02);

ALTER TABLE risk_configs DROP CONSTRAINT IF EXISTS risk_configs_approved_check;
ALTER TABLE risk_configs ADD CONSTRAINT risk_configs_approved_check
    CHECK (status <> 'APPROVED'
           OR (approved_by IS NOT NULL AND approved_at IS NOT NULL));

-- একটাই কার্যকর APPROVED config: global-এ একটা, প্রতি engine-এ একটা
CREATE UNIQUE INDEX IF NOT EXISTS risk_configs_one_global_approved
    ON risk_configs ((engine_id IS NULL))
    WHERE engine_id IS NULL AND status = 'APPROVED';
CREATE UNIQUE INDEX IF NOT EXISTS risk_configs_one_approved_per_engine
    ON risk_configs (engine_id)
    WHERE engine_id IS NOT NULL AND status = 'APPROVED';

-- approvals-এও APPROVED হলে decider বাধ্যতামূলক (MINOR 7-এর অংশ)
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_decided_check;
ALTER TABLE approvals ADD CONSTRAINT approvals_decided_check
    CHECK (status <> 'APPROVED'
           OR (decided_by IS NOT NULL AND decided_at IS NOT NULL));

-- ============================================================================
-- M6: DEMO gate — Tier C approval ছাড়া DEMO record নয় (Demo Gate LOCKED)
-- ============================================================================
ALTER TABLE engines ADD COLUMN IF NOT EXISTS demo_approval_id UUID
    REFERENCES approvals (id);
ALTER TABLE signals ADD COLUMN IF NOT EXISTS demo_approval_id UUID
    REFERENCES approvals (id);

-- SHADOW পরিভাষা একটিতে স্থির: OFFLINE_SHADOW বাতিল
UPDATE engines SET execution_mode = 'SHADOW'
 WHERE execution_mode = 'OFFLINE_SHADOW';
UPDATE signals SET execution_mode = 'SHADOW'
 WHERE execution_mode = 'OFFLINE_SHADOW';

ALTER TABLE engines DROP CONSTRAINT IF EXISTS engines_execution_mode_check;
ALTER TABLE engines ADD CONSTRAINT engines_execution_mode_check
    CHECK (execution_mode IN ('RESEARCH', 'BACKTEST', 'SHADOW', 'DEMO',
                              'LIVE_DISABLED'));
ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_execution_mode_check;
ALTER TABLE signals ADD CONSTRAINT signals_execution_mode_check
    CHECK (execution_mode IN ('SHADOW', 'RESEARCH', 'BACKTEST', 'DEMO'));

-- CHECK স্তর: DEMO হলে approval reference থাকতেই হবে
ALTER TABLE engines DROP CONSTRAINT IF EXISTS engines_demo_approval_check;
ALTER TABLE engines ADD CONSTRAINT engines_demo_approval_check
    CHECK (execution_mode <> 'DEMO' OR demo_approval_id IS NOT NULL);
ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_demo_approval_check;
ALTER TABLE signals ADD CONSTRAINT signals_demo_approval_check
    CHECK (execution_mode <> 'DEMO' OR demo_approval_id IS NOT NULL);

-- Trigger স্তর: reference করা approval সত্যিই APPROVED + Tier C হতে হবে
CREATE OR REPLACE FUNCTION validate_demo_approval() RETURNS trigger AS $$
DECLARE
    ok BOOLEAN;
BEGIN
    IF NEW.execution_mode = 'DEMO' THEN
        SELECT EXISTS (
            SELECT 1 FROM approvals
            WHERE id = NEW.demo_approval_id
              AND status = 'APPROVED' AND scope = 'C'
        ) INTO ok;
        IF NOT ok THEN
            RAISE EXCEPTION
              'DEMO mode requires an APPROVED Tier C approval (Demo Gate LOCKED)';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS engines_demo_gate ON engines;
CREATE TRIGGER engines_demo_gate
    BEFORE INSERT OR UPDATE OF execution_mode, demo_approval_id ON engines
    FOR EACH ROW EXECUTE FUNCTION validate_demo_approval();

DROP TRIGGER IF EXISTS signals_demo_gate ON signals;
CREATE TRIGGER signals_demo_gate
    BEFORE INSERT OR UPDATE OF execution_mode, demo_approval_id ON signals
    FOR EACH ROW EXECUTE FUNCTION validate_demo_approval();

-- ============================================================================
-- M2: audit_log hash chain + TRUNCATE আটকানো
-- প্রতিটি row: row_hash = sha256(prev_hash || সব field); prev_hash = আগের
-- row-র row_hash (প্রথম row-তে 'GENESIS')। ইতিহাস বদলালে chain ভাঙবে এবং
-- audit_chain_verify() ধরবে। Owner trigger DROP করতে পারে — সেটা আটকানো
-- DB-র ভেতর থেকে সম্ভব নয়; chain-এর কাজ ধরা, M1-এর role আলাদা হওয়ায়
-- API পথে মোছার সুযোগই নেই।
-- ============================================================================
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS seq BIGINT
    GENERATED ALWAYS AS IDENTITY;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS prev_hash TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS row_hash TEXT;
ALTER TABLE audit_log DROP COLUMN IF EXISTS updated_at;

CREATE UNIQUE INDEX IF NOT EXISTS audit_log_seq_unique ON audit_log (seq);
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_row_hash_unique
    ON audit_log (row_hash) WHERE row_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS audit_log_prev_hash_unique
    ON audit_log (prev_hash) WHERE prev_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION audit_row_hash(
    p_prev TEXT, p_actor TEXT, p_action TEXT, p_table TEXT, p_record TEXT,
    p_old JSONB, p_new JSONB, p_acted TIMESTAMPTZ, p_created_by TEXT
) RETURNS TEXT AS $$
    SELECT encode(digest(convert_to(
        coalesce(p_prev, '') || '|' || coalesce(p_actor, '') || '|' ||
        coalesce(p_action, '') || '|' || coalesce(p_table, '') || '|' ||
        coalesce(p_record, '') || '|' || coalesce(p_old::text, '') || '|' ||
        coalesce(p_new::text, '') || '|' ||
        coalesce(extract(epoch FROM p_acted)::text, '') || '|' ||
        coalesce(p_created_by, ''), 'UTF8'), 'sha256'), 'hex');
$$ LANGUAGE sql IMMUTABLE;

-- বিদ্যমান row backfill (migration-এর মুহূর্তে trigger সাময়িক বন্ধ)
ALTER TABLE audit_log DISABLE TRIGGER audit_log_no_update;
DO $$
DECLARE
    r RECORD;
    prev TEXT := 'GENESIS';
    h TEXT;
BEGIN
    FOR r IN SELECT * FROM audit_log WHERE row_hash IS NULL ORDER BY seq LOOP
        h := audit_row_hash(prev, r.actor, r.action, r.table_name,
                            r.record_id, r.old_value, r.new_value,
                            r.acted_at, r.created_by);
        UPDATE audit_log SET prev_hash = prev, row_hash = h WHERE id = r.id;
        prev := h;
    END LOOP;
END $$;
ALTER TABLE audit_log ENABLE TRIGGER audit_log_no_update;

ALTER TABLE audit_log ALTER COLUMN prev_hash SET NOT NULL;
ALTER TABLE audit_log ALTER COLUMN row_hash SET NOT NULL;

CREATE OR REPLACE FUNCTION audit_log_chain_insert() RETURNS trigger AS $$
DECLARE
    prev TEXT;
BEGIN
    -- একসঙ্গে দুটো insert যেন একই prev না পায়
    PERFORM pg_advisory_xact_lock(727272);
    SELECT row_hash INTO prev FROM audit_log ORDER BY seq DESC LIMIT 1;
    NEW.prev_hash := coalesce(prev, 'GENESIS');
    NEW.row_hash := audit_row_hash(NEW.prev_hash, NEW.actor, NEW.action,
        NEW.table_name, NEW.record_id, NEW.old_value, NEW.new_value,
        NEW.acted_at, NEW.created_by);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_chain ON audit_log;
CREATE TRIGGER audit_log_chain
    BEFORE INSERT ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_chain_insert();

-- TRUNCATE-এ row trigger fire হয় না — statement trigger দিয়ে আটকানো
DROP TRIGGER IF EXISTS audit_log_no_truncate ON audit_log;
CREATE TRIGGER audit_log_no_truncate
    BEFORE TRUNCATE ON audit_log
    FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_log_mutation();

-- Chain যাচাই: (ok, মোট row, প্রথম ভাঙা seq)
CREATE OR REPLACE FUNCTION audit_chain_verify()
RETURNS TABLE (ok BOOLEAN, total BIGINT, first_broken_seq BIGINT) AS $$
DECLARE
    r RECORD;
    prev TEXT := 'GENESIS';
    expected TEXT;
    n BIGINT := 0;
BEGIN
    FOR r IN SELECT * FROM audit_log ORDER BY seq LOOP
        n := n + 1;
        expected := audit_row_hash(prev, r.actor, r.action, r.table_name,
            r.record_id, r.old_value, r.new_value, r.acted_at, r.created_by);
        IF r.prev_hash <> prev OR r.row_hash <> expected THEN
            RETURN QUERY SELECT false, n, r.seq;
            RETURN;
        END IF;
        prev := r.row_hash;
    END LOOP;
    RETURN QUERY SELECT true, n, NULL::BIGINT;
END;
$$ LANGUAGE plpgsql STABLE;

-- ============================================================================
-- M1: read-only API role-এর grant (role থাকলে; তৈরি deploy script-এ)
-- API শুধু mentors/engines/jobs পড়বে — আর কিছুই নয়।
-- ============================================================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT CONNECT ON DATABASE ' || quote_ident(current_database())
                || ' TO adiba_api';
        EXECUTE 'GRANT USAGE ON SCHEMA public TO adiba_api';
        EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM adiba_api';
        EXECUTE 'GRANT SELECT ON mentors, engines, jobs TO adiba_api';
    ELSE
        RAISE NOTICE 'role adiba_api নেই — deploy/setup_api_user.sh চালাতে হবে';
    END IF;
END $$;

COMMIT;
