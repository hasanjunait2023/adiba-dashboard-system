-- 0048 down — verdict-record wrapper + pack/recorded column সরানো।
-- সতর্কতা: pack_size/pack_class/verdict_recorded_at data হারাবে;
-- verdict_record trigger task থাকলে CHECK পুনঃবসানো fail করবে
-- (আগে সেই task-গুলোর সিদ্ধান্ত নিন)। শুধু rollback সিদ্ধান্তে।
BEGIN;
DROP FUNCTION IF EXISTS run_automation_triggers(TEXT);
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc
                WHERE proname = 'run_automation_triggers_prev'
                  AND oidvectortypes(proargtypes) = 'text') THEN
        ALTER FUNCTION run_automation_triggers_prev(TEXT)
            RENAME TO run_automation_triggers;
    END IF;
END $$;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_trigger_type_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
    CHECK (trigger_type IS NULL OR trigger_type IN
        ('gate_change','stale','queue_pressure','schedule',
         'quality_fail','quick_dispatch','team_idle','backlog_low'));
ALTER TABLE automation_events
    DROP CONSTRAINT IF EXISTS automation_events_trigger_type_check;
ALTER TABLE automation_events
    ADD CONSTRAINT automation_events_trigger_type_check
    CHECK (trigger_type IN ('gate_change','stale','queue_pressure',
        'schedule','quality_fail','quick_dispatch','pause',
        'team_idle','backlog_low'));
DROP INDEX IF EXISTS idx_receipts_unrecorded_verdict;
ALTER TABLE receipts
    DROP CONSTRAINT IF EXISTS receipts_verdict_recorded_check;
ALTER TABLE receipts
    DROP CONSTRAINT IF EXISTS receipts_pack_class_check;
ALTER TABLE receipts
    DROP CONSTRAINT IF EXISTS receipts_pack_size_check;
ALTER TABLE receipts DROP COLUMN IF EXISTS verdict_recorded_at;
ALTER TABLE receipts DROP COLUMN IF EXISTS pack_class;
ALTER TABLE receipts DROP COLUMN IF EXISTS pack_size;
COMMIT;
