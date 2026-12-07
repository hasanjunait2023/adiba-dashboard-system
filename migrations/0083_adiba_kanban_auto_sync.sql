-- 0083_adiba_kanban_auto_sync.sql — Adiba Kanban auto-create +
-- stage auto-sync (Alex অনুমোদন 2026-12-06 06:15 +06; board
-- adiba-kanban-auto-create-sync-fix-20261206; audit
-- teams/frontend/ADIBA-KANBAN-INTEGRATION-AUDIT-2026-12-06.md)।
-- * Gap: Alex call-কাজ dispatch হলেও Received card auto হয় না
--   (card মাত্র ১ seed), board status বদলালে stage auto এগোয় না।
-- * Hook DB trigger-এ: সব create/status পথ (board_dispatch CLI,
--   backend API, script psql) tasks table দিয়েই যায় — এক
--   জায়গায় sync, কোনো পথ বাদ নয়, logic duplicate নয়।
-- * Eligibility: tenant adiba + Alex-source convention
--   (source_ref 'Alex ...' + created_by Adiba/Jamal) অথবা
--   origin='alex_dispatch' (board_dispatch --kanban flag)।
--   Noise বাদ: trigger_type alarm, ready/recurring, checker-key,
--   hire-replica/stale-escalation/adiba-kanban-broken alarm।
--   আজ ১২৩৯ task তৈরি — সব card করলে Kanban ডুবে যাবে।
-- * Stage mapping: পাওয়া->received (create মুহূর্ত),
--   planning->planning, চলছে->team (planning->jamal->team এক
--   ধাপ করে walk, skip নয়), verification->checker,
--   সম্পন্ন->final (evidence board evidence_link থেকে path
--   token; evidence ছাড়া Final নয়)। অনুমোদন-অপেক্ষা/blocked/
--   parked stage নাড়ে না। Card কখনো পেছনে নয়। Monitoring
--   manual/watcher ধাপ।
-- * Dedup: partial unique index (tenant_id, board_task_key)।
-- * Trigger fail-open: sync ব্যর্থ হলে WARNING, board dispatch
--   আটকায় না (critical path)। Manual sync call-এ ফল jsonb।
-- * Audit actor 'kanban-auto-sync' (impersonation নয়)।
-- * Owner নোট: adiba_personal_tasks postgres-owned (0080);
--   এই migration-ও postgres দিয়ে apply হয়, sync function
--   SECURITY DEFINER postgres — 0080 door-এর মতোই। adiba peer
--   role-কে direct card write grant নয় (0081 সরু নীতি অটুট),
--   শুধু manual sync function EXECUTE। RLS অটুট।
-- * Tier C advance = প্রস্তুতি, execution নয়। Mama verdict
--   শুধু Mama। Sara info-only। Demo LOCKED। Idempotent।
-- Down: 0083_adiba_kanban_auto_sync_down.sql।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.adiba_personal_tasks') IS NULL THEN
        RAISE EXCEPTION '0080 আগে প্রয়োগ করতে হবে '
            '(adiba_personal_tasks নেই)';
    END IF;
END $$;

-- Dedup: এক board task, এক card।
CREATE UNIQUE INDEX IF NOT EXISTS
    uq_adiba_personal_tasks_board_task
    ON adiba_personal_tasks (tenant_id, board_task_key)
    WHERE board_task_key IS NOT NULL;

-- Eligibility: কোন board task Alex/Adiba call-কাজের card পাবে।
CREATE OR REPLACE FUNCTION adiba_kanban_task_eligible(t tasks)
RETURNS BOOLEAN AS $$
    SELECT t.tenant_id = 'adiba'
       AND t.trigger_type IS NULL
       AND NOT t.is_ready
       AND NOT t.is_recurring
       AND t.task_key NOT LIKE '%checker%'
       AND t.task_key NOT LIKE 'hire-replica%'
       AND t.task_key NOT LIKE 'stale-escalation%'
       AND t.task_key NOT LIKE 'adiba-kanban-broken%'
       AND (t.origin = 'alex_dispatch'
            OR (t.source_ref ~ '^Alex '
                AND t.created_by IN ('Adiba', 'Jamal')));
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

-- Board status -> card stage (NULL = stage নাড়বে না)।
CREATE OR REPLACE FUNCTION adiba_kanban_target_stage(p_status TEXT)
RETURNS TEXT AS $$
    SELECT CASE p_status
        WHEN 'পাওয়া' THEN 'received'
        WHEN 'planning' THEN 'planning'
        WHEN 'চলছে' THEN 'team'
        WHEN 'verification' THEN 'checker'
        WHEN 'সম্পন্ন' THEN 'final'
        ELSE NULL END;
