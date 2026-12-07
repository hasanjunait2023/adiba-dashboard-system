-- ============================================================================
-- 0001_schema_v1.sql — PostgreSQL System DB, Schema v1 (14 tables)
-- Adiba Trading Company | Alex + Adiba
--
-- ভিত্তি: backend/POSTGRESQL-SYSTEM-DB-PLAN.md §৩ (schema) ও §৩.৪ (নিষেধ তালিকা)
-- অনুমোদন: Alex P12 go-ahead, 2026-12-05 ~05:08 +06 (voice call):
--          "ঠিক আছে ব্যাকএন্ড এর কাজ তুমি ধরো হ্যাঁ"
-- হোস্ট: নতুন VPS, PostgreSQL localhost-only (public port নয়)।
--
-- নিয়ম:
--   * Idempotent-ish — CREATE TABLE IF NOT EXISTS; আবার চালানো যায়।
--     (সতর্কতা: বিদ্যমান table-এর column বদল এই ফাইলে হয় না — সেটা পরের
--      migration-এর কাজ।)
--   * প্রতিটা table-এ id UUID PK, created_at/updated_at TIMESTAMPTZ,
--     created_by TEXT।
--   * §৩.৪: কোনো secret-ধরনের column এই schema-তে নেই, থাকবেও না।
--     Candle OHLC-ও নেই — সেটা DuckDB + Parquet স্তরে থাকে (§২.৫)।
--   * engines.execution_mode-এ LIVE মান নেই — ইচ্ছাকৃত (§৩.১-B)।
--     Demo Gate / Level 4 LOCKED অবস্থা অপরিবর্তিত।
--   * audit_log append-only — UPDATE/DELETE trigger দিয়ে reject হয়।
--   * এই DB trading path-এ নেই; API দিয়ে order যাবে না (§৪.৫)।
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- updated_at auto-update function (সাধারণ table গুলোর জন্য; audit_log বাদে)
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- 1. mentors
-- ============================================================================
CREATE TABLE IF NOT EXISTS mentors (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    mentor_id   TEXT NOT NULL UNIQUE,               -- যেমন MENTOR-XXX
    name        TEXT,
    channel_url TEXT,
    status      TEXT NOT NULL DEFAULT 'ACTIVE'
                CHECK (status IN ('ACTIVE', 'PAUSED', 'RETIRED')),
    notes       TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT
);

-- ============================================================================
-- 2. trading_rules
-- ============================================================================
CREATE TABLE IF NOT EXISTS trading_rules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_id         TEXT NOT NULL UNIQUE,           -- যেমন RULE-R01
    mentor_id       UUID REFERENCES mentors (id),
    status          TEXT NOT NULL DEFAULT 'EXTRACTED'
                    CHECK (status IN ('EXTRACTED', 'NEEDS_CLARIFICATION',
                                      'CONFLICTING', 'SPECIFIED',
                                      'READY_FOR_TEST', 'BACKTESTED',
                                      'VALIDATED', 'REJECTED')),
    rule_type       TEXT
                    CHECK (rule_type IN ('MENTOR_RULE', 'INFERRED_RULE',
                                         'OUR_PARAMETER')),
    definition      JSONB,
    source_refs     JSONB NOT NULL DEFAULT '[]'::jsonb,
    current_version INTEGER NOT NULL DEFAULT 1,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by      TEXT
);

-- ============================================================================
-- 3. strategies
-- ============================================================================
CREATE TABLE IF NOT EXISTS strategies (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    strategy_id     TEXT NOT NULL UNIQUE,           -- যেমন STRAT-SYNTH-001
    mentor_id       UUID REFERENCES mentors (id),
    name            TEXT,
    status          TEXT NOT NULL DEFAULT 'DRAFT'
                    CHECK (status IN ('DRAFT', 'SPECIFICATION_READY', 'TESTED',
                                      'BACKTESTED', 'VALIDATED', 'RETIRED')),
    current_version TEXT,                           -- semver, যেমন 0.1.0-draft
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by      TEXT
);

