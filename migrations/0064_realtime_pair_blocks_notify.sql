-- 0064 — cross_task_pair_blocks notify (tick audit follow-up,
-- 2026-12-06): tenant_id নেই, tenant_a/tenant_b আছে — board_notify
-- fallback tenant_a, দুই পক্ষের একজনের client event পাবে, অন্য পক্ষ
-- watchdog (৩০s) / পরের event-এ resync। অস্তিত্ব অন্য tenant-এ ফাঁস নয়।
BEGIN;
CREATE OR REPLACE FUNCTION board_notify() RETURNS trigger AS $$
DECLARE
  k TEXT;
  tn TEXT;
BEGIN
  IF TG_TABLE_NAME = 'tasks' THEN
    k := COALESCE(NEW.task_key, OLD.task_key);
  ELSE
    k := '';
  END IF;
  tn := COALESCE(to_jsonb(NEW) ->> 'tenant_id',
                 to_jsonb(OLD) ->> 'tenant_id',
                 to_jsonb(NEW) ->> 'tenant_a',
                 to_jsonb(OLD) ->> 'tenant_a', '');
  PERFORM pg_notify('board_events',
                    tn || ':' || TG_TABLE_NAME || ':' || TG_OP || ':' || k);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_board_notify ON cross_task_pair_blocks;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
  ON cross_task_pair_blocks FOR EACH ROW EXECUTE FUNCTION board_notify();
COMMIT;
