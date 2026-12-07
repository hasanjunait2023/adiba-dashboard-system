-- ============================================================================
-- 0002_hardening_down.sql — 0002-এর rollback (charter §৪.৫)
-- সতর্কতা: audit hash column মুছলে chain প্রমাণ হারাবে; DEMO approval column
-- মুছলে gate খুলে যাবে। শুধু জরুরি rollback-এ, Alex-কে জানিয়ে।
-- schema_migrations table রাখা হয় (ইতিহাস); 0002-এর record runner মুছবে না —
-- rollback-এর পর হাতে: DELETE FROM schema_migrations WHERE version='0002';
-- adiba_api role/OS user মোছা এই ফাইলে নয় (API তার ওপর চলে) — দরকার হলে
-- আগে API পুরনো unit-এ ফিরিয়ে তারপর deploy script-এর উল্টো ধাপ।
-- ============================================================================

BEGIN;

-- M1 grant ফেরত (role থাকলে)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'REVOKE SELECT ON mentors, engines, jobs FROM adiba_api';
    END IF;
END $$;

-- M2 hash chain সরানো
DROP TRIGGER IF EXISTS audit_log_no_truncate ON audit_log;
DROP TRIGGER IF EXISTS audit_log_chain ON audit_log;
DROP FUNCTION IF EXISTS audit_chain_verify();
DROP FUNCTION IF EXISTS audit_log_chain_insert();
DROP FUNCTION IF EXISTS audit_row_hash(TEXT, TEXT, TEXT, TEXT, TEXT,
                                       JSONB, JSONB, TIMESTAMPTZ, TEXT);
DROP INDEX IF EXISTS audit_log_prev_hash_unique;
DROP INDEX IF EXISTS audit_log_row_hash_unique;
DROP INDEX IF EXISTS audit_log_seq_unique;
ALTER TABLE audit_log DROP COLUMN IF EXISTS row_hash;
ALTER TABLE audit_log DROP COLUMN IF EXISTS prev_hash;
ALTER TABLE audit_log DROP COLUMN IF EXISTS seq;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ
    NOT NULL DEFAULT now();

-- M6 DEMO gate সরানো + পুরনো mode check ফেরত
DROP TRIGGER IF EXISTS engines_demo_gate ON engines;
DROP TRIGGER IF EXISTS signals_demo_gate ON signals;
DROP FUNCTION IF EXISTS validate_demo_approval();
ALTER TABLE engines DROP CONSTRAINT IF EXISTS engines_demo_approval_check;
ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_demo_approval_check;
ALTER TABLE engines DROP COLUMN IF EXISTS demo_approval_id;
ALTER TABLE signals DROP COLUMN IF EXISTS demo_approval_id;
ALTER TABLE engines DROP CONSTRAINT IF EXISTS engines_execution_mode_check;
ALTER TABLE engines ADD CONSTRAINT engines_execution_mode_check
    CHECK (execution_mode IN ('RESEARCH', 'BACKTEST', 'OFFLINE_SHADOW',
                              'DEMO', 'LIVE_DISABLED'));
ALTER TABLE signals DROP CONSTRAINT IF EXISTS signals_execution_mode_check;
ALTER TABLE signals ADD CONSTRAINT signals_execution_mode_check
    CHECK (execution_mode IN ('SHADOW', 'OFFLINE_SHADOW', 'RESEARCH',
                              'BACKTEST', 'DEMO'));

-- M3 পুরনো check ফেরত
DROP INDEX IF EXISTS risk_configs_one_approved_per_engine;
DROP INDEX IF EXISTS risk_configs_one_global_approved;
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_decided_check;
ALTER TABLE risk_configs DROP CONSTRAINT IF EXISTS risk_configs_approved_check;
ALTER TABLE risk_configs DROP CONSTRAINT IF EXISTS risk_configs_risk_pct_check;
ALTER TABLE risk_configs ADD CONSTRAINT risk_configs_risk_pct_check
    CHECK (risk_pct > 0 AND risk_pct < 1);

COMMIT;
