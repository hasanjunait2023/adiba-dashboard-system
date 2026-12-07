-- 0104 behavioral test — rollback transaction-এ চলে, prod row
-- থাকে না। চালানো: psql -v ON_ERROR_STOP=1 -f এই ফাইল (VPS)।
-- প্রতিটা assert ব্যর্থ হলে exception → exit nonzero।
BEGIN;

DO $$
DECLARE
    v_main UUID;
    v_named UUID;
    t tasks%ROWTYPE;
BEGIN
    -- 1. tenant-main accepted → অনুমোদন-অপেক্ষা, progress 0,
    --    waiting_on + escalation ভবিষ্যতে (চলছে নয়)
    INSERT INTO cross_tasks(from_tenant, from_agent, to_tenant, to_agent,
                            title, body, status, decided_by)
    VALUES ('zara', 'zara', 'adiba', NULL,
            'TEST 0104 main mirror probe', 'probe', 'pending',
            NULL)
    RETURNING id INTO v_main;
    UPDATE cross_tasks SET status = 'accepted', decided_by = 'adiba'
     WHERE id = v_main;
    SELECT * INTO t FROM tasks
     WHERE tenant_id = 'adiba'
       AND task_key = 'cross-' || substr(v_main::text, 1, 8);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FAIL1 mirror row নেই';
    END IF;
    IF t.status <> 'অনুমোদন-অপেক্ষা' OR t.progress_pct <> 0
       OR nullif(btrim(coalesce(t.waiting_on, '')), '') IS NULL
       OR t.escalation_at IS NULL OR t.escalation_at < now() THEN
        RAISE EXCEPTION 'FAIL1 main accepted: status=% progress=% '
            'waiting=% escalation=%', t.status, t.progress_pct,
            t.waiting_on, t.escalation_at;
    END IF;
    RAISE NOTICE 'PASS1 main accepted justified wait';

    -- 2. justified-wait disposition ON CONFLICT overwrite নয়:
    --    waiting_on বদলে cross row update → disposition অটুট
    UPDATE tasks SET waiting_on = 'TEST disposition keep',
                     escalation_at = now() + interval '3 hours'
     WHERE id = t.id;
    UPDATE cross_tasks SET body = 'probe v2' WHERE id = v_main;
    SELECT * INTO t FROM tasks WHERE id = t.id;
    IF t.status <> 'অনুমোদন-অপেক্ষা'
       OR t.waiting_on <> 'TEST disposition keep' THEN
        RAISE EXCEPTION 'FAIL2 disposition overwritten: % / %',
            t.status, t.waiting_on;
    END IF;
    RAISE NOTICE 'PASS2 justified wait preserved on conflict';

    -- 3. named agent accepted → পাওয়া queued, progress 0
    INSERT INTO cross_tasks(from_tenant, from_agent, to_tenant, to_agent,
                            title, body, status, decided_by)
    VALUES ('zara', 'zara', 'adiba', 'backend-team',
            'TEST 0104 named mirror probe', 'probe', 'pending',
            NULL)
    RETURNING id INTO v_named;
    UPDATE cross_tasks SET status = 'accepted', decided_by = 'adiba'
     WHERE id = v_named;
    SELECT * INTO t FROM tasks
     WHERE tenant_id = 'adiba'
       AND task_key = 'cross-' || substr(v_named::text, 1, 8);
    IF t.status <> 'পাওয়া' OR t.progress_pct <> 0 THEN
        RAISE EXCEPTION 'FAIL3 named accepted: status=% progress=%',
            t.status, t.progress_pct;
    END IF;
    RAISE NOTICE 'PASS3 named accepted queued';

    -- 4. receipt-backed চলছে accepted update-এ অটুট
    UPDATE tasks SET status = 'চলছে', progress_pct = 30
     WHERE id = t.id;
    UPDATE cross_tasks SET body = 'probe v3' WHERE id = v_named;
    SELECT * INTO t FROM tasks WHERE id = t.id;
    IF t.status <> 'চলছে' OR t.progress_pct <> 30 THEN
        RAISE EXCEPTION 'FAIL4 running overwritten: % / %',
            t.status, t.progress_pct;
    END IF;
    RAISE NOTICE 'PASS4 running preserved on conflict';

    -- 5. done mapping অপরিবর্তিত (accepted→done guard পথ)
    UPDATE cross_tasks
       SET status = 'done', evidence_ref = 'test:0104'
     WHERE id = v_named;
    SELECT * INTO t FROM tasks WHERE id = t.id;
    IF t.status <> 'সম্পন্ন' OR t.progress_pct <> 100 THEN
        RAISE EXCEPTION 'FAIL5 done mapping: % / %',
            t.status, t.progress_pct;
    END IF;
    RAISE NOTICE 'PASS5 done mapping unchanged';
END $$;

ROLLBACK;
SELECT '0104 behavioral: ALL PASS (rolled back)' AS result;
