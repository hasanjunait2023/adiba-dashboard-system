-- 0048_mama_verdict_record_sla_packsize.sql — Mama verdict
-- 1h-record SLA alarm + pack size/class (Alex 2026-12-05 ~23:48 +06;
-- board mama-verdict-record-sla-packsize-20261205; planning
-- backend/MAMA-VERDICT-RECORD-SLA-PACKSIZE-PLANNING-2026-12-05.md)।
--
-- 0044-এর পরের ধাপ: verdict_at column আছে কিন্তু data জমে না
-- (live 2026-12-05 23:51: receipts 25, verdict_at 0, Mama receipt-এর
-- 12টার task gate-wait ছেড়ে এগিয়েছে অথচ record নেই)।
--
-- ১) receipts.pack_size (pack-এ item/task সংখ্যা) + pack_class
--    (medium=12h / large=24h SLA, প্রেরকের ঘোষণা; সংখ্যা থেকে
--    class অনুমান নয়) + verdict_recorded_at (record করার মুহূর্ত;
--    record lag = recorded_at - verdict_at, Alex নিয়ম <=1h)।
--    সব nullable, backfill নেই (পুরনো NULL = honest unknown)।
-- ২) Trigger engine wrapper (0037 precedent): বর্তমান
--    run_automation_triggers -> run_automation_triggers_prev,
--    নতুন wrapper prev + verdict-record guard। DB জানে না verdict
--    এসেছে কিনা, তাই প্রমাণযোগ্য দুই signal-এ alarm task:
--    (ক) moved-unrecorded: submission-এর পর status event-এ task
--        gate-wait ছেড়েছে / verification/সম্পন্ন হয়েছে, অথচ
--        verdict_at NULL এবং signal-এর পর 1h পেরিয়েছে;
--    (খ) overdue-waiting: এখনো gate-wait, verdict_at NULL, pack
--        SLA পেরিয়েছে (medium 12h / large 24h / class অজানা 24h —
--        অজানা pack-এ মিথ্যা breach দাবি নয়)।
--    প্রতি run সর্বোচ্চ 3 (পুরনো signal আগে; ঐতিহাসিক backlog
--    flood নয়, drain), deterministic key submission-ভিত্তিক
--    (duplicate guard), pause/cap automation_create_task-এর ভেতরে।
--    Alarm task = record-or-explain: আসল verdict record অথবা
--    evidence দিয়ে কেন verdict নেই (timeout/escalation) লিখে বন্ধ;
--    invented timestamp কখনো নয়।
-- RLS: receipts FORCE RLS আগেই আছে; নতুন column একই দেয়ালে।
-- Demo Gate LOCKED; Tier C পথ এখানে নেই। Idempotent।
-- Down: 0048_mama_verdict_record_sla_packsize_down.sql।
BEGIN;

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS pack_size INT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS pack_class TEXT;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS verdict_recorded_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'receipts_pack_size_check'
                     AND conrelid = 'receipts'::regclass) THEN
        ALTER TABLE receipts ADD CONSTRAINT receipts_pack_size_check
            CHECK (pack_size IS NULL OR pack_size BETWEEN 1 AND 1000);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'receipts_pack_class_check'
                     AND conrelid = 'receipts'::regclass) THEN
        ALTER TABLE receipts ADD CONSTRAINT receipts_pack_class_check
            CHECK (pack_class IS NULL
                   OR pack_class IN ('medium', 'large'));
    END IF;
    -- Record মুহূর্ত থাকলে verdict-ও থাকতেই হবে (উল্টোটা পুরনো
    -- row-তে বৈধ: verdict আছে, recorded_at অজানা)।
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                   WHERE conname = 'receipts_verdict_recorded_check'
                     AND conrelid = 'receipts'::regclass) THEN
        ALTER TABLE receipts
            ADD CONSTRAINT receipts_verdict_recorded_check
            CHECK (verdict_recorded_at IS NULL
                   OR verdict_at IS NOT NULL);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_receipts_unrecorded_verdict
    ON receipts (tenant_id, recipient, submitted_at)
    WHERE verdict_at IS NULL;

COMMENT ON COLUMN receipts.pack_size IS
    'Pack-এ item/task সংখ্যা (receipt সময়ে ঘোষিত); NULL = unknown';
COMMENT ON COLUMN receipts.pack_class IS
    'medium (SLA 12h) / large (SLA 24h), প্রেরকের ঘোষণা; NULL = unknown';
COMMENT ON COLUMN receipts.verdict_recorded_at IS
    'Verdict board-এ record করার মুহূর্ত (CLI now()); lag = recorded - verdict_at, নিয়ম <=1h';

