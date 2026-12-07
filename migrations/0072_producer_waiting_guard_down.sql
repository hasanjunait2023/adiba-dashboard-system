-- 0072 down — producer waiting guard তুলে নেওয়া।
-- Trigger/function বাদ; sweep আগের আচরণে (metadata ছাড়া park)।
-- Backfill করা waiting metadata, chain event ও alias ইতিহাস
-- হিসেবে থাকে (মুছলে unjustified wait ফিরে আসে — সিদ্ধান্ত
-- owner-এর, down নিজে থেকে নয়)।
BEGIN;

DROP TRIGGER IF EXISTS trg_tasks_producer_waiting_guard ON tasks;
DROP FUNCTION IF EXISTS producer_waiting_guard();

DO $$
DECLARE
  def text;
  new_def text;
  new_snippet CONSTANT text :=
    'UPDATE tasks SET status = ''parked'', '
    || 'waiting_on = coalesce('
    || 'nullif(btrim(waiting_on), ''''), '
    || '''Owner/HR disposition: auto-parked unassigned '
    || 'auto task (30m sweep 0046)''), '
    || 'escalation_at = CASE WHEN escalation_at IS NULL '
    || 'OR escalation_at <= now() '
    || 'THEN now() + interval ''24 hours'' '
    || 'ELSE escalation_at END,';
BEGIN
  SELECT pg_get_functiondef(oid) INTO def
    FROM pg_proc
   WHERE proname = 'run_automation_triggers_prev'
     AND pronamespace = 'public'::regnamespace
   LIMIT 1;
  IF def IS NULL THEN
    RAISE EXCEPTION '0072 down: run_automation_triggers_prev নেই';
  END IF;
  IF position(new_snippet in def) = 0 THEN
    RETURN;  -- ইতিমধ্যে down / snippet নেই (idempotent)
  END IF;
  new_def := replace(def, new_snippet,
                     'UPDATE tasks SET status = ''parked'',');
  EXECUTE new_def;
END;
$$;

COMMIT;
