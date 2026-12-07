-- 0024_goal_page.sql — Goal page upgrade (Alex 2026-12-05 18:27 +06,
-- addition 18:29 monthly→weekly→daily)
-- Planning: teams/planning/GOAL-PAGE-UPGRADE-PLANNING-2026-12-05.md
-- Seed উৎস: teams/owner-advisory/FOUNDER-OFFICE-BRIEF-2026-12-05.md +
-- OWNER-ADVISORY-TEAM-CHARTER.md (১০ role)।
--
-- সৎ সংখ্যা: validated Engine 0, Demo trade 0, revenue $0,
-- READY_FOR_TEST 0, Demo Gate LOCKED। Fabricated profit/progress নেই।
-- Click-dispatch = শুধু board-এ preparation task; কখনো trade/Demo/
-- money নয়। Tier C (decision-prep) task-ও শুধু সিদ্ধান্ত-প্রস্তুতি।
--
-- নকশা (0010/0013/0022 pattern):
-- * সব table tenant_id ('adiba' seed) + FORCE RLS (own/owner/ops
--   SELECT; লেখা ops বা নিজের tenant, owner_view on হলে read-only)।
-- * adiba_api শুধু SELECT + dispatch_goal_task() EXECUTE (সরু
--   SECURITY DEFINER দরজা, owner actor='Alex' বাধ্যতামূলক)।
-- * dispatch idempotent: দ্বিতীয় click-এ একই board task ফেরত।
-- * Auto-generation cadence: monthly মাসের ১ তারিখ, weekly শনিবার,
--   daily সকাল (Dhaka) — generate_goal_plan() parent item থেকে
--   child stub তৈরি করে (source-এ 'needs curation' স্পষ্ট; ভুয়া কাজ
--   নয়)। Cron-ready script: backend/worker/goal_plan_generate.py।
--   Function adiba_api-কে দেওয়া হয় না — ops/cron (adiba) চালায়।
-- Idempotent: IF NOT EXISTS / ON CONFLICT curated-field update
-- (dispatch state overwrite হয় না)।
BEGIN;

CREATE TABLE IF NOT EXISTS goal_roadmap_steps (
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    step_key    TEXT NOT NULL
                CHECK (step_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    sort_order  INT NOT NULL DEFAULT 0,
    title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 160),
    description TEXT NOT NULL DEFAULT ''
                CHECK (char_length(description) <= 1000),
    status      TEXT NOT NULL DEFAULT 'upcoming'
                CHECK (status IN ('done','current','upcoming','locked')),
    evidence    TEXT NOT NULL DEFAULT ''
                CHECK (char_length(evidence) <= 500),
    gate_note   TEXT NOT NULL DEFAULT ''
                CHECK (char_length(gate_note) <= 300),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, step_key)
);

CREATE TABLE IF NOT EXISTS goal_founder_office (
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    role_key    TEXT NOT NULL
                CHECK (role_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    sort_order  INT NOT NULL DEFAULT 0,
    role_name   TEXT NOT NULL CHECK (char_length(role_name) BETWEEN 1 AND 80),
    layer       TEXT NOT NULL DEFAULT ''
                CHECK (char_length(layer) <= 80),
    doing_now   TEXT NOT NULL DEFAULT ''
                CHECK (char_length(doing_now) <= 1000),
    cadence     TEXT NOT NULL DEFAULT ''
                CHECK (char_length(cadence) <= 200),
    next_output TEXT NOT NULL DEFAULT ''
                CHECK (char_length(next_output) <= 500),
    status      TEXT NOT NULL DEFAULT 'active'
                CHECK (status IN ('active','starting','waiting')),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, role_key)
);

CREATE TABLE IF NOT EXISTS goal_recommendations (
    tenant_id   TEXT NOT NULL REFERENCES tenants(slug)
                ON DELETE RESTRICT ON UPDATE CASCADE,
    rec_key     TEXT NOT NULL
                CHECK (rec_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    sort_order  INT NOT NULL DEFAULT 0,
    title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    detail      TEXT NOT NULL DEFAULT ''
                CHECK (char_length(detail) <= 1000),
    evidence    TEXT NOT NULL DEFAULT ''
                CHECK (char_length(evidence) <= 500),
    source_team TEXT NOT NULL DEFAULT 'Founder Office'
                CHECK (char_length(source_team) BETWEEN 1 AND 60),
    priority    TEXT NOT NULL DEFAULT 'normal'
                CHECK (priority IN ('low','normal','high','urgent')),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, rec_key)
);

