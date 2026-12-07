-- 0037 down (ops মাত্র): idle/backlog wrapper সরিয়ে মূল 0030
-- engine ফেরত। trigger_type CHECK-এর প্রশস্ত রূপ ইচ্ছে করে রাখা —
-- তৈরি হওয়া task/event ইতিহাস মুছবে না (0030 down-এর একই নীতি)।
BEGIN;
DROP FUNCTION IF EXISTS run_automation_triggers(TEXT);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc
                WHERE proname = 'run_automation_triggers_core'
                  AND oidvectortypes(proargtypes) = 'text')
       AND NOT EXISTS (SELECT 1 FROM pg_proc
                        WHERE proname = 'run_automation_triggers'
                          AND oidvectortypes(proargtypes) = 'text') THEN
        ALTER FUNCTION run_automation_triggers_core(TEXT)
            RENAME TO run_automation_triggers;
    END IF;
END $$;
REVOKE ALL ON FUNCTION run_automation_triggers(TEXT) FROM PUBLIC;
COMMIT;
