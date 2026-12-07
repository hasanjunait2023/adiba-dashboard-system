-- 0076 — tasks.trigger_type allowlist-এ 'founder_next_move'
-- (2026-12-06 rollback proof-এ ধরা: 0074 dispatch board task
-- trigger_type='founder_next_move' বসায়, কিন্তু allowlist
-- (0030/0037/0048) তাতে নেই — dispatch check constraint-এ
-- আটকাত)। 0037/0048 pattern: পুরনো সব মান + নতুনটা।
-- Idempotent। Down: 0076_..._down.sql (আগের allowlist)।
BEGIN;

ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_trigger_type_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_trigger_type_check
    CHECK (trigger_type IS NULL OR trigger_type IN
        ('gate_change','stale','queue_pressure','schedule',
         'quality_fail','quick_dispatch','team_idle',
         'backlog_low','verdict_record','founder_next_move'));

COMMIT;
