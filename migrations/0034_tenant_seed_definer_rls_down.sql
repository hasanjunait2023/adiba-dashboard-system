-- 0034 down (ops মাত্র): definer insert/update policy সরানো —
-- এরপর admin_create_tenant দরজা আবার RLS-এ আটকাবে (0032 আগের
-- অবস্থা)। Data অপরিবর্তিত।
BEGIN;
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['tenants','agents','spaces','lists',
                             'teams','tasks','chat_threads',
                             'agent_presence','agent_cards',
                             'project_milestones']
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS definer_insert ON %I', t);
        EXECUTE format('DROP POLICY IF EXISTS definer_update ON %I', t);
    END LOOP;
END $$;
COMMIT;
