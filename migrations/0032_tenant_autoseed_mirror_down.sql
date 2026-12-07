-- 0032 down (ops মাত্র): দরজা/trigger সরানো। Seed data ও mirror
-- task মোছা হয় না — সেগুলো এখন প্রতিটা tenant-এর নিজের board/
-- registry ইতিহাস; মুছলে কাজের প্রমাণ যাবে। Presence 'offline'
-- row থাকলে status check ফেরানো যাবে না বলে আগে away করা হয়
-- (heartbeat NULL তবু থাকে — NOT NULL ফেরানো হয় না, সেটা নিরাপদ)।
BEGIN;
DROP TRIGGER IF EXISTS trg_cross_task_mirror ON cross_tasks;
DROP TRIGGER IF EXISTS trg_tenant_registry_notify ON tenants;
DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['agents','spaces','lists','agent_cards',
                             'agent_presence']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify '
                       'ON %I', t);
    END LOOP;
END $$;
DROP FUNCTION IF EXISTS admin_create_tenant(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS admin_seed_tenant(TEXT);
DROP FUNCTION IF EXISTS cross_task_mirror();
DROP FUNCTION IF EXISTS tenant_registry_notify();
DROP FUNCTION IF EXISTS tenant_seed(TEXT);
UPDATE agent_presence SET status = 'away' WHERE status = 'offline';
ALTER TABLE agent_presence
    DROP CONSTRAINT IF EXISTS agent_presence_status_check;
ALTER TABLE agent_presence
    ADD CONSTRAINT agent_presence_status_check
    CHECK (status IN ('online','busy','away','offline'));
COMMIT;
