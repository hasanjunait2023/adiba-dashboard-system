-- 0030_dashboard_automation.sql — Dashboard automation ধাপ ১+২
-- (Alex approval 2026-12-05 ~22:56 +06; planning:
-- teams/planning/DASHBOARD-AUTOMATION-PLANNING-2026-12-05.md)।
--
-- ধাপ ১ Trigger engine: run_automation_triggers() (ops/worker মাত্র,
-- adiba_api-কে EXECUTE নয়) — Mama verdict/gate change, stale task,
-- queue pressure, schedule, quality FAIL থেকে autonomous board task,
-- প্রতিটায় origin='auto' + trigger_type + trigger_reason ("কেন তৈরি")।
-- Tier C কখনো auto-execute নয়: READY_FOR_TEST / Tier C ভাষা এলে
-- শুধু decision card (decision_requests tier='tier_c')।
-- Flood রোধ: deterministic duplicate key, প্রতি trigger rate-limit
-- (gate=verdict hash, queue=team/day, schedule=day + open থাকলে নয়,
-- stale=episode, quality=original episode), দিনে cap (default ৩০),
-- pause kill-switch (automation_settings.paused)।
-- Stale: Monitoring stale-task-guard-এর একই deterministic key —
-- guard আগে তৈরি করলে engine duplicate বানায় না, guard miss করলে
-- engine safety-net হিসেবে একই key-তে তৈরি করে।
--
-- ধাপ ২ Quick dispatch: quick_dispatch_task() সরু SECURITY DEFINER
-- দরজা, শুধু Alex owner session (app.actor='Alex'); board task +
-- chain Alex→Adiba→team + receipt সঙ্গে সঙ্গে। Tier C ভাষা হলে
-- task gate='alex_tier_c' + status অনুমোদন-অপেক্ষা + decision card —
-- dispatch মানেই Tier C অনুমোদন নয়। Secret-ধাঁচের লেখা refuse।
-- Pause: set_automation_pause() — Alex/Adiba; auto তৈরি বন্ধ,
-- Alex-এর manual quick dispatch চলবে (সেটা automation নয়)।
--
-- RLS: নতুন table-এ FORCE RLS (0024/0028 pattern), adiba_api শুধু
-- SELECT + দুটো সরু দরজা EXECUTE। Tenant wall অক্ষুণ্ণ।
-- Demo Gate LOCKED; trade/Demo/money/risk/account পথ এখানে নেই।
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT।
BEGIN;

