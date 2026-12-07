-- Down 0096: receipt_time_corrections + guard trigger/function +
-- receipts_tenant_receipt_key_uq সরানো (board
-- pf-guard-staging-migrations-20261206-1849; শর্ত F1)।
-- ⚠ Correction audit ইতিহাস মুছে যাবে, আর receipts-এ বসানো
-- কার্যকর মান এই down ফেরত আনে না — staging rollback proof-এর
-- জন্য; live-এ চালানোর আগে backup + checker/lead সিদ্ধান্ত
-- বাধ্যতামূলক। আসল uq_receipts_tenant_receipt_key অপরিবর্তিত
-- থাকে। schema_migrations থেকে 0096 সারি তোলা হয় (0094 ধাঁচ)।
-- RLS DISABLE করে table রেখে দেওয়া নয় (G7) — পুরো table drop।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.receipt_time_corrections') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_receipt_corrections_guard
            ON receipt_time_corrections;
    END IF;
END $$;
DROP TABLE IF EXISTS receipt_time_corrections;
DROP FUNCTION IF EXISTS pf_guard_receipt_corrections_guard();
DROP INDEX IF EXISTS receipts_tenant_receipt_key_uq;

DELETE FROM schema_migrations WHERE version = '0096';

COMMIT;
