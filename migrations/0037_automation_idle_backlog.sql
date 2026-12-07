-- 0037_automation_idle_backlog.sql — Trigger engine-এ idle/backlog
-- trigger যোগ (Alex 2026-12-05 23:26 +06; board
-- automation-idle-backlog-trigger-20261205)।
--
-- বিদ্যমান ৫ trigger (0030: gate_change/stale/queue_pressure/
-- schedule/quality_fail) অপরিবর্তিত: মূল function
-- run_automation_triggers_core নামে থাকে, নতুন wrapper একই নামে
-- core চালিয়ে তারপর দুটো নতুন trigger চালায় — worker/timer
-- (প্রতি ৫ মিনিট) বদলাতে হয় না।
--
-- ৬) team_idle: standing team-এর কোনো open board task নেই
--    (status <> 'সম্পন্ন') → সেই team-এর জন্য next-work planning
--    task (origin='auto', trigger_reason-এ "কেন তৈরি")।
--    Flood রোধ: প্রতি run সর্বোচ্চ ৩ team (sort_order ক্রমে;
--    open idle task থাকলে সেই team বাদ, ফলে পরের run-এ পরের
--    idle team আসে), deterministic key team/দিনে ১টা,
--    open-exists duplicate guard, pause + দিনে cap ৩০
--    (automation_create_task-এর ভেতরেই, 0030)।
-- ৭) backlog_low: project (mentor-01/02/03) Ready next-step
--    backlog < ৩ → Ready refill task (Planning, mentor list-এ),
--    reason-এ Ready সংখ্যা + pipeline সংখ্যা। Duplicate guard:
--    একই project-এর open backlog task থাকলে নতুন নয় +
--    deterministic key project/দিনে ১টা।
--
-- Tier C কখনো auto নয়: দুটো task-ই planning/preparation;
-- description-এ স্পষ্ট Demo Gate LOCKED, Tier C Alex-এর।
-- ভুয়া কাজ নয়: justified কাজ না থাকলে evidence দিয়ে close
-- করার নির্দেশ task-এর ভেতরেই আছে।
-- Idempotent: core আগে থেকে থাকলে rename আবার হয় না।
BEGIN;

-- trigger_type CHECK প্রশস্ত করা (নতুন দুটো মান)
DO $$
DECLARE c TEXT;
BEGIN
    FOR c IN SELECT conname FROM pg_constraint
              WHERE conrelid = 'tasks'::regclass AND contype = 'c'
                AND pg_get_constraintdef(oid) LIKE '%trigger_type%'
    LOOP
        EXECUTE format('ALTER TABLE tasks DROP CONSTRAINT %I', c);
    END LOOP;
    ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
        CHECK (trigger_type IS NULL OR trigger_type IN
            ('gate_change','stale','queue_pressure','schedule',
             'quality_fail','quick_dispatch','team_idle',
             'backlog_low'));
    FOR c IN SELECT conname FROM pg_constraint
              WHERE conrelid = 'automation_events'::regclass
                AND contype = 'c'
                AND pg_get_constraintdef(oid) LIKE '%trigger_type%'
    LOOP
        EXECUTE format(
            'ALTER TABLE automation_events DROP CONSTRAINT %I', c);
    END LOOP;
    ALTER TABLE automation_events
        ADD CONSTRAINT automation_events_trigger_type_check
        CHECK (trigger_type IN ('gate_change','stale',
            'queue_pressure','schedule','quality_fail',
            'quick_dispatch','pause','team_idle','backlog_low'));
END $$;

-- মূল 0030 engine core নামে সরানো (একবারই; re-apply-তে নয়)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_proc
                    WHERE proname = 'run_automation_triggers_core'
                      AND oidvectortypes(proargtypes) = 'text') THEN
        ALTER FUNCTION run_automation_triggers(TEXT)
            RENAME TO run_automation_triggers_core;
    END IF;
END $$;

-- Wrapper: core (৫ trigger) + idle/backlog (২ trigger)
CREATE OR REPLACE FUNCTION run_automation_triggers(
    p_tenant TEXT DEFAULT 'adiba'
) RETURNS JSONB AS $$
DECLARE
    r RECORD;
    v_core JSONB;
    v_outcome TEXT;
    v_created INT := 0;
    v_skipped INT := 0;
    v_by_trigger JSONB := '{}'::jsonb;
    v_dhaka TIMESTAMP := now() AT TIME ZONE 'Asia/Dhaka';
    v_day TEXT := to_char(v_dhaka, 'YYYYMMDD');
    v_key TEXT;
    v_reason TEXT;
