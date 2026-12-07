-- 0107 — cross-task done-gate: status_note AND evidence_ref
-- দুটোই বাধ্যতামূলক (board backend-hermes-done-gate-20261207,
-- Backend Team Lead, Jamal handover; checker আগে তৈরি
-- eco0905-checker-backend-findings-20261207)।
-- Pattern (live verified 2026-12-07): Hermes done 6457eee0,
-- bc2fef12, 04335fb7, 3b72e320, b26d4c79 — status_note NULL,
-- evidence_ref শুধু sender-এর board key; note পরে vault-এ
-- এসেছে, return loop বন্ধ হয়নি।
-- Root cause: 0084 guard OR-ভিত্তিক (evidence_ref OR
-- status_note) — sender create-এ evidence_ref দিলেই receiver
-- note ছাড়া done পাস। done 145টার 92টা note-ছাড়া, 91টা
-- evidence-ছাড়া (2026-12-07 live count)।
-- Fix (Karpathy surgical):
--  * Guard trigger: done-এ status_note non-empty AND
--    evidence_ref non-empty — নইলে REFUSE
--    'done_evidence_required' (fail-closed, কাজ
--    accepted/blocked-এই থাকে)।
--  * cross_task_decide 5-arg: p_evidence_ref — receiver
--    done-এর সময় নিজের evidence দিতে/override করতে পারবে;
--    4-arg wrapper NULL পাঠায় (আগের evidence_ref থাকলে
--    সেটাই গণনা, note তবু বাধ্যতামূলক)।
--  * consistency check: done_without_evidence এখন note
--    অথবা evidence যেকোনো একটা খালি হলেই তালিকায়
--    (ঐতিহাসিক সত্য দৃশ্যমান, backfill/fake নয়)।
-- Transition matrix/blocked/decided stamp 0084 হুবহু।
-- RLS অপরিবর্তিত। Tier C নয়, Sara info-only, Demo LOCKED।
-- Down: 0107..._down.sql (0084 OR guard ফেরত)।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.cross_tasks') IS NULL THEN
        RAISE EXCEPTION '0107 পূর্বশর্ত ব্যর্থ: cross_tasks নেই (0016)';
    END IF;
    IF to_regprocedure('public.cross_tasks_status_guard()') IS NULL THEN
        RAISE EXCEPTION '0107 পূর্বশর্ত ব্যর্থ: guard নেই (0084)';
    END IF;
END $$;

-- 1. Guard: done-এ note AND evidence (0084 ভিত্তি, শুধু AND)
CREATE OR REPLACE FUNCTION cross_tasks_status_guard() RETURNS trigger AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status THEN
        IF NOT (
            (OLD.status = 'pending'
                AND NEW.status IN ('accepted','rejected','cancelled'))
            OR (OLD.status = 'accepted'
                AND NEW.status IN ('blocked','done'))
            OR (OLD.status = 'blocked'
                AND NEW.status IN ('accepted','done','rejected'))
        ) THEN
            RAISE EXCEPTION 'REFUSED: invalid_transition: % -> %',
                OLD.status, NEW.status;
        END IF;
        IF NEW.status = 'blocked'
           AND nullif(btrim(coalesce(NEW.status_note, '')), '') IS NULL THEN
            RAISE EXCEPTION 'REFUSED: blocked_reason_required '
                '(status_note-এ কারণ লিখুন)';
        END IF;
        IF NEW.status = 'cancelled'
           AND nullif(btrim(coalesce(NEW.status_note, '')), '') IS NULL THEN
            RAISE EXCEPTION 'REFUSED: cancel_reason_required '
                '(status_note-এ cancel কারণ লিখুন)';
        END IF;
        IF NEW.status = 'done'
           AND (nullif(btrim(coalesce(NEW.evidence_ref, '')), '') IS NULL
                OR nullif(btrim(coalesce(NEW.status_note, '')), '')
                   IS NULL) THEN
            RAISE EXCEPTION 'REFUSED: done_evidence_required '
                '(done-এ status_note এবং evidence_ref দুটোই '
                'লাগবে — খালি done নয়, 0107)';
        END IF;
        IF NEW.status = 'pending' THEN
            NEW.decided_at := NULL;
            NEW.decided_by := NULL;
        ELSE
            IF nullif(btrim(coalesce(NEW.decided_by, '')), '') IS NULL THEN
                RAISE EXCEPTION 'REFUSED: decided_by_required';
            END IF;
            NEW.decided_at := now();
        END IF;
        NEW.updated_at := now();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

-- 2. decide 5-arg: receiver evidence_ref দিতে পারবে
CREATE OR REPLACE FUNCTION cross_task_decide(
    p_id UUID, p_action TEXT, p_actor TEXT, p_note TEXT,
    p_evidence_ref TEXT)
RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    r cross_tasks%ROWTYPE;
    v_status TEXT;
    v_note TEXT := nullif(btrim(coalesce(p_note, '')), '');
    v_evidence TEXT := nullif(btrim(coalesce(p_evidence_ref, '')), '');
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF p_action NOT IN ('accept','reject','done','block','unblock') THEN
        RAISE EXCEPTION 'invalid_action: %', p_action;
    END IF;
    IF v_note IS NOT NULL AND char_length(v_note) > 1000 THEN
        RAISE EXCEPTION 'invalid_note';
    END IF;
    IF v_evidence IS NOT NULL AND char_length(v_evidence) > 500 THEN
        RAISE EXCEPTION 'invalid_evidence_ref';
    END IF;
    PERFORM set_config('app.access_door', 'on', true);
    SELECT * INTO r FROM cross_tasks WHERE id = p_id FOR UPDATE;
    IF NOT FOUND OR v_tenant NOT IN (r.from_tenant, r.to_tenant) THEN
        RAISE EXCEPTION 'cross_task_not_found';
    END IF;
    IF v_tenant <> r.to_tenant THEN
        RAISE EXCEPTION 'not_receiver';
    END IF;
    v_status := CASE p_action
                    WHEN 'accept' THEN 'accepted'
                    WHEN 'unblock' THEN 'accepted'
                    WHEN 'block' THEN 'blocked'
                    WHEN 'reject' THEN 'rejected'
                    ELSE 'done' END;
    IF (p_action IN ('accept','reject') AND r.status <> 'pending'
            AND NOT (p_action = 'reject' AND r.status = 'blocked'))
       OR (p_action = 'done' AND r.status NOT IN ('accepted','blocked'))
       OR (p_action = 'block' AND r.status <> 'accepted')
       OR (p_action = 'unblock' AND r.status <> 'blocked') THEN
        RAISE EXCEPTION 'invalid_transition: % -> %', r.status, v_status;
    END IF;
    UPDATE cross_tasks
       SET status = v_status, updated_at = now(),
           decided_by = coalesce(nullif(btrim(p_actor), ''), v_tenant),
           status_note = coalesce(v_note, status_note),
           evidence_ref = coalesce(v_evidence, evidence_ref)
     WHERE id = p_id;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_tenant,
            coalesce(nullif(btrim(p_actor), ''), v_tenant),
            'CROSS_TASK_' || upper(v_status), 'cross_tasks', p_id::text,
            jsonb_build_object('status', r.status),
            jsonb_build_object('status', v_status,
                               'from_tenant', r.from_tenant,
                               'to_tenant', r.to_tenant,
                               'title', r.title,
                               'note', v_note,
                               'evidence_ref',
                                   coalesce(v_evidence,
                                            r.evidence_ref)),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('id', p_id, 'status', v_status,
                              'from_tenant', r.from_tenant,
                              'to_tenant', r.to_tenant,
                              'title', r.title, 'note', v_note,
                              'evidence_ref',
                                  coalesce(v_evidence,
                                           r.evidence_ref));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- 4-arg wrapper: আগের evidence_ref গণনা, note তবু বাধ্যতামূলক
CREATE OR REPLACE FUNCTION cross_task_decide(
    p_id UUID, p_action TEXT, p_actor TEXT, p_note TEXT)
RETURNS JSONB AS $$
    SELECT cross_task_decide(p_id, p_action, p_actor, p_note, NULL);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION cross_tasks_status_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT)
    FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT) TO adiba_api;
    END IF;
END $$;

-- 3. Consistency check: note অথবা evidence খালি = তালিকায়
CREATE OR REPLACE FUNCTION cross_task_consistency_check()
RETURNS TABLE (cross_id UUID, kind TEXT, detail TEXT) AS $$
    SELECT id, 'done_without_evidence',
           from_tenant || '->' || to_tenant || ' decided_by='
               || coalesce(decided_by, '?')
               || ' note=' || CASE WHEN nullif(btrim(coalesce(
                       status_note, '')), '') IS NULL
                   THEN 'MISSING' ELSE 'ok' END
               || ' evidence=' || CASE WHEN nullif(btrim(coalesce(
                       evidence_ref, '')), '') IS NULL
                   THEN 'MISSING' ELSE 'ok' END
      FROM cross_tasks
     WHERE status = 'done'
       AND (nullif(btrim(coalesce(evidence_ref, '')), '') IS NULL
            OR nullif(btrim(coalesce(status_note, '')), '') IS NULL)
    UNION ALL
    SELECT id, 'blocked_without_reason', from_tenant || '->' || to_tenant
      FROM cross_tasks
     WHERE status = 'blocked'
       AND nullif(btrim(coalesce(status_note, '')), '') IS NULL
    UNION ALL
    SELECT id, 'cancelled_without_reason',
           from_tenant || '->' || to_tenant
      FROM cross_tasks
     WHERE status = 'cancelled'
       AND nullif(btrim(coalesce(status_note, '')), '') IS NULL
    UNION ALL
    SELECT id, 'decided_before_created',
           'decided_at=' || decided_at || ' created_at=' || created_at
      FROM cross_tasks
     WHERE decided_at IS NOT NULL AND decided_at < created_at
    UNION ALL
    SELECT c.id, 'mirror_status_mismatch',
           'cross=' || c.status || ' mirror=' || t.status
               || ' tenant=' || c.to_tenant
      FROM cross_tasks c
      JOIN tasks t ON t.tenant_id = c.to_tenant
                  AND t.task_key = 'cross-' || substr(c.id::text, 1, 8)
     WHERE (c.status = 'done' AND t.status <> 'সম্পন্ন')
        OR (c.status = 'blocked' AND t.status <> 'blocked')
        OR (c.status = 'accepted' AND t.status IN ('সম্পন্ন','blocked'))
        OR (c.status = 'pending' AND t.status = 'সম্পন্ন')
        OR (c.status = 'cancelled'
            AND t.status IN ('সম্পন্ন','চলছে','blocked','পাওয়া'));
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION cross_task_consistency_check() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION cross_task_consistency_check()
            TO adiba_api;
    END IF;
END $$;

COMMIT;
