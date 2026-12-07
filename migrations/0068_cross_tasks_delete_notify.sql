-- 0068 — cross_tasks DELETE notify (indexing audit Slice A,
-- Alex 2026-12-06 02:49; board indexing-audit-backend-db-20261206)।
-- Gap: trg_cross_task_notify INSERT/UPDATE মাত্র — DELETE হলে
-- SSE event যেত না, dashboard-এ cross-task পুরনো থেকে যেত
-- (SSE live থাকলে polling বন্ধ)। Function-এও NEW ধরে নেওয়া
-- ছিল (COALESCE(NEW,OLD) record-এ DELETE-এ ভাঙত)।
-- Fix: TG_OP অনুযায়ী NEW/OLD বেছে দুই tenant-কেই notify;
-- trigger INSERT/UPDATE/DELETE। Payload আগের মতোই
-- tenant:table:op:id — বিষয়বস্তু নয়, অন্য tenant-এ ফাঁস নয়।
BEGIN;
CREATE OR REPLACE FUNCTION cross_task_notify() RETURNS trigger AS $$
DECLARE
  r RECORD;
BEGIN
  IF TG_OP = 'DELETE' THEN
    r := OLD;
  ELSE
    r := NEW;
  END IF;
  PERFORM pg_notify('board_events',
      r.from_tenant || ':cross_tasks:' || TG_OP || ':' || r.id::text);
  PERFORM pg_notify('board_events',
      r.to_tenant || ':cross_tasks:' || TG_OP || ':' || r.id::text);
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_cross_task_notify ON cross_tasks;
CREATE TRIGGER trg_cross_task_notify
  AFTER INSERT OR UPDATE OR DELETE ON cross_tasks
  FOR EACH ROW EXECUTE FUNCTION cross_task_notify();
COMMIT;
