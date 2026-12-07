-- 0073 — Verification checker DB guard (2026-12-06; CLI guard
-- teams/quality-gate/VERIFICATION-CHECKER-GUARD-2026-12-06.md,
-- checker verdict PASS QG-VERIFICATION-GUARD-CHECKER-VERDICT-
-- 2026-12-06.md)।
--
-- সৎ সীমা বন্ধ: CLI guard (board_dispatch.py
-- guard_verification_checker) শুধু CLI পথে ছিল — সরাসরি DB
-- লেখা (অন্য producer/script/function) checker ছাড়াই task
-- verification-এ পাঠাতে পারত (2026-12-06: verification জমেছিল
-- ৭০টা, checker assign না থাকায় কেউ দায়িত্ব নেয়নি)।
--
-- Fix দুই স্তরে (0072 producer pattern, fail-closed):
-- ১) DB শেষ দেয়াল: deferred constraint trigger (শুধু adiba
--    tenant, 0070/0072 pattern)। Verification-এ নতুন transition
--    (INSERT অথবা OLD.status <> 'verification') হলে commit-এর
--    মুহূর্তে সক্রিয় checker assign প্রমাণ লাগবে: chain_events-এ
--    verify event, event_key '<task-key>:checker:<checker-key>',
--    to_actor = checker task-এর আসল assignee_agent (placeholder
--    নয়), checker task board-এ আছে, সম্পন্ন নয়, নিজের task নয়,
--    maker≠checker। প্রমাণ না থাকলে REFUSED — পুরো transaction
--    rollback। Deferred কেন: CLI transaction-এ task update আগে,
--    checker verify event পরে একই transaction-এ ঢোকে; commit-এ
--    যাচাই হলে CLI পথ অপরিবর্তিত PASS, সরাসরি DB UPDATE/INSERT
--    (autocommit) checker ছাড়া REFUSE। আগে থেকেই verification
--    থাকা পুরনো stock-এর progress update-এ guard লাগে না
--    (OLD.status='verification' ছাড়) — পুরনো কাজ ভাঙবে না,
--    backfill/fabricated checker নয়।
-- ২) বিদ্যমান সরাসরি producer ঠিক করা: complete_mentor_discovery_
--    refresh + complete_strategy_discovery_refresh (0065/0066)
--    সরাসরি UPDATE-এ verification করত checker ছাড়া — এখন একই
--    transaction-এ Quality Gate checker task + verify event তৈরি
--    হয় (তাদের description-এই QA evidence audit maker≠checker
--    ছিল; checker 'Quality Gate Checker' board-এর প্রতিষ্ঠিত
--    assignee নাম)। Functiondef snippet replace, না মিললে
--    RAISE — নীরব no-op নয়। অন্য কোনো DB function tasks.status
--    'verification' বসায় না (live pg_proc যাচাই 2026-12-06)।
-- সৎ সীমা: batch claim-lock uniqueness (একই maker-এ দ্বিতীয়
-- checker claim) এখনো CLI advisory-lock পথে; DB guard শুধু
-- সক্রিয় checker assign প্রমাণ বাধ্যতামূলক করে। একই transaction-এ
-- verification ঢুকে বেরিয়ে গেলেও (verification->সম্পন্ন/চলছে)
-- checker প্রমাণ লাগবে — bypass পথ বন্ধ, fail-closed।
-- Demo Gate LOCKED, Tier C পথ নেই। Idempotent।
BEGIN;

-- ১) DB guard: deferred constraint trigger (শেষ দেয়াল, শুধু adiba)
CREATE OR REPLACE FUNCTION verification_checker_guard()
RETURNS trigger AS $$
DECLARE
  v_prefix text := NEW.task_key || ':checker:';
