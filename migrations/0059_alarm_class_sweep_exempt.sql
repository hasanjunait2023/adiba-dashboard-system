-- 0059_alarm_class_sweep_exempt.sql — alarm-class (queue_pressure +
-- verdict_record + stale) task sweep-exempt
-- 0046 auto-sweep-এ parked হওয়া বন্ধ (board
-- alarm-class-badge-sweep-exempt-heartbeat-20261206, 2026-12-06)।
--
-- Bug (live প্রমাণ): queue_pressure trigger auto-queue-* HR task
-- তৈরি করে (team hr-coordination), কিন্তু automation_create_task
-- assignee_agent বসায় না; 0046 sweep 30 মিনিট পর 'পাওয়া' +
-- agent-শূন্য auto task parked করে দেয়। ফলে HR replica/rebalance
-- সিদ্ধান্তের আগেই alarm অদৃশ্য — alarm→action ভাঙে। Live:
-- auto-queue-monitoring-20261206 তৈরি 00:24 +06, parked 00:54 +06;
-- আজকের মোট ৪টা queue alarm একইভাবে parked, অথচ monitoring
-- queue এখনো 16 (>3)।
--
-- Fix (বিকল্প review): owner-agent assign নয় — ভুয়া agent নামে
-- KPI attribution নষ্ট হতো, আর assign-ই আসল সমস্যা নয় (team
-- আগেই assigned)। Sweep-এর WHERE-এ trigger_type='queue_pressure'
-- exempt: alarm HR সিদ্ধান্ত (replica/rebalance/justified-wait
-- record করে manual close/park) পর্যন্ত 'পাওয়া'-তে থাকে।
-- Manual park অক্ষত (trigger/constraint নয়)। বাকি সব auto
-- trigger-এর 30m sweep অপরিবর্তিত। Return JSON-এ additive
-- queue_pressure_sweep_exempt metric (কয়টা alarm exempt অবস্থায়
-- দৃশ্যমান)।
--
-- Revive: আজকের (Asia/Dhaka) sweep-parked queue alarm ফেরত
-- 'পাওয়া' — same-day deterministic key duplicate guard-এ আটকায়
-- বলে নতুন task তৈরি হতো না, alarm আজই হারিয়ে থাকত। শুধু
-- যেগুলোর evidence-এ auto-close guard 0046 আছে, auto-close chain
-- event আছে এবং তার পরে কোনো chain event নেই (manual সিদ্ধান্ত
-- থাকলে ছোঁয়া নয়)। পুরনো দিনের parked alarm revive নয় — পরের
-- দিনের trigger নতুন key-তে আবার alarm তুলবে।
--
-- run_automation_triggers_prev = 0046 wrapper (0048 rename);
-- body হুবহু, বদল শুধু sweep exempt + metric। Core (queue
-- সংজ্ঞা/threshold) ও verdict wrapper (0049) অছোঁয়া।
-- Demo Gate LOCKED, Tier C পথ নেই। Idempotent (revive দ্বিতীয়
-- run-এ 0 row)। Down: 0058 down-এ 0046 sweep ফেরত (revived
-- task re-park নয় — ইতিহাস/সিদ্ধান্ত HR-এর)।
BEGIN;