-- ======================================================================
-- Task origin: auto / Alex dispatch badge + "কেন তৈরি" dashboard-এ
-- ======================================================================
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL
    DEFAULT 'manual';
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS trigger_type TEXT;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS trigger_reason TEXT;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'tasks_origin_check') THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_origin_check
            CHECK (origin IN ('manual','auto','alex_dispatch'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'tasks_trigger_type_check') THEN
        ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
            CHECK (trigger_type IS NULL OR trigger_type IN
                ('gate_change','stale','queue_pressure','schedule',
                 'quality_fail','quick_dispatch'));
    END IF;
END $$;
-- পুরনো পরিচিত origin backfill (শুধু নিশ্চিত উৎস; বাকি manual-ই থাকে)।
-- updated_at bump / SSE storm এড়াতে trigger সাময়িক বন্ধ।
ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
ALTER TABLE tasks DISABLE TRIGGER trg_board_notify;
UPDATE tasks SET origin='auto', trigger_type='stale',
       trigger_reason='Stale Task Guard escalation (30+ minutes without a dashboard update)'
 WHERE source_ref LIKE 'stale-task-guard:%' AND origin='manual';
UPDATE tasks SET origin='alex_dispatch', trigger_type='quick_dispatch',
       trigger_reason='Dispatched by Alex from the dashboard (goal / next-step card)'
 WHERE created_by IN ('goal-page','project-next-step')
   AND origin='manual';
ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;
ALTER TABLE tasks ENABLE TRIGGER trg_board_notify;

-- ======================================================================
-- Automation settings (pause kill-switch + daily cap) + audit events
-- ======================================================================
CREATE TABLE IF NOT EXISTS automation_settings (
    tenant_id   TEXT PRIMARY KEY REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    paused      BOOLEAN NOT NULL DEFAULT false,
    paused_by   TEXT,
    paused_at   TIMESTAMPTZ,
    pause_reason TEXT NOT NULL DEFAULT ''
                CHECK (char_length(pause_reason) <= 500),
    daily_cap   INT NOT NULL DEFAULT 30 CHECK (daily_cap BETWEEN 1 AND 500),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO automation_settings (tenant_id) VALUES ('adiba')
ON CONFLICT (tenant_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS automation_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    event_key   TEXT NOT NULL
                CHECK (event_key ~ '^[A-Za-z0-9][A-Za-z0-9:._-]{1,160}$'),
    trigger_type TEXT NOT NULL
                CHECK (trigger_type IN ('gate_change','stale',
                    'queue_pressure','schedule','quality_fail',
                    'quick_dispatch','pause')),
    outcome     TEXT NOT NULL
                CHECK (outcome IN ('created','decision_card',
                    'skipped_paused','skipped_cap','skipped_duplicate',
                    'paused','resumed')),
    task_key    TEXT,
    decision_request_key TEXT,
    reason      TEXT NOT NULL DEFAULT ''
                CHECK (char_length(reason) <= 1000),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, event_key)
);
CREATE INDEX IF NOT EXISTS idx_automation_events_tenant_created
    ON automation_events (tenant_id, created_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_settings','automation_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    EXECUTE format($p$CREATE POLICY tenant_select_own ON %I FOR SELECT
        USING ((SELECT app_is_ops())
            OR ((SELECT app_owner_view())
                AND ((SELECT app_current_tenant()) IN ('all', '')
                     OR tenant_id = (SELECT app_current_tenant())))
            OR (tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_insert ON %I FOR INSERT
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_update ON %I FOR UPDATE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_delete ON %I FOR DELETE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
        EXECUTE format(
            'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
    END IF;
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_board_notify ON automation_settings;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON automation_settings FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON automation_events;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON automation_events FOR EACH ROW EXECUTE FUNCTION board_notify();

-- ======================================================================
-- Internal helpers (adiba_api-কে নয়)
-- ======================================================================
CREATE OR REPLACE FUNCTION automation_tier_c_text(p_text TEXT)
RETURNS BOOLEAN AS $$
    SELECT coalesce(p_text, '') ~*
      '(demo[[:space:]-]*(trade|trading|forward|live)|live[[:space:]-]*(trade|trading|money)|real[[:space:]-]*money|forward[[:space:]-]*test|account[[:space:]-]*(connect|connection|login)|risk[[:space:]-]*(change|increase|mandate)|mandate[[:space:]-]*change|place[[:space:]]+(a[[:space:]]+)?trade|execute[[:space:]]+(a[[:space:]]+)?trade|start[[:space:]]+(demo|live|trading))';
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION automation_record_event(
    p_tenant TEXT, p_event_key TEXT, p_trigger TEXT, p_outcome TEXT,
    p_task_key TEXT, p_decision_key TEXT, p_reason TEXT
) RETURNS VOID AS $$
BEGIN
    INSERT INTO automation_events
        (tenant_id, event_key, trigger_type, outcome, task_key,
         decision_request_key, reason)
    VALUES (p_tenant, left(p_event_key, 160), p_trigger, p_outcome,
            p_task_key, p_decision_key, left(coalesce(p_reason,''), 1000))
    ON CONFLICT (tenant_id, event_key) DO NOTHING;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- একটা auto task তৈরি (paused/cap/duplicate যাচাইসহ)।
-- ফেরত: created | duplicate | paused | cap
CREATE OR REPLACE FUNCTION automation_create_task(
    p_tenant TEXT, p_key TEXT, p_list TEXT, p_title TEXT,
    p_description TEXT, p_team_key TEXT, p_device TEXT, p_gate TEXT,
    p_priority TEXT, p_trigger TEXT, p_reason TEXT, p_source TEXT
) RETURNS TEXT AS $$
DECLARE
    v_paused BOOLEAN;
    v_cap INT;
    v_today INT;
    v_list_id UUID;
    v_team_name TEXT;
    v_task_id UUID;
    v_hour TEXT := to_char(now() AT TIME ZONE 'Asia/Dhaka',
                           'YYYYMMDDHH24');
BEGIN
    SELECT paused, daily_cap INTO v_paused, v_cap
      FROM automation_settings WHERE tenant_id = p_tenant;
    IF v_paused IS NULL THEN
        v_paused := false; v_cap := 30;
    END IF;
    IF EXISTS (SELECT 1 FROM tasks
                WHERE tenant_id = p_tenant AND task_key = p_key) THEN
        RETURN 'duplicate';
    END IF;
    IF v_paused THEN
        PERFORM automation_record_event(p_tenant,
            'paused:' || p_trigger || ':' || p_key || ':' || v_hour,
            p_trigger, 'skipped_paused', p_key, NULL,
            'Automation paused — not created: ' || p_reason);
        RETURN 'paused';
    END IF;
    -- Cap শুধু engine-এর নিজের তৈরি task গোনে; backfill করা
    -- ঐতিহাসিক stale escalation cap খাবে না।
    SELECT count(*) INTO v_today FROM tasks
     WHERE tenant_id = p_tenant AND origin = 'auto'
       AND created_by = 'automation-engine'
       AND (created_at AT TIME ZONE 'Asia/Dhaka')::date
           = (now() AT TIME ZONE 'Asia/Dhaka')::date;
    IF v_today >= v_cap THEN
        PERFORM automation_record_event(p_tenant,
            'cap:' || p_trigger || ':' || v_hour,
            p_trigger, 'skipped_cap', p_key, NULL,
            'Daily auto-task cap ' || v_cap || ' reached — not created: '
            || p_reason);
        RETURN 'cap';
    END IF;
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = p_tenant AND list_key = p_list;
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: %', p_list;
    END IF;
    SELECT name INTO v_team_name FROM teams
     WHERE tenant_id = p_tenant AND team_key = p_team_key;
    INSERT INTO tasks
        (tenant_id, task_key, list_id, title, description, status,
         assignee_team, team_id, device, gate, priority, progress_pct,
         source_ref, created_by, origin, trigger_type, trigger_reason)
    VALUES
        (p_tenant, p_key, v_list_id, left(p_title, 220),
         p_description, 'পাওয়া', coalesce(v_team_name, p_team_key),
         CASE WHEN v_team_name IS NULL THEN NULL ELSE p_team_key END,
         coalesce(p_device, 'multiple'), coalesce(p_gate, 'none'),
         coalesce(p_priority, 'normal'), 0, p_source,
         'automation-engine', 'auto', p_trigger, left(p_reason, 1000))
    ON CONFLICT (tenant_id, task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        RETURN 'duplicate';
    END IF;
    INSERT INTO chain_events
        (tenant_id, event_key, task_id, from_actor, to_actor,
         event_type, note, created_by)
    VALUES (p_tenant, p_key || ':auto-dispatch', v_task_id, 'Adiba',
            coalesce(v_team_name, p_team_key), 'dispatch',
            'Auto-created (' || p_trigger || '): ' || left(p_reason, 500),
            'automation-engine')
    ON CONFLICT (tenant_id, event_key) DO NOTHING;
    PERFORM automation_record_event(p_tenant,
        'created:' || p_key, p_trigger, 'created', p_key, NULL,
        p_reason);
    RETURN 'created';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Tier C: task নয়, শুধু Alex decision card।
CREATE OR REPLACE FUNCTION automation_decision_card(
    p_tenant TEXT, p_key TEXT, p_title TEXT, p_context TEXT,
    p_recommendation TEXT, p_trigger TEXT, p_reason TEXT
) RETURNS TEXT AS $$
DECLARE
    v_paused BOOLEAN;
    v_id UUID;
BEGIN
    SELECT paused INTO v_paused FROM automation_settings
     WHERE tenant_id = p_tenant;
    IF coalesce(v_paused, false) THEN
        PERFORM automation_record_event(p_tenant,
            'paused:' || p_trigger || ':' || p_key || ':'
            || to_char(now() AT TIME ZONE 'Asia/Dhaka', 'YYYYMMDDHH24'),
            p_trigger, 'skipped_paused', NULL, p_key,
            'Automation paused — decision card not created: ' || p_reason);
        RETURN 'paused';
    END IF;
    INSERT INTO decision_requests
        (tenant_id, request_key, project_key, title, context,
         recommendation, risk_note, tier, status, requested_by,
         created_by)
    VALUES (p_tenant, p_key, 'automation', left(p_title, 220),
            left(p_context, 2000), left(p_recommendation, 1000),
            'Tier C: automation never executes this. Demo Gate stays '
            || 'LOCKED until Alex approves explicitly.',
            'tier_c', 'pending', 'Automation engine',
            'automation-engine')
    ON CONFLICT (tenant_id, request_key) DO NOTHING
    RETURNING id INTO v_id;
    IF v_id IS NULL THEN
        RETURN 'duplicate';
    END IF;
    PERFORM automation_record_event(p_tenant,
        'decision:' || p_key, p_trigger, 'decision_card', NULL, p_key,
        p_reason);
    RETURN 'decision_card';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Trigger engine (ops/worker মাত্র)
-- ======================================================================
CREATE OR REPLACE FUNCTION run_automation_triggers(
    p_tenant TEXT DEFAULT 'adiba'
) RETURNS JSONB AS $$
DECLARE
    r RECORD;
    v_outcome TEXT;
    v_created INT := 0;
    v_cards INT := 0;
    v_skipped INT := 0;
    v_by_trigger JSONB := '{}'::jsonb;
    v_dhaka TIMESTAMP := now() AT TIME ZONE 'Asia/Dhaka';
    v_day TEXT := to_char(v_dhaka, 'YYYYMMDD');
    v_list TEXT;
    v_key TEXT;
    v_reason TEXT;
BEGIN
    IF p_tenant IS NULL OR p_tenant !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_tenant';
    END IF;
    INSERT INTO automation_settings (tenant_id) VALUES (p_tenant)
    ON CONFLICT (tenant_id) DO NOTHING;

    -- ১) Gate/state change: Mama verdict + next_action → prep task।
    --    READY_FOR_TEST বা Tier C ভাষা → শুধু decision card।
    FOR r IN
        SELECT mentor_id, gate, verdict, next_action, owner_team_key,
               ready_for_test, evidence_ref
          FROM mentor_gate_status
         WHERE tenant_id = p_tenant
           AND verdict ~* '(PASS|APPROVED|ACCEPTED)'
           AND verdict !~* '(FAIL|NOT[_ -]|REJECT)'
           AND coalesce(btrim(next_action), '') <> ''
    LOOP
        v_list := CASE r.mentor_id
            WHEN 'MENTOR-001' THEN 'mentor-01-main'
            WHEN 'MENTOR-002' THEN 'mentor-02-main'
            WHEN 'MENTOR-003' THEN 'mentor-03-main'
            ELSE 'operations-main' END;
        v_reason := 'Gate change: ' || r.mentor_id || ' ' || r.gate
            || ' verdict ' || r.verdict || '; next action: '
            || r.next_action;
        IF coalesce(r.ready_for_test, 0) > 0
           OR automation_tier_c_text(r.next_action) THEN
            v_key := 'auto-tierc-' || lower(r.mentor_id) || '-'
                || substr(md5(r.gate || '|' || r.verdict || '|'
                              || r.next_action), 1, 12);
            v_outcome := automation_decision_card(p_tenant, v_key,
                'Tier C decision needed: ' || r.mentor_id || ' '
                    || r.gate,
                v_reason || '. READY_FOR_TEST='
                    || coalesce(r.ready_for_test, 0)
                    || '. Automation created no task for this.',
                'Adiba recommends: review the evidence pack first; '
                    || 'approve only the exact scope you want.',
                'gate_change', v_reason);
        ELSE
            v_key := 'auto-gate-' || lower(r.mentor_id) || '-'
                || substr(md5(r.gate || '|' || r.verdict || '|'
                              || r.next_action), 1, 12);
            v_outcome := automation_create_task(p_tenant, v_key,
                v_list,
                'Gate next-action prep: ' || left(r.next_action, 160),
                'Why this exists: ' || v_reason
                    || E'\nEvidence: ' || coalesce(r.evidence_ref, '—')
                    || E'\nPrepare the next step with evidence pointers. '
                    || 'Check the project next-steps pipeline first — '
                    || 'if already covered there, close this with '
                    || 'evidence pointing to it instead of duplicating '
                    || 'work. Preparation only; Demo Gate LOCKED, '
                    || 'Tier C stays with Alex. We never give up: '
                    || 'blocker হলে BLOCKER-LOG + বিকল্প পথ।',
                coalesce(r.owner_team_key, 'planning'), 'multiple',
                'none', 'high', 'gate_change', v_reason,
                'automation:gate_change:' || r.mentor_id || ':'
                    || r.gate);
        END IF;
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome = 'decision_card' THEN v_cards := v_cards + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{gate_change}',
            to_jsonb(coalesce((v_by_trigger->>'gate_change')::int, 0)
                     + CASE WHEN v_outcome IN ('created','decision_card')
                            THEN 1 ELSE 0 END));
    END LOOP;

    -- ২) Stale: guard-এর একই key-তে safety-net (duplicate নয়)।
    FOR r IN
        SELECT task_key, title, status, assignee_team, team_id,
               device, updated_at,
               floor(extract(epoch FROM updated_at))::bigint AS epoch,
               round(extract(epoch FROM (now() - updated_at)) / 60)
                   AS age_min
          FROM tasks
         WHERE tenant_id = p_tenant
           AND status IN ('চলছে','verification')
           AND updated_at < now() - interval '30 minutes'
           AND coalesce(source_ref, '') NOT LIKE 'stale-task-guard:%'
           AND task_key NOT LIKE 'stale-escalation-%'
           AND coalesce(origin, 'manual') <> 'auto'
         ORDER BY updated_at
         LIMIT 20
    LOOP
        v_key := 'stale-escalation-' || substr(encode(sha256(
            convert_to(p_tenant || '|' || r.task_key || '|'
                       || r.epoch::text, 'UTF8')), 'hex'), 1, 20);
        v_reason := 'Stale task: [' || r.task_key || '] status '
            || r.status || ', no dashboard update for '
            || r.age_min || ' minutes (owner '
            || coalesce(r.assignee_team, 'unassigned') || ')';
        SELECT list_key INTO v_list FROM lists l
          JOIN tasks t ON t.list_id = l.id
         WHERE t.tenant_id = p_tenant AND t.task_key = r.task_key;
        v_outcome := automation_create_task(p_tenant, v_key,
            coalesce(v_list, 'operations-main'),
            '[STALE ' || r.age_min || 'm] ' || left(r.title, 180),
            'Why this exists: ' || v_reason
                || E'\nUpdate progress/status/evidence on the original '
                || 'task now. Done needs evidence; waiting goes to '
                || 'approval-waiting/parked; blocked needs a blocker '
                || 'with owner and deadline. The original is never '
                || 'auto-completed.',
            coalesce(r.team_id, 'monitoring'),
            coalesce(r.device, 'multiple'), 'none', 'high', 'stale',
            v_reason,
            'stale-task-guard:' || p_tenant || ':' || r.task_key
                || ':' || r.epoch::text);
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{stale}',
            to_jsonb(coalesce((v_by_trigger->>'stale')::int, 0)
                     + CASE WHEN v_outcome = 'created' THEN 1 ELSE 0 END));
    END LOOP;

    -- ৩) Queue pressure: team queue (পাওয়া+planning) > ৩ → HR task,
    --    প্রতি team প্রতিদিন সর্বোচ্চ একটা।
    FOR r IN
        SELECT team_id, count(*) AS queued
          FROM tasks
         WHERE tenant_id = p_tenant AND team_id IS NOT NULL
           AND status IN ('পাওয়া','planning')
           AND coalesce(origin, 'manual') <> 'auto'
         GROUP BY team_id HAVING count(*) > 3
         ORDER BY count(*) DESC LIMIT 10
    LOOP
        v_key := 'auto-queue-' || r.team_id || '-' || v_day;
        v_reason := 'Queue pressure: team ' || r.team_id || ' has '
            || r.queued || ' queued tasks (threshold >3)';
        v_outcome := automation_create_task(p_tenant, v_key,
            'operations-main',
            'Queue rebalance: ' || r.team_id || ' (' || r.queued
                || ' queued)',
            'Why this exists: ' || v_reason
                || E'\nHR Coordination: replica/rebalance decision in '
                || 'this tick — acknowledge with a plan, split the '
                || 'queue, or record a justified wait with owner and '
                || 'time. No unjustified pending.',
            'hr-coordination', 'VM', 'none', 'high',
            'queue_pressure', v_reason,
            'automation:queue_pressure:' || r.team_id);
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{queue_pressure}',
            to_jsonb(coalesce((v_by_trigger->>'queue_pressure')::int, 0)
                     + CASE WHEN v_outcome = 'created' THEN 1 ELSE 0 END));
    END LOOP;

    -- ৪) Schedule (Dhaka সকাল ৮টার পর; একই ধরনের open থাকলে নতুন নয়):
    --    daily report prep + backup verify; শনিবার calibration।
    IF extract(hour FROM v_dhaka) >= 8 THEN
        FOR r IN
            SELECT * FROM (VALUES
                ('daily-report', 'Daily report preparation',
                 'monitoring', 'VM', 'normal',
                 'Schedule: daily report is due today (Asia/Dhaka). '
                 || 'Compile running/pending/blocked/decision-needed '
                 || 'with evidence pointers; honest numbers only.'),
                ('backup-verify', 'Backup verification',
                 'devops-infrastructure', 'new_vps', 'normal',
                 'Schedule: daily backup verification is due today '
                 || '(Asia/Dhaka). Verify the latest backup exists '
                 || 'and record size/time evidence; a restore test '
                 || 'result beats a file listing.')
            ) AS s(kind, title, team, device, priority, detail)
        LOOP
            IF EXISTS (SELECT 1 FROM tasks
                        WHERE tenant_id = p_tenant
                          AND trigger_type = 'schedule'
                          AND source_ref = 'automation:schedule:'
                                           || r.kind
                          AND status <> 'সম্পন্ন') THEN
                CONTINUE;
            END IF;
            v_key := 'auto-schedule-' || r.kind || '-' || v_day;
            v_reason := 'Schedule trigger: ' || r.kind || ' for '
                || to_char(v_dhaka, 'YYYY-MM-DD') || ' (Asia/Dhaka)';
            v_outcome := automation_create_task(p_tenant, v_key,
                'operations-main', r.title || ' — '
                    || to_char(v_dhaka, 'YYYY-MM-DD'),
                'Why this exists: ' || v_reason || E'\n' || r.detail
                    || E'\nEvidence is required to complete this task.',
                r.team, r.device, 'none', r.priority, 'schedule',
                v_reason, 'automation:schedule:' || r.kind);
            IF v_outcome = 'created' THEN v_created := v_created + 1;
            ELSIF v_outcome IN ('paused','cap') THEN
                v_skipped := v_skipped + 1;
            END IF;
            v_by_trigger := jsonb_set(v_by_trigger, '{schedule}',
                to_jsonb(coalesce((v_by_trigger->>'schedule')::int, 0)
                         + CASE WHEN v_outcome = 'created'
                                THEN 1 ELSE 0 END));
        END LOOP;
        -- Weekly calibration (শনিবার = dow 6)
        IF extract(dow FROM v_dhaka) = 6
           AND NOT EXISTS (SELECT 1 FROM tasks
                            WHERE tenant_id = p_tenant
                              AND trigger_type = 'schedule'
                              AND source_ref =
                                  'automation:schedule:weekly-calibration'
                              AND status <> 'সম্পন্ন') THEN
            v_key := 'auto-schedule-weekly-calibration-' || v_day;
            v_reason := 'Schedule trigger: weekly calibration for '
                || to_char(v_dhaka, 'YYYY-MM-DD') || ' (Saturday, '
                || 'Asia/Dhaka)';
            v_outcome := automation_create_task(p_tenant, v_key,
                'operations-main',
                'Weekly calibration review — '
                    || to_char(v_dhaka, 'YYYY-MM-DD'),
                'Why this exists: ' || v_reason
                    || E'\nReview automation accuracy (right team?), '
                    || 'stale count, receipt-less packs, gate wait; '
                    || 'record the numbers with evidence. '
                    || 'Calibration target date: 2026-12-12.',
                'qa-scientific-validation', 'VM', 'none', 'normal',
                'schedule', v_reason,
                'automation:schedule:weekly-calibration');
            IF v_outcome = 'created' THEN v_created := v_created + 1;
            ELSIF v_outcome IN ('paused','cap') THEN
                v_skipped := v_skipped + 1;
            END IF;
            v_by_trigger := jsonb_set(v_by_trigger, '{schedule}',
                to_jsonb(coalesce((v_by_trigger->>'schedule')::int, 0)
                         + CASE WHEN v_outcome = 'created'
                                THEN 1 ELSE 0 END));
        END IF;
    END IF;

    -- ৫) Quality FAIL: board signal convention — source_ref
    --    'quality-gate:%FAIL%' বা title-এ bugfind/quality + FAIL,
    --    শেষ ৭ দিন, auto task নিজে নয় → fix task (original team)।
    --    একই team-এ ৭ দিনে ≥২ FAIL → root-cause task (সাপ্তাহিক)।
    FOR r IN
        SELECT task_key, title, team_id, assignee_team,
               floor(extract(epoch FROM updated_at))::bigint AS epoch
          FROM tasks
         WHERE tenant_id = p_tenant
           AND status <> 'সম্পন্ন'
           AND coalesce(origin, 'manual') <> 'auto'
           AND created_at > now() - interval '7 days'
           AND (coalesce(source_ref, '') ILIKE 'quality-gate:%FAIL%'
                OR (title ~* '(bugfind|quality)'
                    AND title ~* '\mFAIL\M'))
         ORDER BY created_at DESC LIMIT 10
    LOOP
        v_key := 'auto-quality-fix-' || substr(md5(
            r.task_key || '|' || r.epoch::text), 1, 16);
        v_reason := 'Quality FAIL on [' || r.task_key || '] '
            || left(r.title, 140);
        SELECT list_key INTO v_list FROM lists l
          JOIN tasks t ON t.list_id = l.id
         WHERE t.tenant_id = p_tenant AND t.task_key = r.task_key;
        v_outcome := automation_create_task(p_tenant, v_key,
            coalesce(v_list, 'backend-main'),
            'Fix quality FAIL: ' || left(r.title, 170),
            'Why this exists: ' || v_reason
                || E'\nQuality Gate loop: bugfind → review → fix → '
                || 're-verify. Done needs re-verify PASS evidence; '
                || 'the FAIL task closes only with that evidence.',
            coalesce(r.team_id, 'quality-gate'), 'multiple', 'none',
            'high', 'quality_fail', v_reason,
            'automation:quality_fail:' || r.task_key);
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{quality_fail}',
            to_jsonb(coalesce((v_by_trigger->>'quality_fail')::int, 0)
                     + CASE WHEN v_outcome = 'created' THEN 1 ELSE 0 END));
    END LOOP;
    FOR r IN
        SELECT team_id, count(*) AS fails
          FROM tasks
         WHERE tenant_id = p_tenant AND team_id IS NOT NULL
           AND status <> 'সম্পন্ন'
           AND coalesce(origin, 'manual') <> 'auto'
           AND created_at > now() - interval '7 days'
           AND (coalesce(source_ref, '') ILIKE 'quality-gate:%FAIL%'
                OR (title ~* '(bugfind|quality)'
                    AND title ~* '\mFAIL\M'))
         GROUP BY team_id HAVING count(*) >= 2
         LIMIT 5
    LOOP
        v_key := 'auto-quality-rootcause-' || r.team_id || '-'
            || to_char(v_dhaka, 'IYYY-IW');
        v_reason := 'Repeat quality FAIL: team ' || r.team_id
            || ' has ' || r.fails || ' FAIL tasks in 7 days';
        v_outcome := automation_create_task(p_tenant, v_key,
            'backend-main',
            'Root-cause review: repeat quality FAIL in ' || r.team_id,
            'Why this exists: ' || v_reason
                || E'\nFind the common cause, fix the process (not '
                || 'only the instances), and record evidence.',
            'quality-gate', 'VM', 'none', 'high', 'quality_fail',
            v_reason, 'automation:quality_fail:rootcause:'
                || r.team_id);
        IF v_outcome = 'created' THEN v_created := v_created + 1;
        ELSIF v_outcome IN ('paused','cap') THEN
            v_skipped := v_skipped + 1;
        END IF;
        v_by_trigger := jsonb_set(v_by_trigger, '{quality_fail}',
            to_jsonb(coalesce((v_by_trigger->>'quality_fail')::int, 0)
                     + CASE WHEN v_outcome = 'created' THEN 1 ELSE 0 END));
    END LOOP;

    RETURN jsonb_build_object(
        'tenant', p_tenant,
        'paused', (SELECT paused FROM automation_settings
                    WHERE tenant_id = p_tenant),
        'created', v_created, 'decision_cards', v_cards,
        'skipped_paused_or_cap', v_skipped,
        'by_trigger', v_by_trigger,
        'ran_at', now());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Quick dispatch দরজা (Alex owner session মাত্র)
