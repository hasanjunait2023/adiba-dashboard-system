-- ============================================================================
-- seed_0001.sql — Schema v1-এর seed record (M5: আগে হাতে বসানো ছিল, এখন
-- versioned ফাইলে; নতুন খালি DB-তে migration-এর পর এটা চালালেই seed আসবে)
-- Idempotent: আবার চালালে duplicate হবে না।
-- ============================================================================

BEGIN;

-- P12 approval (Alex, 2026-12-05 ~05:08 +06 voice call)
INSERT INTO approvals (approval_id, scope, item, status, decided_by,
                       decided_at, created_by)
VALUES ('P12', 'C',
        'PostgreSQL System DB + Backend API implementation (new VPS, localhost-only)',
        'APPROVED', 'Alex', '2026-12-05 05:08+06', 'adiba')
ON CONFLICT (approval_id) DO NOTHING;

-- Global risk config: ২% per-trade (Owner-নিয়ম), বাকি limit NULL=UNAPPROVED
INSERT INTO risk_configs (engine_id, risk_pct, status, approved_by,
                          approved_at, created_by)
SELECT NULL, 0.02, 'APPROVED', 'Alex', '2026-12-05 05:08+06', 'adiba'
WHERE NOT EXISTS (
    SELECT 1 FROM risk_configs
    WHERE engine_id IS NULL AND status = 'APPROVED'
);

-- Schema প্রয়োগের audit record
INSERT INTO audit_log (actor, action, table_name, record_id, created_by)
SELECT 'adiba', 'SCHEMA_V1_APPLIED', '*', '0001', 'adiba'
WHERE NOT EXISTS (
    SELECT 1 FROM audit_log WHERE action = 'SCHEMA_V1_APPLIED'
);

COMMIT;
