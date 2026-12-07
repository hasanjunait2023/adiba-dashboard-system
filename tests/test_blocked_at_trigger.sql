-- test_blocked_at_trigger.sql — migration 0041 আচরণ প্রমাণ।
-- চালানো (VPS): psql -h /var/run/postgresql -U adiba -d adiba_system
--   -v ON_ERROR_STOP=1 -f test_blocked_at_trigger.sql
-- পুরোটা এক transaction, শেষে ROLLBACK — live data অপরিবর্তিত।
-- যেকোনো assert fail হলে exception -> ON_ERROR_STOP-এ non-zero exit।

BEGIN;

DO $$
DECLARE
    v_list UUID;
    v_id UUID;
    v_first TIMESTAMPTZ;
    v_after TIMESTAMPTZ;
BEGIN
    -- composite FK (list_id, tenant_id): adiba tenant-এর list-ই লাগবে
    SELECT id INTO v_list FROM lists WHERE tenant_id = 'adiba'
    ORDER BY sort_order LIMIT 1;
    ASSERT v_list IS NOT NULL, 'list নেই';

    -- ১. চলছে INSERT: blocked_at NULL
    INSERT INTO tasks(task_key, list_id, title, status, created_by)
    VALUES ('test-blocked-at-0041', v_list, 'blocked_at test', 'চলছে', 'test')
    RETURNING id, blocked_at INTO v_id, v_after;
    ASSERT v_after IS NULL, 'running task-এ blocked_at NULL নয়';

    -- ২. blocked করা: blocked_at বসে (now-এর কাছাকাছি)
    UPDATE tasks SET status = 'blocked' WHERE id = v_id
    RETURNING blocked_at INTO v_first;
    ASSERT v_first IS NOT NULL, 'blocked-এ blocked_at বসেনি';
    ASSERT v_first > now() - interval '5 seconds', 'blocked_at now নয়';

    -- ৩. blocked অবস্থায় আবার update (note/progress + status আবার
    --    blocked লেখা, board_dispatch-এর মতো): restart নয়
    PERFORM pg_sleep(0.05);
    UPDATE tasks SET status = 'blocked', progress_pct = 42,
                     description = 'note update'
    WHERE id = v_id RETURNING blocked_at INTO v_after;
    ASSERT v_after = v_first, 'update-এ blocked clock restart হয়েছে';

    -- ৪. হাতে blocked_at বদলানোর চেষ্টা: trigger পুরনোটাই রাখে
    UPDATE tasks SET blocked_at = now() + interval '1 day' WHERE id = v_id
    RETURNING blocked_at INTO v_after;
    ASSERT v_after = v_first, 'হাতে blocked_at বদলানো গেছে';

    -- ৫. unblock: NULL
    UPDATE tasks SET status = 'চলছে' WHERE id = v_id
    RETURNING blocked_at INTO v_after;
    ASSERT v_after IS NULL, 'unblock-এ blocked_at NULL হয়নি';

    -- ৬. re-block: নতুন মুহূর্ত (>= আগেরটা, NULL নয়)
    PERFORM pg_sleep(0.05);
    UPDATE tasks SET status = 'blocked' WHERE id = v_id
    RETURNING blocked_at INTO v_after;
    ASSERT v_after IS NOT NULL AND v_after > v_first,
        're-block-এ নতুন blocked_at বসেনি';

    -- ৭. সরাসরি blocked INSERT: blocked_at নিজে বসে
    INSERT INTO tasks(task_key, list_id, title, status, created_by)
    VALUES ('test-blocked-at-0041-direct', v_list, 'direct blocked',
            'blocked', 'test')
    RETURNING blocked_at INTO v_after;
    ASSERT v_after IS NOT NULL, 'direct blocked INSERT-এ blocked_at নেই';

    RAISE NOTICE 'blocked_at trigger: সব assert PASS';
END $$;

ROLLBACK;
