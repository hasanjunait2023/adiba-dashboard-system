-- 0019_progress_floor.sql — Progress auto-update (2026-12-05 ~15:46 +06,
-- Alex সমস্যা: অনেক কাজ running কিন্তু 0% দেখাচ্ছে)।
-- Root cause: create-এ progress default 0, status বদলে progress না
-- দিলে পুরনো 0-ই থেকে যেত। সমাধান DB স্তরে: status অনুযায়ী
-- progress floor trigger — যেকোনো writer (CLI/API/agent) হলেও
-- running কাজ 0% দেখাবে না।
-- Floor: planning 5, চলছে 10 (শুরু), verification 90, সম্পন্ন 100।
-- পাওয়া/blocked/parked/অনুমোদন-অপেক্ষা: floor নেই (আগের মান থাকে)।
-- Explicit বেশি progress সবসময় সম্মানিত (GREATEST)।

BEGIN;

CREATE OR REPLACE FUNCTION tasks_progress_floor() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    floor_pct INTEGER := CASE NEW.status
        WHEN 'planning' THEN 5
        WHEN 'চলছে' THEN 10
        WHEN 'verification' THEN 90
        WHEN 'সম্পন্ন' THEN 100
        ELSE 0
    END;
BEGIN
    IF NEW.progress_pct IS NULL OR NEW.progress_pct < floor_pct THEN
        NEW.progress_pct := floor_pct;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_progress_floor ON tasks;
CREATE TRIGGER trg_tasks_progress_floor
    BEFORE INSERT OR UPDATE OF status, progress_pct ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_progress_floor();

-- Stale 0% পরিষ্কার (backfill): trigger UPDATE-এ নিজেই floor বসাবে।
UPDATE tasks SET progress_pct = progress_pct
WHERE (status = 'চলছে' AND progress_pct < 10)
   OR (status = 'verification' AND progress_pct < 90)
   OR (status = 'planning' AND progress_pct < 5);

COMMIT;
