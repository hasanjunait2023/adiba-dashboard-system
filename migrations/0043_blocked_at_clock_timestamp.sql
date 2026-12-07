-- 0043_blocked_at_clock_timestamp.sql — 0041 trigger-এর now() ->
-- clock_timestamp() (2026-12-05, integration test-এ ধরা)।
-- now() = transaction শুরুর সময়; একই transaction-এ block->unblock->
-- re-block হলে দুটো মুহূর্ত সমান দেখাত। blocked_at-এর অর্থ "হুবহু
-- blocked হওয়ার মুহূর্ত" — clock_timestamp()-ই সঠিক ঘড়ি।
-- শুধু function replace; column/CHECK/RLS অপরিবর্তিত। Idempotent।
-- Down: 0043_blocked_at_clock_timestamp_down.sql।

BEGIN;

CREATE OR REPLACE FUNCTION tasks_blocked_at_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'blocked' THEN
        IF TG_OP = 'INSERT' THEN
            NEW.blocked_at := COALESCE(NEW.blocked_at, clock_timestamp());
        ELSIF OLD.status = 'blocked' AND OLD.blocked_at IS NOT NULL THEN
            NEW.blocked_at := OLD.blocked_at;
        ELSIF OLD.status = 'blocked' THEN
            NEW.blocked_at := COALESCE(NEW.blocked_at, clock_timestamp());
        ELSE
            NEW.blocked_at := clock_timestamp();
        END IF;
    ELSE
        NEW.blocked_at := NULL;
    END IF;
    RETURN NEW;
END;
$$;

COMMIT;
