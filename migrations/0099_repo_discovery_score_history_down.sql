-- 0099 down (ops মাত্র): score history তুলে ফেলা।
-- সতর্কতা: append-only score ইতিহাস মুছে যাবে — সাপ্তাহিক
-- snapshot-এর প্রমাণ হারাবে; candidate ranking (0097) থাকবে।
-- আগে weekly refresh cron বন্ধ/সরানো, তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS
    snapshot_repo_discovery_scores(TEXT,TEXT,TEXT);
DROP TABLE IF EXISTS repo_discovery_score_history;
DROP FUNCTION IF EXISTS repo_discovery_history_append_only();
DELETE FROM schema_migrations WHERE version = '0099';
COMMIT;
