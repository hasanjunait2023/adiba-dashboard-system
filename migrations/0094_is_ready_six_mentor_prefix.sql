-- 0094_is_ready_six_mentor_prefix.sql — tasks_is_ready_sync()
-- trigger regex ছয়-mentor (board chaindeploy1601-backend-20261206,
-- 2026-12-06)। 0050-র ^m0[123]-ready- শুধু Mentor 01/02/03 চিনত;
-- Dale/Volman/DaviddTech ready কাজ Waiting-এ is_ready=false থেকে
-- যেত, অথচ backend MENTOR_READY_FILTER_SQL ছয়-mentor prefix গোনে।
-- এই migration: trigger function regex
-- ^(m0[123]|dale|volman|davidd(tech)?)-ready- (app.py-র সঙ্গে হুবহু)
-- + backfill: Waiting-জাতীয় status-এ নতুন prefix-এর বিদ্যমান
-- task is_ready=true (0050 pattern: notify/updated_at trigger
-- সাময়িক বন্ধ, ভুয়া SSE/update নয়)। Idempotent।
-- Down: 0094_is_ready_six_mentor_prefix_down.sql (0050 regex ফেরত;
-- backfill-এ true হওয়া row down-এ ছোঁয়া হয় না — explicit মান
-- সম্মানিত, 0050 নীতি)।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.tasks') IS NULL
       OR NOT EXISTS (SELECT 1 FROM pg_proc
                      WHERE proname = 'tasks_is_ready_sync') THEN
        RAISE EXCEPTION '0094 পূর্বশর্ত ব্যর্থ: tasks/is_ready নেই (0050)';
    END IF;
END $$;

CREATE OR REPLACE FUNCTION tasks_is_ready_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') THEN
        NEW.is_ready := false;
    ELSIF TG_OP = 'INSERT'
          AND NEW.task_key ~ '^(m0[123]|dale|volman|davidd(tech)?)-ready-' THEN
        NEW.is_ready := true;
    END IF;
    RETURN NEW;
END;
$$;

-- Backfill (0050 pattern): updated_at/notify trigger সাময়িক বন্ধ।
ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
ALTER TABLE tasks DISABLE TRIGGER trg_board_notify;

UPDATE tasks
SET is_ready = true
WHERE status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা')
  AND task_key ~ '^(dale|volman|davidd(tech)?)-ready-'
  AND NOT is_ready;

ALTER TABLE tasks ENABLE TRIGGER trg_board_notify;
ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;

COMMIT;
