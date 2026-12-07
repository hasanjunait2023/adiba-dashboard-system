-- 0020_progress_done_consistency.sql — 100% কিন্তু done নয় নিষিদ্ধ
-- (2026-12-05 ~15:48 +06, Alex dashboard-এ দেখেছেন: Nautilus
-- backtesting planning 100% অথচ blocked/parked কলামে, done-এ নয়)।
-- নিয়ম DB স্তরে: progress 100 হলে status অবশ্যই 'সম্পন্ন';
-- status 'সম্পন্ন' হলে progress অবশ্যই 100। অন্য status-এ
-- progress < 100 থাকতে হবে (verification সর্বোচ্চ 99)।
-- 0019 floor trigger-এর সঙ্গে মিলে: সম্পন্ন দিলে trigger 100 বসায়,
-- তারপর এই CHECK পাস করে। Explicit 100 অন্য status-এ দিলে
-- INSERT/UPDATE ব্যর্থ হবে — চুপচাপ ভুল অবস্থা আর নয়।

BEGIN;

-- বিদ্যমান লঙ্ঘন থাকলে migration থামবে (আগে পরিষ্কার করতে হবে)।
DO $$
DECLARE
    bad INTEGER;
BEGIN
    SELECT count(*) INTO bad FROM tasks
    WHERE (progress_pct >= 100 AND status <> 'সম্পন্ন')
       OR (status = 'সম্পন্ন' AND progress_pct <> 100);
    IF bad > 0 THEN
        RAISE EXCEPTION
            '0020 থামানো হলো: % task 100%%/done নিয়ম ভাঙছে — আগে পরিষ্কার করো',
            bad;
    END IF;
END $$;

ALTER TABLE tasks
    DROP CONSTRAINT IF EXISTS tasks_progress_done_consistency;
ALTER TABLE tasks
    ADD CONSTRAINT tasks_progress_done_consistency CHECK (
        (progress_pct < 100 AND status <> 'সম্পন্ন')
        OR (progress_pct = 100 AND status = 'সম্পন্ন')
    );

COMMIT;
