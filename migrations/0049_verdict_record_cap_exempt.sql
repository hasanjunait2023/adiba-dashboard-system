-- 0049_verdict_record_cap_exempt.sql — verdict-record alarm
-- daily auto cap-এর পেছনে starve হবে না (bugfind 2026-12-05
-- 23:54 +06, board mama-verdict-record-sla-packsize-20261205)।
--
-- 0048 live e2e-তে ধরা: দিনের cap 30/30 পূর্ণ (stale 14, idle 6,
-- অন্যান্য 10) বলে verdict_record alarm skipped_cap — compliance
-- escalation idle-work generation-এর cap-এ আটকানো ভুল। Stale
-- guard-এর মতোই alarm আলাদা পথ: wrapper সরাসরি task তৈরি করে।
-- সুরক্ষা অটুট: pause kill-switch (paused হলে section চলেই না),
-- প্রতি run সর্বোচ্চ 3, deterministic key + source_ref duplicate
-- guard (এক submission-এ একটাই alarm), automation_events audit।
-- automation_create_task/shared interface অপরিবর্তিত।
-- Demo Gate LOCKED। Down: 0049 down-এ 0048 wrapper ফেরত।
BEGIN;

-- Wrapper পুনঃসংজ্ঞা: prev + verdict-record guard (cap-exempt alarm)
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
    v_list_id UUID;
    v_task_id UUID;
    v_title TEXT;
    v_desc TEXT;
    v_priority TEXT;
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
            v_title := 'Record Mama verdict (1h rule): ' || r.task_key;
            v_desc := 'Why this exists: ' || v_reason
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
                || 'বিকল্প পথ।';
            v_priority := CASE WHEN r.kind = 'overdue'
                          OR r.signal_at < now() - interval '24 hours'
                     THEN 'urgent' ELSE 'high' END;
            SELECT id INTO v_list_id FROM lists
             WHERE tenant_id = p_tenant AND list_key = r.list_key;
            INSERT INTO tasks
                (tenant_id, task_key, list_id, title, description,
                 status, assignee_team, team_id, device, gate,
                 priority, progress_pct, source_ref, created_by,
                 origin, trigger_type, trigger_reason)
            VALUES
                (p_tenant, v_key, v_list_id, left(v_title, 220),
                 v_desc, 'পাওয়া',
                 'Mama Assistant Team',
                 CASE WHEN EXISTS (SELECT 1 FROM teams
                                    WHERE tenant_id = p_tenant
                                      AND team_key = 'mama-assistant')
                      THEN 'mama-assistant' END,
                 'multiple',
                 'none', v_priority, 0,
                 'automation:verdict_record:' || r.submission_id,
                 'automation-engine', 'auto', 'verdict_record',
                 left(v_reason, 1000))
            ON CONFLICT (tenant_id, task_key) DO NOTHING
            RETURNING id INTO v_task_id;
            IF v_task_id IS NULL THEN
                v_outcome := 'duplicate';
            ELSE
                INSERT INTO chain_events
                    (tenant_id, event_key, task_id, from_actor,
                     to_actor, event_type, note, created_by)
                VALUES (p_tenant, v_key || ':auto-dispatch',
                        v_task_id, 'Adiba', 'Mama Assistant Team',
                        'dispatch',
                        'Auto-created (verdict_record): '
                            || left(v_reason, 500),
                        'automation-engine')
                ON CONFLICT (tenant_id, event_key) DO NOTHING;
                PERFORM automation_record_event(p_tenant,
                    'created:' || v_key, 'verdict_record', 'created',
                    v_key, NULL, v_reason);
                v_outcome := 'created';
            END IF;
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
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        REVOKE EXECUTE ON FUNCTION run_automation_triggers(TEXT)
            FROM adiba_api;
    END IF;
END $$;

COMMIT;
