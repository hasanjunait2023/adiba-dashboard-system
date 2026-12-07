-- 0052_receipts_unique_per_task.sql — receipts unique bug fix
-- (2026-12-06; board receipts-unique-bug-fix-20261206, Jamal routing,
-- Backend Team, device new_vps)।
--
-- Bug: Mama submission c0b1c8d0-4965-4921-b738-b3062abfe6c8 একই
-- submission দুই task-এ গেছে (mama-batch03-20261205 +
-- gap-classifier-dst-session-fix-20261205) — দ্বিতীয় task-এর
-- receipt row তৈরি হয়নি, অথচ chain_events-এ submit record ছিল
-- (receipt count 0, chain বলছে পাঠানো — পরস্পরবিরোধী সত্য)।
--
-- Root cause: 0012-র unique index
--   uq_receipts_tenant_recipient_submission
--     ON receipts (tenant_id, recipient, submission_id)
-- task_id ছাড়া — এক submission = সর্বোচ্চ এক receipt ধরে নিয়েছিল।
-- বাস্তবে এক submission-এ একাধিক pack/task যেতে পারে (batch-এর
-- সঙ্গে আলাদা pack), প্রতিটার নিজের receipt + verdict record লাগে।
--
-- Fix (surgical):
--  * পুরনো index বদলে
--      uq_receipts_tenant_task_recipient_submission
--        ON receipts (tenant_id, task_id, recipient, submission_id)
--    — এক submission-এ একাধিক task receipt হয়, কিন্তু একই
--    task+recipient+submission duplicate DB-তেই আটকায়।
--  * task_id NOT NULL: task ছাড়া receipt এই system-এ অর্থহীন
--    (receipt count/verdict সব task-ভিত্তিক), আর NULL থাকলে
--    unique index-এ duplicate ফাঁক থাকত (NULL != NULL)।
--    সব insert পথ (board CLI, automation quick-dispatch, seed)
--    task_id বসায়; live-এ NULL row 0 যাচাই করে তবেই বসে —
--    NULL পেলে migration স্পষ্ট error দিয়ে থামে, data ছোঁয় না।
--  * RLS/policy/grant বদল নয় — FORCE RLS + tenant policy অটুট।
-- Idempotent: আবার চালালে একই অবস্থা (index IF NOT EXISTS,
-- SET NOT NULL পুনরায় নিরাপদ)।
-- Down: 0052_receipts_unique_per_task_down.sql — এক submission-এ
-- একাধিক task receipt তৈরি হয়ে গেলে down-এর পুরনো index তৈরি
-- ব্যর্থ হবে (ইচ্ছাকৃত: data মুছে down নয়)।
BEGIN;

-- 1. NULL task_id থাকলে থামো (invented task বসিয়ে নয়)
DO $$
DECLARE
    v_nulls BIGINT;
BEGIN
    SELECT count(*) INTO v_nulls FROM receipts WHERE task_id IS NULL;
    IF v_nulls > 0 THEN
        RAISE EXCEPTION
            'receipts.task_id NULL row % — আগে হাতে যাচাই করে task বসান, তারপর 0052 আবার চালান',
            v_nulls;
    END IF;
END $$;

ALTER TABLE receipts ALTER COLUMN task_id SET NOT NULL;

-- 2. Unique নিয়ম task-সহ
DROP INDEX IF EXISTS uq_receipts_tenant_recipient_submission;
CREATE UNIQUE INDEX IF NOT EXISTS
    uq_receipts_tenant_task_recipient_submission
    ON receipts (tenant_id, task_id, recipient, submission_id);

COMMENT ON INDEX uq_receipts_tenant_task_recipient_submission IS
    'এক submission-এ একাধিক task/pack receipt হয়; একই '
    'task+recipient+submission duplicate আটকায় (0052, '
    'receipts-unique-bug-fix-20261206)';

COMMIT;