-- ============================================================================
-- 4. engines
--    risk_config_id-র FK risk_configs তৈরি হওয়ার পর যোগ হয় (নিচে DO block) —
--    engines ↔ risk_configs পারস্পরিক reference বলে।
-- ============================================================================
CREATE TABLE IF NOT EXISTS engines (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    engine_id          TEXT NOT NULL UNIQUE,        -- যেমন ENGINE-XXX
    mentor_id          UUID REFERENCES mentors (id),
    strategy_id        UUID REFERENCES strategies (id),
    strategy_version   TEXT,
    rule_ids           JSONB NOT NULL DEFAULT '[]'::jsonb,
    execution_mode     TEXT NOT NULL DEFAULT 'RESEARCH'
                       CHECK (execution_mode IN ('RESEARCH', 'BACKTEST',
                                                  'OFFLINE_SHADOW', 'DEMO',
                                                  'LIVE_DISABLED')),
    development_status TEXT,
    lifecycle_state    TEXT NOT NULL DEFAULT 'DRAFT'
                       CHECK (lifecycle_state IN ('DRAFT', 'RESEARCH_COMPLETE',
                                                   'SPECIFICATION_READY',
                                                   'IMPLEMENTED', 'TESTED',
                                                   'BACKTESTED', 'VALIDATED',
                                                   'AWAITING_DEMO_APPROVAL')),
    risk_config_id     UUID,                        -- FK নিচে যোগ হয়
    market_data_ref    JSONB,                       -- symbols/timeframes চাহিদা, ডেটা নয়
    manifest_ref       TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by         TEXT
);

-- ============================================================================
-- 5. risk_configs
--    risk_pct default 0.02 = ২% per-trade (Owner-অনুমোদিত)।
--    বাকি limit NULL = UNAPPROVED — Owner নির্ধারণ না করা পর্যন্ত মান বসানো নয়।
-- ============================================================================
CREATE TABLE IF NOT EXISTS risk_configs (
    id                         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    engine_id                  UUID REFERENCES engines (id),  -- NULL = global default
    risk_pct                   NUMERIC NOT NULL DEFAULT 0.02
                               CHECK (risk_pct > 0 AND risk_pct < 1),
    max_portfolio_exposure_pct NUMERIC,             -- NULL = UNAPPROVED
    max_drawdown_pct           NUMERIC,             -- NULL = UNAPPROVED
    kill_switch_threshold      NUMERIC,             -- NULL = UNAPPROVED
    approved_by                TEXT,
    approved_at                TIMESTAMPTZ,
    status                     TEXT NOT NULL DEFAULT 'UNAPPROVED'
                               CHECK (status IN ('APPROVED', 'DRAFT',
                                                 'UNAPPROVED')),
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by                 TEXT
);

-- engines.risk_config_id → risk_configs(id) FK (একবারই যোগ হয়)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'engines_risk_config_id_fk'
    ) THEN
        ALTER TABLE engines
            ADD CONSTRAINT engines_risk_config_id_fk
            FOREIGN KEY (risk_config_id) REFERENCES risk_configs (id);
    END IF;
END $$;

-- ============================================================================
-- 6. backtest_runs
--    pre_registration_id: v1-এ pre_registrations table নেই বলে FK ছাড়া UUID —
--    table এলে পরের migration-এ FK যোগ হবে।
-- ============================================================================
CREATE TABLE IF NOT EXISTS backtest_runs (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id                TEXT NOT NULL UNIQUE,
    engine_id             UUID REFERENCES engines (id),
    strategy_version      TEXT,
    dataset_version       TEXT,                      -- candle স্তরের reference, কপি নয়
    dataset_manifest_ref  TEXT,
    pre_registration_id   UUID,
    status                TEXT NOT NULL DEFAULT 'RUNNING'
                          CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
    started_at            TIMESTAMPTZ,
    finished_at           TIMESTAMPTZ,
    metrics               JSONB,
    report_ref            TEXT,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by            TEXT
);

