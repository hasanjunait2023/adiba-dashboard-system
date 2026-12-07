-- 0068 down — cross_tasks notify আগের INSERT/UPDATE অবস্থায় ফেরত।
BEGIN;
CREATE OR REPLACE FUNCTION cross_task_notify() RETURNS trigger AS $$
DECLARE
    r RECORD;
BEGIN
    r := COALESCE(NEW, OLD);
    PERFORM pg_notify('board_events',
        r.from_tenant || ':cross_tasks:' || TG_OP || ':' || r.id::text);
    PERFORM pg_notify('board_events',
        r.to_tenant || ':cross_tasks:' || TG_OP || ':' || r.id::text);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_cross_task_notify ON cross_tasks;
CREATE TRIGGER trg_cross_task_notify
  AFTER INSERT OR UPDATE ON cross_tasks
  FOR EACH ROW EXECUTE FUNCTION cross_task_notify();
COMMIT;
