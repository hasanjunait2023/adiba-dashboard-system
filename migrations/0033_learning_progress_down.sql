-- 0033 down (ops মাত্র): learning progress table + দরজা তোলা।
-- সতর্কতা: Alex-এর synced progress মুছে যাবে (device localStorage
-- cache থাকবে) — দরকার হলে আগে export। ক্রম: আগে app.py/
-- dashboard.js আগের backup-এ ফেরত, তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS set_learning_progress(TEXT, BOOLEAN);
DROP TABLE IF EXISTS learning_progress;
DELETE FROM schema_migrations WHERE version = '0033';
COMMIT;