-- trigger_type CHECK প্রশস্ত করা (নতুন মান verdict_record)
DO $$
DECLARE c TEXT;
BEGIN
    FOR c IN SELECT conname FROM pg_constraint
              WHERE conrelid = 'tasks'::regclass AND contype = 'c'
                AND pg_get_constraintdef(oid) LIKE '%trigger_type%'
    LOOP
        EXECUTE format('ALTER TABLE tasks DROP CONSTRAINT %I', c);
    END LOOP;
    ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
        CHECK (trigger_type IS NULL OR trigger_type IN
            ('gate_change','stale','queue_pressure','schedule',
             'quality_fail','quick_dispatch','team_idle',
             'backlog_low','verdict_record'));
    FOR c IN SELECT conname FROM pg_constraint
              WHERE conrelid = 'automation_events'::regclass
                AND contype = 'c'
                AND pg_get_constraintdef(oid) LIKE '%trigger_type%'
    LOOP
        EXECUTE format(
            'ALTER TABLE automation_events DROP CONSTRAINT %I', c);
    END LOOP;
    ALTER TABLE automation_events
        ADD CONSTRAINT automation_events_trigger_type_check
        CHECK (trigger_type IN ('gate_change','stale',
            'queue_pressure','schedule','quality_fail',
            'quick_dispatch','pause','team_idle','backlog_low',
            'verdict_record'));
END $$;

-- বর্তমান engine prev নামে সরানো (একবারই; re-apply-তে নয়)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_proc
                    WHERE proname = 'run_automation_triggers_prev'
                      AND oidvectortypes(proargtypes) = 'text') THEN
        ALTER FUNCTION run_automation_triggers(TEXT)
            RENAME TO run_automation_triggers_prev;
    END IF;
END $$;

-- Wrapper: prev (core+idle/backlog+sweep) + verdict-record guard
CREATE OR REPLACE FUNCTION run_automation_triggers(
    p_tenant TEXT DEFAULT 'adiba'
) RETURNS JSONB AS $$
DECLARE
    r RECORD;
    v_prev JSONB;
    v_outcome TEXT;
    v_created INT := 0;
    v_skipped INT := 0;
    v_paused BOOLEAN;
    v_key TEXT;
    v_reason TEXT;
    v_sla_h INT;
