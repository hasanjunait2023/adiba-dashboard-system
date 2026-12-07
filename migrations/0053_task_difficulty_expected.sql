-- 0053_task_difficulty_expected.sql — dispatch-এ difficulty +
-- expected time (2026-12-06; board
-- dispatch-difficulty-expected-time-20261206; planning
-- teams/planning/SCORING-BATCH2-DISPATCH-DIFFICULTY-PLAN-2026-12-06.md)।
--
-- সমস্যা: rubric v1 §১.৪ difficulty dispatch-এর আগেই, §৩.৩ Speed
-- প্রত্যাশিত সময়ের তুলনায় — কিন্তু board-এ দুটোরই field ছিল না
-- (--estimate-hours শুধু CLI সতর্কতা, DB-তে সংরক্ষিত হতো না)।
-- Scoring batch 1/2-তে Monitoring-কে difficulty বসাতে হয়েছে,
-- Speed anchor রক্ষণশীল রাখতে হয়েছে।
--
-- এই migration: tasks.difficulty (light/medium/heavy) +
-- tasks.expected_minutes (positive) — দুটোই NULLABLE।
-- সচেতন সিদ্ধান্ত: NOT NULL/trigger refuse নয় — auto/system task
-- (stale-escalation, verdict-record ইত্যাদি trigger/API তৈরি) ও
-- অন্য tenant-এর পথ ভাঙবে, পুরনো row-তে বানানো backfill মিথ্যা
-- data হবে। বাধ্যতামূলক enforcement dispatch CLI-তে
-- (board_dispatch.py create: না দিলে REFUSE); পুরনো row NULL =
-- সৎ "জানা নেই"। board_task_overview-তে দুটো column append
-- (আগের ক্রম অপরিবর্তিত)। RLS/grant বদল নয়। Idempotent।
-- Down: 0053_task_difficulty_expected_down.sql।
BEGIN;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS difficulty TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS expected_minutes INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'tasks_difficulty_check'
                     AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_difficulty_check
            CHECK (difficulty IS NULL
                   OR difficulty IN ('light', 'medium', 'heavy'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'tasks_expected_minutes_check'
                     AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_expected_minutes_check
            CHECK (expected_minutes IS NULL
                   OR expected_minutes BETWEEN 1 AND 10080);
    END IF;
END $$;

CREATE OR REPLACE VIEW board_task_overview AS
 SELECT s.name AS space,
    l.name AS list,
    t.task_key,
    t.title,
    t.status,
    t.assignee_team,
    t.assignee_agent,
    t.device,
    t.gate,
    t.priority,
    t.progress_pct,
    t.evidence_link,
    t.source_ref,
    t.created_at,
    t.updated_at,
    ( SELECT count(*) AS count
           FROM blockers b
          WHERE b.tenant_id = t.tenant_id AND b.task_id = t.id
            AND b.status = 'OPEN'::text) AS open_blockers,
    ( SELECT count(*) AS count
           FROM receipts r
          WHERE r.tenant_id = t.tenant_id AND r.task_id = t.id) AS receipts,
    t.tenant_id,
    t.is_recurring,
    t.recurrence,
    t.next_run_at,
    t.progress_changed_at,
    t.waiting_on,
    t.escalation_at,
    t.is_ready,
    t.difficulty,
    t.expected_minutes
   FROM tasks t
     JOIN lists l ON l.tenant_id = t.tenant_id AND l.id = t.list_id
     JOIN spaces s ON s.tenant_id = t.tenant_id AND s.id = l.space_id;

COMMENT ON COLUMN tasks.difficulty IS
    'dispatch-এর সময় বসানো কঠিনতা light/medium/heavy (0053, rubric v1 §১.৪); NULL = পুরনো/auto কাজ, জানা নেই; board_dispatch create-এ বাধ্যতামূলক';
COMMENT ON COLUMN tasks.expected_minutes IS
    'dispatch-এর সময় প্রত্যাশিত সময় মিনিটে (0053, rubric v1 §৩.৩ Speed ভিত্তি); NULL = পুরনো/auto কাজ; board_dispatch create-এ বাধ্যতামূলক';

COMMIT;