$$ LANGUAGE sql IMMUTABLE SET search_path = public;

-- Evidence: free-text evidence_link থেকে আসল path token বের
-- করা (watcher path existence যাচাই করে; 'QG Checker ... path
-- ...' free-text path ভেবে broken alarm দিত)। Path না থাকলে
-- পুরো text-ই evidence (watcher text kind)।
CREATE OR REPLACE FUNCTION adiba_kanban_evidence(p_evidence TEXT)
RETURNS TEXT AS $$
DECLARE
    v TEXT := btrim(coalesce(p_evidence, ''));
    m TEXT;
BEGIN
    IF v = '' THEN
        RETURN '';
    END IF;
    m := (regexp_match(v,
        '([A-Za-z0-9_./-]+\.(md|py|json|txt|html|log|png))'))[1];
    IF m IS NOT NULL AND length(m) >= 8 THEN
        RETURN m;
    END IF;
    RETURN left(v, 500);
END;
$$ LANGUAGE plpgsql IMMUTABLE SET search_path = public;

-- Sync দরজা: card না থাকলে Received তৈরি (eligible/force হলে),
-- তারপর target stage পর্যন্ত এক ধাপ করে walk। Card থাকলে
-- eligibility যাই হোক stage sync হয় (tracked কাজ)। পেছনে নয়।
CREATE OR REPLACE FUNCTION adiba_kanban_sync_from_task(
    p_task_key TEXT, p_force BOOLEAN DEFAULT false
) RETURNS JSONB AS $$
DECLARE
    t tasks%ROWTYPE;
    c adiba_personal_tasks%ROWTYPE;
    v_stages TEXT[] := ARRAY['received','planning','jamal','team',
                             'checker','final','monitoring'];
    v_target TEXT;
    v_from INT;
    v_to INT;
    v_i INT;
    v_card_key TEXT;
    v_title TEXT;
    v_instruction TEXT;
    v_evidence TEXT;
    v_created BOOLEAN := false;
BEGIN
    SELECT * INTO t FROM tasks
     WHERE tenant_id = 'adiba' AND task_key = p_task_key;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false,
            'reason', 'board_task_not_found',
            'board_task_key', p_task_key);
    END IF;
    SELECT * INTO c FROM adiba_personal_tasks
     WHERE tenant_id = 'adiba' AND board_task_key = p_task_key
     FOR UPDATE;
    IF NOT FOUND THEN
        IF NOT p_force AND NOT adiba_kanban_task_eligible(t) THEN
            RETURN jsonb_build_object('ok', false,
                'reason', 'not_eligible',
                'board_task_key', p_task_key);
        END IF;
        v_card_key := CASE
            WHEN t.task_key ~ '^[a-z0-9][a-z0-9-]{2,80}$'
            THEN t.task_key
            ELSE left(regexp_replace(lower(t.task_key),
                     '[^a-z0-9-]', '-', 'g'), 72)
                 || '-' || substr(md5(t.task_key), 1, 8) END;
        v_title := left(btrim(t.title), 220);
        IF length(v_title) < 8 THEN
            v_title := v_title || ' (board task)';
        END IF;
        v_instruction := btrim(coalesce(
            nullif(btrim(coalesce(t.description, '')), ''),
            nullif(btrim(coalesce(t.source_ref, '')), ''),
            t.title));
        IF length(v_instruction) < 8 THEN
            v_instruction := v_instruction || ' — ' || t.title;
        END IF;
        INSERT INTO adiba_personal_tasks (
            tenant_id, card_key, title, alex_instruction, stage,
            board_task_key, owner_team, gate)
        VALUES (
            'adiba', v_card_key, v_title, left(v_instruction, 2000),
            'received', t.task_key,
            CASE WHEN length(btrim(coalesce(
                        t.assignee_team, ''))) >= 3
                 THEN btrim(t.assignee_team) ELSE 'Adiba' END,
            CASE t.gate WHEN 'mama_then_alex' THEN 'mama'
                        WHEN 'mama' THEN 'mama'
                        WHEN 'alex_tier_c' THEN 'alex_tier_c'
                        ELSE 'none' END)
        ON CONFLICT (tenant_id, board_task_key)
            WHERE board_task_key IS NOT NULL DO NOTHING;
        v_created := FOUND;
        SELECT * INTO c FROM adiba_personal_tasks
         WHERE tenant_id = 'adiba' AND board_task_key = p_task_key
         FOR UPDATE;
        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', false,
                'reason', 'card_create_conflict',
                'board_task_key', p_task_key);
        END IF;
        IF v_created THEN
            INSERT INTO audit_log (tenant_id, actor, action,
                table_name, record_id, new_value, acted_at,
                created_by)
            VALUES ('adiba', 'kanban-auto-sync',
                'ADIBA_KANBAN_AUTO_CREATE', 'adiba_personal_tasks',
                c.card_key,
                jsonb_build_object('stage', 'received',
                    'board_task_key', p_task_key,
                    'board_status', t.status,
                    'force', p_force),
                now(), 'system');
        END IF;
    END IF;
    v_target := adiba_kanban_target_stage(t.status);
    IF v_target IS NULL THEN
        RETURN jsonb_build_object('ok', true,
            'card_key', c.card_key, 'stage', c.stage,
            'created', v_created, 'moved', false,
            'board_status', t.status);
    END IF;
    v_from := array_position(v_stages, c.stage);
    v_to := array_position(v_stages, v_target);
    IF v_to <= v_from THEN
        RETURN jsonb_build_object('ok', true,
            'card_key', c.card_key, 'stage', c.stage,
            'created', v_created, 'moved', false,
            'board_status', t.status);
    END IF;
    v_evidence := adiba_kanban_evidence(t.evidence_link);
    IF v_target = 'final' AND length(v_evidence) < 8 THEN
        -- Evidence ছাড়া Final নয় (honesty gate): card Checker-এ
        -- থামবে, board evidence এলে পরের sync-এ Final হবে।
        v_to := array_position(v_stages, 'checker');
        IF v_to <= v_from THEN
            RETURN jsonb_build_object('ok', true,
                'card_key', c.card_key, 'stage', c.stage,
                'created', v_created, 'moved', false,
                'reason', 'evidence_required',
                'board_status', t.status);
        END IF;
    END IF;
    -- এক ধাপ করে walk (skip নয়, guard-এর আত্মা অটুট)।
    FOR v_i IN v_from + 1 .. v_to LOOP
        UPDATE adiba_personal_tasks
           SET stage = v_stages[v_i],
               evidence = CASE
                   WHEN v_stages[v_i] IN ('final', 'monitoring')
                   THEN v_evidence ELSE evidence END,
               completed_at = CASE
                   WHEN v_stages[v_i] IN ('final', 'monitoring')
                   THEN coalesce(completed_at, now())
                   ELSE completed_at END,
               owner_team = CASE
                   WHEN length(btrim(coalesce(
                            t.assignee_team, ''))) >= 3
                   THEN btrim(t.assignee_team)
                   ELSE owner_team END,
               stage_changed_at = now(),
               updated_at = now()
         WHERE tenant_id = 'adiba' AND card_key = c.card_key;
    END LOOP;
    INSERT INTO audit_log (tenant_id, actor, action, table_name,
        record_id, old_value, new_value, acted_at, created_by)
    VALUES ('adiba', 'kanban-auto-sync', 'ADIBA_KANBAN_AUTO_SYNC',
        'adiba_personal_tasks', c.card_key,
        jsonb_build_object('stage', c.stage),
        jsonb_build_object('stage', v_stages[v_to],
            'board_task_key', p_task_key,
            'board_status', t.status),
        now(), 'system');
    RETURN jsonb_build_object('ok', true,
        'card_key', c.card_key, 'from_stage', c.stage,
        'stage', v_stages[v_to], 'created', v_created,
        'moved', true, 'board_status', t.status);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Trigger: board dispatch/status পথে auto sync। Fail-open —
-- sync ব্যর্থতায় board কাজ আটকায় না, WARNING log-এ থাকে।
CREATE OR REPLACE FUNCTION adiba_kanban_auto_sync_trigger()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.tenant_id = 'adiba' THEN
        BEGIN
            PERFORM adiba_kanban_sync_from_task(NEW.task_key, false);
        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING 'adiba kanban auto-sync failed for %: %',
                NEW.task_key, SQLERRM;
        END;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_adiba_kanban_auto_sync ON tasks;
CREATE TRIGGER trg_adiba_kanban_auto_sync
    AFTER INSERT OR UPDATE OF status, source_ref, origin,
        assignee_team, evidence_link, is_ready
    ON tasks FOR EACH ROW
    EXECUTE FUNCTION adiba_kanban_auto_sync_trigger();

REVOKE ALL ON FUNCTION adiba_kanban_task_eligible(tasks)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION adiba_kanban_target_stage(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION adiba_kanban_evidence(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION adiba_kanban_sync_from_task(TEXT, BOOLEAN)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION adiba_kanban_auto_sync_trigger()
    FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
    adiba_kanban_sync_from_task(TEXT, BOOLEAN) TO adiba;

COMMIT;