BEGIN
    IF p_tenant IS NULL OR p_tenant !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_tenant';
    END IF;
    v_prev := run_automation_triggers_prev(p_tenant);

    SELECT paused INTO v_paused FROM automation_settings
     WHERE tenant_id = p_tenant;
    IF NOT coalesce(v_paused, false) THEN
        FOR r IN
            SELECT cand.*
              FROM (
                -- (ক) moved-unrecorded: verdict পেয়ে এগোনোর signal
                -- এর পর 1h পেরিয়েছে, record নেই।
                SELECT rec.submission_id, rec.submitted_at,
                       rec.pack_size, rec.pack_class,
                       t.task_key, t.status, l.list_key,
                       'moved' AS kind, sig.signal_at
                  FROM receipts rec
                  JOIN tasks t ON t.id = rec.task_id
                       AND t.tenant_id = p_tenant
                  JOIN lists l ON l.id = t.list_id
                  CROSS JOIN LATERAL (
                      SELECT min(e.occurred_at) AS signal_at
                        FROM task_status_events e
                       WHERE e.task_id = t.id
                         AND e.tenant_id = p_tenant
                         AND e.occurred_at > rec.submitted_at
                         AND ((e.from_status = 'অনুমোদন-অপেক্ষা'
                               AND e.to_status <> 'অনুমোদন-অপেক্ষা')
                              OR e.to_status IN
                                 ('verification', 'সম্পন্ন'))
                  ) sig
                 WHERE rec.tenant_id = p_tenant
                   AND lower(rec.recipient) = 'mama'
                   AND rec.verdict_at IS NULL
                   AND t.gate IN ('mama', 'mama_then_alex')
                   AND t.status <> 'অনুমোদন-অপেক্ষা'
                   AND sig.signal_at IS NOT NULL
                   AND sig.signal_at < now() - interval '1 hour'
                UNION ALL
                -- (খ) overdue-waiting: pack SLA পেরিয়েছে, record নেই।
                SELECT rec.submission_id, rec.submitted_at,
                       rec.pack_size, rec.pack_class,
                       t.task_key, t.status, l.list_key,
                       'overdue' AS kind,
                       rec.submitted_at
                           + (CASE rec.pack_class
                                  WHEN 'medium' THEN 12
                                  ELSE 24 END) * interval '1 hour'
                           AS signal_at
                  FROM receipts rec
                  JOIN tasks t ON t.id = rec.task_id
                       AND t.tenant_id = p_tenant
                  JOIN lists l ON l.id = t.list_id
                 WHERE rec.tenant_id = p_tenant
                   AND lower(rec.recipient) = 'mama'
                   AND rec.verdict_at IS NULL
                   AND t.gate IN ('mama', 'mama_then_alex')
                   AND t.status = 'অনুমোদন-অপেক্ষা'
                   AND now() > rec.submitted_at
                       + (CASE rec.pack_class
                              WHEN 'medium' THEN 12
                              ELSE 24 END) * interval '1 hour'
              ) cand
             WHERE NOT EXISTS (
                       SELECT 1 FROM tasks a
                        WHERE a.tenant_id = p_tenant
                          AND a.trigger_type = 'verdict_record'
                          AND a.source_ref =
                              'automation:verdict_record:'
                              || cand.submission_id)
             ORDER BY cand.signal_at ASC
             LIMIT 3
        LOOP
            v_key := 'auto-verdict-record-'
                     || substr(md5(r.submission_id), 1, 16);
            v_sla_h := CASE r.pack_class WHEN 'medium' THEN 12
                        ELSE 24 END;
            IF r.kind = 'moved' THEN
                v_reason := 'Mama verdict record missing >1h: task '
                    || r.task_key || ' moved on at '
                    || to_char(r.signal_at AT TIME ZONE 'Asia/Dhaka',
                               'YYYY-MM-DD HH24:MI')
                    || ' Asia/Dhaka (submission ' || r.submission_id
                    || ', submitted '
                    || to_char(r.submitted_at AT TIME ZONE 'Asia/Dhaka',
                               'YYYY-MM-DD HH24:MI')
                    || ') but receipts.verdict_at is still NULL';
            ELSE
                v_reason := 'Mama verdict overdue + unrecorded: task '
                    || r.task_key || ' still gate-waiting, submission '
                    || r.submission_id || ' submitted '
                    || to_char(r.submitted_at AT TIME ZONE 'Asia/Dhaka',
                               'YYYY-MM-DD HH24:MI')
                    || ' Asia/Dhaka, pack SLA ' || v_sla_h
                    || 'h (class ' || coalesce(r.pack_class, 'unknown')
                    || ') passed, verdict_at NULL';
            END IF;
            v_outcome := automation_create_task(p_tenant, v_key,
                r.list_key,
                'Record Mama verdict (1h rule): ' || r.task_key,
                'Why this exists: ' || v_reason
                    || E'\nPack: size '
                    || coalesce(r.pack_size::text, 'unknown')
                    || ', class ' || coalesce(r.pack_class, 'unknown')
                    || ' (SLA ' || v_sla_h || 'h).'
                    || E'\nDo now: if the verdict arrived, record it '
                    || 'within the same hour: python3 '
                    || 'shared/scripts/board_dispatch.py verdict '
                    || '--key ' || r.task_key || ' --submission-id '
                    || r.submission_id
                    || ' --verdict <VERDICT> --at <verdict received '
                    || 'ISO time> --evidence <report/file pointer>. '
                    || 'If no verdict arrived (timeout/escalation), '
                    || 'close this alarm with evidence stating that '
                    || 'and the next escalation owner/deadline. '
                    || 'Never invent a verdict timestamp. '
                    || 'Demo Gate LOCKED, Tier C stays with Alex. '
                    || 'We never give up: blocker হলে BLOCKER-LOG + '
                    || 'বিকল্প পথ।',
                'mama-assistant', 'multiple', 'none',
                CASE WHEN r.kind = 'overdue'
                          OR r.signal_at < now() - interval '24 hours'
                     THEN 'urgent' ELSE 'high' END,
                'verdict_record', v_reason,
                'automation:verdict_record:' || r.submission_id);
            IF v_outcome = 'created' THEN v_created := v_created + 1;
            ELSIF v_outcome IN ('paused', 'cap') THEN
                v_skipped := v_skipped + 1;
            END IF;
        END LOOP;
    END IF;

    RETURN v_prev || jsonb_build_object(
        'created', coalesce((v_prev->>'created')::int, 0) + v_created,
        'skipped_paused_or_cap',
            coalesce((v_prev->>'skipped_paused_or_cap')::int, 0)
            + v_skipped,
        'by_trigger',
            coalesce(v_prev->'by_trigger', '{}'::jsonb)
            || jsonb_build_object('verdict_record', v_created),
        'verdict_record_created', v_created,
        'ran_at', now());
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION run_automation_triggers(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION run_automation_triggers_prev(TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION run_automation_triggers(TEXT)
            FROM adiba_api;
        REVOKE EXECUTE ON FUNCTION run_automation_triggers_prev(TEXT)
            FROM adiba_api;
    END IF;
END $$;

COMMIT;
