-- 0038_task_scores_kpi.sql — KPI ধাপ ১: task_scores table
-- (Alex অনুমোদিত 2026-12-05 23:30 +06; board
-- kpi-api-step1-20261205)।
-- Planning: teams/planning/KPI-PAGE-AND-LIVE-STOPWATCH-
-- PLANNING-2026-12-05.md অংশ ২; rubric company/SCORING-RUBRIC.md
-- v1 (Quality 30/Accuracy 25/Speed 15/Rework 15/Improvement 15,
-- anchor 0-5, কঠিনতা ওজন Light 1/Medium 1.5/Heavy 2, লাল রেখা
-- Accuracy 0 + মোট সর্বোচ্চ 40)।
--
-- * এক assignment এক score: UNIQUE (tenant_id, task_key)।
-- * total_score DB CHECK-এ anchor থেকে হিসাব মিলতে বাধ্য —
--   হাতে বসানো ভুয়া মোট ঢুকবে না; red_line হলে cap 40।
-- * FORCE RLS 0033 pattern (scoped owner view); sharing-grant
--   policy ইচ্ছে করে নেই (grant scope allowlist-এ task_scores
--   নেই — score grant দিয়ে অন্য tenant-এ যাবে না)।
-- * adiba_api শুধু SELECT; লেখা সরু SECURITY DEFINER দরজা
--   record_task_score() দিয়ে — scorer নিজের কাজের score দিতে
--   পারবে না (maker-checker: scorer <> agent ও scorer <> team),
--   owner_view-তে লেখা বন্ধ, একই task-এ দ্বিতীয় score refuse
--   (আপত্তি/পুনঃscore rubric §৫ পথে ops সিদ্ধান্ত, নীরব overwrite
--   নয়)।
-- * Seed: leaderboard-এর প্রথম ৩ scored assignment mirror
--   (teams/monitoring/LEADERBOARD.md + ASSIGNMENT-LEDGER.md
--   score record 1-3, 2026-12-05) — ON CONFLICT DO NOTHING,
--   duplicate নয়। task_key assignment-1/2/3 (board task নয়,
--   ledger assignment; evidence pointer ledger/leaderboard)।
--   Elastic pilot-এর আরও ৩ score leaderboard-এ আছে কিন্তু
--   assignment নম্বর/record অসম্পূর্ণ (leaderboard নিজেই নোট
--   করেছে) — সেগুলো mirror হয়নি, সৎ সীমা report-এ।
-- Idempotent। Down: 0038_task_scores_kpi_down.sql (ops মাত্র)।
-- Tier C/Demo Gate অপরিবর্তিত — score শাস্তি/Tier C সিদ্ধান্ত নয়।
BEGIN;

CREATE TABLE IF NOT EXISTS task_scores (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id         TEXT NOT NULL REFERENCES tenants(slug)
                      ON DELETE RESTRICT ON UPDATE CASCADE,
    task_key          TEXT NOT NULL
                      CHECK (task_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$'),
    team              TEXT NOT NULL CHECK (btrim(team) <> ''),
    agent             TEXT CHECK (agent IS NULL OR btrim(agent) <> ''),
    quality           SMALLINT NOT NULL CHECK (quality BETWEEN 0 AND 5),
    accuracy          SMALLINT NOT NULL CHECK (accuracy BETWEEN 0 AND 5),
    speed             SMALLINT NOT NULL CHECK (speed BETWEEN 0 AND 5),
    rework            SMALLINT NOT NULL CHECK (rework BETWEEN 0 AND 5),
    improvement       SMALLINT NOT NULL
                      CHECK (improvement BETWEEN 0 AND 5),
    difficulty        TEXT NOT NULL
                      CHECK (difficulty IN ('light', 'medium', 'heavy')),
    difficulty_weight NUMERIC(3,1) NOT NULL
                      CHECK (difficulty_weight IN (1.0, 1.5, 2.0)),
    red_line          BOOLEAN NOT NULL DEFAULT FALSE,
    total_score       NUMERIC(5,1) NOT NULL
                      CHECK (total_score BETWEEN 0 AND 100),
    reason            TEXT NOT NULL CHECK (btrim(reason) <> ''),
    scorer            TEXT NOT NULL CHECK (btrim(scorer) <> ''),
    evidence          TEXT CHECK (evidence IS NULL
                                   OR btrim(evidence) <> ''),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, task_key),
    CHECK ((difficulty = 'light' AND difficulty_weight = 1.0)
        OR (difficulty = 'medium' AND difficulty_weight = 1.5)
        OR (difficulty = 'heavy' AND difficulty_weight = 2.0)),
    -- লাল রেখা (rubric §১): Accuracy anchor 0 বাধ্যতামূলক।
    CHECK (NOT red_line OR accuracy = 0),
    -- মোট anchor-হিসাবের সঙ্গে হুবহু; red_line cap 40।
    CHECK (total_score = LEAST(
        CASE WHEN red_line THEN 40 ELSE 100 END,
        quality * 6 + accuracy * 5 + speed * 3 + rework * 3
        + improvement * 3)),
    -- maker-checker DB স্তরেও: scorer নিজের score নয়।
    CHECK (scorer <> team AND (agent IS NULL OR scorer <> agent))
);