BEGIN
  IF NEW.tenant_id <> 'adiba' OR NEW.status <> 'verification' THEN
    RETURN NEW;
  END IF;
  -- পুরনো stock: আগে থেকেই verification থাকলে progress update
  -- ভাঙবে না (CLI guard-এর একই ছাড়)।
  IF TG_OP = 'UPDATE' AND OLD.status = 'verification' THEN
    RETURN NEW;
  END IF;
  -- একই transaction-এ task মুছে গেলে verification কাজই থাকে না।
  IF NOT EXISTS (SELECT 1 FROM tasks
                  WHERE tenant_id = 'adiba' AND id = NEW.id) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1
      FROM chain_events c
      JOIN tasks ct
        ON ct.tenant_id = 'adiba'
       AND ct.task_key = substring(c.event_key
                                   FROM length(v_prefix) + 1)
     WHERE c.tenant_id = 'adiba'
       AND c.task_id = NEW.id
       AND c.event_type = 'verify'
       AND starts_with(c.event_key, v_prefix)
       AND ct.task_key <> NEW.task_key
       AND ct.status <> 'সম্পন্ন'
       AND lower(btrim(coalesce(c.to_actor, ''))) NOT IN
           ('', 'worker', 'agent', 'unknown', 'tbd', 'n/a', 'na',
            'unnamed', 'team', 'none', 'null', '-')
       AND lower(btrim(coalesce(ct.assignee_agent, '')))
           = lower(btrim(c.to_actor))
       AND (lower(btrim(coalesce(NEW.assignee_agent, ''))) IN
            ('', 'worker', 'agent', 'unknown', 'tbd', 'n/a', 'na',
             'unnamed', 'team', 'none', 'null', '-')
            OR lower(btrim(NEW.assignee_agent))
               <> lower(btrim(c.to_actor)))
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION
    'REFUSED: checker assign ছাড়া verification নয় (DB guard '
    '0073) — task % verification-এ যাচ্ছে কিন্তু সক্রিয় checker '
    'assign record নেই। আগে checker board task তৈরি করে একই '
    'transaction-এ chain_events verify event record করুন '
    '(event_key ''<task-key>:checker:<checker-key>'', to_actor = '
    'checker task-এর assignee_agent, maker<>checker, checker '
    'task সম্পন্ন নয়), অথবা board_dispatch.py status --status '
    'verification --checker-agent "<আসল checker নাম>" '
    '--checker-task <checker-key> ব্যবহার করুন। Checker ছাড়া '
    'verification-এ কাজ জমে (2026-12-06: ৭০টা)।', NEW.task_key
    USING HINT = 'Checker assign proof must exist at commit; '
                 'batch checker task key reuse is allowed.';
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_tasks_verification_checker_guard
  ON tasks;
CREATE CONSTRAINT TRIGGER trg_tasks_verification_checker_guard
  AFTER INSERT OR UPDATE OF status ON tasks
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION verification_checker_guard();