BEGIN
    IF p_tenant IS NULL OR p_tenant !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_tenant';
    END IF;
    v_core := run_automation_triggers_core(p_tenant);

    -- ৬) Team idle: standing team, কোনো open task নেই।
    --    প্রতি run সর্বোচ্চ ৩টা; open idle task থাকলে বাদ
    --    (duplicate guard) — পরের run-এ পরের idle team।
    FOR r IN
        SELECT tm.team_key, tm.name
          FROM teams tm
         WHERE tm.tenant_id = p_tenant AND tm.is_standing
           AND NOT EXISTS (SELECT 1 FROM tasks t
                            WHERE t.tenant_id = p_tenant
                              AND t.team_id = tm.team_key
                              AND t.status <> 'সম্পন্ন')
           AND NOT EXISTS (SELECT 1 FROM tasks t
                            WHERE t.tenant_id = p_tenant
                              AND t.trigger_type = 'team_idle'
                              AND t.source_ref =
                                  'automation:team_idle:'
                                  || tm.team_key
                              AND t.status <> 'সম্পন্ন')
         ORDER BY tm.sort_order, tm.team_key
         LIMIT 3
    LOOP
        v_key := 'auto-idle-' || r.team_key || '-' || v_day;
        v_reason := 'Team idle: ' || r.name || ' (' || r.team_key
            || ') has no open board task (standing team, checked '
            || to_char(v_dhaka, 'YYYY-MM-DD HH24:MI')
            || ' Asia/Dhaka)';
        v_outcome := automation_create_task(p_tenant, v_key,
            'operations-main',
            'Idle team next-work planning: ' || left(r.name, 160),
            'Why this exists: ' || v_reason
                || E'\nCheck the roadmap, project next-steps '
                || 'pipeline, pending decisions and blockers '
                || 'first. Propose and prepare the next justified '
                || 'work for this team with evidence pointers; if '
                || 'it is already covered elsewhere, close this '
                || 'with evidence pointing there. If there is no '
                || 'justified work right now, close with evidence '
                || 'stating why — do not invent busywork. '
                || 'Planning/preparation only; Demo Gate LOCKED, '
                || 'Tier C stays with Alex. We never give up: '
                || 'blocker হলে BLOCKER-LOG + বিকল্প পথ।',
            r.team_key, 'multiple', 'none', 'normal', 'team_idle',
            v_reason, 'automation:team_idle:' || r.team_key);
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{team_idle}',
            to_jsonb(coalesce((v_by_trigger->>'team_idle')::int, 0)
                     + CASE WHEN v_outcome = 'created'
                            THEN 1 ELSE 0 END));
    END LOOP;

    -- ৭) Project Ready backlog < ৩: Ready refill task।
    --    Open backlog task থাকলে নতুন নয় (duplicate guard)।
    FOR r IN
        SELECT p.space_key, p.list_key, p.label,
               count(s.item_key) FILTER (WHERE s.stage = 'ready')
                   AS ready_count,
               count(s.item_key) FILTER (WHERE s.stage IN
                   ('queued','research','analysis','planning'))
                   AS pipeline_count
          FROM (VALUES
                ('mentor-01', 'mentor-01-main', 'Mentor 01'),
                ('mentor-02', 'mentor-02-main', 'Mentor 02'),
                ('mentor-03', 'mentor-03-main', 'Mentor 03')
               ) AS p(space_key, list_key, label)
          LEFT JOIN project_next_steps s
            ON s.tenant_id = p_tenant AND s.space_key = p.space_key
         WHERE NOT EXISTS (SELECT 1 FROM tasks t
                            WHERE t.tenant_id = p_tenant
                              AND t.trigger_type = 'backlog_low'
                              AND t.source_ref =
                                  'automation:backlog_low:'
                                  || p.space_key
                              AND t.status <> 'সম্পন্ন')
         GROUP BY p.space_key, p.list_key, p.label
        HAVING count(s.item_key) FILTER (WHERE s.stage = 'ready') < 3
         ORDER BY p.space_key
    LOOP
        v_key := 'auto-backlog-' || r.space_key || '-' || v_day;
        v_reason := 'Project ready backlog low: ' || r.label
            || ' (' || r.space_key || ') has ' || r.ready_count
            || ' Ready next-step item(s), threshold <3; pipeline '
            || '(queued/research/analysis/planning) = '
            || r.pipeline_count;
        v_outcome := automation_create_task(p_tenant, v_key,
            r.list_key,
            'Refill Ready backlog: ' || r.label || ' ('
                || r.ready_count || '/3 Ready)',
            'Why this exists: ' || v_reason
                || E'\nAdvance pipeline items '
                || '(research -> analysis -> planning -> ready) '
                || 'and curate queued items so Ready returns to '
                || '3. Every Ready item needs why/detail/owner/'
                || 'verification (0028 curation rule) — no '
                || 'fabricated items. If a gate blocks refill, '
                || 'record the blocker with owner and deadline '
                || 'instead. Preparation only; Demo Gate LOCKED, '
                || 'Tier C stays with Alex, dispatch is not '
                || 'approval. We never give up: blocker হলে '
                || 'BLOCKER-LOG + বিকল্প পথ।',
            'planning', 'multiple', 'none',
            CASE WHEN r.ready_count = 0 THEN 'high'
                 ELSE 'normal' END,
            'backlog_low', v_reason,
            'automation:backlog_low:' || r.space_key);
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{backlog_low}',
            to_jsonb(coalesce((v_by_trigger->>'backlog_low')::int, 0)
                     + CASE WHEN v_outcome = 'created'
                            THEN 1 ELSE 0 END));
    END LOOP;

    RETURN v_core || jsonb_build_object(
        'created', coalesce((v_core->>'created')::int, 0) + v_created,
        'skipped_paused_or_cap',
            coalesce((v_core->>'skipped_paused_or_cap')::int, 0)
            + v_skipped,
        'by_trigger',
            coalesce(v_core->'by_trigger', '{}'::jsonb)
            || v_by_trigger,
        'idle_backlog_created', v_created,
        'ran_at', now());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION run_automation_triggers(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION run_automation_triggers_core(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        -- Trigger engine ইচ্ছে করেই adiba_api-কে নয় (ops/worker)।
        REVOKE EXECUTE ON FUNCTION run_automation_triggers(TEXT)
            FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION run_automation_triggers_core(TEXT)
            FROM adiba_api;
    END IF;
END $$;

COMMIT;
