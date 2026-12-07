-- 0097 down (ops মাত্র): Repository Discovery candidate DB/dispatch
-- তুলে ফেলা। সতর্কতা: candidate ranking মুছে যাবে; dispatch হয়ে
-- যাওয়া board task থাকবে (আসল কাজ, down দিয়ে মোছা নয়)। আগে
-- app.py/dashboard আগের backup-এ ফেরত, তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS dispatch_repo_candidate(TEXT);
DROP FUNCTION IF EXISTS upsert_repo_discovery_candidate(JSONB,TEXT);
DROP FUNCTION IF EXISTS repo_discovery_recompute_ranks(TEXT);
DROP TABLE IF EXISTS repo_discovery_candidates;
DELETE FROM schema_migrations WHERE version = '0097';
COMMIT;
