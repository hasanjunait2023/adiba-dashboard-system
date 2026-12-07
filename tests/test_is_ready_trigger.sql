-- test_is_ready_trigger.sql — migration 0050 আচরণ + RLS প্রমাণ।
-- চালানো (VPS): psql -h /var/run/postgresql -U adiba -d adiba_system
--   -v ON_ERROR_STOP=1 -f test_is_ready_trigger.sql
-- পুরোটা এক transaction, শেষে ROLLBACK — live data অপরিবর্তিত।
-- যেকোনো assert fail হলে exception -> ON_ERROR_STOP-এ non-zero exit।

BEGIN;

DO $$
DECLARE
    v_list UUID;
    v_id UUID;
    v_ready BOOLEAN;
    v_count INT;
BEGIN
    SELECT id INTO v_list FROM lists WHERE tenant_id = 'adiba'
    ORDER BY sort_order LIMIT 1;
    ASSERT v_list IS NOT NULL, 'list নেই';

    -- ১. explicit is_ready=true, যেকোনো key, Waiting status: থাকে
    INSERT INTO tasks(task_key, list_id, title, status, is_ready,
                      created_by)
    VALUES ('test-is-ready-0050', v_list, 'is_ready test', 'পাওয়া',
            true, 'test')
    RETURNING id, is_ready INTO v_id, v_ready;
    ASSERT v_ready, 'explicit is_ready=true থাকেনি';

    -- ২. dispatch (চলছে): trigger is_ready=false করে
    UPDATE tasks SET status = 'চলছে' WHERE id = v_id
    RETURNING is_ready INTO v_ready;
    ASSERT NOT v_ready, 'চলছে হলে is_ready clear হয়নি';

    -- ৩. Waiting-এ ফিরে explicit true আবার বসানো যায়
    UPDATE tasks SET status = 'planning', is_ready = true
    WHERE id = v_id RETURNING is_ready INTO v_ready;
    ASSERT v_ready, 'planning-এ explicit true বসেনি';

    -- ৪. হাতে false (--no-ready পথ): trigger ফিরিয়ে দেয় না
    UPDATE tasks SET is_ready = false WHERE id = v_id
    RETURNING is_ready INTO v_ready;
    ASSERT NOT v_ready, 'explicit false সম্মানিত হয়নি';

    -- ৫. convention key INSERT (পুরনো creator): নিজে true
    INSERT INTO tasks(task_key, list_id, title, status, created_by)
    VALUES ('m01-ready-test-0050', v_list, 'convention test',
            'পাওয়া', 'test')
    RETURNING is_ready INTO v_ready;
    ASSERT v_ready, 'convention INSERT-এ is_ready বসেনি';

    -- ৬. সাধারণ key INSERT: false (বানানো Ready নয়)
    INSERT INTO tasks(task_key, list_id, title, status, created_by)
    VALUES ('test-is-ready-0050-plain', v_list, 'plain test',
            'পাওয়া', 'test')
    RETURNING is_ready INTO v_ready;
    ASSERT NOT v_ready, 'সাধারণ task Ready হয়ে গেছে';

    -- ৭. CHECK: চলছে + is_ready=true সরাসরি লেখা আটকায়
    --    (trigger আগেই false করে, তাই অসঙ্গত row তৈরি অসম্ভব)
    UPDATE tasks SET status = 'চলছে', is_ready = true WHERE id = v_id
    RETURNING is_ready INTO v_ready;
    ASSERT NOT v_ready, 'চলছে+is_ready অসঙ্গতি তৈরি হয়েছে';
    SELECT count(*) INTO v_count FROM tasks
    WHERE is_ready AND status NOT IN
          ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা');
    ASSERT v_count = 0, 'inconsistent is_ready row আছে';

    RAISE NOTICE 'is_ready trigger: সব assert PASS';
END $$;

-- ৮. RLS pen-test (আলাদা চালানো, postgres হিসেবে — policy
--    SESSION_USER দেখে, SET ROLE দিয়ে পরীক্ষা ভুল ফল দেয়):
--      BEGIN;
--      SET SESSION AUTHORIZATION adiba_api;
--      SELECT set_config('app.tenant_id','hermes',true),
--             set_config('app.owner_view','off',true);
--      SELECT count(*) FROM tasks WHERE is_ready;  -- প্রত্যাশিত 0
--      SELECT set_config('app.tenant_id','adiba',true);
--      SELECT count(*) FROM tasks WHERE is_ready;  -- প্রত্যাশিত 11
--      ROLLBACK;
--    2026-12-05 live প্রমাণ: hermes context 0 row, adiba
--    context 11 row — FORCE RLS দেয়াল অক্ষত।

ROLLBACK;
