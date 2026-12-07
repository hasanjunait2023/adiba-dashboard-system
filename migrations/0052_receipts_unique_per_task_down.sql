-- 0052 down — পুরনো unique নিয়মে ফেরত।
-- সতর্কতা: এক submission-এ একাধিক task receipt তৈরি হয়ে থাকলে
-- পুরনো index (tenant_id, recipient, submission_id) তৈরি ব্যর্থ
-- হবে এবং পুরো down rollback হবে — data মুছে down করা হয় না।
-- তখন আগে সিদ্ধান্ত নিন কোন receipt থাকবে, তারপর down চালান।
BEGIN;

DROP INDEX IF EXISTS uq_receipts_tenant_task_recipient_submission;
CREATE UNIQUE INDEX IF NOT EXISTS uq_receipts_tenant_recipient_submission
    ON receipts (tenant_id, recipient, submission_id);

ALTER TABLE receipts ALTER COLUMN task_id DROP NOT NULL;

COMMIT;