-- ============================================================================
-- 7. signals
--    execution_mode: প্ল্যানে SHADOW লেখা; v1-এ LIVE ছাড়া বাকি mode-ও রাখা
--    হয়েছে যাতে backtest/demo signal একই table-এ record হয় (Mama review-তে
--    যাচাইয়ের জন্য তোলা — MAMA-REVIEW-PACK-BACKEND-2026-12-05.md)।
-- ============================================================================
CREATE TABLE IF NOT EXISTS signals (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    signal_id           TEXT NOT NULL UNIQUE,       -- যেমন SIG-001
    engine_id           UUID REFERENCES engines (id),
    strategy_version    TEXT,
    instrument          TEXT,
    direction           TEXT CHECK (direction IN ('BUY', 'SELL')),
    signal_timestamp    TIMESTAMPTZ,
    entry_type          TEXT CHECK (entry_type IN ('MARKET', 'LIMIT')),
    reference_price     NUMERIC,
    stop_loss           NUMERIC,
    take_profit         NUMERIC,
    expires_at          TIMESTAMPTZ,
    supporting_rule_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    execution_mode      TEXT NOT NULL DEFAULT 'SHADOW'
                        CHECK (execution_mode IN ('SHADOW', 'OFFLINE_SHADOW',
                                                  'RESEARCH', 'BACKTEST',
                                                  'DEMO')),
    validation_status   TEXT
                        CHECK (validation_status IN ('ACCEPTED', 'REJECTED')),
    rejection_reason    TEXT,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by          TEXT
);

-- ============================================================================
-- 8. order_records
--    শুধু record — এই table/API দিয়ে order submit হয় না (§৪.৫)।
-- ============================================================================
CREATE TABLE IF NOT EXISTS order_records (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_order_id TEXT NOT NULL UNIQUE,
    signal_id       UUID REFERENCES signals (id),
    engine_id       UUID REFERENCES engines (id),
    instrument      TEXT,
    direction       TEXT CHECK (direction IN ('BUY', 'SELL')),
    order_type      TEXT
                    CHECK (order_type IN ('MARKET', 'LIMIT', 'STOP',
                                          'STOP_LIMIT')),
    quantity_lots   NUMERIC,
    status          TEXT NOT NULL DEFAULT 'SIGNAL_RECEIVED'
                    CHECK (status IN ('SIGNAL_RECEIVED', 'RISK_CHECKED',
                                      'ORDER_PREPARED', 'SUBMITTED',
                                      'ACKNOWLEDGED', 'PARTIALLY_FILLED',
                                      'FILLED', 'POSITION_MANAGED', 'CLOSED',
                                      'REJECTED', 'CANCELED', 'EXPIRED',
                                      'FAILED', 'UNKNOWN')),
    status_history  JSONB NOT NULL DEFAULT '[]'::jsonb,
    fill_price      NUMERIC,
    filled_qty      NUMERIC,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by      TEXT
);

-- ============================================================================
-- 9. position_records
-- ============================================================================
CREATE TABLE IF NOT EXISTS position_records (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    position_id     TEXT NOT NULL UNIQUE,
    engine_id       UUID REFERENCES engines (id),
    order_record_id UUID REFERENCES order_records (id),
    instrument      TEXT,
    direction       TEXT CHECK (direction IN ('BUY', 'SELL')),
    quantity_lots   NUMERIC,
    open_price      NUMERIC,
    stop_loss       NUMERIC,
    take_profit     NUMERIC,
    status          TEXT NOT NULL DEFAULT 'OPEN'
                    CHECK (status IN ('OPEN', 'PARTIALLY_CLOSED', 'CLOSED')),
    close_reason    TEXT,
    realized_pnl    NUMERIC,
    unrealized_pnl  NUMERIC,
    opened_at       TIMESTAMPTZ,
    closed_at       TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by      TEXT
);

