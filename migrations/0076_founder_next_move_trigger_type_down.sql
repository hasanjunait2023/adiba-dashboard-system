-- 0076 down — আগের trigger_type allowlist (ops মাত্র;
-- founder_next_move task থাকলে constraint যোগ ব্যর্থ হবে)।
BEGIN;
ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_trigger_type_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
    CHECK (trigger_type IS NULL OR trigger_type IN
        ('gate_change','stale','queue_pressure','schedule',
         'quality_fail','quick_dispatch','team_idle',
         'backlog_low','verdict_record'));
COMMIT;
