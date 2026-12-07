-- 0042 down (ops মাত্র): voice call core table + দরজা তোলা।
-- সতর্কতা: call history/transcript মুছে যাবে — দরকার হলে আগে
-- export। ক্রম: আগে app.py আগের backup-এ ফেরত (voice_calls hook
-- সরানো), তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS set_voice_call_settings(
    BOOLEAN,TIME,TIME,INTEGER,INTEGER,INTEGER,BOOLEAN);
DROP FUNCTION IF EXISTS record_voice_tool_call(UUID,TEXT,JSONB);
DROP FUNCTION IF EXISTS voice_submit_decision(UUID,TEXT,TEXT,TEXT,BOOLEAN);
DROP FUNCTION IF EXISTS voice_call_action(UUID,TEXT,INTEGER,TEXT,JSONB);
DROP FUNCTION IF EXISTS create_voice_call(TEXT,TEXT,JSONB,TEXT[],TEXT);
DROP TABLE IF EXISTS voice_call_events;
DROP TABLE IF EXISTS voice_call_settings;
DROP TABLE IF EXISTS voice_calls;
DELETE FROM schema_migrations WHERE version = '0042';
COMMIT;
