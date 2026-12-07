-- 0005_board_notify.sql — Live Board real-time (2026-12-05)
-- Board table বদলালেই pg_notify('board_events', table:op:task_key)।
-- Payload-এ শুধু table/op/task_key — secret/বিষয়বস্তু নয়।
-- Idempotent: function replace, trigger drop+create।
BEGIN;
CREATE OR REPLACE FUNCTION board_notify() RETURNS trigger AS $$
DECLARE
  k text;
BEGIN
  IF TG_TABLE_NAME = 'tasks' THEN
    k := COALESCE(NEW.task_key, OLD.task_key);
  ELSE
    k := '';
  END IF;
  PERFORM pg_notify('board_events',
                    TG_TABLE_NAME || ':' || TG_OP || ':' || k);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_board_notify ON tasks;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE ON tasks
  FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON subtasks;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE ON subtasks
  FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON chain_events;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE ON chain_events
  FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON receipts;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE ON receipts
  FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON blockers;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE ON blockers
  FOR EACH ROW EXECUTE FUNCTION board_notify();
COMMIT;
