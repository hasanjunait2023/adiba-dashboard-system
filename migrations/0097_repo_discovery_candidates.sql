-- 0097 Repository Discovery candidate DB + dispatch (Alex
-- 2026-12-06 22:31 +06; board repo-discovery-toggle-20261206,
-- checker repo-discovery-toggle-checker-20261206)।
-- Mentor/Strategy Discovery (0065/0066) pattern reuse, table আলাদা:
-- repo-কেন্দ্রিক ranking (owner/stars/license/category/built
-- strategy), dispatch = board task (Jamal routing), clone নয় —
-- কোনো repo strategy সরাসরি Demo/live নয়, Demo Gate LOCKED।
-- Planning: teams/research/REPO-DISCOVERY-TOGGLE-PLANNING-2026-12-06.md
-- Scoring ১০০: license 15 · maintenance 15 · security 15 · fit 20 ·
-- evidence 20 · integration 15, প্রতিটার কারণ বাধ্যতামূলক।
-- Seed নেই: batch-1 Research lane-এর JSON থেকে seed script upsert
-- করবে (teams/research/repo_discovery_seed.py); খালি তালিকা সৎ
-- অবস্থা, বানানো candidate নয়। Cost Tier C; secret নয়।

BEGIN;

CREATE TABLE IF NOT EXISTS repo_discovery_candidates (
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    candidate_key TEXT NOT NULL
        CHECK (candidate_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    name TEXT NOT NULL CHECK (length(btrim(name)) >= 2),
    owner TEXT NOT NULL DEFAULT 'UNKNOWN',
    repo_url TEXT NOT NULL
        CHECK (repo_url ~ '^https://[^[:space:]]+$'),
    category TEXT NOT NULL
        CHECK (category IN ('engine','strategy','data','risk',
            'research','ml','backtest','other')),
    description TEXT NOT NULL DEFAULT '',
    stars INTEGER NOT NULL DEFAULT 0 CHECK (stars >= 0),
    license TEXT NOT NULL DEFAULT 'unknown'
        CHECK (length(btrim(license)) BETWEEN 1 AND 80),
    last_activity DATE,
    score_total INTEGER NOT NULL CHECK (score_total BETWEEN 0 AND 100),
    scores JSONB NOT NULL CHECK (jsonb_typeof(scores)='object'),
    score_reasons JSONB NOT NULL
        CHECK (jsonb_typeof(score_reasons)='object'),
    built_strategy JSONB
        CHECK (built_strategy IS NULL
            OR jsonb_typeof(built_strategy)='object'),
    evidence_status TEXT NOT NULL DEFAULT 'not_verified'
        CHECK (evidence_status IN ('audited_live','verified_paper',
            'backtest_only','claimed_unverified','not_verified',
            'disputed')),
    how_it_helps TEXT NOT NULL
        CHECK (length(btrim(how_it_helps)) >= 20),
    red_flags JSONB NOT NULL CHECK (jsonb_typeof(red_flags)='array'
        AND jsonb_array_length(red_flags) >= 1),
    status TEXT NOT NULL DEFAULT 'shortlisted'
        CHECK (status IN ('shortlisted','conditional','rejected')),
    rank INTEGER CHECK (rank IS NULL OR rank > 0),
    dispatch_status TEXT NOT NULL DEFAULT 'not_dispatched'
        CHECK (dispatch_status IN ('not_dispatched','dispatched')),
    dispatched_at TIMESTAMPTZ,
    dispatched_by TEXT,
    dispatched_board_task_key TEXT,
    source_ref TEXT NOT NULL DEFAULT
        'teams/research/REPO-DISCOVERY-TOGGLE-PLANNING-2026-12-06.md',
    last_researched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, candidate_key),
    CHECK (score_total =
        coalesce((scores->>'license')::int, -1000)
        + coalesce((scores->>'maintenance')::int, -1000)
        + coalesce((scores->>'security')::int, -1000)
        + coalesce((scores->>'fit')::int, -1000)
        + coalesce((scores->>'evidence')::int, -1000)
        + coalesce((scores->>'integration')::int, -1000)),
    CHECK ((scores->>'license')::int BETWEEN 0 AND 15
        AND (scores->>'maintenance')::int BETWEEN 0 AND 15
        AND (scores->>'security')::int BETWEEN 0 AND 15
        AND (scores->>'fit')::int BETWEEN 0 AND 20
        AND (scores->>'evidence')::int BETWEEN 0 AND 20
        AND (scores->>'integration')::int BETWEEN 0 AND 15),
    -- Evidence badge NOT_VERIFIED সৎ label; evidence score-এর
    -- কারণ score_reasons-এ বাধ্যতামূলক (claim প্রমাণ নয়)।
    CHECK (length(coalesce(score_reasons->>'license','')) >= 8
        AND length(coalesce(score_reasons->>'maintenance','')) >= 8
        AND length(coalesce(score_reasons->>'security','')) >= 8
        AND length(coalesce(score_reasons->>'fit','')) >= 8
        AND length(coalesce(score_reasons->>'evidence','')) >= 8
        AND length(coalesce(score_reasons->>'integration','')) >= 8),
    CHECK ((dispatch_status='dispatched')
        = (dispatched_at IS NOT NULL)),
    CHECK (status <> 'rejected' OR rank IS NULL),
    FOREIGN KEY (tenant_id, dispatched_board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL
);
-- প্রথম apply-এর পুরনো CHECK থাকলে হালনাগাদ (idempotent re-apply)
DO $$
DECLARE c RECORD;
BEGIN
    FOR c IN SELECT conname FROM pg_constraint
        WHERE conrelid='repo_discovery_candidates'::regclass
          AND contype='c'
          AND (pg_get_constraintdef(oid) LIKE '%category%'
            OR pg_get_constraintdef(oid) LIKE '%license ~%'
            OR pg_get_constraintdef(oid) LIKE '%evidence_status%THEN%')
    LOOP
        EXECUTE format(
            'ALTER TABLE repo_discovery_candidates DROP CONSTRAINT %I',
            c.conname);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conrelid='repo_discovery_candidates'::regclass
          AND conname='repo_discovery_category_check') THEN
        ALTER TABLE repo_discovery_candidates
            ADD CONSTRAINT repo_discovery_category_check
            CHECK (category IN ('engine','strategy','data','risk',
                'research','ml','backtest','other'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
        WHERE conrelid='repo_discovery_candidates'::regclass
          AND conname='repo_discovery_license_check') THEN
        ALTER TABLE repo_discovery_candidates
            ADD CONSTRAINT repo_discovery_license_check
            CHECK (length(btrim(license)) BETWEEN 1 AND 80);
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_repo_discovery_rank
    ON repo_discovery_candidates
    (tenant_id, status, score_total DESC, candidate_key);

DO $$
DECLARE t TEXT := 'repo_discovery_candidates';
BEGIN
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    EXECUTE format(
        'CREATE POLICY tenant_select_own ON %I FOR SELECT USING ('
        '(SELECT app_is_ops()) OR ((SELECT app_owner_view()) AND '
        '((SELECT app_current_tenant()) IN (''all'','''') OR '
        'tenant_id=(SELECT app_current_tenant()))) OR '
        '(tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_insert ON %I FOR INSERT WITH CHECK ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_update ON %I FOR UPDATE USING ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant()))))) '
        'WITH CHECK ((SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_delete ON %I FOR DELETE USING ('
        '(SELECT app_is_ops()) OR '
        '(current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify ON %I', t);
    EXECUTE format(
        'CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE '
        'ON %I FOR EACH ROW EXECUTE FUNCTION board_notify()', t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        EXECUTE format('GRANT SELECT ON %I TO adiba_api', t);
        EXECUTE format(
            'REVOKE INSERT, UPDATE, DELETE ON %I FROM adiba_api', t);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION repo_discovery_recompute_ranks(
    p_tenant TEXT
) RETURNS VOID AS $$
BEGIN
    WITH ranked AS (
        SELECT candidate_key,
               row_number() OVER (
                   ORDER BY score_total DESC, candidate_key)::int AS rn
        FROM repo_discovery_candidates
        WHERE tenant_id=p_tenant
          AND status IN ('shortlisted','conditional')
    )
    UPDATE repo_discovery_candidates c
    SET rank=r.rn, updated_at=now()
    FROM ranked r
    WHERE c.tenant_id=p_tenant AND c.candidate_key=r.candidate_key;
    UPDATE repo_discovery_candidates
    SET rank=NULL, updated_at=now()
    WHERE tenant_id=p_tenant AND status='rejected'
      AND rank IS NOT NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION repo_discovery_recompute_ranks(TEXT) FROM PUBLIC;

-- Research lane-এর একমাত্র লেখার দরজা (maker); QA/Quality Gate
-- checker আলাদা। JSON shape = toggle data contract; score_breakdown
-- আকারও গ্রহণযোগ্য (0066 pattern)। Dispatch অবস্থা upsert-এ মুছবে না।
CREATE OR REPLACE FUNCTION upsert_repo_discovery_candidate(
    p_candidate JSONB, p_change_reason TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_key TEXT := coalesce(p_candidate->>'id',
        p_candidate->>'candidate_key', p_candidate->>'key');
    v_old repo_discovery_candidates%ROWTYPE;
    v_total INTEGER;
    v_status TEXT := CASE coalesce(p_candidate->>'status',
            'shortlisted')
        WHEN 'shortlist' THEN 'shortlisted'
        ELSE coalesce(p_candidate->>'status', 'shortlisted') END;
    v_scores JSONB := coalesce(p_candidate->'scores',
        (SELECT jsonb_object_agg(k, v->'score')
         FROM jsonb_each(coalesce(p_candidate->'score_breakdown',
             '{}'::jsonb)) AS e(k, v)));
    v_reasons JSONB := coalesce(p_candidate->'score_reasons',
        p_candidate->'scoreReasons',
        (SELECT jsonb_object_agg(k, v->'reason')
         FROM jsonb_each(coalesce(p_candidate->'score_breakdown',
             '{}'::jsonb)) AS e(k, v)));
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true)='on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor NOT IN ('Research Team','Jamal','Adiba') THEN
        RAISE EXCEPTION 'research_only';
    END IF;
    IF v_key IS NULL OR v_key !~ '^[a-z0-9][a-z0-9-]{1,60}$'
       OR length(btrim(coalesce(p_change_reason,''))) < 8
       OR v_status NOT IN ('shortlisted','conditional','rejected') THEN
        RAISE EXCEPTION 'invalid_candidate';
    END IF;
    v_total := coalesce((v_scores->>'license')::int,-1000)
        + coalesce((v_scores->>'maintenance')::int,-1000)
        + coalesce((v_scores->>'security')::int,-1000)
        + coalesce((v_scores->>'fit')::int,-1000)
        + coalesce((v_scores->>'evidence')::int,-1000)
        + coalesce((v_scores->>'integration')::int,-1000);
    SELECT * INTO v_old FROM repo_discovery_candidates
    WHERE tenant_id=v_tenant AND candidate_key=v_key FOR UPDATE;
    INSERT INTO repo_discovery_candidates (
        tenant_id,candidate_key,name,owner,repo_url,category,
        description,stars,license,last_activity,score_total,scores,
        score_reasons,built_strategy,evidence_status,how_it_helps,
        red_flags,status,source_ref,last_researched_at,updated_at)
    VALUES (
        v_tenant,v_key,p_candidate->>'name',
        coalesce(p_candidate->>'owner','UNKNOWN'),
        coalesce(p_candidate->>'repo_url', p_candidate->>'repoUrl'),
        coalesce(p_candidate->>'category','other'),
        coalesce(p_candidate->>'description',''),
        coalesce((p_candidate->>'stars')::int,0),
        coalesce(p_candidate->>'license','unknown'),
        nullif(coalesce(p_candidate->>'last_activity',
            p_candidate->>'lastActivity'),'')::date,
        v_total,v_scores,v_reasons,
        nullif(coalesce(p_candidate->'built_strategy',
            p_candidate->'builtStrategy'), 'null'::jsonb),
        coalesce(p_candidate->>'evidence_status',
            p_candidate->>'evidenceStatus',
            p_candidate->'built_strategy'->>'evidence_status',
            'not_verified'),
        coalesce(p_candidate->>'how_it_helps',
            p_candidate->>'howItHelps'),
        coalesce(p_candidate->'red_flags', p_candidate->'redFlags'),
        v_status,
        coalesce(p_candidate->>'source_ref',
            p_candidate->>'sourceRef',
            'teams/research/repo-discovery-batch1-seed.json'),
        now(),now())
    ON CONFLICT (tenant_id,candidate_key) DO UPDATE SET
        name=EXCLUDED.name,owner=EXCLUDED.owner,
        repo_url=EXCLUDED.repo_url,category=EXCLUDED.category,
        description=EXCLUDED.description,stars=EXCLUDED.stars,
        license=EXCLUDED.license,
        last_activity=EXCLUDED.last_activity,
        score_total=EXCLUDED.score_total,scores=EXCLUDED.scores,
        score_reasons=EXCLUDED.score_reasons,
        built_strategy=EXCLUDED.built_strategy,
        evidence_status=EXCLUDED.evidence_status,
        how_it_helps=EXCLUDED.how_it_helps,
        red_flags=EXCLUDED.red_flags,status=EXCLUDED.status,
        source_ref=EXCLUDED.source_ref,
        last_researched_at=now(),updated_at=now();
    PERFORM repo_discovery_recompute_ranks(v_tenant);
    RETURN jsonb_build_object('candidate_key',v_key,
        'score_total',v_total,'status',v_status,
        'recorded_by',v_actor);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    upsert_repo_discovery_candidate(JSONB,TEXT) FROM PUBLIC;

-- Dispatch (Alex owner-only): board task তৈরি (strategy-main,
-- Jamal routing) — analysis/integration কাজ, Demo/live/trade নয়।
-- Duplicate idempotent; rejected refuse।
CREATE OR REPLACE FUNCTION dispatch_repo_candidate(
    p_candidate_key TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    c repo_discovery_candidates%ROWTYPE;
    v_list_id UUID; v_task_key TEXT; v_task_id UUID;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true)='on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF p_candidate_key IS NULL
       OR p_candidate_key !~ '^[a-z0-9][a-z0-9-]{1,60}$' THEN
        RAISE EXCEPTION 'invalid_candidate_key';
    END IF;
    SELECT * INTO c FROM repo_discovery_candidates
    WHERE tenant_id=v_tenant AND candidate_key=p_candidate_key
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'candidate_not_found';
    END IF;
    IF c.status='rejected' THEN
        RAISE EXCEPTION 'candidate_rejected';
    END IF;
    IF c.dispatch_status='dispatched' THEN
        RETURN jsonb_build_object(
            'receipt','Dispatch already started for '||c.name,
            'candidate_key',c.candidate_key,'status',c.status,
            'dispatch_status',c.dispatch_status,
            'board_task_key',c.dispatched_board_task_key,
            'idempotent',true,'demo_gate','LOCKED');
    END IF;
    SELECT id INTO v_list_id FROM lists
    WHERE tenant_id=v_tenant AND list_key='strategy-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found';
    END IF;
    v_task_key := 'repo-dispatch-'||c.candidate_key||'-'
        ||to_char(now() AT TIME ZONE 'Asia/Dhaka','YYYYMMDD');
    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,started_at,created_by,origin,
        difficulty,expected_minutes)
    VALUES(v_tenant,v_list_id,v_task_key,
        'Repo Dispatch: '||c.owner||'/'||c.name
        ||' - deep analysis and integration plan',
        'Alex Repository Discovery থেকে dispatch করেছেন। Score '
        ||c.score_total||'/100, rank '
        ||coalesce(c.rank::text,'—')||', status '||c.status
        ||', category '||c.category||', license '||c.license
        ||', stars '||c.stars||', evidence '||c.evidence_status
        ||' (claim প্রমাণ নয়, NOT_VERIFIED সৎ label)। Repo: '
        ||c.repo_url||'. How it helps: '||c.how_it_helps
        ||' Built strategy: '
        ||coalesce(c.built_strategy::text,'none recorded')
        ||'. Red flags: '
        ||(SELECT string_agg(value,'; ')
            FROM jsonb_array_elements_text(c.red_flags))
        ||'. Jamal routing: সঠিক team-কে handover (Research/'
        ||'Strategy Builder/Backend যেটা প্রযোজ্য), maker≠checker, '
        ||'license/security যাচাই, integration পরিকল্পনা + '
        ||'pre-registered test ছাড়া কোনো strategy Demo/live নয়। '
        ||'Cost Tier C; secret/API-key নয়; Demo Gate LOCKED। '
        ||'We never give up; blocker protocol '
        ||'company/BLOCKER-LOG.md।',
        'পাওয়া','Strategy Builder','Jamal','strategy-builder',
        'multiple','none','high',0,
        'repo-discovery:'||c.candidate_key,now(),'Alex',
        'alex_dispatch','medium',120)
    ON CONFLICT (tenant_id,task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
        WHERE tenant_id=v_tenant AND task_key=v_task_key;
    END IF;
    INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,
        to_actor,event_type,note,created_by) VALUES
      (v_tenant,v_task_key||':decision:alex',v_task_id,'Alex','Adiba',
       'decision','Repository Discovery Dispatch click','Alex'),
      (v_tenant,v_task_key||':dispatch:adiba',v_task_id,'Adiba',
       'Jamal','dispatch',
       'Repo dispatch board task তৈরি; Jamal routing','Alex')
    ON CONFLICT (tenant_id,event_key) DO NOTHING;
    UPDATE repo_discovery_candidates SET
        dispatch_status='dispatched',dispatched_at=now(),
        dispatched_by='Alex',
        dispatched_board_task_key=v_task_key,updated_at=now()
    WHERE tenant_id=v_tenant AND candidate_key=c.candidate_key;
    INSERT INTO audit_log(tenant_id,actor,action,table_name,record_id,
        new_value,acted_at,created_by)
    VALUES(v_tenant,'Alex','REPO_DISPATCH_STARTED',
        'repo_discovery_candidates',c.candidate_key,
        jsonb_build_object('board_task_key',v_task_key,
            'demo_gate','LOCKED'),now(),'dashboard');
    RETURN jsonb_build_object(
        'receipt','Dispatch started for '||c.name
            ||' — board task created, Jamal will route it',
        'candidate_key',c.candidate_key,'status',c.status,
        'dispatch_status','dispatched',
        'board_task_key',v_task_key,
        'idempotent',false,'demo_gate','LOCKED');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION dispatch_repo_candidate(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        GRANT EXECUTE ON FUNCTION dispatch_repo_candidate(TEXT)
            TO adiba_api;
    END IF;
END $$;

COMMIT;