-- ============================================================================
-- 10. journal_trades
--     backend/backtesting/backtesting/journal.py TradeRecord-এর ১:১ map।
--     engine_id nullable (backtest journal engine ছাড়াও আসতে পারে)।
--     strategy_id TEXT — TradeRecord-এর মান হুবহু রাখা; strategies table-এর
--     সঙ্গে join strategy_id (unique TEXT) দিয়েই হবে।
-- ============================================================================
CREATE TABLE IF NOT EXISTS journal_trades (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trade_id               UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    engine_id              UUID REFERENCES engines (id),   -- nullable
    strategy_id            TEXT,
    strategy_version       TEXT,
    instrument             TEXT,
    direction              TEXT CHECK (direction IN ('LONG', 'SHORT')),
    signal_time            TIMESTAMPTZ,
    entry_time             TIMESTAMPTZ,
    exit_time              TIMESTAMPTZ,
    entry_price            NUMERIC,
    exit_price             NUMERIC,
    quantity_lots          NUMERIC,
    stop_loss              NUMERIC,
    take_profit            NUMERIC,
    spread_cost            NUMERIC,
    commission_cost        NUMERIC,
    slippage_cost          NUMERIC,
    gross_pnl              NUMERIC,
    net_pnl                NUMERIC,
    risk_amount            NUMERIC,
    r_multiple             NUMERIC,
    entry_reason           TEXT,
    exit_reason            TEXT,
    dataset_version        TEXT,
    execution_assumptions  JSONB,
    schema_version         TEXT NOT NULL DEFAULT '1.0',
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by             TEXT
);

-- ============================================================================
-- 11. jobs
-- ============================================================================
CREATE TABLE IF NOT EXISTS jobs (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id             TEXT NOT NULL UNIQUE,
    job_name           TEXT,
    pid                INTEGER,
    started_at         TIMESTAMPTZ,
    expected_finish_at TIMESTAMPTZ,
    status             TEXT NOT NULL DEFAULT 'RUNNING'
                       CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED',
                                         'CANCELED', 'STUCK_SUSPECTED')),
    timeout_reason     TEXT,
    owner_agent        TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by         TEXT
);

-- ============================================================================
-- 12. approvals
-- ============================================================================
CREATE TABLE IF NOT EXISTS approvals (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    approval_id TEXT NOT NULL UNIQUE,
    scope       TEXT CHECK (scope IN ('A', 'B', 'C', 'D')),  -- Tier A/B/C/D
    item        TEXT,
    status      TEXT NOT NULL DEFAULT 'PENDING'
                CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED')),
    decided_by  TEXT,
    decided_at  TIMESTAMPTZ,
    expiry      TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT
);

-- ============================================================================
-- 13. decisions
--     DECISIONS.md-ই সিদ্ধান্তের একমাত্র রেকর্ড; এই table তার mirror, উৎস নয়।
--     supersedes TEXT (decision_id-র মান) — mirror import-এর ক্রম যেন FK-তে
--     না আটকায়, তাই FK দেওয়া হয়নি।
-- ============================================================================
CREATE TABLE IF NOT EXISTS decisions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    decision_id TEXT NOT NULL UNIQUE,               -- যেমন D1
    title       TEXT,
    decision    TEXT,
    decided_by  TEXT,
    decided_at  TIMESTAMPTZ,
    scope       TEXT,
    supersedes  TEXT,                               -- nullable
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT
);

-- ============================================================================
-- 14. audit_log — append-only
--     UPDATE/DELETE trigger দিয়ে reject। updated_at trigger এখানে নেই।
-- ============================================================================
CREATE TABLE IF NOT EXISTS audit_log (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor      TEXT,
    action     TEXT,
    table_name TEXT,
    record_id  TEXT,
    old_value  JSONB,
    new_value  JSONB,
    acted_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by TEXT
);

CREATE OR REPLACE FUNCTION reject_audit_log_mutation() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
CREATE TRIGGER audit_log_no_update
    BEFORE UPDATE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION reject_audit_log_mutation();

DROP TRIGGER IF EXISTS audit_log_no_delete ON audit_log;
CREATE TRIGGER audit_log_no_delete
    BEFORE DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION reject_audit_log_mutation();

