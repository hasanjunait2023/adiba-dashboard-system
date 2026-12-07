-- 0030 down (ops মাত্র): automation table/function সরানো।
-- tasks.origin/trigger_* column ইচ্ছে করে রাখা — ইতিহাস/প্রমাণ মুছবে না।
BEGIN;
DROP FUNCTION IF EXISTS set_automation_pause(BOOLEAN,TEXT);
DROP FUNCTION IF EXISTS quick_dispatch_task(TEXT,TEXT,TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS run_automation_triggers(TEXT);
DROP FUNCTION IF EXISTS automation_decision_card(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS automation_create_task(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS automation_record_event(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS automation_tier_c_text(TEXT);
DROP TABLE IF EXISTS automation_events;
DROP TABLE IF EXISTS automation_settings;
COMMIT;
