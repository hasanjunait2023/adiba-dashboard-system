-- 0035 down (ops মাত্র): definer_select সরানো (agents-এর আগের
-- definer_select-ও যাবে — 0034 আগের অবস্থায় ফেরত)। Data অপরিবর্তিত।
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
    END LOOP;
END $$;
COMMIT;
