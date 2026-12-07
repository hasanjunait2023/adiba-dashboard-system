-- 0066 down (ops মাত্র): Strategy Discovery candidate DB/clone/refresh
-- তুলে ফেলা। সতর্কতা: candidate, score history ও refresh run মুছে
-- যাবে; clone হয়ে যাওয়া strategy project/board/chat record থাকবে
-- (সেগুলো আসল কাজ, down দিয়ে মোছা নয়)। আগে app.py আগের backup-এ
-- ফেরত ও weekly timer বন্ধ, তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS complete_strategy_discovery_refresh(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS schedule_strategy_discovery_refresh(TIMESTAMPTZ);
DROP FUNCTION IF EXISTS clone_strategy_candidate(TEXT);
DROP FUNCTION IF EXISTS upsert_strategy_discovery_candidate(JSONB,TEXT);
DROP FUNCTION IF EXISTS strategy_discovery_recompute_ranks(TEXT);
DROP TABLE IF EXISTS strategy_discovery_refresh_runs;
DROP TABLE IF EXISTS strategy_discovery_score_history;
DROP TABLE IF EXISTS strategy_discovery_candidates;
DELETE FROM schema_migrations WHERE version = '0066';
COMMIT;
