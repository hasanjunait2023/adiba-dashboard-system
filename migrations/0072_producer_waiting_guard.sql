-- 0072 — Producer waiting guard (Alex 2026-12-06 04:10 +06, board
-- permanent-fix-autoclose-producer-waiting-guard-20261206; Permanent
-- Fixer WAIT-DRAIN-RECURRENCE-FIX-2026-12-06 root cause ৩)।
--
-- Bug: board_dispatch CLI guard_waiting parked/blocked/
-- অনুমোদন-অপেক্ষা-তে waiting_on+escalation_at বাধ্যতামূলক করে,
-- কিন্তু DB producer (0046 auto-close sweep, automation-engine)
-- সরাসরি SQL-এ parked করে metadata ছাড়া — live ২৭টা auto task
-- unjustified_wait তৈরি করেছে, idle-scan আবার তৈরি করে loop।
--
-- Fix তিন স্তরে (fail-closed, সৎ):
-- ১) Sweep নিজে সত্য metadata বসায়: waiting_on = owner/HR
--    disposition অপেক্ষা, escalation_at = now()+24h (watchdog
--    escalation_expiring আগেই wake করবে)। Functiondef replace,
--    snippet না মিললে RAISE — নীরব no-op নয়।
-- ২) DB trigger শেষ দেয়াল (শুধু adiba tenant, 0070 pattern):
--    যেকোনো producer wait status-এ ঢুকলে metadata না থাকলে
--    flagged সত্য text + now()+24h বসে — unjustified wait
--    তৈরি অসম্ভব, অথচ producer ভাঙে না; flag text-ই প্রমাণ
--    কোন producer bypass চেষ্টা করেছে। Wait status-এ ঢোকার
--    মুহূর্তে escalation অতীতে থাকলে now()+24h (ঢুকেই
--    unjustified নয়); ইতিমধ্যে wait-এ থাকা task-এর escalation
--    owner অতীতে নামালে trigger ছোঁয় না (watchdog wake করবে)।
-- ৩) বিদ্যমান producer-তৈরি ২৭টা (evidence-এ auto-close guard
--    0046 + metadata অনুপস্থিত/অতীত) একই সত্য metadata backfill
--    + chain event। Owner-disposition বাকি unjustified ছোঁয়া নয়।
-- পাশাপাশি indexing alias gap: 'DevOps Infrastructure',
-- 'Knowledge Documentation', 'Blocker Solver' alias canonical
-- team-এ (registry-তে team আছে, alias ছিল না — team_id NULL ৭টা);
-- শুধু ওই নামের row backfill। Ambiguous 'Continuous Development'/
-- 'Team Quality Upgrade' ছোঁয়া নয় (সিদ্ধান্ত বাকি, report-এ)।
-- Demo Gate LOCKED, Tier C পথ নেই। Idempotent।
BEGIN;

-- ১) Sweep explicit metadata (run_automation_triggers_prev, 0059)
DO $$
DECLARE
  def text;
  new_def text;
  old_snippet CONSTANT text :=
    'UPDATE tasks SET status = ''parked'',';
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
    RAISE EXCEPTION '0072: run_automation_triggers_prev নেই';
  END IF;
  IF position('auto-parked unassigned' in def) > 0 THEN
    RETURN;  -- ইতিমধ্যে প্রয়োগ (idempotent)
  END IF;
  IF position(old_snippet in def) = 0 THEN
    RAISE EXCEPTION
      '0072: sweep snippet মেলেনি — হাতে যাচাই ছাড়া এগোনো নয়';
  END IF;
  new_def := replace(def, old_snippet, new_snippet);
  EXECUTE new_def;
END;
$$;

