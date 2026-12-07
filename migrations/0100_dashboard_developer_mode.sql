-- 0100 Dashboard Developer Mode Slice 1a backend (Alex
-- 2026-12-06 22:59 +06; board
-- dashboard-developer-mode-slice1a-backend-20261206, checker
-- dashboard-developer-mode-slice1a-backend-checker-20261206,
-- maker!=checker; Jamal coordinator)।
-- Planning: teams/frontend/DASHBOARD-DEVELOPER-MODE-PLANNING-2026-12-06.md
-- Checker verdict PASS WITH CONDITIONS:
-- teams/quality-gate/DASHBOARD-DEVELOPER-MODE-PLANNING-CHECKER-VERDICT-2026-12-06.md
-- শর্ত পূরণ এই migration-এ:
--  (2) checker task-এ placeholder নয় — নির্দিষ্ট নামধারী checker
--      pool থেকে আসল agent নাম (deterministic rotation);
--  (3) idempotency DB unique (tenant_id,idempotency_key) +
--      advisory lock + duplicate-এ আগের receipt ফেরত;
--  (4) status column নেই — Alex-এর দেখা status board task join
--      থেকে derived, দ্বিতীয় হাতে-লেখা সত্য নয়;
--  (5) context cap (4KB) ও secret-redact DB স্তরে enforce,
--      body secret-refuse API+DB দুই স্তরে;
--  (6) Tier C detector body+kind+title+section_title-এ, receipt-এ
--      "dispatch মানেই অনুমোদন নয়", auto-execute কখনো নয়।
-- Plus-button (Slice 2 frontend) kind/anchor backend-এ ready:
-- kind new_section/new_page + anchor before:/after:/end_of_page।
-- Owner-only তিন স্তরে: API _require_owner, DB দরজায়
-- app.actor='Alex' + owner_view refuse, FORCE RLS (sharing-grant
-- নেই, ui_preferences 0055 pattern-এর চেয়েও কড়া: SELECT-এও
-- actor='Alex')। লেখা শুধু dispatch_dev_comment() SECURITY
-- DEFINER দরজা দিয়ে; adiba_api-র সরাসরি write grant নেই।
-- এক transaction: comment + maker task + checker task + chain
-- Alex->Adiba->Jamal + receipt (+ Tier C হলে decision card)।
-- Demo Gate LOCKED; Tier C শুধু Alex explicit।
-- Idempotent। Down: 0100_dashboard_developer_mode_down.sql
-- (ops মাত্র; down-এর আগে comment export বাধ্যতামূলক)।
BEGIN;

-- tasks.trigger_type allowlist-এ dev_mode মান (0076 pattern;
-- throwaway rollback test-এ ধরা)। পুরনো সব মান + নতুন দুটো।
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_trigger_type_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
    CHECK (trigger_type IS NULL OR trigger_type IN
        ('gate_change','stale','queue_pressure','schedule',
         'quality_fail','quick_dispatch','team_idle',
         'backlog_low','verdict_record','founder_next_move',
         'dev_mode_comment','dev_mode_comment_checker'));

