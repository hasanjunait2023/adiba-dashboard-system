-- 0026 down (ops মাত্র): presence table + receipt column + দরজা
-- তোলা। সতর্কতা: agent_presence history ও chat receipt timestamp
-- মুছে যাবে — দরকার হলে আগে export। ক্রম: আগে app.py আগের
-- backup-এ ফেরত (নতুন endpoint/field query বন্ধ), তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS submit_presence_heartbeat(TEXT);
DROP FUNCTION IF EXISTS mark_agent_chat_read(TEXT);
ALTER TABLE chat_messages DROP COLUMN IF EXISTS agent_read_at;
ALTER TABLE chat_messages DROP COLUMN IF EXISTS agent_delivered_at;
DROP TABLE IF EXISTS agent_presence;
DELETE FROM schema_migrations WHERE version = '0026';
COMMIT;