CREATE TABLE IF NOT EXISTS goal_tasks (
    tenant_id      TEXT NOT NULL REFERENCES tenants(slug)
                   ON DELETE RESTRICT ON UPDATE CASCADE,
    task_key       TEXT NOT NULL
                   CHECK (task_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    sort_order     INT NOT NULL DEFAULT 0,
    title          TEXT NOT NULL
                   CHECK (char_length(title) BETWEEN 1 AND 200),
    why            TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(why) <= 1000),
    category       TEXT NOT NULL DEFAULT 'needed'
                   CHECK (category IN ('needed','setup','decision-prep')),
    owner_team     TEXT NOT NULL
                   CHECK (owner_team ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    priority       TEXT NOT NULL DEFAULT 'normal'
                   CHECK (priority IN ('low','normal','high','urgent')),
    status         TEXT NOT NULL DEFAULT 'available'
                   CHECK (status IN ('available','dispatched')),
    board_task_key TEXT,
    dispatched_at  TIMESTAMPTZ,
    dispatched_by  TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, task_key),
    CHECK (status <> 'dispatched' OR board_task_key IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS goal_plan_items (
    tenant_id      TEXT NOT NULL REFERENCES tenants(slug)
                   ON DELETE RESTRICT ON UPDATE CASCADE,
    item_key       TEXT NOT NULL
                   CHECK (item_key ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
    period         TEXT NOT NULL
                   CHECK (period IN ('month','week','day')),
    parent_key     TEXT,
    period_label   TEXT NOT NULL
                   CHECK (char_length(period_label) BETWEEN 1 AND 40),
    sort_order     INT NOT NULL DEFAULT 0,
    title          TEXT NOT NULL
                   CHECK (char_length(title) BETWEEN 1 AND 200),
    detail         TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(detail) <= 1000),
    owner_team     TEXT NOT NULL
                   CHECK (owner_team ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    status         TEXT NOT NULL DEFAULT 'available'
                   CHECK (status IN ('available','dispatched','done')),
    due_label      TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(due_label) <= 80),
    source         TEXT NOT NULL DEFAULT 'planning'
                   CHECK (char_length(source) BETWEEN 1 AND 80),
    priority       TEXT NOT NULL DEFAULT 'normal'
                   CHECK (priority IN ('low','normal','high','urgent')),
    board_task_key TEXT,
    dispatched_at  TIMESTAMPTZ,
    dispatched_by  TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, item_key),
    CHECK (status <> 'dispatched' OR board_task_key IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_goal_plan_tenant_period
    ON goal_plan_items (tenant_id, period, period_label, sort_order);

-- ======================================================================
-- RLS (0022 pattern) + adiba_api read-only
-- ======================================================================
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['goal_roadmap_steps','goal_founder_office',
      'goal_recommendations','goal_tasks','goal_plan_items'] LOOP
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

DROP TRIGGER IF EXISTS trg_board_notify ON goal_tasks;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON goal_tasks FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON goal_plan_items;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON goal_plan_items FOR EACH ROW EXECUTE FUNCTION board_notify();

-- ======================================================================
-- Seed: roadmap (সৎ অবস্থা 2026-12-05)
-- ======================================================================
INSERT INTO goal_roadmap_steps
    (tenant_id, step_key, sort_order, title, description, status,
     evidence, gate_note) VALUES
 ('adiba','mentor-validation',1,'Mentor validation',
  'Extract each mentor''s real execution faithfully: transcripts, rules, candidate register, fidelity checks. No engine exists until the rules are mechanical and verified.',
  'current',
  'Mentor 01 pilot kappa 0.871 PASS; Mentor 02 holdout freeze; Mentor 03 Batch A 10/10. READY_FOR_TEST = 0.',
  'Mama gate on medium/large packs'),
 ('adiba','spec-freeze',2,'Spec freeze',
  'Freeze one canonical strategy spec per mentor: entry, stop, exit, risk — parameters marked as ours where the mentor did not state them.',
  'upcoming',
  'Mentor 02 spec freeze approved with conditions (2026-12-05); canonical spec still being formalized.',
  'Mama approval with conditions'),
 ('adiba','pre-registration',3,'Pre-registration',
  'Lock hypothesis, trial cap and pass/fail criteria before any test runs, so results cannot be cherry-picked.',
  'locked','Not started. No strategy is READY_FOR_TEST yet.',
  'Pre-registration lock; no tuning after'),
 ('adiba','backtest',4,'Backtest',
  'Run the frozen spec on historical data with realistic cost (spread, commission, slippage) and out-of-sample checks.',
  'locked','Backtest harness exists (synthetic smoke PASS); no real strategy run yet.',
  'Cost calibration must be ready first'),
 ('adiba','shadow',5,'Shadow observation',
  'Watch the qualified engine on live market data without placing any order; compare signals against the backtest.',
  'locked','Not started. Engine count = 0.',
  'No orders in shadow mode'),
 ('adiba','demo',6,'Demo forward test',
  'Only a qualified engine, only with Alex''s explicit Tier C approval, on the Pro Demo account. Demo Gate stays LOCKED until then.',
  'locked','Demo trades = 0. Demo Gate LOCKED.',
  'Alex Tier C approval required'),
 ('adiba','portfolio-scale',7,'Portfolio scale',
  'Combine proven engines into a portfolio with per-engine risk limits and kill-switch discipline.',
  'locked','Revenue = $0 today. Nothing to scale yet.',
  'Alex Tier C for any real-money step'),
 ('adiba','dream-100k',8,'Dream: $100K / month',
  'Alex''s dream of $100,000 monthly revenue from a profitable portfolio. Aspirational — a direction, not a promise.',
  'locked','Master Goal first: $500K in 6 months (Dec 2026–Jun 2027), aspirational.',
  'Honest numbers only, always')
ON CONFLICT (tenant_id, step_key) DO UPDATE SET
  sort_order=EXCLUDED.sort_order, title=EXCLUDED.title,
  description=EXCLUDED.description, status=EXCLUDED.status,
  evidence=EXCLUDED.evidence, gate_note=EXCLUDED.gate_note,
  updated_at=now();

-- ======================================================================
-- Seed: Founder Office ১০ role (charter + brief; সৎ: প্রথম brief
-- 2026-12-05, daily cadence এখন থেকে বাঁধা — আগের daily brief হয়নি)
-- ======================================================================
INSERT INTO goal_founder_office
    (tenant_id, role_key, sort_order, role_name, layer, doing_now,
     cadence, next_output, status) VALUES
 ('adiba','owner-researcher',1,'Owner Researcher','Alex',
  'Learning how Alex thinks from his own words and decisions only — no surveillance, no outside digging.',
  'After every important call / decision',
  'Owner profile update for Adiba','starting'),
 ('adiba','mentor-coach',2,'Mentor / Coach','Alex',
  'Pre-decision questions and discipline checks, argument-based, no yes-man.',
  'Weekly + before big decisions',
  'Saturday coaching note','starting'),
 ('adiba','dream-keeper',3,'Desire / Dream Keeper','Alex',
  'Keeps the $100K/month dream and $500K master goal broken into monthly, weekly and daily steps.',
  'Weekly review',
  'Dream register progress update (Saturday)','starting'),
 ('adiba','guide',4,'Guide','Alex',
  'Top-3 priorities from the first Founder Office brief: mentor critical path, Mama queue drain, save Alex''s time.',
  'Weekly (Saturday)',
  'Weekly direction note with stop-doing list','active'),
 ('adiba','business-thinker',5,'Business Thinker','Business & Engine',
  'Honest business math: Engine 0, Demo 0, revenue $0 — the $500K goal is aspirational until an edge is proven.',
  'Weekly + monthly (28th full note)',
  'Business note in Saturday brief','starting'),
 ('adiba','engine-thinker',6,'Engine Thinker','Business & Engine',
  'Watching which mentor path can become the first engine; never changes trading logic itself.',
  'Weekly + when engine results arrive',
  'Engine note: what advances, what stops, why','starting'),
 ('adiba','project-thinker',7,'Project Thinker','Business & Engine',
  'One card per project (Mentor 01/02/03): state, next step, continue/pivot recommendation.',
  'Every 2 days',
  'Project cards for the three mentors','starting'),
 ('adiba','idea-scout',8,'Idea Scout','Outside world & report',
  'Max 3 ideas a week with cost/benefit/risk — no noise, no scope explosion.',
  'Weekly',
  'Idea cards (max 3)','starting'),
 ('adiba','internet-watcher',9,'Internet Watcher','Outside world & report',
  'Daily light scan for verified new tools/methods; one new thing in the daily brief, with sources.',
  'Daily scan, weekly selection',
  'One verified new thing per daily brief','starting'),
 ('adiba','reporter',10,'Reporter','Outside world & report',
  'Team status in Alex''s language; numbers come from Monitoring, never invented. First brief delivered 2026-12-05; daily brief cadence starts now.',
  'Daily brief 11:00 + weekly',
  'Daily brief section at 11:00 summary','active')
ON CONFLICT (tenant_id, role_key) DO UPDATE SET
  sort_order=EXCLUDED.sort_order, role_name=EXCLUDED.role_name,
  layer=EXCLUDED.layer, doing_now=EXCLUDED.doing_now,
  cadence=EXCLUDED.cadence, next_output=EXCLUDED.next_output,
  status=EXCLUDED.status, updated_at=now();

-- ======================================================================
-- Seed: recommendations (source teamসহ, evidenceসহ)
-- ======================================================================
INSERT INTO goal_recommendations
    (tenant_id, rec_key, sort_order, title, detail, evidence,
     source_team, priority) VALUES
 ('adiba','mentor-critical-path',1,'Protect the mentor critical path',
  'Dashboard and infra do not move the dream while Engine = 0. Mentor 02 closure to spec to pre-registration is the only revenue path; mentor work gets first claim on capacity.',
  'Founder Office brief 2026-12-05, priority 1; READY_FOR_TEST = 0',
  'Founder Office','urgent'),
 ('adiba','mama-queue-drain',2,'Drain the Mama verdict queue',
  'Verdict latency is the current bottleneck. Keep preparation ready so a verdict turns into dispatch the same hour; use the SLA timeout path instead of silent waiting.',
  'Founder Office brief 2026-12-05, priority 2; SLA medium 12h / large 24h',
  'Founder Office','high'),
 ('adiba','save-alex-time',3,'Save Alex''s time',
  'Decision Inbox carries only real decisions; everything else is Adiba and the teams. Decision fatigue slows the whole system.',
  'Founder Office brief 2026-12-05, priority 3',
  'Founder Office','high'),
 ('adiba','cost-calibration-prep',4,'Prepare the cost-calibration decision',
  'Backtest honesty depends on spread/commission/slippage. Prepare the decision pack now so Alex can decide before the Demo stage; no account change without him.',
  'Cost calibration NOT READY; Pro Demo cannot calibrate Raw commission',
  'Research','high'),
 ('adiba','no-new-expansion',5,'No new team/infra expansion for now',
  'Stop-doing list: no new teams, no free-compute expansion, Nautilus execution stays parked. Focus beats scope.',
  'Founder Office brief 2026-12-05, stop-doing list',
  'Founder Office','normal'),
 ('adiba','founder-cadence',6,'Hold the Founder Office cadence',
  'Daily brief at 11:00, Saturday weekly direction + dream progress, monthly note on the 28th. The first brief admitted the earlier gap; cadence is now bound.',
  'FOUNDER-OFFICE-BRIEF-2026-12-05; charter section 4',
  'Founder Office','normal'),
 ('adiba','evidence-before-claims',7,'Evidence before any profit claim',
  'No strategy claim without pre-registration, cost-realistic backtest and fidelity holdout. A 50% win-rate strategy is fine; an unproven one is not.',
  'Mentor 02 conditions: 24-trial cap, holdout >= 40 decision points, blind double labeling',
  'Research','high')
ON CONFLICT (tenant_id, rec_key) DO UPDATE SET
  sort_order=EXCLUDED.sort_order, title=EXCLUDED.title,
  detail=EXCLUDED.detail, evidence=EXCLUDED.evidence,
  source_team=EXCLUDED.source_team, priority=EXCLUDED.priority,
  updated_at=now();

-- ======================================================================
-- Seed: pre-created tasks (dispatch state overwrite নয়)
-- ======================================================================
INSERT INTO goal_tasks
    (tenant_id, task_key, sort_order, title, why, category,
     owner_team, priority) VALUES
 ('adiba','mentor01-mechanical-rules',1,
  'Mentor 01: mechanical rule definitions',
  'Candidate register exists but stop/invalidation is still blocked; without mechanical rules there is no spec and no test.',
  'needed','mentor-01-team','high'),
 ('adiba','mentor02-holdout-labeling',2,
  'Mentor 02: fidelity holdout labeling prep',
  'Mama condition: at least 40 untouched decision points including 10 negative/no-trade, blind double labeling, no tuning on holdout.',
  'needed','qa-scientific-validation','high'),
 ('adiba','mentor03-caption-probe-plan',3,
  'Mentor 03: caption fetch cooldown probe plan',
  'Caption fetch parked after HTTP 429. Plan one probe after cooldown, stop on first 429 — no cookie or bypass.',
  'setup','data-engineering','normal'),
 ('adiba','mama-queue-sla-tracking',4,
  'Mama queue: SLA tracking and escalation prep',
  'Verdict latency is the bottleneck; every pack needs age, SLA deadline and same-hour dispatch prep when a verdict lands.',
  'needed','planning','high'),
 ('adiba','cost-calibration-decision-pack',5,
  'Cost calibration decision pack for Alex',
  'Prepare options and numbers for the Raw Spread / commission decision. Preparation only — account change is Alex Tier C.',
  'decision-prep','risk-compliance','high'),
 ('adiba','demo-gate-readiness-checklist',6,
  'Demo gate readiness checklist (gate stays locked)',
  'Write the exact qualification checklist an engine must pass before Alex is even asked. This task never opens the Demo gate.',
  'decision-prep','trading-operations','normal'),
 ('adiba','live-ingest-proof',7,
  'Live market-data ingest proof',
  'Backend design is done; live ingest still needs proof so backtest/shadow data can be trusted.',
  'setup','data-engineering','high'),
 ('adiba','backtest-harness-readiness',8,
  'Backtest harness readiness (synthetic only)',
  'Harness, cost model hooks and report format ready before pre-registration, so a frozen spec can run immediately. No real strategy run yet.',
  'setup','backend','normal'),
 ('adiba','founder-office-daily-brief',9,
  'Founder Office daily brief cadence setup',
  'Daily 11:00 brief section: team status, one verified new thing, one idea or question. First brief was 2026-12-05.',
  'needed','owner-advisory','normal'),
 ('adiba','decision-inbox-triage',10,
  'Decision Inbox triage: only real decisions',
  'Keep Alex''s inbox to genuine Tier C / direction decisions with prepared options; everything else resolved by Adiba and teams.',
  'needed','planning','normal'),
 ('adiba','device-routing-calibration',11,
  'Device routing calibration prep (2026-12-12)',
  'Collect queue/RAM/routing metrics so the 2026-12-12 calibration decides from evidence, not impressions.',
  'setup','devops-infrastructure','normal'),
 ('adiba','risk-killswitch-drill-design',12,
  'Risk gate and kill-switch drill design (paper only)',
  'Design the 2% risk gate and 50% drawdown kill-switch drill on paper before any engine exists. No live or Demo execution.',
  'decision-prep','risk-compliance','normal')
ON CONFLICT (tenant_id, task_key) DO UPDATE SET
  sort_order=EXCLUDED.sort_order, title=EXCLUDED.title,
  why=EXCLUDED.why, category=EXCLUDED.category,
  owner_team=EXCLUDED.owner_team, priority=EXCLUDED.priority,
  updated_at=now();

-- ======================================================================
-- Seed: plan items — Dec 2026 monthly → this week (2026-W49) → today
-- (2026-12-05). parent_key chain: master-goal → month → week → day.
-- ======================================================================
INSERT INTO goal_plan_items
    (tenant_id, item_key, period, parent_key, period_label, sort_order,
     title, detail, owner_team, due_label, source, priority) VALUES
 ('adiba','m-202612-mentor-validation','month','master-goal','2026-12',1,
  'December: first mentor validation path',
  'Mentor 01 mechanical rules, Mentor 02 closure and holdout, Mentor 03 targeted batches. Goal: at least one spec ready for pre-registration review.',
  'planning','Dec 2026','planning','urgent'),
 ('adiba','m-202612-mama-queue','month','master-goal','2026-12',2,
  'December: Mama queue drain',
  'Verdict latency down to SLA; every verdict turns into dispatch the same hour with preparation ready.',
  'planning','Dec 2026','owner-advisory','high'),
 ('adiba','m-202612-system-foundation','month','master-goal','2026-12',3,
  'December: system foundation reliability',
  'Dashboard, board and DB stay live and honest: stale-status guard, goal page, decision inbox roundtrip.',
  'backend','Dec 2026','planning','high'),
 ('adiba','m-202612-cost-demo-prep','month','master-goal','2026-12',4,
  'December: cost calibration and Demo-gate preparation',
  'Decision pack ready for Alex; Demo Gate stays LOCKED, preparation only.',
  'risk-compliance','Dec 2026','research','high'),
 ('adiba','m-202612-founder-office','month','master-goal','2026-12',5,
  'December: Founder Office cadence live',
  'Daily brief 11:00, Saturday weekly direction, monthly note on the 28th — held without gaps.',
  'owner-advisory','Dec 2026','owner-advisory','normal'),
 ('adiba','w-2026w49-mentor-critical-path','week',
  'm-202612-mentor-validation','2026-W49',1,
  'This week: mentor critical path protected',
  'Mentor 01 mechanical definitions and Mentor 02 holdout preparation move every day; dashboard work never starves them.',
  'qa-scientific-validation','Week of 5 Dec','planning','urgent'),
 ('adiba','w-2026w49-mama-verdicts','week','m-202612-mama-queue',
  '2026-W49',2,
  'This week: Mama verdicts chased by SLA',
  'Oldest packs first; timeout path used openly instead of silent waiting.',
  'planning','Week of 5 Dec','owner-advisory','high'),
 ('adiba','w-2026w49-goal-page','week','m-202612-system-foundation',
  '2026-W49',3,
  'This week: Goal page ships',
  'Roadmap, Founder Office, recommendations, monthly/weekly/daily plan and click-to-dispatch live on the dashboard.',
  'frontend','Week of 5 Dec','planning','high'),
 ('adiba','w-2026w49-cost-pack','week','m-202612-cost-demo-prep',
  '2026-W49',4,
  'This week: cost decision pack drafted',
  'Options, numbers and recommendation ready for Alex; no account change.',
  'risk-compliance','Week of 5 Dec','research','normal'),
 ('adiba','w-2026w49-founder-brief','week','m-202612-founder-office',
  '2026-W49',5,
  'This week: first Saturday weekly brief',
  'Guide direction, dream progress and coaching note in one Saturday brief.',
  'owner-advisory','Week of 5 Dec','owner-advisory','normal'),
 ('adiba','d-20261205-mentor01-next','day',
  'w-2026w49-mentor-critical-path','2026-12-05',1,
  'Today: Mentor 01 mechanical-rule next step',
  'Push stop/invalidation definitions from blocked toward mechanical, evidence-linked rules.',
  'mentor-01-team','Today 5 Dec','planning','high'),
 ('adiba','d-20261205-mama-sla-check','day','w-2026w49-mama-verdicts',
  '2026-12-05',2,
  'Today: Mama queue SLA check',
  'Age and deadline for every waiting pack; escalate anything past SLA openly.',
  'planning','Today 5 Dec','owner-advisory','high'),
 ('adiba','d-20261205-goal-page-build','day','w-2026w49-goal-page',
  '2026-12-05',3,
  'Today: Goal page backend + frontend build',
  'Alex asked 18:27; backend tables/API and frontend page built and verified today.',
  'backend','Today 5 Dec','planning','high'),
 ('adiba','d-20261205-founder-brief-start','day',
  'w-2026w49-founder-brief','2026-12-05',4,
  'Today: Founder Office cadence starts',
  'First brief delivered today; daily 11:00 section and Saturday weekly bound from now.',
  'owner-advisory','Today 5 Dec','owner-advisory','normal'),
 ('adiba','d-20261205-decision-triage','day','w-2026w49-mama-verdicts',
  '2026-12-05',5,
  'Today: Decision Inbox triage',
  'Only real decisions reach Alex, each with prepared options.',
  'planning','Today 5 Dec','planning','normal')
ON CONFLICT (tenant_id, item_key) DO UPDATE SET
  period=EXCLUDED.period, parent_key=EXCLUDED.parent_key,
  period_label=EXCLUDED.period_label, sort_order=EXCLUDED.sort_order,
  title=EXCLUDED.title, detail=EXCLUDED.detail,
  owner_team=EXCLUDED.owner_team, due_label=EXCLUDED.due_label,
  source=EXCLUDED.source, priority=EXCLUDED.priority,
  updated_at=now();

-- আজকের goal-page build সত্যিই dispatch হয়ে চলছে (board প্রমাণ) —
-- seed-এ সৎ dispatched অবস্থা, ভুয়া available নয়।
UPDATE goal_plan_items
   SET status='dispatched',
       board_task_key='goal-page-upgrade-20261205',
       dispatched_by='Adiba'
 WHERE tenant_id='adiba' AND item_key='d-20261205-goal-page-build'
   AND status='available';

-- ======================================================================
-- Dispatch দরজা: goal task বা plan item → board task (operations-main)
-- + chain Alex→Adiba→owner team। Idempotent। Preparation only।
-- ======================================================================
CREATE OR REPLACE FUNCTION dispatch_goal_task(p_task_key TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_title TEXT;
    v_why TEXT;
    v_team TEXT;
    v_priority TEXT;
    v_category TEXT;
    v_status TEXT;
    v_board_key TEXT;
    v_kind TEXT;
    v_list_id UUID;
    v_task_id UUID;
    v_new_key TEXT;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    -- Click শুধু Alex owner session-এর; agent token Alex সাজতে পারবে না।
    IF current_setting('app.actor', true) IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_task_key IS NULL
       OR p_task_key !~ '^[a-z0-9][a-z0-9-]{1,80}$' THEN
        RAISE EXCEPTION 'invalid_task_key';
    END IF;

    SELECT title, why, owner_team, priority, category, status,
           board_task_key
      INTO v_title, v_why, v_team, v_priority, v_category, v_status,
           v_board_key
      FROM goal_tasks
     WHERE tenant_id = v_tenant AND task_key = p_task_key
     FOR UPDATE;
    IF FOUND THEN
        v_kind := 'task';
    ELSE
        SELECT title, detail, owner_team, priority, 'needed', status,
               board_task_key
          INTO v_title, v_why, v_team, v_priority, v_category,
               v_status, v_board_key
          FROM goal_plan_items
         WHERE tenant_id = v_tenant AND item_key = p_task_key
         FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'goal_task_not_found: %', p_task_key;
        END IF;
        v_kind := 'plan_item';
    END IF;

    IF v_status = 'dispatched' AND v_board_key IS NOT NULL THEN
        RETURN jsonb_build_object(
            'task_key', p_task_key, 'kind', v_kind,
            'status', 'dispatched', 'board_task_key', v_board_key,
            'owner_team', v_team, 'already_dispatched', true);
    END IF;

    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = v_tenant AND list_key = 'operations-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: operations-main';
    END IF;

    v_new_key := 'goal-' || p_task_key;
    INSERT INTO tasks(tenant_id, task_key, list_id, title, description,
                      status, assignee_team, device, gate, priority,
                      progress_pct, source_ref, created_by)
    VALUES (v_tenant, v_new_key, v_list_id, v_title,
            v_why || E'\n[Goal page dispatch by Alex — preparation '
            || 'task only; no trade/Demo/money. Tier C stays with '
            || 'Alex. We never give up: blocker হলে BLOCKER-LOG + '
            || 'বিকল্প পথ।]',
            'পাওয়া', v_team, 'unknown',
            CASE WHEN v_category = 'decision-prep'
                 THEN 'alex_tier_c' ELSE 'none' END,
            v_priority, 0, 'goal-page:' || p_task_key, 'goal-page')
    ON CONFLICT (tenant_id, task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
         WHERE tenant_id = v_tenant AND task_key = v_new_key;
    END IF;

    INSERT INTO chain_events(tenant_id, event_key, task_id, from_actor,
                             to_actor, event_type, note, created_by)
    VALUES
      (v_tenant, 'goal-dispatch:' || p_task_key || ':alex-adiba',
       v_task_id, 'Alex', 'Adiba', 'dispatch',
       'Goal page click dispatch (' || v_kind || ' ' || p_task_key
       || ')', 'goal-page'),
      (v_tenant, 'goal-dispatch:' || p_task_key || ':adiba-team',
       v_task_id, 'Adiba', v_team, 'dispatch',
       'Adiba routed to owner team ' || v_team
       || ' — preparation only, Tier C unchanged', 'goal-page')
    ON CONFLICT (tenant_id, event_key) DO NOTHING;

    IF v_kind = 'task' THEN
        UPDATE goal_tasks
           SET status='dispatched', board_task_key=v_new_key,
               dispatched_at=now(), dispatched_by='Alex',
               updated_at=now()
         WHERE tenant_id = v_tenant AND task_key = p_task_key;
    ELSE
        UPDATE goal_plan_items
           SET status='dispatched', board_task_key=v_new_key,
               dispatched_at=now(), dispatched_by='Alex',
               updated_at=now()
         WHERE tenant_id = v_tenant AND item_key = p_task_key;
    END IF;

    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (v_tenant, 'Alex', 'GOAL_TASK_DISPATCHED',
            CASE WHEN v_kind = 'task' THEN 'goal_tasks'
                 ELSE 'goal_plan_items' END,
            p_task_key,
            jsonb_build_object('status', v_status),
            jsonb_build_object('status', 'dispatched',
                               'board_task_key', v_new_key,
                               'owner_team', v_team,
                               'tenant_id', v_tenant),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'task_key', p_task_key, 'kind', v_kind,
        'status', 'dispatched', 'board_task_key', v_new_key,
        'owner_team', v_team, 'already_dispatched', false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Auto-generation: parent period item থেকে child stub (curate করতে
-- হবে — source-এ স্পষ্ট)। p_period: 'week' (month থেকে) বা 'day'
-- (week থেকে)। Deterministic key = idempotent। Ops/cron মাত্র।
-- ======================================================================
CREATE OR REPLACE FUNCTION generate_goal_plan(
    p_period TEXT,
    p_period_label TEXT,
    p_due_label TEXT DEFAULT ''
) RETURNS JSONB AS $$
DECLARE
    v_parent_period TEXT;
    v_created INT := 0;
    r RECORD;
    v_key TEXT;
    n INT;
BEGIN
    IF p_period = 'week' THEN
        v_parent_period := 'month';
    ELSIF p_period = 'day' THEN
        v_parent_period := 'week';
    ELSE
        RAISE EXCEPTION 'invalid_period: %', p_period;
    END IF;
    IF p_period_label IS NULL
       OR p_period_label !~ '^[A-Za-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_period_label';
    END IF;
    FOR r IN
        SELECT * FROM goal_plan_items
         WHERE tenant_id = 'adiba' AND period = v_parent_period
           AND status IN ('available','dispatched')
         ORDER BY sort_order
    LOOP
        v_key := left(r.item_key, 55) || '-'
                 || lower(regexp_replace(p_period_label,
                                         '[^A-Za-z0-9-]', '-', 'g'));
        INSERT INTO goal_plan_items
            (tenant_id, item_key, period, parent_key, period_label,
             sort_order, title, detail, owner_team, due_label, source,
             priority)
        VALUES ('adiba', v_key, p_period, r.item_key, p_period_label,
                r.sort_order,
                left(r.title || CASE WHEN p_period = 'week'
                                     THEN ' — this week focus'
                                     ELSE ' — today focus' END, 200),
                'Auto-generated from parent plan item; curate the '
                || 'concrete work before dispatch. Parent: '
                || r.title,
                r.owner_team, coalesce(nullif(p_due_label,''), p_period_label),
                'auto-generation: needs curation', r.priority)
        ON CONFLICT (tenant_id, item_key) DO NOTHING;
        GET DIAGNOSTICS n = ROW_COUNT;
        v_created := v_created + n;
    END LOOP;
    RETURN jsonb_build_object('period', p_period,
                              'period_label', p_period_label,
                              'created', v_created);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION dispatch_goal_task(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION generate_goal_plan(TEXT,TEXT,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION dispatch_goal_task(TEXT) TO adiba_api;
        -- generate_goal_plan ইচ্ছে করেই adiba_api-কে নয় (ops/cron)।
        REVOKE EXECUTE ON FUNCTION generate_goal_plan(TEXT,TEXT,TEXT)
            FROM adiba_api;
    END IF;
END $$;

COMMIT;