CREATE INDEX IF NOT EXISTS task_scores_tenant_created_idx
    ON task_scores (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS task_scores_tenant_team_idx
    ON task_scores (tenant_id, team, created_at DESC);

DO $$
BEGIN
    EXECUTE 'ALTER TABLE task_scores ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE task_scores FORCE ROW LEVEL SECURITY';
    EXECUTE 'DROP POLICY IF EXISTS tenant_select_own ON task_scores';
    EXECUTE 'DROP POLICY IF EXISTS tenant_insert ON task_scores';
    EXECUTE 'DROP POLICY IF EXISTS tenant_update ON task_scores';
    EXECUTE 'DROP POLICY IF EXISTS tenant_delete ON task_scores';
    -- SELECT: ops / scoped owner view / নিজের tenant সদস্য (0033)।
    EXECUTE $p$CREATE POLICY tenant_select_own ON task_scores
        FOR SELECT
        USING ((SELECT app_is_ops())
            OR ((SELECT app_owner_view())
                AND ((SELECT app_current_tenant()) IN ('all', '')
                     OR tenant_id = (SELECT app_current_tenant())))
            OR (tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    -- লেখা: ops / নিজের tenant (owner_view on = read-only)।
    -- বাস্তবে adiba_api-র সরাসরি write grant নেই (নিচে)।
    EXECUTE $p$CREATE POLICY tenant_insert ON task_scores
        FOR INSERT
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_update ON task_scores
        FOR UPDATE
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
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE $p$CREATE POLICY tenant_delete ON task_scores
        FOR DELETE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$;
    EXECUTE 'REVOKE ALL ON task_scores FROM PUBLIC';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON task_scores TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON task_scores '
                'FROM adiba_api';
    END IF;
END $$;

-- ======================================================================
-- লেখার দরজা: Monitoring scoring pipeline (ধাপ ৪) এই পথে score
-- বসাবে। নিজের tenant context বাধ্যতামূলক; owner_view read-only;
-- scorer = app.actor (হাতে বসানো scorer নয় — কে বসাল তার record
-- সত্য); maker-checker (scorer <> team/agent); মোট DB হিসাব করে।
-- ======================================================================
CREATE OR REPLACE FUNCTION record_task_score(
    p_task_key TEXT, p_team TEXT, p_agent TEXT,
    p_quality SMALLINT, p_accuracy SMALLINT, p_speed SMALLINT,
    p_rework SMALLINT, p_improvement SMALLINT,
    p_difficulty TEXT, p_red_line BOOLEAN,
    p_reason TEXT, p_evidence TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_weight NUMERIC(3,1);
    v_total NUMERIC(5,1);
    v_row task_scores%ROWTYPE;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS NULL OR btrim(v_actor) = '' THEN
        RAISE EXCEPTION 'scorer_required';
    END IF;
    IF p_task_key IS NULL
       OR p_task_key !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$'
       OR p_team IS NULL OR btrim(p_team) = ''
       OR p_reason IS NULL OR btrim(p_reason) = ''
       OR p_quality NOT BETWEEN 0 AND 5
       OR p_accuracy NOT BETWEEN 0 AND 5
       OR p_speed NOT BETWEEN 0 AND 5
       OR p_rework NOT BETWEEN 0 AND 5
       OR p_improvement NOT BETWEEN 0 AND 5
       OR p_difficulty NOT IN ('light', 'medium', 'heavy') THEN
        RAISE EXCEPTION 'invalid_task_score';
    END IF;
    IF coalesce(p_red_line, FALSE) AND p_accuracy <> 0 THEN
        RAISE EXCEPTION 'red_line_accuracy_must_be_zero';
    END IF;
    IF v_actor = p_team
       OR (nullif(btrim(coalesce(p_agent, '')), '') IS NOT NULL
           AND v_actor = btrim(p_agent)) THEN
        RAISE EXCEPTION 'maker_checker_violation';
    END IF;
    v_weight := CASE p_difficulty
        WHEN 'light' THEN 1.0 WHEN 'medium' THEN 1.5 ELSE 2.0 END;
    v_total := LEAST(CASE WHEN coalesce(p_red_line, FALSE)
                          THEN 40 ELSE 100 END,
        p_quality * 6 + p_accuracy * 5 + p_speed * 3
        + p_rework * 3 + p_improvement * 3);
    INSERT INTO task_scores
        (tenant_id, task_key, team, agent, quality, accuracy,
         speed, rework, improvement, difficulty, difficulty_weight,
         red_line, total_score, reason, scorer, evidence)
    VALUES (v_tenant, p_task_key, btrim(p_team),
            nullif(btrim(coalesce(p_agent, '')), ''),
            p_quality, p_accuracy, p_speed, p_rework, p_improvement,
            p_difficulty, v_weight, coalesce(p_red_line, FALSE),
            v_total, btrim(p_reason), v_actor,
            nullif(btrim(coalesce(p_evidence, '')), ''))
    RETURNING * INTO v_row;
    RETURN jsonb_build_object(
        'task_key', v_row.task_key, 'team', v_row.team,
        'agent', v_row.agent, 'total_score', v_row.total_score,
        'difficulty', v_row.difficulty,
        'difficulty_weight', v_row.difficulty_weight,
        'red_line', v_row.red_line, 'scorer', v_row.scorer,
        'created_at', v_row.created_at);
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'score_already_exists';
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION record_task_score(
    TEXT, TEXT, TEXT, SMALLINT, SMALLINT, SMALLINT, SMALLINT,
    SMALLINT, TEXT, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION record_task_score(
            TEXT, TEXT, TEXT, SMALLINT, SMALLINT, SMALLINT, SMALLINT,
            SMALLINT, TEXT, BOOLEAN, TEXT, TEXT) TO adiba_api;
    END IF;
END $$;

-- Seed mirror: প্রথম ৩ scored assignment (2026-12-05, Monitoring,
-- maker-checker)। created_at score তারিখের Dhaka দিনের মাঝামাঝি —
-- আসল score মুহূর্ত record নেই, তাই দিনটাই সত্য, ঘণ্টা বানানো নয়
-- (reason-এ উল্লেখ)। tenant adiba না থাকলে seed বাদ (fresh DB)।
INSERT INTO task_scores
    (tenant_id, task_key, team, agent, quality, accuracy, speed,
     rework, improvement, difficulty, difficulty_weight, red_line,
     total_score, reason, scorer, evidence, created_at)
SELECT v.tenant_id, v.task_key, v.team, NULL, v.quality,
       v.accuracy, v.speed, v.rework, v.improvement, v.difficulty,
       v.weight, FALSE, v.total, v.reason, 'Monitoring Team',
       v.evidence, TIMESTAMPTZ '2026-12-05 12:00:00+06'
FROM (VALUES
    ('adiba', 'assignment-1', 'CEO Office',
     4::smallint, 5::smallint, 4::smallint, 5::smallint,
     4::smallint, 'medium', 1.5::numeric, 88::numeric,
     'Leaderboard mirror 2026-12-05: Decision ও Pending Queue; '
     || 'score তারিখ 2026-12-05 (মুহূর্ত record নেই)',
     'teams/monitoring/LEADERBOARD.md; '
     || 'teams/hr-coordination/ASSIGNMENT-LEDGER.md score record 1'),
    ('adiba', 'assignment-2', 'Knowledge & Documentation',
     4::smallint, 4::smallint, 4::smallint, 5::smallint,
     4::smallint, 'medium', 1.5::numeric, 83::numeric,
     'Leaderboard mirror 2026-12-05: Central Index v1; '
     || 'score তারিখ 2026-12-05 (মুহূর্ত record নেই)',
     'teams/monitoring/LEADERBOARD.md; '
     || 'teams/hr-coordination/ASSIGNMENT-LEDGER.md score record 2'),
    ('adiba', 'assignment-3', 'Finance',
     4::smallint, 5::smallint, 4::smallint, 5::smallint,
     3::smallint, 'light', 1.0::numeric, 85::numeric,
     'Leaderboard mirror 2026-12-05: Finance Baseline; '
     || 'score তারিখ 2026-12-05 (মুহূর্ত record নেই)',
     'teams/monitoring/LEADERBOARD.md; '
     || 'teams/hr-coordination/ASSIGNMENT-LEDGER.md score record 3')
) AS v(tenant_id, task_key, team, quality, accuracy, speed, rework,
       improvement, difficulty, weight, total, reason, evidence)
WHERE EXISTS (SELECT 1 FROM tenants t WHERE t.slug = v.tenant_id)
ON CONFLICT (tenant_id, task_key) DO NOTHING;

COMMIT;
