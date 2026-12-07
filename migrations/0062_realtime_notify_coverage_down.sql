-- 0062 down (ops মাত্র): যোগ করা notify trigger তুলে 0061 অবস্থা।
BEGIN;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'approvals','decisions','engines','strategies','signals',
    'risk_configs','mentors','learning_progress','task_scores',
    'task_status_events','goal_recommendations','goal_roadmap_steps',
    'goal_founder_office','background_jobs','jobs','backtest_runs',
    'journal_trades','order_records','position_records',
    'trading_rules','audit_log','team_aliases',
    'attention_action_events','voice_calls','voice_call_events',
    'voice_call_settings','figure_checks'
  ] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_board_notify ON %I', t);
    END IF;
  END LOOP;
END $$;
DELETE FROM schema_migrations WHERE version = '0062';
COMMIT;