-- ============================================================================
-- updated_at trigger — audit_log ছাড়া বাকি ১৩টি table
-- ============================================================================
DROP TRIGGER IF EXISTS mentors_set_updated_at ON mentors;
CREATE TRIGGER mentors_set_updated_at BEFORE UPDATE ON mentors
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trading_rules_set_updated_at ON trading_rules;
CREATE TRIGGER trading_rules_set_updated_at BEFORE UPDATE ON trading_rules
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS strategies_set_updated_at ON strategies;
CREATE TRIGGER strategies_set_updated_at BEFORE UPDATE ON strategies
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS engines_set_updated_at ON engines;
CREATE TRIGGER engines_set_updated_at BEFORE UPDATE ON engines
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS risk_configs_set_updated_at ON risk_configs;
CREATE TRIGGER risk_configs_set_updated_at BEFORE UPDATE ON risk_configs
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS backtest_runs_set_updated_at ON backtest_runs;
CREATE TRIGGER backtest_runs_set_updated_at BEFORE UPDATE ON backtest_runs
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS signals_set_updated_at ON signals;
CREATE TRIGGER signals_set_updated_at BEFORE UPDATE ON signals
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS order_records_set_updated_at ON order_records;
CREATE TRIGGER order_records_set_updated_at BEFORE UPDATE ON order_records
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS position_records_set_updated_at ON position_records;
CREATE TRIGGER position_records_set_updated_at BEFORE UPDATE ON position_records
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS journal_trades_set_updated_at ON journal_trades;
CREATE TRIGGER journal_trades_set_updated_at BEFORE UPDATE ON journal_trades
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS jobs_set_updated_at ON jobs;
CREATE TRIGGER jobs_set_updated_at BEFORE UPDATE ON jobs
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS approvals_set_updated_at ON approvals;
CREATE TRIGGER approvals_set_updated_at BEFORE UPDATE ON approvals
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS decisions_set_updated_at ON decisions;
CREATE TRIGGER decisions_set_updated_at BEFORE UPDATE ON decisions
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ============================================================================
-- Index — FK ও সাধারণ filter column
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_trading_rules_mentor_id
    ON trading_rules (mentor_id);
CREATE INDEX IF NOT EXISTS idx_trading_rules_status
    ON trading_rules (status);
CREATE INDEX IF NOT EXISTS idx_strategies_mentor_id
    ON strategies (mentor_id);
CREATE INDEX IF NOT EXISTS idx_engines_mentor_id
    ON engines (mentor_id);
CREATE INDEX IF NOT EXISTS idx_engines_strategy_id
    ON engines (strategy_id);
CREATE INDEX IF NOT EXISTS idx_engines_execution_mode
    ON engines (execution_mode);
CREATE INDEX IF NOT EXISTS idx_risk_configs_engine_id
    ON risk_configs (engine_id);
CREATE INDEX IF NOT EXISTS idx_backtest_runs_engine_id
    ON backtest_runs (engine_id);
CREATE INDEX IF NOT EXISTS idx_backtest_runs_status
    ON backtest_runs (status);
CREATE INDEX IF NOT EXISTS idx_signals_engine_id
    ON signals (engine_id);
CREATE INDEX IF NOT EXISTS idx_signals_signal_timestamp
    ON signals (signal_timestamp);
CREATE INDEX IF NOT EXISTS idx_order_records_signal_id
    ON order_records (signal_id);
CREATE INDEX IF NOT EXISTS idx_order_records_engine_id
    ON order_records (engine_id);
CREATE INDEX IF NOT EXISTS idx_order_records_status
    ON order_records (status);
CREATE INDEX IF NOT EXISTS idx_position_records_engine_id
    ON position_records (engine_id);
CREATE INDEX IF NOT EXISTS idx_position_records_order_record_id
    ON position_records (order_record_id);
CREATE INDEX IF NOT EXISTS idx_position_records_status
    ON position_records (status);
CREATE INDEX IF NOT EXISTS idx_journal_trades_engine_id
    ON journal_trades (engine_id);
CREATE INDEX IF NOT EXISTS idx_journal_trades_strategy_id
    ON journal_trades (strategy_id);
CREATE INDEX IF NOT EXISTS idx_journal_trades_entry_time
    ON journal_trades (entry_time);
CREATE INDEX IF NOT EXISTS idx_jobs_status
    ON jobs (status);
CREATE INDEX IF NOT EXISTS idx_approvals_status
    ON approvals (status);
CREATE INDEX IF NOT EXISTS idx_audit_log_table_record
    ON audit_log (table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_acted_at
    ON audit_log (acted_at);

COMMIT;
