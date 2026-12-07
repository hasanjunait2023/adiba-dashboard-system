-- 0044_mama_verdict_timestamp.sql — Mama verdict timestamp
-- (board mama-verdict-timestamp-20261205; planning
-- backend/MAMA-VERDICT-TIMESTAMP-PLANNING-2026-12-05.md)।
--
-- সমস্যা: receipts-এ শুধু submitted_at ছিল — verdict কখন এলো DB-তে
-- নেই বলে verdict latency/SLA মাপা যেত না (flow card honest None)।
-- এই migration verdict_at/verdict/verdict_by/verdict_evidence যোগ
-- করে; record পথ board_dispatch.py verdict (exact submission-এ বাঁধা)।
--
-- Backfill ইচ্ছাকৃতভাবে নেই: task status বদল বা mentor_gate_status
-- updated_at নির্দিষ্ট submission-এর verdict মুহূর্ত প্রমাণ করে না
-- (SLA timeout/escalation-ও status বদলাতে পারে)। Invented timestamp
-- নিষিদ্ধ — পুরনো receipt-এর verdict_at NULL-ই থাকবে (honest
-- unknown), latency শুধু verdict_at থাকা row দিয়েই হিসাব হবে।
--
-- RLS: receipts-এ FORCE RLS + tenant policy আগেই আছে (0013) —
-- নতুন column একই দেয়ালের ভেতরে, নতুন grant/policy নয়।
-- Idempotent। Down: 0044_mama_verdict_timestamp_down.sql।
BEGIN;

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS verdict_at TIMESTAMPTZ;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS verdict TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS verdict_by TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS verdict_evidence TEXT;

DO $$
BEGIN
    -- verdict_at আর verdict জোড়া: একটা থাকলে অন্যটাও থাকবে,
    -- verdict ফাঁকা string নয়।
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'receipts_verdict_pair_check'
                     AND conrelid = 'receipts'::regclass) THEN
        ALTER TABLE receipts ADD CONSTRAINT receipts_verdict_pair_check
            CHECK ((verdict_at IS NULL AND verdict IS NULL)
                   OR (verdict_at IS NOT NULL AND verdict IS NOT NULL
                       AND btrim(verdict) <> ''));
    END IF;
    -- Verdict submission-এর আগে হতে পারে না (negative latency নয়)।
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'receipts_verdict_after_submission_check'
                     AND conrelid = 'receipts'::regclass) THEN
        ALTER TABLE receipts
            ADD CONSTRAINT receipts_verdict_after_submission_check
            CHECK (verdict_at IS NULL OR verdict_at >= submitted_at);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_receipts_verdict_at
    ON receipts (tenant_id, recipient, verdict_at)
    WHERE verdict_at IS NOT NULL;

COMMENT ON COLUMN receipts.verdict_at IS
    'Verdict পাওয়ার মুহূর্ত (board_dispatch verdict); NULL = unknown, invented নয়';
COMMENT ON COLUMN receipts.verdict IS
    'Verdict হুবহু (যেমন PASS_WITH_CONDITIONS); verdict_at-এর সঙ্গে জোড়া';
COMMENT ON COLUMN receipts.verdict_by IS
    'কে verdict দিলেন (সাধারণত recipient, যেমন Mama)';
COMMENT ON COLUMN receipts.verdict_evidence IS
    'Verdict-এর evidence pointer (report/file), secret নয়';

COMMIT;
