-- 0062_realtime_notify_coverage.sql — Dashboard real-time tick audit
-- (Alex 2026-12-06 01:59 +06; board
-- dashboard-realtime-tick-audit-fix-20261206)।
-- Gap: ২৯টা table-এ notify trigger ছিল, কিন্তু dashboard-এ দেখানো
-- বাকি table (approvals/decisions/engines/strategies/signals/
-- risk/mentors/learning/KPI score/goal/trading records…) বদলালে
-- SSE event যেত না — SSE live থাকলে polling-ও বন্ধ, তাই ওই অংশ
-- unrelated event না আসা পর্যন্ত পুরনো থাকত।
-- Fix: সব dashboard-visible table-এ একই board_notify() trigger
-- (payload tenant:table:op:key, বিষয়বস্তু নয়)। বাদ: schema_migrations
-- (ops), tenant_overview_summary (task trigger-এর derived — double
-- notify storm), push_* (delivery bookkeeping, page-এ নয়)।
-- Idempotent: table থাকলেই drop+create।
BEGIN;
DO $$
DECLARE
  t TEXT;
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
      EXECUTE format(
        'CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE '
        'ON %I FOR EACH ROW EXECUTE FUNCTION board_notify()', t);
    END IF;
  END LOOP;
END $$;
COMMIT;
