-- 0043 down (ops মাত্র): trigger function আবার 0041-এর now() সংস্করণে।
BEGIN;
CREATE OR REPLACE FUNCTION tasks_blocked_at_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'blocked' THEN
        IF TG_OP = 'INSERT' THEN
            NEW.blocked_at := COALESCE(NEW.blocked_at, now());
        ELSIF OLD.status = 'blocked' AND OLD.blocked_at IS NOT NULL THEN
            NEW.blocked_at := OLD.blocked_at;
        ELSIF OLD.status = 'blocked' THEN
            NEW.blocked_at := COALESCE(NEW.blocked_at, now());
        ELSE
            NEW.blocked_at := now();
        END IF;
    ELSE
        NEW.blocked_at := NULL;
    END IF;
    RETURN NEW;
END;
$$;
DELETE FROM schema_migrations WHERE version = '0043';
COMMIT;
