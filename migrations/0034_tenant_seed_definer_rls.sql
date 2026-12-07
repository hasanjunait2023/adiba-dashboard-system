-- 0034_tenant_seed_definer_rls.sql — 0032 অটো-সিড দরজার RLS fix
-- (2026-12-05 রাত, live txn probe-এ ধরা: admin_create_tenant
-- adiba_api session থেকে tenants INSERT-এ RLS refuse — insert
-- policy শুধু session_user=adiba/ops, definer current_user=adiba
-- ছিল না; tenant_update-এ ছিল বলেই edit/delete দরজা চলত)।
--
-- Fix: seed table-গুলোতে definer insert/update policy —
-- current_user='adiba' (SECURITY DEFINER function-এর ভেতরেই শুধু;
-- adiba_api সরাসরি session-এ current_user=adiba_api, তাই সরাসরি
-- লেখা আগের মতোই বন্ধ) + app.access_door='on' GUC (দরজা নিজে
-- বসায়; GUC একা যথেষ্ট নয়, current_user-ই আসল চাবি)।
-- Mirror trigger-ও একই পথে tasks insert করে (tenant_seed আগে
-- access_door বসায়)। SELECT policy অপরিবর্তিত — দেয়াল একই।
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
        EXECUTE format(
            'CREATE POLICY definer_insert ON %I FOR INSERT '
            'WITH CHECK (current_user = ''adiba'' '
            'AND current_setting(''app.access_door'', true) = ''on'')',
            t);
        EXECUTE format('DROP POLICY IF EXISTS definer_update ON %I', t);
        EXECUTE format(
            'CREATE POLICY definer_update ON %I FOR UPDATE '
            'USING (current_user = ''adiba'' '
            'AND current_setting(''app.access_door'', true) = ''on'') '
            'WITH CHECK (current_user = ''adiba'' '
            'AND current_setting(''app.access_door'', true) = ''on'')',
            t);
    END LOOP;
END $$;

COMMIT;