-- ২) Producer guard trigger (শেষ দেয়াল, শুধু adiba)
CREATE OR REPLACE FUNCTION producer_waiting_guard()
RETURNS trigger AS $$
BEGIN
  IF NEW.tenant_id = 'adiba'
     AND NEW.status IN ('parked', 'blocked', 'অনুমোদন-অপেক্ষা') THEN
    IF coalesce(btrim(NEW.waiting_on), '') = '' THEN
      NEW.waiting_on :=
        'Owner disposition pending (producer entered wait '
        || 'status without waiting metadata; guard 0072)';
    END IF;
    IF NEW.escalation_at IS NULL
       OR (NEW.escalation_at <= now()
           AND (TG_OP = 'INSERT'
                OR OLD.status NOT IN
                   ('parked', 'blocked', 'অনুমোদন-অপেক্ষা'))) THEN
      NEW.escalation_at := now() + interval '24 hours';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_tasks_producer_waiting_guard ON tasks;
CREATE TRIGGER trg_tasks_producer_waiting_guard
  BEFORE INSERT OR UPDATE OF status, waiting_on, escalation_at
  ON tasks
  FOR EACH ROW EXECUTE FUNCTION producer_waiting_guard();

-- ৩) বিদ্যমান producer-তৈরি unjustified backfill (সত্য metadata)
WITH fixed AS (
  UPDATE tasks SET
      waiting_on = coalesce(nullif(btrim(waiting_on), ''),
        'Owner/HR disposition: auto-parked unassigned '
        || 'auto task (30m sweep 0046)'),
      escalation_at = CASE WHEN escalation_at IS NULL
                            OR escalation_at <= now()
                           THEN now() + interval '24 hours'
                           ELSE escalation_at END
   WHERE tenant_id = 'adiba' AND status = 'parked'
     AND coalesce(evidence_link, '')
         LIKE '%auto-close guard 0046%'
     AND (coalesce(btrim(waiting_on), '') = ''
          OR escalation_at IS NULL OR escalation_at <= now())
  RETURNING id, task_key
)
INSERT INTO chain_events
    (tenant_id, event_key, task_id, from_actor, to_actor,
     event_type, note, created_by)
SELECT 'adiba', 'producer-waiting-guard-0072:' || task_key, id,
       'automation-engine', 'Backend Team', 'status_change',
       'Waiting metadata backfilled by producer guard 0072 '
       || '(auto-close sweep parked without waiting_on/'
       || 'escalation_at; owner disposition still pending)',
       'Backend Team'
  FROM fixed
ON CONFLICT (tenant_id, event_key) DO NOTHING;

-- ৪) Indexing alias gap (canonical team আছে, alias ছিল না)
INSERT INTO team_aliases
    (tenant_id, alias_normalized, alias_raw, team_key, source)
VALUES
  ('adiba', normalize_team_name('DevOps Infrastructure'),
   'DevOps Infrastructure', 'devops-infrastructure',
   'migration 0072 alias gap fix'),
  ('adiba', normalize_team_name('Knowledge Documentation'),
   'Knowledge Documentation', 'knowledge-documentation',
   'migration 0072 alias gap fix'),
  ('adiba', normalize_team_name('Blocker Solver'),
   'Blocker Solver', 'blocker-solver',
   'migration 0072 alias gap fix')
ON CONFLICT (tenant_id, alias_normalized) DO UPDATE
  SET alias_raw = EXCLUDED.alias_raw,
      team_key = EXCLUDED.team_key;

-- শুধু বদলানো row (bulk-touch নয়): team_id NULL + এখন resolve হয়
UPDATE tasks SET team_id = resolve_team(assignee_team)
 WHERE tenant_id = 'adiba' AND team_id IS NULL
   AND assignee_team IN ('DevOps Infrastructure',
                         'Knowledge Documentation',
                         'Blocker Solver')
   AND resolve_team(assignee_team) IS NOT NULL;
UPDATE subtasks SET team_id = resolve_team(assignee_team)
 WHERE tenant_id = 'adiba' AND team_id IS NULL
   AND assignee_team IN ('DevOps Infrastructure',
                         'Knowledge Documentation',
                         'Blocker Solver')
   AND resolve_team(assignee_team) IS NOT NULL;

COMMIT;
