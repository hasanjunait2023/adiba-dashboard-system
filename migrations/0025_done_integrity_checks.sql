-- 0025_done_integrity_checks.sql — সম্পন্ন task-এর CHECK ফাঁক বন্ধ
-- (DB audit 2026-12-05 18:23 ঘাটতি ২; Alex 18:34 অনুমোদন।
--  Audit-এ প্রস্তাবিত নম্বর 0024 ছিল, কিন্তু 0024 goal_page-এ ব্যবহৃত —
--  তাই এই migration 0025।)
-- * সম্পন্ন => completed_at NOT NULL (আগে শুধু UPDATE trigger বসাত;
--   seed থেকে সরাসরি সম্পন্ন INSERT হলে NULL থেকে যেত — vault-sync)
-- * সম্পন্ন => evidence_link ফাঁকা/whitespace-only নয় (আগে শুধু
--   IS NOT NULL ছিল, '' পাস করত)
-- Backfill: vault-sync seed-এই সম্পন্ন অবস্থায় INSERT হয়েছিল, তাই
-- created_at-ই তার completion মুহূর্তের সবচেয়ে কাছের সৎ মান —
-- আসল সময় অজানা বলে এটা approximation, comment-এ স্পষ্ট রাখা হলো।
-- যাচাই (2026-12-05): সম্পন্ন+completed_at NULL = ১ (vault-sync),
-- সম্পন্ন+evidence ফাঁকা = ০। Idempotent: DO block-এ constraint check।

BEGIN;

UPDATE tasks
   SET completed_at = created_at
 WHERE status = 'সম্পন্ন'
   AND completed_at IS NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'tasks_done_completed_at_check'
                      AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_done_completed_at_check
            CHECK (status <> 'সম্পন্ন' OR completed_at IS NOT NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'tasks_done_evidence_nonempty_check'
                      AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_done_evidence_nonempty_check
            CHECK (status <> 'সম্পন্ন'
                   OR btrim(coalesce(evidence_link, '')) <> '');
    END IF;
END $$;

COMMIT;
