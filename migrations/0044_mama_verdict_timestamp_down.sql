-- 0044 down — verdict column/index/constraint সরানো।
-- সতর্কতা: verdict data হারাবে; শুধু rollback সিদ্ধান্তে চালানো।
BEGIN;
DROP INDEX IF EXISTS idx_receipts_verdict_at;
ALTER TABLE receipts
    DROP CONSTRAINT IF EXISTS receipts_verdict_after_submission_check;
ALTER TABLE receipts
    DROP CONSTRAINT IF EXISTS receipts_verdict_pair_check;
ALTER TABLE receipts DROP COLUMN IF EXISTS verdict_evidence;
ALTER TABLE receipts DROP COLUMN IF EXISTS verdict_by;
ALTER TABLE receipts DROP COLUMN IF EXISTS verdict;
ALTER TABLE receipts DROP COLUMN IF EXISTS verdict_at;
COMMIT;