CREATE OR REPLACE FUNCTION run_automation_triggers_prev(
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
    v_closed INT := 0;
    v_exempt INT := 0;
    v_paused BOOLEAN;
BEGIN
    IF p_tenant IS NULL OR p_tenant !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_tenant';
    END IF;

    -- 0046 unassigned sweep: auto task 30m 'পাওয়া' + agent নেই হলে
    -- trigger নিজে বন্ধ করে (parked + evidence, সম্পন্ন নয়)।
    -- Paused থাকলে engine কিছুই ছোঁয় না।
    -- 0059: alarm-class sweep-exempt (queue_pressure/verdict_record/
    -- stale + stale-escalation-*) — owner
    -- rebalance সিদ্ধান্ত না নেওয়া পর্যন্ত alarm 'পাওয়া'-তে দৃশ্যমান
    -- থাকবে (alarm→action)। Manual HR park (justified wait) অক্ষত:
    -- exemption শুধু এই auto-sweep-এর WHERE-এ, trigger/constraint নয়।
    SELECT paused INTO v_paused FROM automation_settings
     WHERE tenant_id = p_tenant;
    IF NOT coalesce(v_paused, false) THEN
        -- Exempt alarm গণনা (দৃশ্যমানতা metric; sweep এদের ছোঁয় না)
        SELECT count(*) INTO v_exempt FROM tasks
         WHERE tenant_id = p_tenant AND origin = 'auto'
           AND (trigger_type IN ('queue_pressure','verdict_record','stale')
                OR task_key LIKE 'stale-escalation-%')
           AND status = 'পাওয়া'
           AND coalesce(btrim(assignee_agent), '') = ''
           AND created_at < now() - interval '30 minutes';
        WITH closed AS (
            UPDATE tasks SET status = 'parked',
                evidence_link = 'teams/monitoring/'
                    || 'CLEANUP-DEDUP-SEED-REPORT-2026-12-05.md'
                    || ' (auto-close guard 0046: 30m unassigned,'
                    || ' not completed)',
                updated_at = now()
             WHERE tenant_id = p_tenant AND origin = 'auto'
               AND status = 'পাওয়া'
               AND coalesce(btrim(assignee_agent), '') = ''
               AND coalesce(trigger_type, '') NOT IN
                   ('queue_pressure','verdict_record','stale')
               AND task_key NOT LIKE 'stale-escalation-%'
               AND created_at < now() - interval '30 minutes'
            RETURNING id, task_key, trigger_type
        ), ev AS (
            INSERT INTO chain_events
                (tenant_id, event_key, task_id, from_actor, to_actor,
                 event_type, note, created_by)
            SELECT p_tenant, 'auto-close:' || c.task_key, c.id,
                   'automation-engine', 'Monitoring', 'status_change',
                   'Auto-closed (parked, not completed): 30m '
                   || 'unassigned auto task (' || c.trigger_type || ')',
                   'automation-engine'
              FROM closed c
            ON CONFLICT (tenant_id, event_key) DO NOTHING
            RETURNING event_key
        )
        SELECT count(*) INTO v_closed FROM closed;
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
                              AND t.status NOT IN ('সম্পন্ন','parked'))
           AND NOT EXISTS (SELECT 1 FROM tasks t
                            WHERE t.tenant_id = p_tenant
                              AND t.trigger_type = 'team_idle'
                              AND t.source_ref =
                                  'automation:team_idle:'
                                  || tm.team_key
                              AND t.status NOT IN ('সম্পন্ন','parked'))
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
                              AND t.status NOT IN ('সম্পন্ন','parked'))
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
        'auto_closed_unassigned', v_closed,
        'queue_pressure_sweep_exempt', v_exempt,
        'alarm_class_sweep_exempt', v_exempt,
        'ran_at', now());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- আজকের sweep-parked queue alarm revive (alarm→action ফেরত)।
WITH revived AS (
    UPDATE tasks t
       SET status = 'পাওয়া', evidence_link = NULL, updated_at = now()
     WHERE t.origin = 'auto'
       AND (t.trigger_type IN ('queue_pressure','verdict_record','stale')
            OR t.task_key LIKE 'stale-escalation-%')
       AND t.status = 'parked'
       AND coalesce(t.evidence_link, '')
           LIKE '%auto-close guard 0046%'
       AND (t.created_at AT TIME ZONE 'Asia/Dhaka')::date
           = (now() AT TIME ZONE 'Asia/Dhaka')::date
       AND EXISTS (SELECT 1 FROM chain_events c
                    WHERE c.tenant_id = t.tenant_id
                      AND c.task_id = t.id
                      AND c.event_key = 'auto-close:' || t.task_key)
       AND NOT EXISTS (SELECT 1 FROM chain_events c2
                        WHERE c2.tenant_id = t.tenant_id
                          AND c2.task_id = t.id
                          AND c2.occurred_at > (
                              SELECT max(c3.occurred_at)
                                FROM chain_events c3
                               WHERE c3.tenant_id = t.tenant_id
                                 AND c3.task_id = t.id
                                 AND c3.event_key =
                                     'auto-close:' || t.task_key))
    RETURNING t.id, t.tenant_id, t.task_key
)
INSERT INTO chain_events
    (tenant_id, event_key, task_id, from_actor, to_actor,
     event_type, note, created_by)
SELECT tenant_id, 'auto-revive-0059:' || task_key, id,
       'automation-engine', 'HR Coordination', 'status_change',
       'Revived (parked -> পাওয়া): alarm-class task '
       || 'sweep-exempt (0059); owner সিদ্ধান্ত '
       || 'বাকি — alarm দৃশ্যমান থাকবে সিদ্ধান্ত পর্যন্ত',
       'automation-engine'
  FROM revived
ON CONFLICT (tenant_id, event_key) DO NOTHING;

REVOKE ALL ON FUNCTION run_automation_triggers_prev(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION run_automation_triggers_prev(TEXT)
            FROM adiba_api;
    END IF;
END $$;

COMMIT;
