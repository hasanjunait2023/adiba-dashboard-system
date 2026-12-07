-- 0066 Strategy Discovery candidate DB + clone transaction + weekly
-- refresh (Alex 2026-12-06 02:45 +06; board
-- strategy-discovery-system-planning-20261206)।
-- Mentor Discovery (0065)-এর pattern reuse, table reuse নয়: strategy
-- candidate-এর field (author/source/logic/evidence/license), score
-- মাত্রা ও clone target (mentor নয়, strategy project) আলাদা — এক
-- table-এ মেশালে nullable mentor column + দুর্বল CHECK হতো।
-- Planning: teams/project-delivery/
-- STRATEGY-DISCOVERY-SYSTEM-PLANNING-2026-12-06.md
-- Seed নেই: shortlist Research Team-এর কাজ
-- (strategy-discovery-research-20261206); খালি তালিকা সৎ অবস্থা,
-- বানানো candidate নয়। Research upsert function দিয়ে বসাবে।
-- Tier C auto নয়; Demo Gate LOCKED; score profit guarantee নয়।

BEGIN;

CREATE TABLE IF NOT EXISTS strategy_discovery_candidates (
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    candidate_key TEXT NOT NULL
        CHECK (candidate_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    name TEXT NOT NULL CHECK (length(btrim(name)) >= 2),
    author TEXT NOT NULL DEFAULT 'UNKNOWN',
    source_url TEXT NOT NULL DEFAULT 'UNKNOWN'
        CHECK (source_url = 'UNKNOWN'
            OR source_url ~ '^https://[^[:space:]]+$'),
    style TEXT NOT NULL,
    instruments TEXT NOT NULL,
    timeframes TEXT NOT NULL,
    logic_summary TEXT NOT NULL
        CHECK (length(btrim(logic_summary)) >= 20),
    result_evidence TEXT NOT NULL,
    evidence_status TEXT NOT NULL DEFAULT 'not_verified'
        CHECK (evidence_status IN ('audited_live','verified_paper',
            'backtest_only','claimed_unverified','not_verified',
            'disputed')),
    resources JSONB NOT NULL CHECK (jsonb_typeof(resources)='array'
        AND jsonb_array_length(resources) >= 2),
    why_us TEXT NOT NULL CHECK (length(btrim(why_us)) >= 20),
    scores JSONB NOT NULL CHECK (jsonb_typeof(scores)='object'),
    score_reasons JSONB NOT NULL
        CHECK (jsonb_typeof(score_reasons)='object'),
    total_score INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    red_flags JSONB NOT NULL CHECK (jsonb_typeof(red_flags)='array'
        AND jsonb_array_length(red_flags) >= 1),
    automation_fit TEXT NOT NULL,
    system_alignment TEXT NOT NULL,
    license TEXT NOT NULL DEFAULT 'unknown'
        CHECK (license ~ ('^(open-source:[A-Za-z0-9.+-]+|public-domain'
            || '|proprietary-paid|proprietary-free|unknown)$')),
    status TEXT NOT NULL DEFAULT 'shortlisted'
        CHECK (status IN ('shortlisted','cloning','cloned','rejected')),
    rank_position INTEGER CHECK (rank_position IS NULL OR rank_position > 0),
    source_ref TEXT NOT NULL,
    last_researched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    cloned_project_key TEXT,
    cloned_board_task_key TEXT,
    cloned_chat_thread_key TEXT,
    cloned_at TIMESTAMPTZ,
    cloned_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, candidate_key),
    CHECK (total_score =
        coalesce((scores->>'clarity')::int, -1000)
        + coalesce((scores->>'evidence')::int, -1000)
        + coalesce((scores->>'fit')::int, -1000)
        + coalesce((scores->>'resources')::int, -1000)
        + coalesce((scores->>'alignment')::int, -1000)),
    CHECK ((scores->>'clarity')::int BETWEEN 0 AND 20
        AND (scores->>'evidence')::int BETWEEN 0 AND 20
        AND (scores->>'fit')::int BETWEEN 0 AND 20
        AND (scores->>'resources')::int BETWEEN 0 AND 20
        AND (scores->>'alignment')::int BETWEEN 0 AND 20),
    -- Evidence score cap: evidence মাত্রা result-evidence-এর মান
    -- (paper/replication/sample/cost-সচেতনতা) মাপে; evidence_status
    -- live যাচাইয়ের স্তর। backtest_only = backtest/paper evidence
    -- আছে কিন্তু audited live NOT_VERIFIED (result_evidence-এ লিখতে
    -- হবে); not_verified = যাচাইযোগ্য result evidence-ই নেই।
    CHECK ((scores->>'evidence')::int <= CASE evidence_status
        WHEN 'audited_live' THEN 20
        WHEN 'verified_paper' THEN 18
        WHEN 'backtest_only' THEN 17
        WHEN 'claimed_unverified' THEN 12
        WHEN 'not_verified' THEN 10
        WHEN 'disputed' THEN 6 END),
    CHECK (length(coalesce(score_reasons->>'clarity','')) >= 8
        AND length(coalesce(score_reasons->>'evidence','')) >= 8
        AND length(coalesce(score_reasons->>'fit','')) >= 8
        AND length(coalesce(score_reasons->>'resources','')) >= 8
        AND length(coalesce(score_reasons->>'alignment','')) >= 8),
    CHECK ((status IN ('cloning','cloned'))
        = (cloned_at IS NOT NULL)),
    FOREIGN KEY (tenant_id, cloned_project_key)
        REFERENCES spaces(tenant_id, space_key) ON DELETE SET NULL,
    FOREIGN KEY (tenant_id, cloned_board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL,
    FOREIGN KEY (tenant_id, cloned_chat_thread_key)
        REFERENCES chat_threads(tenant_id, thread_key)
        ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_strategy_discovery_rank
    ON strategy_discovery_candidates
    (tenant_id, status, total_score DESC, candidate_key);

CREATE TABLE IF NOT EXISTS strategy_discovery_score_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id TEXT NOT NULL,
    candidate_key TEXT NOT NULL,
    scores JSONB NOT NULL,
    score_reasons JSONB NOT NULL,
    total_score INTEGER NOT NULL CHECK (total_score BETWEEN 0 AND 100),
    source_ref TEXT NOT NULL,
    change_reason TEXT NOT NULL,
    recorded_by TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    FOREIGN KEY (tenant_id, candidate_key)
        REFERENCES strategy_discovery_candidates(tenant_id, candidate_key)
        ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_strategy_discovery_history
    ON strategy_discovery_score_history
    (tenant_id, candidate_key, recorded_at DESC);

CREATE TABLE IF NOT EXISTS strategy_discovery_refresh_runs (
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    run_key TEXT NOT NULL
        CHECK (run_key ~ '^strategy-discovery-refresh-[0-9]{4}-W[0-9]{2}$'),
    scheduled_for TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'scheduled'
        CHECK (status IN ('scheduled','running','completed','failed')),
    board_task_key TEXT,
    candidate_count_before INTEGER,
    candidate_count_after INTEGER,
    summary TEXT,
    evidence_ref TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, run_key),
    FOREIGN KEY (tenant_id, board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE SET NULL
);

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'strategy_discovery_candidates',
        'strategy_discovery_score_history',
        'strategy_discovery_refresh_runs'] LOOP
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
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION strategy_discovery_recompute_ranks(
    p_tenant TEXT
) RETURNS VOID AS $$
BEGIN
    WITH ranked AS (
        SELECT candidate_key,
               row_number() OVER (
                   ORDER BY total_score DESC, candidate_key)::int AS rn
        FROM strategy_discovery_candidates
        WHERE tenant_id=p_tenant AND status='shortlisted'
    )
    UPDATE strategy_discovery_candidates c
    SET rank_position=r.rn, updated_at=now()
    FROM ranked r
    WHERE c.tenant_id=p_tenant AND c.candidate_key=r.candidate_key;
    UPDATE strategy_discovery_candidates
    SET rank_position=NULL, updated_at=now()
    WHERE tenant_id=p_tenant AND status<>'shortlisted'
      AND rank_position IS NOT NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION strategy_discovery_recompute_ranks(TEXT) FROM PUBLIC;

-- Research Team-এর একমাত্র লেখার দরজা (maker)। Strategy Builder
-- fit-check ও QA audit আলাদা (checker) — score বদল এই দরজা দিয়েই,
-- historyসহ। JSON shape = toggle data contract (planning doc §৬)।
CREATE OR REPLACE FUNCTION upsert_strategy_discovery_candidate(
    p_candidate JSONB, p_change_reason TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_key TEXT := coalesce(p_candidate->>'id', p_candidate->>'key');
    v_old strategy_discovery_candidates%ROWTYPE;
    v_total INTEGER;
    v_status TEXT := coalesce(p_candidate->>'status', 'shortlisted');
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
       OR v_status NOT IN ('shortlisted','rejected') THEN
        RAISE EXCEPTION 'invalid_candidate';
    END IF;
    v_total := coalesce((v_scores->>'clarity')::int,-1000)
        + coalesce((v_scores->>'evidence')::int,-1000)
        + coalesce((v_scores->>'fit')::int,-1000)
        + coalesce((v_scores->>'resources')::int,-1000)
        + coalesce((v_scores->>'alignment')::int,-1000);
    SELECT * INTO v_old FROM strategy_discovery_candidates
    WHERE tenant_id=v_tenant AND candidate_key=v_key FOR UPDATE;
    IF FOUND AND v_old.status IN ('cloning','cloned') THEN
        v_status := v_old.status;
    END IF;
    INSERT INTO strategy_discovery_candidates (
        tenant_id,candidate_key,name,author,source_url,style,
        instruments,timeframes,logic_summary,result_evidence,
        evidence_status,resources,why_us,scores,score_reasons,
        total_score,red_flags,automation_fit,system_alignment,
        license,status,source_ref,last_researched_at,updated_at)
    VALUES (
        v_tenant,v_key,p_candidate->>'name',
        coalesce(p_candidate->>'author','UNKNOWN'),
        coalesce(p_candidate->>'source_url',
            p_candidate->>'sourceUrl','UNKNOWN'),
        p_candidate->>'style',p_candidate->>'instruments',
        p_candidate->>'timeframes',
        coalesce(p_candidate->>'logic_summary',
            p_candidate->>'logicSummary'),
        coalesce(p_candidate->>'result_evidence',
            p_candidate->>'resultEvidence'),
        coalesce(p_candidate->>'evidence_status',
            p_candidate->>'evidenceStatus','not_verified'),
        p_candidate->'resources',
        coalesce(p_candidate->>'why_us', p_candidate->>'whyUs'),
        v_scores,v_reasons,v_total,
        coalesce(p_candidate->'red_flags', p_candidate->'redFlags'),
        coalesce(p_candidate->>'automation_fit',
            p_candidate->>'automationFit'),
        coalesce(p_candidate->>'system_alignment',
            p_candidate->>'systemAlignment'),
        coalesce(p_candidate->>'license','unknown'),
        v_status,
        coalesce(p_candidate->>'source_ref',
            p_candidate->>'sourceRef',
            'teams/research/STRATEGY-DISCOVERY-SHORTLIST-2026-12-06.md'),
        now(),now())
    ON CONFLICT (tenant_id,candidate_key) DO UPDATE SET
        name=EXCLUDED.name,author=EXCLUDED.author,
        source_url=EXCLUDED.source_url,style=EXCLUDED.style,
        instruments=EXCLUDED.instruments,
        timeframes=EXCLUDED.timeframes,
        logic_summary=EXCLUDED.logic_summary,
        result_evidence=EXCLUDED.result_evidence,
        evidence_status=EXCLUDED.evidence_status,
        resources=EXCLUDED.resources,why_us=EXCLUDED.why_us,
        scores=EXCLUDED.scores,score_reasons=EXCLUDED.score_reasons,
        total_score=EXCLUDED.total_score,
        red_flags=EXCLUDED.red_flags,
        automation_fit=EXCLUDED.automation_fit,
        system_alignment=EXCLUDED.system_alignment,
        license=EXCLUDED.license,status=EXCLUDED.status,
        source_ref=EXCLUDED.source_ref,
        last_researched_at=now(),updated_at=now();
    IF NOT FOUND OR v_old.scores IS DISTINCT FROM v_scores
       OR v_old.score_reasons IS DISTINCT FROM v_reasons THEN
        INSERT INTO strategy_discovery_score_history (
            tenant_id,candidate_key,scores,score_reasons,total_score,
            source_ref,change_reason,recorded_by)
        VALUES (v_tenant,v_key,v_scores,v_reasons,v_total,
            coalesce(p_candidate->>'source_ref',
                p_candidate->>'sourceRef',
                'teams/research/STRATEGY-DISCOVERY-SHORTLIST-2026-12-06.md'),
            btrim(p_change_reason),v_actor);
    END IF;
    PERFORM strategy_discovery_recompute_ranks(v_tenant);
    RETURN jsonb_build_object('candidate_key',v_key,'total_score',v_total,
        'status',v_status,'recorded_by',v_actor);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    upsert_strategy_discovery_candidate(JSONB,TEXT) FROM PUBLIC;

-- Clone the Strategy (Alex owner-only): mentor clone-এর মতো এক
-- transaction-এ strategy project/space/list/team/coordinator/chat
-- thread/board task+৪ subtask+chain; mentor row নয় (strategy কোনো
-- মানুষ নয়)। Duplicate idempotent; rejected refuse।
CREATE OR REPLACE FUNCTION clone_strategy_candidate(
    p_candidate_key TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    c strategy_discovery_candidates%ROWTYPE;
    v_project TEXT; v_list TEXT; v_team TEXT;
    v_task_key TEXT; v_task_id UUID; v_space_id UUID; v_list_id UUID;
    v_sort INTEGER;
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
    SELECT * INTO c FROM strategy_discovery_candidates
    WHERE tenant_id=v_tenant AND candidate_key=p_candidate_key
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'candidate_not_found';
    END IF;
    IF c.status='rejected' THEN
        RAISE EXCEPTION 'candidate_rejected';
    END IF;
    IF c.status IN ('cloning','cloned') THEN
        RETURN jsonb_build_object(
            'receipt','Clone already started for '||c.name,
            'candidate_key',c.candidate_key,'status',c.status,
            'project_key',c.cloned_project_key,
            'board_task_key',c.cloned_board_task_key,
            'chat_thread_key',c.cloned_chat_thread_key,
            'folder_path','strategies/'||c.cloned_project_key,
            'folder_chat_pending',true,'idempotent',true,
            'demo_gate','LOCKED');
    END IF;

    v_project := 'strategy-'||c.candidate_key;
    v_list := v_project||'-main';
    v_team := v_project||'-team';
    v_task_key := 'clone-strategy-'||c.candidate_key||'-intake-'
        ||to_char(now() AT TIME ZONE 'Asia/Dhaka','YYYYMMDD');

    SELECT coalesce(max(sort_order),80)+10 INTO v_sort
    FROM teams WHERE tenant_id=v_tenant AND kind='project';
    INSERT INTO teams(tenant_id,team_key,name,kind,parent_team_key,
        is_standing,sort_order)
    VALUES(v_tenant,v_team,c.name||' team','project',
        'strategy-builder',true,v_sort)
    ON CONFLICT (tenant_id,team_key) DO NOTHING;
    INSERT INTO agents(tenant_id,agent_key,name,team_key,kind,status)
    VALUES(v_tenant,v_project||'-coordinator',
        c.name||' coordinator',v_team,'coordinator','active')
    ON CONFLICT (tenant_id,agent_key) DO NOTHING;
    INSERT INTO spaces(tenant_id,space_key,name,description,sort_order,
        created_by)
    VALUES(v_tenant,v_project,c.name||' · Strategy clone',
        'Strategy Discovery থেকে Alex clone করেছেন; intake চলছে। '
        ||'Evidence '||c.evidence_status||'; license '||c.license
        ||'; Demo Gate LOCKED।',
        v_sort,'Alex')
    ON CONFLICT (tenant_id,space_key) DO NOTHING
    RETURNING id INTO v_space_id;
    IF v_space_id IS NULL THEN
        SELECT id INTO v_space_id FROM spaces
        WHERE tenant_id=v_tenant AND space_key=v_project;
    END IF;
    INSERT INTO lists(tenant_id,list_key,space_id,name,description,
        sort_order,created_by)
    VALUES(v_tenant,v_list,v_space_id,c.name||' main path',
        'Intake → resource map → rule extraction → spec → Mama gate '
        ||'→ freeze/holdout → pre-registration → backtest → shadow; '
        ||'Demo Alex Tier C।',
        10,'Alex')
    ON CONFLICT (tenant_id,list_key) DO NOTHING
    RETURNING id INTO v_list_id;
    IF v_list_id IS NULL THEN
        SELECT id INTO v_list_id FROM lists
        WHERE tenant_id=v_tenant AND list_key=v_list;
    END IF;
    INSERT INTO chat_threads(tenant_id,thread_key,name,agent_name,
        agent_key,kind,sort_order,active)
    VALUES(v_tenant,v_project,c.name||' — Branch',
        c.name||' coordinator',v_project||'-coordinator','branch',
        v_sort,true)
    ON CONFLICT (tenant_id,thread_key) DO NOTHING;

    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,started_at,created_by,origin,
        difficulty,expected_minutes)
    VALUES(v_tenant,v_list_id,v_task_key,
        'Clone the Strategy: '||c.name||' — intake ও resource map',
        'Alex Strategy Discovery থেকে clone করেছেন। Score '
        ||c.total_score||'/100। Author: '||c.author
        ||'; Source: '||c.source_url||'; License: '||c.license
        ||'; Evidence: '||c.evidence_status||' — '
        ||c.result_evidence||'. Logic: '||c.logic_summary
        ||' Resources: '||(SELECT string_agg(value,'; ')
            FROM jsonb_array_elements_text(c.resources))
        ||'. ধাপ: folder scaffold strategies/'||v_project
        ||' + Muse side chat (Adiba খুলবেন), intake/resource map + '
        ||'license যাচাই (unknown হলে spec gate-এর আগে resolve), '
        ||'rule extraction → candidate register → canonical spec '
        ||'(QA/Red Team, Mama gate), freeze/holdout, '
        ||'pre-registration, backtest, shadow, portfolio slot। '
        ||'Tier C auto নয়; Demo Gate LOCKED। '
        ||'We never give up; blocker protocol company/BLOCKER-LOG.md।',
        'চলছে','Strategy Builder','Jamal','strategy-builder',
        'multiple','none','high',10,
        'strategy-discovery:'||c.candidate_key,now(),'Alex',
        'alex_dispatch','medium',120)
    ON CONFLICT (tenant_id,task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
        WHERE tenant_id=v_tenant AND task_key=v_task_key;
    END IF;

    INSERT INTO subtasks(tenant_id,subtask_key,task_id,title,status,
        assignee_team,assignee_agent,team_id,device,progress_pct,
        sort_order,created_by) VALUES
      (v_tenant,v_task_key||'-folder-chat',v_task_id,
       'Folder scaffold strategies/'||v_project
       ||' + Muse side chat খোলা','পাওয়া','CEO Office','Adiba',
       'ceo-office','multiple',0,10,'Alex'),
      (v_tenant,v_task_key||'-intake',v_task_id,
       'Intake + resource map + license/evidence যাচাই (NOT_VERIFIED label)',
       'পাওয়া','Research Team','Jamal','research','multiple',0,20,'Alex'),
      (v_tenant,v_task_key||'-spec',v_task_id,
       'Rule extraction → candidate register → canonical spec + QA/Red Team (Mama gate)',
       'planning','Strategy Builder','Jamal','strategy-builder',
       'multiple',0,30,'Alex'),
      (v_tenant,v_task_key||'-freeze',v_task_id,
       'Freeze/holdout → pre-registration → backtest → shadow (Demo Alex Tier C)',
       'planning','Strategy Builder','Jamal','strategy-builder',
       'new_vps',0,40,'Alex')
    ON CONFLICT (tenant_id,subtask_key) DO NOTHING;

    INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,
        to_actor,event_type,note,created_by) VALUES
      (v_tenant,v_task_key||':decision:alex',v_task_id,'Alex','Adiba',
       'decision','Strategy Discovery Clone click','Alex'),
      (v_tenant,v_task_key||':dispatch:adiba',v_task_id,'Adiba','Jamal',
       'dispatch','Clone transaction সম্পন্ন; folder/chat dispatch',
       'Alex'),
      (v_tenant,v_task_key||':handoff:jamal',v_task_id,'Jamal',
       'Strategy Builder','handoff',
       'Intake/resource map থেকে strategy cloning শুরু','Alex')
    ON CONFLICT (tenant_id,event_key) DO NOTHING;

    UPDATE strategy_discovery_candidates SET
        status='cloning',rank_position=NULL,
        cloned_project_key=v_project,
        cloned_board_task_key=v_task_key,
        cloned_chat_thread_key=v_project,
        cloned_at=now(),cloned_by='Alex',updated_at=now()
    WHERE tenant_id=v_tenant AND candidate_key=c.candidate_key;
    PERFORM strategy_discovery_recompute_ranks(v_tenant);
    INSERT INTO audit_log(tenant_id,actor,action,table_name,record_id,
        new_value,acted_at,created_by)
    VALUES(v_tenant,'Alex','STRATEGY_CLONE_STARTED',
        'strategy_discovery_candidates',c.candidate_key,
        jsonb_build_object('project_key',v_project,
            'board_task_key',v_task_key,'chat_thread_key',v_project,
            'demo_gate','LOCKED'),now(),'dashboard');
    RETURN jsonb_build_object(
        'receipt','Clone started for '||c.name
            ||' — project, board and chat thread created',
        'candidate_key',c.candidate_key,'status','cloning',
        'project_key',v_project,
        'list_key',v_list,'team_key',v_team,
        'board_task_key',v_task_key,'chat_thread_key',v_project,
        'folder_path','strategies/'||v_project,
        'folder_chat_pending',true,'idempotent',false,
        'demo_gate','LOCKED');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION clone_strategy_candidate(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        GRANT EXECUTE ON FUNCTION clone_strategy_candidate(TEXT)
            TO adiba_api;
    END IF;
END $$;

-- Weekly refresh: শনিবার 10:00 Asia/Dhaka (mentor 09:00-এর ১ ঘণ্টা
-- পরে — একই সময়ে দুই Research task-এর queue চাপ এড়াতে)।
CREATE OR REPLACE FUNCTION schedule_strategy_discovery_refresh(
    p_scheduled_for TIMESTAMPTZ
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_local TIMESTAMP := p_scheduled_for AT TIME ZONE 'Asia/Dhaka';
    v_run_key TEXT; v_task_key TEXT; v_list_id UUID; v_task_id UUID;
    r strategy_discovery_refresh_runs%ROWTYPE;
    v_activate BOOLEAN := p_scheduled_for <= now() + interval '5 minutes';
    v_count INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF v_actor NOT IN ('strategy-discovery-cron','Adiba','Jamal','Alex') THEN
        RAISE EXCEPTION 'cron_only';
    END IF;
    IF p_scheduled_for IS NULL
       OR extract(dow FROM v_local) <> 6
       OR v_local::time <> time '10:00:00' THEN
        RAISE EXCEPTION 'invalid_refresh_schedule';
    END IF;
    v_run_key := 'strategy-discovery-refresh-'
        ||to_char(v_local,'IYYY"-W"IW');
    v_task_key := 'strategy-discovery-refresh-'
        ||to_char(v_local,'YYYYMMDD');
    SELECT * INTO r FROM strategy_discovery_refresh_runs
    WHERE tenant_id=v_tenant AND run_key=v_run_key FOR UPDATE;
    IF FOUND THEN
        IF v_activate AND r.status='scheduled' THEN
            UPDATE strategy_discovery_refresh_runs SET status='running',
                started_at=now(),updated_at=now()
            WHERE tenant_id=v_tenant AND run_key=v_run_key
            RETURNING * INTO r;
            UPDATE tasks SET status='চলছে',progress_pct=10,
                started_at=coalesce(started_at,now()),
                waiting_on=NULL,escalation_at=NULL,updated_at=now()
            WHERE tenant_id=v_tenant AND task_key=r.board_task_key
              AND status IN ('parked','পাওয়া','planning');
            RETURN jsonb_build_object('run_key',r.run_key,
                'status',r.status,'board_task_key',r.board_task_key,
                'scheduled_for',r.scheduled_for,'activated',true,
                'idempotent',false);
        END IF;
        RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
            'board_task_key',r.board_task_key,
            'scheduled_for',r.scheduled_for,'activated',false,
            'idempotent',true);
    END IF;

    SELECT id INTO v_list_id FROM lists
    WHERE tenant_id=v_tenant AND list_key='strategy-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found';
    END IF;
    SELECT count(*) INTO v_count FROM strategy_discovery_candidates
    WHERE tenant_id=v_tenant AND status='shortlisted';
    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,due_at,started_at,created_by,
        origin,difficulty,expected_minutes,waiting_on,escalation_at)
    VALUES(v_tenant,v_list_id,v_task_key,
        'Strategy Discovery weekly refresh — '
        ||to_char(v_local,'YYYY-MM-DD'),
        'Research Team weekly refresh: নতুন strategy candidate খোঁজা, '
        ||'পুরনো ৮–১০ re-score, red-flag/license/evidence scan, '
        ||'Mentor 01/02/03 ও চলমান strategy-র সঙ্গে overlap check। '
        ||'Criteria ৫×২০=১০০ (clarity/evidence/fit/resources/'
        ||'alignment), প্রতিটা score-এর কারণ, primary source, '
        ||'evidence_status + NOT_VERIFIED label, license record। '
        ||'Hard reject: martingale/grid-নির্ভর, repainting/lookahead, '
        ||'stop নেই, ভুয়া result দাবি, duplicate। Strategy Builder '
        ||'automation fit-check, QA evidence audit (maker≠checker)। '
        ||'DB update upsert_strategy_discovery_candidate() দিয়ে, '
        ||'score historyসহ; শেষে '
        ||'complete_strategy_discovery_refresh() + board evidence। '
        ||'Planning teams/project-delivery/'
        ||'STRATEGY-DISCOVERY-SYSTEM-PLANNING-2026-12-06.md। '
        ||'Tier C auto নয়; Demo Gate LOCKED। We never give up; '
        ||'blocker protocol company/BLOCKER-LOG.md।',
        CASE WHEN v_activate THEN 'চলছে' ELSE 'parked' END,
        'Research Team','Jamal','research','multiple','none','high',
        CASE WHEN v_activate THEN 10 ELSE 0 END,
        'strategy-discovery-weekly-cron',p_scheduled_for,
        CASE WHEN v_activate THEN now() END,
        'strategy-discovery-cron','auto','medium',120,
        CASE WHEN v_activate THEN NULL
             ELSE 'weekly cron '||to_char(v_local,'YYYY-MM-DD HH24:MI')
                  ||' Asia/Dhaka' END,
        CASE WHEN v_activate THEN NULL ELSE p_scheduled_for END)
    ON CONFLICT (tenant_id,task_key) DO NOTHING
    RETURNING id INTO v_task_id;
    IF v_task_id IS NULL THEN
        SELECT id INTO v_task_id FROM tasks
        WHERE tenant_id=v_tenant AND task_key=v_task_key;
    END IF;
    INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,
        to_actor,event_type,note,created_by) VALUES
      (v_tenant,v_task_key||':dispatch:cron',v_task_id,
       'strategy-discovery-cron','Jamal','dispatch',
       'Weekly Strategy Discovery refresh schedule/activate',
       'strategy-discovery-cron'),
      (v_tenant,v_task_key||':handoff:jamal',v_task_id,'Jamal',
       'Research Team','handoff','Evidence-based weekly refresh',
       'strategy-discovery-cron')
    ON CONFLICT (tenant_id,event_key) DO NOTHING;
    INSERT INTO strategy_discovery_refresh_runs(tenant_id,run_key,
        scheduled_for,status,board_task_key,candidate_count_before,
        started_at)
    VALUES(v_tenant,v_run_key,p_scheduled_for,
        CASE WHEN v_activate THEN 'running' ELSE 'scheduled' END,
        v_task_key,v_count,CASE WHEN v_activate THEN now() END)
    RETURNING * INTO r;
    RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
        'board_task_key',r.board_task_key,
        'scheduled_for',r.scheduled_for,'activated',v_activate,
        'idempotent',false,'candidate_count_before',v_count);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    schedule_strategy_discovery_refresh(TIMESTAMPTZ) FROM PUBLIC;

