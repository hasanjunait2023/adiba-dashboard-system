-- 0065 down (ops মাত্র): Mentor Discovery candidate DB/clone/refresh
-- তুলে ফেলা। সতর্কতা: candidate, score history ও refresh run মুছে
-- যাবে; clone হয়ে যাওয়া mentor/project/board/chat record থাকবে
-- (সেগুলো আসল কাজ, down দিয়ে মোছা নয়)। আগে app.py/dashboard.js
-- আগের backup-এ ফেরত ও weekly timer বন্ধ, তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS complete_mentor_discovery_refresh(TEXT,TEXT,TEXT);
DROP FUNCTION IF EXISTS schedule_mentor_discovery_refresh(TIMESTAMPTZ);
DROP FUNCTION IF EXISTS clone_mentor_candidate(TEXT);
DROP FUNCTION IF EXISTS upsert_mentor_discovery_candidate(JSONB,TEXT);
DROP FUNCTION IF EXISTS mentor_discovery_recompute_ranks(TEXT);
DROP TABLE IF EXISTS mentor_discovery_refresh_runs;
DROP TABLE IF EXISTS mentor_discovery_score_history;
DROP TABLE IF EXISTS mentor_discovery_candidates;
DELETE FROM schema_migrations WHERE version = '0065';
COMMIT;
