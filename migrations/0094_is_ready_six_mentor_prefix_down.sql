-- Down 0094: tasks_is_ready_sync() 0050 regex-এ ফেরত
-- (^m0[123]-ready-)। Backfill-এ is_ready=true হওয়া Dale/Volman/
-- DaviddTech row ছোঁয়া হয় না — explicit মান সম্মানিত (0050 নীতি:
-- হাতে বসানো true trigger ফিরিয়ে দেয় না); দরকার হলে ops হাতে
-- false বসাবে। schema_migrations থেকে 0094 সারি তোলা হয়।
BEGIN;

CREATE OR REPLACE FUNCTION tasks_is_ready_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা') THEN
        NEW.is_ready := false;
    ELSIF TG_OP = 'INSERT'
          AND NEW.task_key ~ '^m0[123]-ready-' THEN
        NEW.is_ready := true;
    END IF;
    RETURN NEW;
END;
$$;

DELETE FROM schema_migrations WHERE version = '0094';

COMMIT;
