-- 0035_tenant_seed_definer_select.sql — 0034-এর পরের ধাপ
-- (2026-12-05 রাত, live probe: spaces INSERT ON CONFLICT RLS refuse;
-- agents-এ definer_select ছিল বলে পাস, spaces/lists-এ ছিল না।
-- ON CONFLICT arbiter যাচাই + seed-এর SELECT id দুটোতেই definer
-- SELECT লাগে)।
-- Policy: current_user='adiba' (definer function-এর ভেতরে মাত্র) +
-- app.access_door='on'। adiba_api সরাসরি session-এ current_user
-- adiba_api — SELECT দেয়াল আগের মতোই, অন্য tenant ফাঁস নয়।
BEGIN;
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['tenants','agents','spaces','lists',
                             'teams','tasks','chat_threads',
                             'agent_presence','agent_cards',
                             'project_milestones']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS definer_select ON %I', t);
        EXECUTE format(
            'CREATE POLICY definer_select ON %I FOR SELECT '
            'USING (current_user = ''adiba'' '
            'AND current_setting(''app.access_door'', true) = ''on'')',
            t);
    END LOOP;
END $$;
COMMIT;
