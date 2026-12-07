-- 0028_project_next_steps.sql — Project Management page: project-wise
-- Next Steps section (Alex 2026-12-05 রাত; planning:
-- teams/planning/PROJECT-NEXT-STEPS-SECTION-PLANNING-2026-12-05.md)।
--
-- মডেল (Goal page 0024-এর প্রমাণিত পথ):
-- * project_next_steps = "এরপর যা করা দরকার" item; board task নয়।
--   Dispatch করলেই board task হয় (mentor-0X-main list), lifecycle
--   board status থেকে sync — দ্বিতীয় সত্য নয়।
-- * Pipeline: queued → research → analysis → planning → ready →
--   dispatched → running → done (+ blocked/parked পার্শ্ব-অবস্থা)।
--   Research → Analysis → Planning automatic planning একটার পর একটা:
--   per project pipeline-এ একবারে ১টা item, Ready সর্বোচ্চ ৩টা
--   (WIP limit DB-তেই enforce, advance function-এ)।
-- * Ready ছাড়া dispatch নয়; evidence ছাড়া stage advance/done নয়।
-- * Completed item list থেকে অদৃশ্য (API done বাদে দেয়), delete নয় —
--   progress হিসাবে থাকে, collapsed history-তে দেখা যায়।
-- * Dispatch = preparation task মাত্র; কখনো trade/Demo/money নয়।
--   Tier C item dispatch হলেও gate alex_tier_c, আসল অনুমোদন Alex-এর।
-- * Seed: live mentor gate যাচাই করে (2026-12-05 22:55 +06):
--   M01 extraction-pilot PASS_WITH_CONDITIONS (kappa 0.871),
--   M02 spec-freeze APPROVED_WITH_CONDITIONS,
--   M03 transcript-batch-a ACCEPTED_WITH_CONDITIONS।
--   READY_FOR_TEST ০, Demo Gate LOCKED — fabricated progress নেই।
-- * Auto-proposal: generate_project_next_steps() gate next_action থেকে
--   queued stub তোলে (evidence_refসহ, 'needs curation'); curate না
--   হলে Ready নয়, Ready না হলে dispatch নয়। ভুয়া কাজ তৈরি হয় না।
-- Idempotent: IF NOT EXISTS / ON CONFLICT curated-field update
-- (stage/dispatch state overwrite হয় না)।
BEGIN;

