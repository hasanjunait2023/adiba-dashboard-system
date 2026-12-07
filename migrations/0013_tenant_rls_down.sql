-- 0013_tenant_rls_down.sql — RLS rollback (শুধু ops; Mama/Alex সিদ্ধান্তে)
-- Policy বন্ধ + FORCE RLS off + দরজা tenant-aware-ই থাকে (tenant_id
-- column 0012-তে আছে, দরজা আগের চেয়ে নিরাপদ; পুরনো রূপে ফেরা মানে
-- tenant যাচাই তুলে দেওয়া — সেটা ইচ্ছে করে করা হয়নি)।
-- Helper function থাকে (দরজা ব্যবহার করে)। আবার চালু: 0013 পুনরায়
-- প্রয়োগ (runner checksum record মুছতে হবে ops-কে, সচেতনভাবে)।
BEGIN;
DO $$
DECLARE
    t TEXT;
    tables TEXT[] := ARRAY[
        'mentors','trading_rules','strategies','engines','risk_configs',
        'backtest_runs','signals','order_records','position_records',
        'journal_trades','jobs','approvals','decisions','audit_log',
        'spaces','lists','tasks','subtasks','chain_events','receipts',
        'blockers','task_status_events','decision_requests',
        'decision_responses','device_metrics','teams','team_aliases',
        'agents','mentor_gate_status','project_milestones',
        'chat_threads','chat_messages','attention_actions',
        'attention_action_events','tenants','tenant_sharing_grants',
        'schema_migrations'];
BEGIN
    FOREACH t IN ARRAY tables LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN
            EXECUTE format('DROP POLICY IF EXISTS tenant_select ON %I', t);
            EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
            EXECUTE format('DROP POLICY IF EXISTS tenant_select_grant ON %I', t);
            EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
            EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
            EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
            EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', t);
            EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
        END IF;
    END LOOP;
END $$;
COMMIT;