-- ======================================================================
CREATE OR REPLACE FUNCTION quick_dispatch_task(
    p_title TEXT, p_detail TEXT DEFAULT '',
    p_team_key TEXT DEFAULT NULL, p_priority TEXT DEFAULT 'normal',
    p_list_key TEXT DEFAULT 'operations-main'
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_title TEXT := btrim(coalesce(p_title, ''));
    v_detail TEXT := btrim(coalesce(p_detail, ''));
    v_team TEXT := nullif(btrim(coalesce(p_team_key, '')), '');
    v_team_name TEXT;
    v_priority TEXT := coalesce(nullif(p_priority, ''), 'normal');
    v_list TEXT := coalesce(nullif(p_list_key, ''), 'operations-main');
    v_list_id UUID;
    v_key TEXT;
    v_task_id UUID;
    v_tier_c BOOLEAN;
    v_routed_by TEXT := 'alex-choice';
    v_hay TEXT;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF current_setting('app.actor', true) IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF char_length(v_title) NOT BETWEEN 3 AND 200
       OR char_length(v_detail) > 2000 THEN
        RAISE EXCEPTION 'invalid_dispatch_text';
    END IF;
    IF (v_title || ' ' || v_detail) ~*
       '(password|passwd|api[_-]?key|secret|private[_-]?key|BEGIN [A-Z ]*PRIVATE|sk-[A-Za-z0-9]{16,})' THEN
        RAISE EXCEPTION 'secret_like_text';
    END IF;
    IF v_priority NOT IN ('low','normal','high','urgent') THEN
        RAISE EXCEPTION 'invalid_priority';
    END IF;
    IF v_list NOT IN ('mentor-01-main','mentor-02-main',
                      'mentor-03-main','strategy-main','backend-main',
                      'operations-main','owner-decisions') THEN
        RAISE EXCEPTION 'invalid_list';
    END IF;
    -- Team না বাছলে keyword routing (Jamal harness-এর প্রথম ধাপ;
    -- receipt-এ routed team স্পষ্ট, Alex চাইলে বদলাতে পারবেন)।
    IF v_team IS NULL THEN
        v_routed_by := 'keyword';
        v_hay := lower(v_title || ' ' || v_detail);
        v_team := CASE
            WHEN v_hay ~ '(dashboard|frontend|ui|ux|kanban|theme)'
                THEN 'frontend'
            WHEN v_hay ~ '(backend|api|database|postgres|migration)'
                THEN 'backend'
            WHEN v_hay ~ '(mentor[ -]?0?1|ict|inner circle)'
                THEN 'mentor-01-team'
            WHEN v_hay ~ '(mentor[ -]?0?2|rayner)'
                THEN 'mentor-02-team'
            WHEN v_hay ~ '(mentor[ -]?0?3|trading channel)'
                THEN 'mentor-03-team'
            WHEN v_hay ~ '(strategy|backtest|spec|pre-?registration)'
                THEN 'strategy-builder'
            WHEN v_hay ~ '(research|transcript|evidence search)'
                THEN 'research'
            WHEN v_hay ~ '(server|vps|deploy|backup|docker|infra)'
                THEN 'devops-infrastructure'
            WHEN v_hay ~ '(security|audit|token|rls)'
                THEN 'security'
            WHEN v_hay ~ '(quality|bug|test|verify|verification)'
                THEN 'quality-gate'
            WHEN v_hay ~ '(android|mobile app)' THEN 'android-application'
            ELSE 'planning' END;
    END IF;
    SELECT name INTO v_team_name FROM teams
     WHERE tenant_id = v_tenant AND team_key = v_team;
    IF v_team_name IS NULL THEN
        RAISE EXCEPTION 'team_not_found: %', v_team;
    END IF;
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = v_tenant AND list_key = v_list;
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: %', v_list;
    END IF;
    v_tier_c := automation_tier_c_text(v_title || ' ' || v_detail);
    v_key := 'alex-dispatch-' || to_char(now() AT TIME ZONE 'Asia/Dhaka',
                                         'YYYYMMDDHH24MISS')
             || '-' || substr(md5(v_title || '|' || v_detail || '|'
                                  || clock_timestamp()::text), 1, 8);
    INSERT INTO tasks
        (tenant_id, task_key, list_id, title, description, status,
         assignee_team, team_id, device, gate, priority, progress_pct,
         source_ref, created_by, origin, trigger_type, trigger_reason)
    VALUES
        (v_tenant, v_key, v_list_id, v_title,
         coalesce(nullif(v_detail, ''), '')
             || CASE WHEN v_detail = '' THEN '' ELSE E'\n' END
             || '[Quick dispatch by Alex from the dashboard. '
             || 'Adiba/Jamal harness: planning + context, then the '
             || 'team executes; evidence required to complete. '
             || CASE WHEN v_tier_c
                     THEN 'Tier C language detected: execution waits '
                          || 'for Alex Tier C approval (decision card '
                          || 'created). Dispatch is not Tier C approval.'
                     ELSE 'Preparation/execution within approved scope; '
                          || 'Tier C stays with Alex.' END
             || ' We never give up: blocker হলে BLOCKER-LOG + '
             || 'বিকল্প পথ।]',
         CASE WHEN v_tier_c THEN 'অনুমোদন-অপেক্ষা' ELSE 'পাওয়া' END,
         v_team_name, v_team, 'multiple',
         CASE WHEN v_tier_c THEN 'alex_tier_c' ELSE 'none' END,
         v_priority, 0, 'dashboard:quick-dispatch', 'Alex',
         'alex_dispatch', 'quick_dispatch',
         'Alex dispatched this from the dashboard quick-dispatch box; '
             || 'routed to ' || v_team_name || ' (' || v_routed_by
             || ')')
    RETURNING id INTO v_task_id;
    INSERT INTO chain_events
        (tenant_id, event_key, task_id, from_actor, to_actor,
         event_type, note, created_by)
    VALUES
        (v_tenant, v_key || ':alex-adiba', v_task_id, 'Alex', 'Adiba',
         'dispatch', 'Quick dispatch from dashboard', 'dashboard'),
        (v_tenant, v_key || ':adiba-team', v_task_id, 'Adiba',
         v_team_name, 'dispatch',
         'Adiba routed to ' || v_team_name || ' (' || v_routed_by
             || ') — harness with planning/context before execution',
         'dashboard')
    ON CONFLICT (tenant_id, event_key) DO NOTHING;
    -- Receipt সঙ্গে সঙ্গে: Adiba পেয়েছেন, কোন team-এ গেছে।
    INSERT INTO receipts
        (tenant_id, receipt_key, task_id, recipient, submission_id,
         submitted_at, note, created_by)
    VALUES (v_tenant, 'quick-dispatch:' || v_key, v_task_id, 'Adiba',
            v_key, now(),
            'Received by Adiba; routed to ' || v_team_name
                || ' (' || v_routed_by || ')'
                || CASE WHEN v_tier_c
                        THEN '; Tier C — waiting for Alex approval'
                        ELSE '' END,
            'dashboard')
    ON CONFLICT (tenant_id, receipt_key) DO NOTHING;
    IF v_tier_c THEN
        INSERT INTO decision_requests
            (tenant_id, request_key, task_id, project_key, title,
             context, recommendation, risk_note, tier, status,
             requested_by, created_by)
        VALUES (v_tenant, 'tierc-' || v_key, v_task_id, 'automation',
                'Tier C approval: ' || left(v_title, 160),
                'Alex quick-dispatch contained Tier C language. '
                    || 'Task ' || v_key || ' is parked at the Tier C '
                    || 'gate; nothing executes until this decision.',
                'Adiba recommends: approve only the exact scope, '
                    || 'or reject and re-dispatch as preparation work.',
                'Demo Gate LOCKED until explicit Tier C approval.',
                'tier_c', 'pending', 'Adiba', 'dashboard')
        ON CONFLICT (tenant_id, request_key) DO NOTHING;
    END IF;
    PERFORM automation_record_event(v_tenant, 'created:' || v_key,
        'quick_dispatch', 'created', v_key,
        CASE WHEN v_tier_c THEN 'tierc-' || v_key END,
        'Alex quick dispatch → ' || v_team_name
            || CASE WHEN v_tier_c THEN ' (Tier C gate)' ELSE '' END);
    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (v_tenant, 'Alex', 'QUICK_DISPATCH', 'tasks', v_key,
            NULL,
            jsonb_build_object('team', v_team, 'tier_c', v_tier_c,
                               'routed_by', v_routed_by),
            now(), 'dashboard');
    RETURN jsonb_build_object(
        'board_task_key', v_key, 'title', v_title,
        'owner_team', v_team_name, 'team_key', v_team,
        'routed_by', v_routed_by, 'tier_c', v_tier_c,
        'status', CASE WHEN v_tier_c THEN 'waiting_tier_c'
                       ELSE 'dispatched' END,
        'receipt', 'Received by Adiba; routed to ' || v_team_name,
        'decision_request_key',
            CASE WHEN v_tier_c THEN 'tierc-' || v_key END);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Pause kill-switch দরজা (Alex/Adiba)
-- ======================================================================
CREATE OR REPLACE FUNCTION set_automation_pause(
    p_paused BOOLEAN, p_reason TEXT DEFAULT ''
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor NOT IN ('Alex','Adiba') THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_paused IS NULL OR char_length(coalesce(p_reason,'')) > 500 THEN
        RAISE EXCEPTION 'invalid_pause_input';
    END IF;
    INSERT INTO automation_settings (tenant_id) VALUES (v_tenant)
    ON CONFLICT (tenant_id) DO NOTHING;
    UPDATE automation_settings
       SET paused = p_paused,
           paused_by = CASE WHEN p_paused THEN v_actor END,
           paused_at = CASE WHEN p_paused THEN now() END,
           pause_reason = CASE WHEN p_paused
                               THEN coalesce(p_reason,'') ELSE '' END,
           updated_at = now()
     WHERE tenant_id = v_tenant;
    PERFORM automation_record_event(v_tenant,
        'pause:' || to_char(clock_timestamp() AT TIME ZONE 'Asia/Dhaka',
                            'YYYYMMDDHH24MISS')
            || ':' || substr(md5(clock_timestamp()::text), 1, 8),
        'pause', CASE WHEN p_paused THEN 'paused' ELSE 'resumed' END,
        NULL, NULL,
        CASE WHEN p_paused
             THEN 'Automation paused by ' || v_actor || ': '
                  || coalesce(p_reason,'')
             ELSE 'Automation resumed by ' || v_actor END);
    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (v_tenant, v_actor,
            CASE WHEN p_paused THEN 'AUTOMATION_PAUSED'
                 ELSE 'AUTOMATION_RESUMED' END,
            'automation_settings', v_tenant, NULL,
            jsonb_build_object('paused', p_paused,
                               'reason', coalesce(p_reason,'')),
            now(), 'dashboard');
    RETURN jsonb_build_object('paused', p_paused, 'by', v_actor,
                              'reason', coalesce(p_reason,''));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION automation_tier_c_text(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION automation_record_event(TEXT,TEXT,TEXT,TEXT,
    TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION automation_create_task(TEXT,TEXT,TEXT,TEXT,TEXT,
    TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION automation_decision_card(TEXT,TEXT,TEXT,TEXT,
    TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION run_automation_triggers(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION quick_dispatch_task(TEXT,TEXT,TEXT,TEXT,TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION set_automation_pause(BOOLEAN,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            quick_dispatch_task(TEXT,TEXT,TEXT,TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION set_automation_pause(BOOLEAN,TEXT)
            TO adiba_api;
        -- Trigger engine ইচ্ছে করেই adiba_api-কে নয় (ops/worker)।
        REVOKE EXECUTE ON FUNCTION run_automation_triggers(TEXT)
            FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION automation_create_task(TEXT,TEXT,
            TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT)
            FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION automation_decision_card(TEXT,TEXT,
            TEXT,TEXT,TEXT,TEXT,TEXT) FROM adiba_api;
    END IF;
END $$;

COMMIT;
