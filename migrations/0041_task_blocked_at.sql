-- 0041_task_blocked_at.sql — blocked_at column (Alex 2026-12-05 23:40 +06;
-- board blocked-at-column-20261205; blocked-clock report-এর recommendation)।
-- উদ্দেশ্য: amber "Blocked HH:MM:SS" clock হুবহু blocked হওয়ার মুহূর্ত
-- থেকে গুনবে; note/progress update-এ restart হবে না (আগে updated_at
-- ভিত্তি ছিল)।
--
-- Design: DB trigger-ই একমাত্র লেখক — সব status-বদলের পথ cover হয়
-- (board_dispatch.py status/create upsert, API, stale guard, trigger
-- engine, সরাসরি SQL)। App-স্তরে বসালে একটা পথ বাদ পড়লেই clock
-- ভুল হতো। নিয়ম:
--   blocked-এ ঢুকলে  blocked_at = now() (INSERT সরাসরি blocked হলে
--                     explicit মান থাকলে সেটাই — seed/ঐতিহাসিক)
--   blocked থাকা অবস্থায় আবার update -> পুরনো blocked_at-ই থাকে
--                     (restart নয়, হাতে বদলানোও নয়)
--   blocked থেকে বের হলে blocked_at = NULL
-- CHECK: status='blocked' <=> blocked_at IS NOT NULL — trigger-বাইরের
-- সরাসরি blocked_at লেখাও অসঙ্গতি তৈরি করতে পারবে না।
-- RLS অক্ষুণ্ণ: column যোগ, policy/grant বদল নয় (row-level দেয়াল একই)।
--
-- Backfill সৎ: বিদ্যমান blocked task-এর জন্য প্রথমে task_status_events-এর
-- সর্বশেষ to_status='blocked' occurred_at (trigger-লেখা আসল transition
-- মুহূর্ত); event না থাকলে (সরাসরি blocked INSERT) updated_at আনুমানিক
-- ভিত্তি — নির্ভুল দাবি নয়। Live-এ প্রয়োগের সময় blocked task ০টি
-- ছিল (2026-12-05 যাচাই), তাই backfill ০ row।
-- Idempotent। Down: 0041_task_blocked_at_down.sql।

BEGIN;

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS blocked_at TIMESTAMPTZ;

-- Backfill: updated_at/notify trigger সাময়িক বন্ধ — backfill নিজে
-- "শেষ update" সাজাবে না, SSE-তে ভুয়া ঘটনাও যাবে না।
ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
ALTER TABLE tasks DISABLE TRIGGER trg_board_notify;

UPDATE tasks t
SET blocked_at = COALESCE(
    (SELECT max(e.occurred_at) FROM task_status_events e
      WHERE e.task_id = t.id AND e.to_status = 'blocked'),
    t.updated_at)
WHERE t.status = 'blocked' AND t.blocked_at IS NULL;

ALTER TABLE tasks ENABLE TRIGGER trg_board_notify;
ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;

CREATE OR REPLACE FUNCTION tasks_blocked_at_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'blocked' THEN
        IF TG_OP = 'INSERT' THEN
            NEW.blocked_at := COALESCE(NEW.blocked_at, now());
        ELSIF OLD.status = 'blocked' AND OLD.blocked_at IS NOT NULL THEN
            -- আগে থেকেই blocked: আসল মুহূর্তই থাকবে, restart নয়।
            NEW.blocked_at := OLD.blocked_at;
        ELSIF OLD.status = 'blocked' THEN
            -- blocked কিন্তু blocked_at ফাঁকা (backfill/সংশোধন পথ):
            -- explicit মান সম্মানিত, না থাকলে এখন।
            NEW.blocked_at := COALESCE(NEW.blocked_at, now());
        ELSE
            -- এই মুহূর্তেই blocked হলো।
            NEW.blocked_at := now();
        END IF;
    ELSE
        NEW.blocked_at := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_blocked_at ON tasks;
CREATE TRIGGER trg_tasks_blocked_at
    BEFORE INSERT OR UPDATE OF status, blocked_at ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_blocked_at_sync();

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'tasks_blocked_at_consistency'
                     AND conrelid = 'tasks'::regclass) THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_blocked_at_consistency
            CHECK ((status = 'blocked') = (blocked_at IS NOT NULL));
    END IF;
END $$;

COMMIT;