CREATE TABLE IF NOT EXISTS project_next_steps (
    tenant_id      TEXT NOT NULL REFERENCES tenants(slug)
                   ON DELETE RESTRICT ON UPDATE CASCADE,
    item_key       TEXT NOT NULL
                   CHECK (item_key ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
    space_key      TEXT NOT NULL
                   CHECK (space_key IN ('mentor-01','mentor-02','mentor-03')),
    mentor_id      TEXT NOT NULL
                   CHECK (mentor_id IN ('MENTOR-001','MENTOR-002','MENTOR-003')),
    title          TEXT NOT NULL
                   CHECK (char_length(title) BETWEEN 1 AND 200),
    why            TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(why) <= 1000),
    detail         TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(detail) <= 2000),
    stage          TEXT NOT NULL DEFAULT 'queued'
                   CHECK (stage IN ('queued','research','analysis',
                       'planning','ready','dispatched','running','done',
                       'blocked','parked')),
    hold_from_stage TEXT
                   CHECK (hold_from_stage IS NULL OR hold_from_stage IN
                       ('queued','research','analysis','planning','ready')),
    category       TEXT NOT NULL DEFAULT 'evidence'
                   CHECK (category IN ('evidence','spec','validation',
                       'setup','decision-prep')),
    roadmap_stage_key TEXT NOT NULL DEFAULT ''
                   CHECK (roadmap_stage_key IN ('','intake','transcript',
                       'extraction','spec','prereg','backtest','shadow',
                       'demo','portfolio')),
    owner_team_key TEXT NOT NULL
                   CHECK (owner_team_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    source_team    TEXT NOT NULL DEFAULT 'Planning'
                   CHECK (char_length(source_team) BETWEEN 1 AND 80),
    priority       TEXT NOT NULL DEFAULT 'normal'
                   CHECK (priority IN ('low','normal','high','urgent')),
    sort_order     INT NOT NULL DEFAULT 0,
    gate           TEXT NOT NULL DEFAULT 'none'
                   CHECK (gate IN ('none','mama','alex_tier_c')),
    evidence_ref   TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(evidence_ref) <= 500),
    stage_evidence TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(stage_evidence) <= 1000),
    board_task_key TEXT,
    dispatched_at  TIMESTAMPTZ,
    dispatched_by  TEXT,
    completed_at   TIMESTAMPTZ,
    completion_evidence TEXT NOT NULL DEFAULT ''
                   CHECK (char_length(completion_evidence) <= 500),
    discuss_thread_key TEXT,
    last_discussed_at TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, item_key),
    CHECK (stage NOT IN ('dispatched','running','done')
           OR board_task_key IS NOT NULL),
    CHECK (stage <> 'done'
           OR (completed_at IS NOT NULL
               AND btrim(completion_evidence) <> '')),
    CHECK (stage NOT IN ('blocked','parked')
           OR hold_from_stage IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_project_next_steps_tenant_space
    ON project_next_steps (tenant_id, space_key, stage, sort_order);
CREATE INDEX IF NOT EXISTS idx_project_next_steps_board
    ON project_next_steps (tenant_id, board_task_key)
    WHERE board_task_key IS NOT NULL;

-- ======================================================================
-- RLS (0024 pattern) + adiba_api read-only
-- ======================================================================
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_next_steps'] LOOP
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

DROP TRIGGER IF EXISTS trg_board_notify ON project_next_steps;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON project_next_steps FOR EACH ROW EXECUTE FUNCTION board_notify();

-- ======================================================================
-- Seed: curated next steps, live gate অবস্থা থেকে (2026-12-05)।
-- প্রতি project: ১টা Ready (curated, owner+verificationসহ),
-- ১টা pipeline-এ (research), বাকি queued — একটার পর একটা এগোবে।
-- ======================================================================
INSERT INTO project_next_steps
    (tenant_id, item_key, space_key, mentor_id, title, why, detail,
     stage, category, roadmap_stage_key, owner_team_key, source_team,
     priority, sort_order, gate, evidence_ref) VALUES
 -- Mentor 01 · ICT — extraction-pilot, PASS_WITH_CONDITIONS, kappa 0.871
 ('adiba','m01-candidate-register-gate','mentor-01','MENTOR-001',
  'Candidate register gate decision pack',
  'Double-extraction pilot passed with conditions (kappa 0.871, n=24), but the candidate register is still gated — without it there are no mechanical rules, no spec, no test.',
  'Prepare the Mama gate pack: pilot report, candidate register draft, weak-quote VTT re-check status, Dhaka/DST conversion note. Verification: pack carries evidence pointers for every claim; receipt recorded when sent; no register claim beyond the pilot evidence.',
  'ready','evidence','extraction','mentor-01-team','Planning',
  'high',1,'mama','mentors/mentor-01/research/PILOT-REPORT-2026-12-05.md'),
 ('adiba','m01-stop-invalidation-evidence','mentor-01','MENTOR-001',
  'Stop / invalidation targeted evidence',
  'Stop and invalidation are still blocked in the gate conditions — an entry without a mechanical stop cannot become a spec.',
  'Research: collect every stop/invalidation statement from the pilot corpus with quote + timestamp. Analysis: cluster into candidate mechanical definitions. Planning: dispatch-ready definition pack with verification criteria.',
  'research','evidence','extraction','mentor-01-team','Planning',
  'high',2,'none','mentor_gate_status MENTOR-001 conditions (2026-12-05)'),
 ('adiba','m01-weak-quote-vtt-recheck','mentor-01','MENTOR-001',
  'Weak-quote VTT re-check and Dhaka/DST conversion',
  'Gate condition: weak-quote candidates must be re-verified against VTT and session times converted to Dhaka/DST before the register is trusted.',
  'Re-check each weak quote against the VTT caption file, mark verified/corrected/rejected, and record session-time conversions. Verification: zero unverified weak quotes left in the register draft.',
  'queued','validation','extraction','mentor-01-team','Planning',
  'normal',3,'none','mentor_gate_status MENTOR-001 conditions (2026-12-05)'),
 -- Mentor 02 · Rayner — spec-freeze, APPROVED_WITH_CONDITIONS
 ('adiba','m02-oc1-oc2-mama-decision','mentor-02','MENTOR-002',
  'OC-1 / OC-2 open-condition decision pack for Mama',
  'Canonical spec v1 is frozen with conditions; OC-1/OC-2 must close before pre-registration. Values are OUR_PARAMETER, composition is not a mentor claim.',
  'Prepare the Mama decision pack for OC-1/OC-2 with options, evidence and recommendation. Verification: every parameter labelled mentor-stated vs OUR_PARAMETER; receipt recorded when sent.',
  'ready','decision-prep','spec','mentor-02-team','Planning',
  'high',1,'mama','mentors/mentor-02/strategy/CANONICAL-SPEC-V1-2026-12-05.md'),
 ('adiba','m02-fidelity-holdout-labeling','mentor-02','MENTOR-002',
  'Fidelity holdout labeling preparation',
  'Mama condition: at least 40 untouched decision points including 10 negative/no-trade, blind double labeling, no tuning on holdout.',
  'Research: select untouched decision points. Analysis: labeling protocol + blind double-label assignment. Planning: dispatch-ready labeling pack. Verification: holdout set frozen before any labeling starts.',
  'research','validation','spec','qa-scientific-validation','Planning',
  'high',2,'none','Mama spec-freeze conditions (2026-12-05)'),
 ('adiba','m02-p1-p15-evidence-search','mentor-02','MENTOR-002',
  'P1–P15 evidence search (24-trial cap)',
  'Mama approved a time-boxed evidence search for P1–P15 with a 24-trial cap; parameter values stay OUR_PARAMETER.',
  'Search the existing corpus for P1–P15 evidence only; record every trial against the 24 cap. Verification: trial log complete, no value presented as mentor-stated without a quote.',
  'queued','evidence','spec','research','Planning',
  'normal',3,'none','Mama spec-freeze conditions (2026-12-05)'),
 ('adiba','m02-natr14-human-listen','mentor-02','MENTOR-002',
  'N-ATR-14 human-listen verification',
  'Caption accuracy for the N-ATR-14 numeric claim is not verified; a human listen is still pending.',
  'Listen to the source segment, transcribe the number exactly, compare with the caption. Verification: listened value + timestamp recorded, caption marked verified or corrected.',
  'queued','validation','transcript','mentor-02-team','Planning',
  'normal',4,'none','Mentor 02 verification queue (2026-12-05)'),
 -- Mentor 03 · The Trading Channel — transcript-batch-a, ACCEPTED_WITH_CONDITIONS
 ('adiba','m03-batch-b-targeted-transcript','mentor-03','MENTOR-003',
  'Targeted Batch B transcript (caption cooldown respected)',
  'Batch A accepted with conditions (transcript + numeric audit + completeness only, no rule extraction yet). Targeted Batch B is the gate next action.',
  'One caption probe after cooldown; stop on the first HTTP 429 — no cookie, no bypass. Verification: Batch B manifest with caption source per video; caption accuracy stays NOT_VERIFIED until audited.',
  'ready','evidence','transcript','data-engineering','Planning',
  'high',1,'mama','mentors/mentor-03/transcripts/BATCH-A-MANIFEST.md'),
 ('adiba','m03-double-extraction-pilot','mentor-03','MENTOR-003',
  'Double-extraction pilot preparation',
  'After Batch B, a double-extraction pilot (like Mentor 01, kappa-measured) decides whether rule extraction can start.',
  'Research: pick pilot videos from Batch A/B. Analysis: extraction rubric + agreement metric. Planning: dispatch-ready pilot pack. Verification: two independent extractions, kappa reported honestly.',
  'research','validation','extraction','mentor-03-team','Planning',
  'normal',2,'none','mentor_gate_status MENTOR-003 next_action (2026-12-05)'),
 ('adiba','m03-caption-accuracy-audit','mentor-03','MENTOR-003',
  'Caption accuracy and numeric audit',
  'English auto-caption accuracy is NOT_VERIFIED; numbers from captions cannot feed rules until audited.',
  'Audit caption numbers against audio on a sample, record error rate. Verification: audit report with sample size and every numeric mismatch listed.',
  'queued','validation','transcript','qa-scientific-validation','Planning',
  'normal',3,'none','mentor_gate_status MENTOR-003 conditions (2026-12-05)')
ON CONFLICT (tenant_id, item_key) DO UPDATE SET
  space_key=EXCLUDED.space_key, mentor_id=EXCLUDED.mentor_id,
  title=EXCLUDED.title, why=EXCLUDED.why, detail=EXCLUDED.detail,
  category=EXCLUDED.category,
  roadmap_stage_key=EXCLUDED.roadmap_stage_key,
  owner_team_key=EXCLUDED.owner_team_key,
  source_team=EXCLUDED.source_team, priority=EXCLUDED.priority,
  sort_order=EXCLUDED.sort_order, gate=EXCLUDED.gate,
  evidence_ref=EXCLUDED.evidence_ref, updated_at=now();
-- NOTE: stage/board_task_key/completed_* ইচ্ছে করেই update নয় —
-- migration আবার চললে dispatch/completed state মুছবে না।

-- ======================================================================
-- Dispatch দরজা: Ready item → board task (mentor-0X-main list)
-- + chain Alex→Adiba→owner team। Idempotent। Preparation only।
-- ======================================================================
CREATE OR REPLACE FUNCTION dispatch_project_next_step(p_item_key TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    r project_next_steps%ROWTYPE;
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
    IF p_item_key IS NULL
       OR p_item_key !~ '^[a-z0-9][a-z0-9-]{1,80}$' THEN
        RAISE EXCEPTION 'invalid_item_key';
    END IF;

    SELECT * INTO r FROM project_next_steps
     WHERE tenant_id = v_tenant AND item_key = p_item_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'next_step_not_found: %', p_item_key;
    END IF;

    IF r.stage IN ('dispatched','running','done')
       AND r.board_task_key IS NOT NULL THEN
        RETURN jsonb_build_object(
            'item_key', p_item_key, 'stage', r.stage,
            'board_task_key', r.board_task_key,
            'owner_team', r.owner_team_key,
            'already_dispatched', true);
    END IF;
    IF r.stage <> 'ready' THEN
        RAISE EXCEPTION 'next_step_not_ready: % is %',
            p_item_key, r.stage;
    END IF;

    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = v_tenant
       AND list_key = r.space_key || '-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found: %', r.space_key || '-main';
    END IF;

    v_new_key := 'next-' || p_item_key;
    INSERT INTO tasks(tenant_id, task_key, list_id, title, description,
                      status, assignee_team, device, gate, priority,
                      progress_pct, source_ref, created_by)
    VALUES (v_tenant, v_new_key, v_list_id, r.title,
            r.why || E'\n' || r.detail
            || E'\n[Project Next Steps dispatch by Alex — preparation '
            || 'task only; no trade/Demo/money. Tier C stays with '
            || 'Alex. Evidence: ' || r.evidence_ref
            || '. We never give up: blocker হলে BLOCKER-LOG + '
            || 'বিকল্প পথ।]',
            'পাওয়া', r.owner_team_key, 'new_vps', r.gate, r.priority,
            0, 'project-next-steps:' || p_item_key, 'project-next-steps')
    ON CONFLICT (tenant_id, task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
         WHERE tenant_id = v_tenant AND task_key = v_new_key;
    END IF;

    INSERT INTO chain_events(tenant_id, event_key, task_id, from_actor,
                             to_actor, event_type, note, created_by)
    VALUES
      (v_tenant, 'next-step-dispatch:' || p_item_key || ':alex-adiba',
       v_task_id, 'Alex', 'Adiba', 'dispatch',
       'Project Next Steps click dispatch (' || p_item_key || ')',
       'project-next-steps'),
      (v_tenant, 'next-step-dispatch:' || p_item_key || ':adiba-team',
       v_task_id, 'Adiba', r.owner_team_key, 'dispatch',
       'Adiba routed to owner team ' || r.owner_team_key
       || ' — preparation only, Tier C unchanged',
       'project-next-steps')
    ON CONFLICT (tenant_id, event_key) DO NOTHING;

    UPDATE project_next_steps
       SET stage='dispatched', board_task_key=v_new_key,
           dispatched_at=now(), dispatched_by='Alex', updated_at=now()
     WHERE tenant_id = v_tenant AND item_key = p_item_key;

    INSERT INTO audit_log(tenant_id, actor, action, table_name,
                          record_id, old_value, new_value, acted_at,
                          created_by)
    VALUES (v_tenant, 'Alex', 'PROJECT_NEXT_STEP_DISPATCHED',
            'project_next_steps', p_item_key,
            jsonb_build_object('stage', r.stage),
            jsonb_build_object('stage', 'dispatched',
                               'board_task_key', v_new_key,
                               'owner_team', r.owner_team_key,
                               'space_key', r.space_key,
                               'tenant_id', v_tenant),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'item_key', p_item_key, 'stage', 'dispatched',
        'board_task_key', v_new_key, 'owner_team', r.owner_team_key,
        'space_key', r.space_key, 'already_dispatched', false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Pipeline advance: Research → Analysis → Planning → Ready একটার পর
-- একটা। লাফ নয়, evidence ছাড়া নয়, WIP limit DB-তে। Ops/team দরজা
-- (adiba_api-কে দেওয়া হয় না; worker/team ops পথে চালায়)।
-- ======================================================================
CREATE OR REPLACE FUNCTION advance_project_next_step(
    p_item_key TEXT, p_to_stage TEXT, p_evidence TEXT DEFAULT ''
) RETURNS JSONB AS $$
DECLARE
    r project_next_steps%ROWTYPE;
    v_order TEXT[] := ARRAY['queued','research','analysis','planning',
                            'ready'];
    v_from INT;
    v_to INT;
    v_count INT;
BEGIN
    IF p_item_key IS NULL
       OR p_item_key !~ '^[a-z0-9][a-z0-9-]{1,80}$' THEN
        RAISE EXCEPTION 'invalid_item_key';
    END IF;
    IF p_to_stage IS NULL OR p_to_stage NOT IN
       ('research','analysis','planning','ready','blocked','parked') THEN
        RAISE EXCEPTION 'invalid_stage: %', p_to_stage;
    END IF;
    IF btrim(coalesce(p_evidence, '')) = '' THEN
        RAISE EXCEPTION 'evidence_required';
    END IF;

    SELECT * INTO r FROM project_next_steps
     WHERE tenant_id = 'adiba' AND item_key = p_item_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'next_step_not_found: %', p_item_key;
    END IF;
    IF r.stage IN ('dispatched','running','done') THEN
        RAISE EXCEPTION 'next_step_already_dispatched: % is %',
            p_item_key, r.stage;
    END IF;

    IF p_to_stage IN ('blocked','parked') THEN
        IF r.stage IN ('blocked','parked') THEN
            RAISE EXCEPTION 'next_step_already_held: % is %',
                p_item_key, r.stage;
        END IF;
        UPDATE project_next_steps
           SET stage=p_to_stage, hold_from_stage=r.stage,
               stage_evidence=left(p_evidence, 1000), updated_at=now()
         WHERE tenant_id='adiba' AND item_key=p_item_key;
        RETURN jsonb_build_object('item_key', p_item_key,
            'from_stage', r.stage, 'stage', p_to_stage);
    END IF;

    -- held item শুধু hold-এর আগের stage-এ ফিরতে পারে, তারপর ক্রমে।
    IF r.stage IN ('blocked','parked') THEN
        IF p_to_stage <> r.hold_from_stage THEN
            RAISE EXCEPTION 'next_step_resume_stage: % must return to %',
                p_item_key, r.hold_from_stage;
        END IF;
        IF p_to_stage IN ('research','analysis','planning') THEN
            SELECT count(*) INTO v_count FROM project_next_steps
             WHERE tenant_id='adiba' AND space_key=r.space_key
               AND item_key <> p_item_key
               AND stage IN ('research','analysis','planning');
            IF v_count >= 1 THEN
                RAISE EXCEPTION 'next_step_wip_limit: % pipeline busy',
                    r.space_key;
            END IF;
        END IF;
        IF p_to_stage = 'ready' THEN
            SELECT count(*) INTO v_count FROM project_next_steps
             WHERE tenant_id='adiba' AND space_key=r.space_key
               AND item_key <> p_item_key AND stage='ready';
            IF v_count >= 3 THEN
                RAISE EXCEPTION 'next_step_ready_limit: % ready queue full',
                    r.space_key;
            END IF;
        END IF;
        UPDATE project_next_steps
           SET stage=p_to_stage, hold_from_stage=NULL,
               stage_evidence=left(p_evidence, 1000), updated_at=now()
         WHERE tenant_id='adiba' AND item_key=p_item_key;
        RETURN jsonb_build_object('item_key', p_item_key,
            'from_stage', r.stage, 'stage', p_to_stage);
    END IF;

    v_from := array_position(v_order, r.stage);
    v_to := array_position(v_order, p_to_stage);
    IF v_to IS NULL OR v_from IS NULL OR v_to <> v_from + 1 THEN
        RAISE EXCEPTION 'next_step_stage_skip: % % -> % not allowed',
            p_item_key, r.stage, p_to_stage;
    END IF;

    -- WIP: pipeline-এ (research/analysis/planning) per project ১টা।
    IF p_to_stage IN ('research','analysis','planning') THEN
        SELECT count(*) INTO v_count FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=r.space_key
           AND item_key <> p_item_key
           AND stage IN ('research','analysis','planning');
        IF v_count >= 1 THEN
            RAISE EXCEPTION 'next_step_wip_limit: % pipeline busy',
                r.space_key;
        END IF;
    END IF;
    -- WIP: Ready queue per project সর্বোচ্চ ৩টা; Ready মানে curated —
    -- why/detail/evidence_ref ছাড়া Ready নয়।
    IF p_to_stage = 'ready' THEN
        IF btrim(r.why) = '' OR btrim(r.detail) = ''
           OR btrim(r.evidence_ref) = '' THEN
            RAISE EXCEPTION 'next_step_not_curated: % needs why/detail/'
                'evidence_ref before ready', p_item_key;
        END IF;
        SELECT count(*) INTO v_count FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=r.space_key
           AND item_key <> p_item_key AND stage='ready';
        IF v_count >= 3 THEN
            RAISE EXCEPTION 'next_step_ready_limit: % ready queue full',
                r.space_key;
        END IF;
    END IF;

    UPDATE project_next_steps
       SET stage=p_to_stage, stage_evidence=left(p_evidence, 1000),
           updated_at=now()
     WHERE tenant_id='adiba' AND item_key=p_item_key;
    RETURN jsonb_build_object('item_key', p_item_key,
        'from_stage', r.stage, 'stage', p_to_stage);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Completed/running sync: board task status → item stage।
-- evidence ছাড়া done নয় (tasks CHECK-ও তাই বলে); done হলে item
-- API list থেকে অদৃশ্য, progress/history-তে থাকে।
-- ======================================================================
CREATE OR REPLACE FUNCTION sync_project_next_step_from_task()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'সম্পন্ন'
       AND btrim(coalesce(NEW.evidence_link, '')) <> '' THEN
        UPDATE project_next_steps
           SET stage='done',
               completed_at=coalesce(NEW.completed_at, now()),
               completion_evidence=left(NEW.evidence_link, 500),
               updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage IN ('dispatched','running');
    ELSIF NEW.status IN ('চলছে','verification') THEN
        UPDATE project_next_steps
           SET stage='running', updated_at=now()
         WHERE tenant_id=NEW.tenant_id
           AND board_task_key=NEW.task_key
           AND stage='dispatched';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_next_step_sync ON tasks;
CREATE TRIGGER trg_next_step_sync AFTER UPDATE OF status ON tasks
    FOR EACH ROW EXECUTE FUNCTION sync_project_next_step_from_task();

-- Worker reconcile (trigger ছাড়াও সত্য মেলানো — belt and braces)।
CREATE OR REPLACE FUNCTION reconcile_project_next_steps()
RETURNS JSONB AS $$
DECLARE v_done INT := 0; v_running INT := 0; n INT;
BEGIN
    UPDATE project_next_steps p
       SET stage='done',
           completed_at=coalesce(t.completed_at, now()),
           completion_evidence=left(t.evidence_link, 500),
           updated_at=now()
      FROM tasks t
     WHERE t.tenant_id=p.tenant_id AND t.task_key=p.board_task_key
       AND p.stage IN ('dispatched','running')
       AND t.status='সম্পন্ন'
       AND btrim(coalesce(t.evidence_link, '')) <> '';
    GET DIAGNOSTICS v_done = ROW_COUNT;
    UPDATE project_next_steps p
       SET stage='running', updated_at=now()
      FROM tasks t
     WHERE t.tenant_id=p.tenant_id AND t.task_key=p.board_task_key
       AND p.stage='dispatched'
       AND t.status IN ('চলছে','verification');
    GET DIAGNOSTICS v_running = ROW_COUNT;
    RETURN jsonb_build_object('done', v_done, 'running', v_running);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- ======================================================================
-- Auto-proposal: gate next_action থেকে queued stub (curate করতে হবে)।
-- Deterministic key = idempotent; open queue ভরা থাকলে নতুন নয়;
-- একই next_action-এর open item থাকলে duplicate নয়।
-- ======================================================================
CREATE OR REPLACE FUNCTION generate_project_next_steps()
RETURNS JSONB AS $$
DECLARE
    g RECORD;
    v_created INT := 0;
    v_open INT;
    v_key TEXT;
    n INT;
BEGIN
    FOR g IN
        SELECT mentor_id, project_key AS space_key, stage, verdict,
               next_action, conditions, evidence_ref, owner_team_key
          FROM mentor_gate_status
         WHERE tenant_id='adiba'
           AND project_key IN ('mentor-01','mentor-02','mentor-03')
           AND btrim(coalesce(next_action, '')) <> ''
         ORDER BY project_key
    LOOP
        SELECT count(*) INTO v_open FROM project_next_steps
         WHERE tenant_id='adiba' AND space_key=g.space_key
           AND stage IN ('queued','research','analysis','planning',
                         'ready');
        IF v_open >= 3 THEN
            CONTINUE;  -- queue ভরা; Alex dispatch/discuss করুক আগে
        END IF;
        v_key := 'auto-' || g.space_key || '-'
                 || substr(md5(g.next_action), 1, 8);
        INSERT INTO project_next_steps
            (tenant_id, item_key, space_key, mentor_id, title, why,
             detail, stage, category, roadmap_stage_key, owner_team_key,
             source_team, priority, sort_order, gate, evidence_ref)
        VALUES ('adiba', v_key, g.space_key, g.mentor_id,
            left('Gate next action: ' || g.next_action, 200),
            'Auto-proposed from the mentor gate tracker (stage '
            || g.stage || ', verdict ' || coalesce(g.verdict, 'UNKNOWN')
            || '). Conditions: ' || coalesce(g.conditions, 'UNKNOWN'),
            'Auto-generated stub — Research, Analysis and Planning must '
            || 'curate the concrete work, owner and verification before '
            || 'this can become Ready. Nothing here is dispatchable yet.',
            'queued', 'evidence', '',
            coalesce(nullif(g.owner_team_key, ''), 'planning'),
            'auto-generation: needs curation', 'normal', 90, 'none',
            left('mentor_gate_status ' || g.mentor_id || ' next_action; '
                 || coalesce(g.evidence_ref, ''), 500))
        ON CONFLICT (tenant_id, item_key) DO NOTHING;
        GET DIAGNOSTICS n = ROW_COUNT;
        v_created := v_created + n;
    END LOOP;
    RETURN jsonb_build_object('created', v_created);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION dispatch_project_next_step(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION advance_project_next_step(TEXT,TEXT,TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION reconcile_project_next_steps() FROM PUBLIC;
REVOKE ALL ON FUNCTION generate_project_next_steps() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION dispatch_project_next_step(TEXT)
            TO adiba_api;
        -- advance/reconcile/generate ইচ্ছে করেই adiba_api-কে নয়
        -- (ops/worker/team পথ; API দিয়ে stage লাফ নয়)।
        REVOKE EXECUTE ON FUNCTION
            advance_project_next_step(TEXT,TEXT,TEXT) FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION reconcile_project_next_steps()
            FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION generate_project_next_steps()
            FROM adiba_api;
    END IF;
END $$;

COMMIT;