CREATE TABLE IF NOT EXISTS dev_comments (
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    comment_key TEXT NOT NULL
        CHECK (comment_key ~ '^devc-[0-9]{8}-[a-f0-9]{10}$'),
    kind TEXT NOT NULL DEFAULT 'edit'
        CHECK (kind IN ('edit','new_section','new_page','bug',
                        'motion','text','other')),
    route TEXT CHECK (route IS NULL
        OR char_length(route) BETWEEN 1 AND 160),
    page TEXT CHECK (page IS NULL
        OR char_length(page) BETWEEN 1 AND 80),
    layout_key TEXT CHECK (layout_key IS NULL
        OR char_length(layout_key) BETWEEN 1 AND 240),
    parent_key TEXT CHECK (parent_key IS NULL
        OR char_length(parent_key) BETWEEN 1 AND 240),
    section_title TEXT CHECK (section_title IS NULL
        OR char_length(section_title) BETWEEN 1 AND 200),
    -- Plus-button anchor (Slice 2): before:<layout_key> /
    -- after:<layout_key> / end_of_page; সাধারণ comment-এ NULL।
    anchor TEXT CHECK (anchor IS NULL
        OR anchor = 'end_of_page'
        OR (anchor ~ '^(before|after):.+'
            AND char_length(anchor) <= 260)),
    body TEXT NOT NULL
        CHECK (char_length(btrim(body)) BETWEEN 3 AND 4000),
    context JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(context) = 'object'
               AND octet_length(context::text) <= 4096),
    -- status column ইচ্ছে করে নেই (শর্ত ৪): board task-ই সত্য।
    board_task_key TEXT,
    checker_task_key TEXT,
    checker_agent TEXT NOT NULL
        CHECK (char_length(btrim(checker_agent)) >= 3),
    gate TEXT NOT NULL DEFAULT 'none'
        CHECK (gate IN ('none','alex_tier_c')),
    idempotency_key TEXT NOT NULL
        CHECK (idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9-]{7,79}$'),
    receipt JSONB NOT NULL CHECK (jsonb_typeof(receipt) = 'object'),
    created_by TEXT NOT NULL DEFAULT 'Alex',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, comment_key),
    -- শর্ত ৩: duplicate dispatch DB স্তরেই আটকায়।
    UNIQUE (tenant_id, idempotency_key),
    FOREIGN KEY (tenant_id, board_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE RESTRICT,
    FOREIGN KEY (tenant_id, checker_task_key)
        REFERENCES tasks(tenant_id, task_key) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_dev_comments_route_created
    ON dev_comments (tenant_id, route, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dev_comments_created
    ON dev_comments (tenant_id, created_at DESC);

DO $$
DECLARE t TEXT := 'dev_comments';
BEGIN
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    -- Owner-private: sharing-grant নেই; SELECT-এও শুধু Alex actor,
    -- নিজের tenant, owner_view (Brother/All) নয়। Agent token-এর
    -- actor agent_key বলে DB স্তরেও refuse।
    EXECUTE format(
        'CREATE POLICY tenant_select_own ON %I FOR SELECT USING ('
        '(SELECT app_is_ops()) OR ('
        'current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND current_setting(''app.actor'',true) = ''Alex'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_insert ON %I FOR INSERT WITH CHECK ('
        '(SELECT app_is_ops()) OR ('
        'current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND current_setting(''app.actor'',true) = ''Alex'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_update ON %I FOR UPDATE USING ('
        '(SELECT app_is_ops()) OR ('
        'current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND current_setting(''app.actor'',true) = ''Alex'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant()))))) '
        'WITH CHECK ((SELECT app_is_ops()) OR ('
        'current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND current_setting(''app.actor'',true) = ''Alex'' '
        'AND tenant_id=(SELECT app_current_tenant()) AND '
        '(SELECT app_tenant_member((SELECT app_current_tenant())))))', t);
    EXECUTE format(
        'CREATE POLICY tenant_delete ON %I FOR DELETE USING ('
        '(SELECT app_is_ops()) OR ('
        'current_setting(''app.owner_view'',true) IS DISTINCT FROM ''on'' '
        'AND current_setting(''app.actor'',true) = ''Alex'' '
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

-- Context redact (শর্ত ৫, DB স্তর): top-level string মান secret-ধাঁচের
-- হলে [redacted], লম্বা string 600 অক্ষরে cap। Client বিশ্বাস নয় —
-- API-ও একই কাজ করে, এটা backstop।
CREATE OR REPLACE FUNCTION dev_comment_redact_context(p_context JSONB)
RETURNS JSONB AS $$
DECLARE
    v_out JSONB;
    k TEXT;
    v JSONB;
BEGIN
    IF p_context IS NULL THEN
        RETURN '{}'::jsonb;
    END IF;
    IF jsonb_typeof(p_context) = 'string' THEN
        IF (p_context #>> '{}') ~*
           '(password|passwd|api[_-]?key|secret|private[_-]?key|BEGIN [A-Z ]*PRIVATE|sk-[A-Za-z0-9]{16,})' THEN
            RETURN to_jsonb('[redacted]'::text);
        END IF;
        RETURN to_jsonb(left(p_context #>> '{}', 600));
    END IF;
    IF jsonb_typeof(p_context) = 'object' THEN
        v_out := '{}'::jsonb;
        FOR k, v IN SELECT key, value FROM jsonb_each(p_context) LOOP
            v_out := v_out || jsonb_build_object(
                k, dev_comment_redact_context(v));
        END LOOP;
        RETURN v_out;
    END IF;
    IF jsonb_typeof(p_context) = 'array' THEN
        SELECT coalesce(jsonb_agg(dev_comment_redact_context(e)), '[]'::jsonb)
          INTO v_out FROM jsonb_array_elements(p_context) AS e;
        RETURN v_out;
    END IF;
    RETURN p_context;
END;
$$ LANGUAGE plpgsql IMMUTABLE;
REVOKE ALL ON FUNCTION dev_comment_redact_context(JSONB) FROM PUBLIC;

-- Dispatch দরজা (Alex owner-only): এক transaction-এ comment +
-- maker task (Frontend Team, Jamal routing) + checker task (আগে
-- তৈরি, আসল checker নাম) + chain Alex->Adiba->Jamal + receipt।
-- Tier C ভাষা হলে gate alex_tier_c + অনুমোদন-অপেক্ষা + decision
-- card; dispatch মানেই অনুমোদন নয়, auto-execute কখনো নয়।
CREATE OR REPLACE FUNCTION dispatch_dev_comment(
    p_kind TEXT, p_route TEXT, p_page TEXT, p_layout_key TEXT,
    p_parent_key TEXT, p_section_title TEXT, p_anchor TEXT,
    p_body TEXT, p_context JSONB, p_idempotency_key TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_kind TEXT := coalesce(nullif(btrim(coalesce(p_kind,'')),''),'edit');
    v_route TEXT := nullif(btrim(coalesce(p_route,'')),'');
    v_page TEXT := nullif(btrim(coalesce(p_page,'')),'');
    v_layout TEXT := nullif(btrim(coalesce(p_layout_key,'')),'');
    v_parent TEXT := nullif(btrim(coalesce(p_parent_key,'')),'');
    v_section TEXT := nullif(btrim(coalesce(p_section_title,'')),'');
    v_anchor TEXT := nullif(btrim(coalesce(p_anchor,'')),'');
    v_body TEXT := btrim(coalesce(p_body,''));
    v_context JSONB := dev_comment_redact_context(
        coalesce(p_context, '{}'::jsonb));
    v_idem TEXT := btrim(coalesce(p_idempotency_key,''));
    v_existing dev_comments%ROWTYPE;
    v_day TEXT := to_char(now() AT TIME ZONE 'Asia/Dhaka','YYYYMMDD');
    v_hash TEXT;
    v_comment_key TEXT;
    v_task_key TEXT;
    v_checker_key TEXT;
    -- শর্ত ২: নামধারী checker pool (সবাই system-এ প্রতিষ্ঠিত আসল
    -- checker নাম; placeholder/খালি নয়)। Rotation deterministic।
    v_checker_pool TEXT[] := ARRAY[
        'Quality Gate Checker',
        'Quality Gate Checker DevMode2259',
        'Quality Gate Checker DevMode1a'];
    v_checker TEXT;
    v_list_id UUID;
    v_task_id UUID;
    v_checker_id UUID;
    v_team_name TEXT;
    v_checker_team_name TEXT;
    v_title TEXT;
    v_title_section TEXT;
    v_tier_c BOOLEAN;
    v_gate TEXT;
    v_receipt JSONB;
    v_receipt_text TEXT;
BEGIN
    -- Developer Mode শুধু Alex-এর নিজের dashboard tenant-এ
    -- (API_TENANT='adiba'); অন্য tenant-এ স্পষ্ট refuse।
    IF v_tenant IS NULL OR v_tenant <> 'adiba'
       OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF v_kind NOT IN ('edit','new_section','new_page','bug',
                      'motion','text','other')
       OR char_length(v_body) NOT BETWEEN 3 AND 4000
       OR v_idem !~ '^[A-Za-z0-9][A-Za-z0-9-]{7,79}$'
       OR char_length(coalesce(v_route,'')) > 160
       OR char_length(coalesce(v_page,'')) > 80
       OR char_length(coalesce(v_layout,'')) > 240
       OR char_length(coalesce(v_parent,'')) > 240
       OR char_length(coalesce(v_section,'')) > 200
       OR (v_anchor IS NOT NULL AND v_anchor <> 'end_of_page'
           AND (v_anchor !~ '^(before|after):.+'
                OR char_length(v_anchor) > 260)) THEN
        RAISE EXCEPTION 'invalid_dev_comment';
    END IF;
    -- শর্ত ৫: context cap DB স্তরে (redact-এর পরেও বড় হলে refuse)।
    IF octet_length(v_context::text) > 4096 THEN
        RAISE EXCEPTION 'invalid_dev_context';
    END IF;
    -- Body/section secret-refuse DB স্তরে (API-তেও আছে)।
    IF (v_body || ' ' || coalesce(v_section,'')) ~*
       '(password|passwd|api[_-]?key|secret|private[_-]?key|BEGIN [A-Z ]*PRIVATE|sk-[A-Za-z0-9]{16,})' THEN
        RAISE EXCEPTION 'secret_like_text';
    END IF;
    -- শর্ত ৩: একই idempotency-র parallel dispatch serialize;
    -- duplicate-এ আগের receipt-ই ফেরত, নতুন task নয়।
    PERFORM pg_advisory_xact_lock(
        hashtext('dev-comment:' || v_tenant || ':' || v_idem));
    SELECT * INTO v_existing FROM dev_comments
     WHERE tenant_id = v_tenant AND idempotency_key = v_idem;
    IF FOUND THEN
        RETURN v_existing.receipt || jsonb_build_object(
            'idempotent', true);
    END IF;
    v_hash := substr(md5(v_tenant || ':' || v_idem), 1, 12);
    v_comment_key := 'devc-' || v_day || '-' || substr(v_hash,1,10);
    v_task_key := 'dev-mode-' || v_day || '-' || v_hash;
    v_checker_key := v_task_key || '-checker';
    v_checker := v_checker_pool[
        1 + (abs(hashtext(v_idem)) % array_length(v_checker_pool,1))];
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = v_tenant AND list_key = 'operations-main';
    IF v_list_id IS NULL THEN
        RAISE EXCEPTION 'list_not_found';
    END IF;
    SELECT name INTO v_team_name FROM teams
     WHERE tenant_id = v_tenant AND team_key = 'frontend';
    SELECT name INTO v_checker_team_name FROM teams
     WHERE tenant_id = v_tenant AND team_key = 'quality-gate';
    IF v_team_name IS NULL OR v_checker_team_name IS NULL THEN
        RAISE EXCEPTION 'team_not_found';
    END IF;
    -- Board title English-only (0070 guard): section title থেকে
    -- শুধু ASCII অংশ; Alex-এর আসল লেখা description-এ হুবহু।
    v_title_section := btrim(regexp_replace(
        coalesce(v_section,''), '[^A-Za-z0-9 _./-]', '', 'g'));
    v_title := left('Dev Mode: ' || replace(v_kind,'_',' ')
        || ' on ' || coalesce(
            nullif(regexp_replace(coalesce(v_page,''),
                '[^A-Za-z0-9 _./-]', '', 'g'),''),
            'dashboard')
        || CASE WHEN v_title_section <> ''
                THEN ' / ' || v_title_section ELSE '' END, 200);
    -- শর্ত ৬: detector body+kind+title+section_title-এ; cost/paid
    -- সংকীর্ণ phrase-ও Tier C পথে (কেনা comment দিয়ে নয়)।
    v_tier_c := automation_tier_c_text(
            v_body || ' ' || v_kind || ' ' || v_title || ' '
            || coalesce(v_section,''))
        OR (v_body || ' ' || coalesce(v_section,'')) ~*
           '(buy[[:space:]]+(a|the|an)[[:space:]]+(subscription|plan|service)|make[[:space:]]+(a[[:space:]]+)?payment|paid[[:space:]]+(plan|subscription|service)|spend[[:space:]]+money|charge[[:space:]]+my[[:space:]]+card|ডেমো[[:space:]]*ট্রেড|লাইভ[[:space:]]*ট্রেড)';
    v_gate := CASE WHEN v_tier_c THEN 'alex_tier_c' ELSE 'none' END;
    v_receipt_text := 'Received by Adiba — board task ' || v_task_key
        || '; Jamal will route it to Frontend Team. '
        || 'Dispatch মানেই Tier C অনুমোদন নয় '
        || '(dispatch is not Tier C approval).'
        || CASE WHEN v_tier_c
                THEN ' Tier C language detected: waiting for your '
                     || 'explicit Tier C approval; nothing executes.'
                ELSE '' END;
    -- Maker task (Jamal routing; Adiba planning করে Frontend Team)।
    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,created_by,origin,
        trigger_type,trigger_reason,difficulty,expected_minutes)
    VALUES(v_tenant,v_list_id,v_task_key,v_title,
        'Alex Developer Mode comment (হুবহু):' || E'\n' || v_body
        || E'\n\nKind: ' || v_kind
        || E'\nRoute: ' || coalesce(v_route,'(none)')
        || E'\nPage: ' || coalesce(v_page,'(none)')
        || E'\nLayout key: ' || coalesce(v_layout,'(page-level)')
        || E'\nParent key: ' || coalesce(v_parent,'(none)')
        || E'\nSection title: ' || coalesce(v_section,'(none)')
        || E'\nAnchor: ' || coalesce(v_anchor,'(none)')
        || E'\nComment key: ' || v_comment_key
        || E'\nChecker task (আগে তৈরি): ' || v_checker_key
        || ' (' || v_checker || ', maker!=checker)'
        || E'\nContext snapshot (redacted, capped): '
        || left(v_context::text, 1500)
        || E'\n\nনির্দেশ: Adiba planning করবেন, Jamal handover করে '
        || 'Frontend Team-কে দেবেন; team comment+context-এর উপর '
        || 'research করে edit করবে। Evidence ছাড়া সম্পন্ন নয়; '
        || 'verification-এ আগে তৈরি checker যাচাই করবে। '
        || CASE WHEN v_tier_c
                THEN 'Tier C ভাষা ধরা পড়েছে: Alex explicit specific '
                     || 'approval ছাড়া execution নয়; dispatch মানেই '
                     || 'অনুমোদন নয়। Demo Gate LOCKED। '
                ELSE 'Tier C (trade/Demo/cost/account/risk) হলে '
                     || 'Alex explicit approval ছাড়া নয়; dispatch '
                     || 'মানেই অনুমোদন নয়। ' END
        || 'We never give up; blocker protocol '
        || 'company/BLOCKER-LOG.md। Coordination VM, execution '
        || 'new VPS/multiple।',
        CASE WHEN v_tier_c THEN 'অনুমোদন-অপেক্ষা' ELSE 'পাওয়া' END,
        v_team_name,'Jamal','frontend','multiple',v_gate,
        'high',0,'dev-mode:' || v_comment_key,'Alex',
        'alex_dispatch','dev_mode_comment',
        'Alex dispatched a Developer Mode comment from the dashboard',
        'medium',120)
    RETURNING id INTO v_task_id;
    -- Checker task একই transaction-এ আগে তৈরি (verification guard:
    -- checker আগে assign; waiting-on maker verification)।
    INSERT INTO tasks(tenant_id,list_id,task_key,title,description,
        status,assignee_team,assignee_agent,team_id,device,gate,
        priority,progress_pct,source_ref,created_by,origin,
        trigger_type,trigger_reason,difficulty,expected_minutes,
        waiting_on,escalation_at)
    VALUES(v_tenant,v_list_id,v_checker_key,
        left('Checker: ' || v_title, 200),
        'Developer Mode comment-এর checker (maker!=checker)। '
        || 'Maker task: ' || v_task_key || '; comment: '
        || v_comment_key || '। Maker verification-এ গেলে যাচাই: '
        || 'Alex comment হুবহু পূরণ, owner-only/RLS অক্ষত, '
        || 'evidence pointer, live surface প্রমাণ। Tier C '
        || 'auto-execute নয়; Demo Gate LOCKED।',
        'planning',v_checker_team_name,v_checker,'quality-gate',
        'multiple','none','high',0,
        'dev-mode:' || v_comment_key,'Alex','alex_dispatch',
        'dev_mode_comment_checker',
        'Checker created at dispatch, before maker verification',
        'medium',60,
        'maker ' || v_task_key || ' verification',
        now() + interval '24 hours')
    RETURNING id INTO v_checker_id;
    v_receipt := jsonb_build_object(
        'comment_key', v_comment_key,
        'board_task_key', v_task_key,
        'checker_task_key', v_checker_key,
        'checker_agent', v_checker,
        'kind', v_kind,
        'gate', v_gate,
        'tier_c', v_tier_c,
        'status', CASE WHEN v_tier_c THEN 'waiting_tier_c'
                       ELSE 'received' END,
        'idempotent', false,
        'receipt', v_receipt_text,
        'decision_request_key',
            CASE WHEN v_tier_c THEN 'tierc-' || v_task_key END,
        'demo_gate', 'LOCKED');
    INSERT INTO dev_comments(tenant_id,comment_key,kind,route,page,
        layout_key,parent_key,section_title,anchor,body,context,
        board_task_key,checker_task_key,checker_agent,gate,
        idempotency_key,receipt,created_by)
    VALUES(v_tenant,v_comment_key,v_kind,v_route,v_page,v_layout,
        v_parent,v_section,v_anchor,v_body,v_context,
        v_task_key,v_checker_key,v_checker,v_gate,
        v_idem,v_receipt,'Alex');
    INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,
        to_actor,event_type,note,created_by) VALUES
      (v_tenant,v_task_key || ':decision:alex',v_task_id,'Alex',
       'Adiba','decision',
       'Developer Mode comment dispatch (' || v_comment_key || ')',
       'Alex'),
      (v_tenant,v_task_key || ':dispatch:adiba',v_task_id,'Adiba',
       'Jamal','dispatch',
       'Dev Mode board task তৈরি; Jamal routing to Frontend Team',
       'Alex'),
      (v_tenant,v_checker_key || ':dispatch:adiba',v_checker_id,
       'Adiba',v_checker,'dispatch',
       'Checker assigned at dispatch (maker!=checker)','Alex')
    ON CONFLICT (tenant_id,event_key) DO NOTHING;
    INSERT INTO receipts(tenant_id,receipt_key,task_id,recipient,
        submission_id,submitted_at,note,created_by)
    VALUES(v_tenant,'dev-mode:' || v_comment_key,v_task_id,'Adiba',
        v_comment_key,now(),v_receipt_text,'dashboard')
    ON CONFLICT (tenant_id,receipt_key) DO NOTHING;
    IF v_tier_c THEN
        INSERT INTO decision_requests(tenant_id,request_key,task_id,
            project_key,title,context,recommendation,risk_note,
            tier,status,requested_by,created_by)
        VALUES(v_tenant,'tierc-' || v_task_key,v_task_id,
            'automation',
            left('Tier C approval: ' || v_title, 200),
            'Alex Developer Mode comment contained Tier C language. '
            || 'Task ' || v_task_key || ' is parked at the Tier C '
            || 'gate; nothing executes until this decision. '
            || 'Dispatch is not Tier C approval.',
            'Adiba recommends: approve only the exact scope, or '
            || 'reject and re-dispatch as preparation work.',
            'Demo Gate LOCKED until explicit Tier C approval.',
            'tier_c','pending','Adiba','dashboard')
        ON CONFLICT (tenant_id,request_key) DO NOTHING;
    END IF;
    INSERT INTO audit_log(tenant_id,actor,action,table_name,record_id,
        new_value,acted_at,created_by)
    VALUES(v_tenant,'Alex','DEV_COMMENT_DISPATCH','dev_comments',
        v_comment_key,
        jsonb_build_object('board_task_key',v_task_key,
            'checker_task_key',v_checker_key,'kind',v_kind,
            'gate',v_gate,'demo_gate','LOCKED'),
        now(),'dashboard');
    RETURN v_receipt;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION dispatch_dev_comment(
    TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        GRANT EXECUTE ON FUNCTION dispatch_dev_comment(
            TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT)
            TO adiba_api;
    END IF;
END $$;

-- Developer toggle preference: ui_preferences allowlist-এ dev_mode
-- on|off (0091 pattern; আগের সব preference অপরিবর্তিত)। Toggle
-- on মানেই access নয় — আসল দরজা প্রতি request-এ owner যাচাই।
CREATE OR REPLACE FUNCTION set_ui_preference(
    p_key TEXT, p_value TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(current_setting('app.actor', true), '');
    v_row ui_preferences%ROWTYPE;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor IS DISTINCT FROM 'Alex' THEN
        RAISE EXCEPTION 'owner_only';
    END IF;
    IF NOT (
        (p_key = 'kanban_density'
            AND p_value IN ('compact', 'comfortable'))
        OR (p_key = 'kanban_mode'
            AND p_value IN ('normal', 'interactive'))
        OR (p_key = 'overview_panel'
            AND p_value IN ('open', 'min'))
        OR (p_key = 'theme'
            AND p_value IN ('black', 'sky', 'emerald', 'sunset',
                            'graphite', 'royal'))
        OR (p_key = 'theme_mode'
            AND p_value IN ('light', 'dark'))
        OR (p_key = 'chat_panel'
            AND (p_value = 'closed'
                 OR EXISTS (SELECT 1 FROM chat_threads ct
                             WHERE ct.tenant_id = v_tenant
                               AND ct.thread_key = p_value
                               AND ct.active)))
        OR (p_key = 'side_panel_width'
            AND p_value ~ '^[0-9]{3}$'
            AND p_value::int BETWEEN 180 AND 360)
        OR (p_key = 'overview_panel_width'
            AND p_value ~ '^[0-9]{3}$'
            AND p_value::int BETWEEN 260 AND 560)
        OR (p_key = 'rest_mode'
            AND p_value IN ('on', 'off'))
        OR (p_key = 'dev_mode'
            AND p_value IN ('on', 'off'))
    ) THEN
        RAISE EXCEPTION 'invalid_ui_preference';
    END IF;
    INSERT INTO ui_preferences
        (tenant_id, pref_key, pref_value, updated_at, updated_by)
    VALUES (v_tenant, p_key, p_value, now(), v_actor)
    ON CONFLICT (tenant_id, pref_key) DO UPDATE
        SET pref_value = EXCLUDED.pref_value,
            updated_at = now(),
            updated_by = EXCLUDED.updated_by
    RETURNING * INTO v_row;
    RETURN jsonb_build_object(
        'key', v_row.pref_key,
        'value', v_row.pref_value,
        'updated_at', v_row.updated_at);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION set_ui_preference(TEXT, TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            set_ui_preference(TEXT, TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
