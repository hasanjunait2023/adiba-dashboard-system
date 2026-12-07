-- 0073 down — verification checker DB guard তুলে নেওয়া।
-- Trigger/function বাদ; discovery refresh function আগের আচরণে
-- (checker assign ছাড়া verification)। তৈরি checker task ও
-- chain verify event ইতিহাস হিসেবে থাকে (মুছলে assign প্রমাণ
-- হারায় — সিদ্ধান্ত owner-এর, down নিজে থেকে নয়)। CLI guard
-- (board_dispatch.py) অপরিবর্তিত থাকে।
BEGIN;

DROP TRIGGER IF EXISTS trg_tasks_verification_checker_guard
  ON tasks;
DROP FUNCTION IF EXISTS verification_checker_guard();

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
      RAISE EXCEPTION '0073 down: % function নেই', fn;
    END IF;
    IF position(checker_block in def) = 0 THEN
      CONTINUE;  -- ইতিমধ্যে down / block নেই (idempotent)
    END IF;
    new_def := replace(def, checker_block, '');
    new_def := replace(new_def, new_decl, old_decl);
    EXECUTE new_def;
  END LOOP;
END;
$$;

COMMIT;
