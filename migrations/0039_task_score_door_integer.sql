-- 0039_task_score_door_integer.sql — record_task_score() anchor
-- param SMALLINT → INTEGER (KPI ধাপ ১ live pen-test ধরা:
-- psycopg/literal integer দিয়ে ডাকলে function resolution ব্যর্থ
-- হতো — integer→smallint implicit cast নেই)। Range যাচাই
-- function-এর ভেতরেই (0-5), table CHECK অপরিবর্তিত।
-- Idempotent। Down: 0039_task_score_door_integer_down.sql।
BEGIN;

DROP FUNCTION IF EXISTS record_task_score(
    TEXT, TEXT, TEXT, SMALLINT, SMALLINT, SMALLINT, SMALLINT,
    SMALLINT, TEXT, BOOLEAN, TEXT, TEXT);

CREATE OR REPLACE FUNCTION record_task_score(
    p_task_key TEXT, p_team TEXT, p_agent TEXT,
    p_quality INTEGER, p_accuracy INTEGER, p_speed INTEGER,
    p_rework INTEGER, p_improvement INTEGER,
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
    TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER,
    INTEGER, TEXT, BOOLEAN, TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION record_task_score(
            TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER,
            INTEGER, TEXT, BOOLEAN, TEXT, TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