CREATE OR REPLACE FUNCTION complete_strategy_discovery_refresh(
    p_run_key TEXT, p_summary TEXT, p_evidence_ref TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    r strategy_discovery_refresh_runs%ROWTYPE;
    v_count INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF v_actor NOT IN ('Research Team','Jamal','Adiba') THEN
        RAISE EXCEPTION 'research_only';
    END IF;
    IF length(btrim(coalesce(p_summary,''))) < 12
       OR length(btrim(coalesce(p_evidence_ref,''))) < 4 THEN
        RAISE EXCEPTION 'invalid_refresh_completion';
    END IF;
    SELECT * INTO r FROM strategy_discovery_refresh_runs
    WHERE tenant_id=v_tenant AND run_key=p_run_key FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'refresh_not_found';
    END IF;
    IF r.status='completed' THEN
        RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
            'board_task_key',r.board_task_key,'idempotent',true);
    END IF;
    SELECT count(*) INTO v_count FROM strategy_discovery_candidates
    WHERE tenant_id=v_tenant AND status='shortlisted';
    UPDATE strategy_discovery_refresh_runs SET status='completed',
        candidate_count_after=v_count,summary=btrim(p_summary),
        evidence_ref=btrim(p_evidence_ref),completed_at=now(),
        updated_at=now()
    WHERE tenant_id=v_tenant AND run_key=p_run_key
    RETURNING * INTO r;
    UPDATE tasks SET status='verification',progress_pct=90,
        evidence_link=btrim(p_evidence_ref),updated_at=now()
    WHERE tenant_id=v_tenant AND task_key=r.board_task_key
      AND status<>'সম্পন্ন';
    RETURN jsonb_build_object('run_key',r.run_key,'status',r.status,
        'board_task_key',r.board_task_key,
        'candidate_count_after',v_count,'idempotent',false);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION
    complete_strategy_discovery_refresh(TEXT,TEXT,TEXT) FROM PUBLIC;

COMMIT;
