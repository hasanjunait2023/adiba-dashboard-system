-- test_tenant_mirror_owner_trigger.sql — migration 0051 আচরণ প্রমাণ।
-- চালানো (VPS): psql -h /var/run/postgresql -U adiba -d adiba_system
--   -v ON_ERROR_STOP=1 -f test_tenant_mirror_owner_trigger.sql
-- পুরোটা এক transaction, শেষে ROLLBACK — live data অপরিবর্তিত।

BEGIN;

DO $$
DECLARE
    v_list UUID;
    v_team TEXT;
    v_cross UUID;
    v_mirror_key TEXT;
    v_count INT;
BEGIN
    SELECT id INTO v_list FROM lists WHERE tenant_id = 'adiba'
    ORDER BY sort_order LIMIT 1;
    ASSERT v_list IS NOT NULL, 'list নেই';

    -- ১. team_idসহ insert, assignee_team খালি: trigger নাম পূরণ
    INSERT INTO tasks(task_key, list_id, title, status, team_id,
                      created_by)
    VALUES ('test-mirror-owner-0051', v_list, 'owner sync test',
            'পাওয়া', 'backend', 'test')
    RETURNING assignee_team INTO v_team;
    ASSERT v_team = 'Backend Team',
        'trigger assignee_team পূরণ করেনি: ' || coalesce(v_team, 'NULL');

    -- ২. explicit নাম overwrite নয়
    UPDATE tasks SET assignee_team = 'Custom Owner Name'
    WHERE task_key = 'test-mirror-owner-0051'
    RETURNING assignee_team INTO v_team;
    ASSERT v_team = 'Custom Owner Name', 'explicit নাম overwrite হয়েছে';

    -- ৩. 'Unassigned team' label + team_id: সত্য নামে ঠিক হয়
    UPDATE tasks SET assignee_team = 'Unassigned team'
    WHERE task_key = 'test-mirror-owner-0051'
    RETURNING assignee_team INTO v_team;
    ASSERT v_team = 'Backend Team', 'Unassigned label ঠিক হয়নি';

    -- ৪. cross-task mirror: assignee_teamসহ তৈরি (zara)
    INSERT INTO cross_tasks(from_tenant, from_agent, to_tenant,
                            to_agent, title, body)
    VALUES ('adiba', 'adiba', 'zara', 'zara',
            '0051 mirror owner test', 'rollback test')
    RETURNING id INTO v_cross;
    v_mirror_key := 'cross-' || substr(v_cross::text, 1, 8);
    SELECT assignee_team INTO v_team FROM tasks
    WHERE tenant_id = 'zara' AND task_key = v_mirror_key;
    ASSERT v_team = 'Zara Team',
        'mirror assignee_team বসেনি: ' || coalesce(v_team, 'NULL');

    -- ৫. হাতে reassign করা mirror owner cross update-এ revert নয়
    UPDATE tasks SET assignee_team = 'Zara Manual Owner',
                     team_id = 'zara-team'
    WHERE tenant_id = 'zara' AND task_key = v_mirror_key;
    UPDATE cross_tasks SET title = '0051 mirror owner test v2'
    WHERE id = v_cross;
    SELECT assignee_team INTO v_team FROM tasks
    WHERE tenant_id = 'zara' AND task_key = v_mirror_key;
    ASSERT v_team = 'Zara Manual Owner',
        'manual owner revert হয়েছে: ' || coalesce(v_team, 'NULL');

    -- ৬. backfill শর্ত: team_idসহ খালি/Unassigned row ০
    SELECT count(*) INTO v_count FROM tasks t
    JOIN teams tm ON tm.tenant_id = t.tenant_id
                  AND tm.team_key = t.team_id
    WHERE t.team_id IS NOT NULL
      AND (t.assignee_team IS NULL OR btrim(t.assignee_team) = ''
           OR t.assignee_team = 'Unassigned team');
    ASSERT v_count = 0, 'backfill বাকি row: ' || v_count;

    RAISE NOTICE 'tenant mirror owner 0051: সব assert PASS';
END $$;

ROLLBACK;