-- ২) Discovery refresh producer: checker assign একই transaction-এ
DO $$
DECLARE
  fn text;
  def text;
  new_def text;
  old_decl CONSTANT text := E'    v_count INTEGER;\nBEGIN';
  new_decl CONSTANT text :=
    E'    v_count INTEGER;\n'
    || E'    v_maker_status TEXT;\n'
    || E'    v_maker_list UUID;\n'
    || E'    v_maker_id UUID;\n'
    || E'    v_checker_key TEXT;\n'
    || E'    v_checker_id UUID;\n'
    || E'    v_checker_agent TEXT;\n'
    || 'BEGIN';
  old_upd CONSTANT text :=
    '    UPDATE tasks SET status=''verification'',progress_pct=90,';
  checker_block CONSTANT text := $blk$    -- Verification checker guard 0073: adiba tenant-এ
    -- verification transition-এ checker assign প্রমাণ
    -- বাধ্যতামূলক (DB trigger trg_tasks_verification_checker_
    -- guard)। Refresh task-এর QA evidence audit checker task +
    -- verify event একই transaction-এ তৈরি হয় (maker
    -- Jamal/Research Team, checker Quality Gate Checker,
    -- maker<>checker)। Checker task আগে থেকে থাকলে তার আসল
    -- assignee-ই to_actor; সম্পন্ন/maker-assign হলে commit-এ
    -- guard REFUSE করবে (fail-closed, fabricated assign নয়)।
    IF v_tenant = 'adiba' THEN
        SELECT status, list_id, id
          INTO v_maker_status, v_maker_list, v_maker_id
          FROM tasks
         WHERE tenant_id = v_tenant
           AND task_key = r.board_task_key
         FOR UPDATE;
        IF v_maker_status IS NOT NULL
           AND v_maker_status NOT IN ('সম্পন্ন', 'verification')
        THEN
            v_checker_key := r.board_task_key || '-checker';
            INSERT INTO tasks(tenant_id, list_id, task_key, title,
                description, status, assignee_team, assignee_agent,
                team_id, device, gate, priority, progress_pct,
                source_ref, created_by, origin, difficulty,
                expected_minutes)
            VALUES (v_tenant, v_maker_list, v_checker_key,
                'Check discovery refresh evidence: '
                    || r.board_task_key,
                'QA evidence audit (maker not checker): verify '
                    || 'the discovery refresh evidence and '
                    || 'candidate updates before the refresh '
                    || 'task can complete. Evidence: '
                    || btrim(p_evidence_ref),
                'পাওয়া',
                coalesce((SELECT name FROM teams
                           WHERE tenant_id = 'adiba'
                             AND team_key = 'quality-gate'),
                         'Quality Gate Team '
                         || '(Bugfinder-Reviewer-Fixer)'),
                'Quality Gate Checker', 'quality-gate', 'multiple',
                'none', 'high', 0,
                'discovery-refresh-checker-0073', v_actor, 'auto',
                'light', 45)
            ON CONFLICT (tenant_id, task_key) DO NOTHING;
            SELECT id, assignee_agent
              INTO v_checker_id, v_checker_agent
              FROM tasks
             WHERE tenant_id = v_tenant
               AND task_key = v_checker_key;
            INSERT INTO chain_events(tenant_id, event_key, task_id,
                from_actor, to_actor, event_type, note, created_by)
            VALUES
              (v_tenant,
               v_checker_key || ':dispatch:discovery-refresh',
               v_checker_id, v_actor, v_checker_agent, 'dispatch',
               'Checker task for discovery refresh verification '
                   || '(guard 0073)', v_actor),
              (v_tenant,
               r.board_task_key || ':checker:' || v_checker_key,
               v_maker_id, v_actor, v_checker_agent, 'verify',
               'checker assign: '
                   || coalesce(v_checker_agent, '')
                   || ' task ' || v_checker_key
                   || ' (discovery refresh completion, guard 0073)',
               v_actor)
            ON CONFLICT (tenant_id, event_key) DO NOTHING;
        END IF;
    END IF;
$blk$;
BEGIN
  FOREACH fn IN ARRAY ARRAY['complete_mentor_discovery_refresh',
                            'complete_strategy_discovery_refresh']
  LOOP
    SELECT pg_get_functiondef(oid) INTO def
      FROM pg_proc
     WHERE proname = fn AND pronamespace = 'public'::regnamespace
     LIMIT 1;
    IF def IS NULL THEN
      RAISE EXCEPTION '0073: % function নেই', fn;
    END IF;
    IF position('guard 0073' in def) > 0 THEN
      CONTINUE;  -- ইতিমধ্যে প্রয়োগ (idempotent)
    END IF;
    IF position(old_decl in def) = 0
       OR position(old_upd in def) = 0 THEN
      RAISE EXCEPTION
        '0073: % snippet মেলেনি — হাতে যাচাই ছাড়া এগোনো নয়', fn;
    END IF;
    new_def := replace(def, old_decl, new_decl);
    new_def := replace(new_def, old_upd, checker_block || old_upd);
    EXECUTE new_def;
  END LOOP;
END;
$$;

COMMIT;
