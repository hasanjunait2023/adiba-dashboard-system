-- 0038 down (ops মাত্র): task_scores table + দরজা তোলা।
-- সতর্কতা: সব score record (seed mirrorসহ) মুছে যাবে — দরকার
-- হলে আগে export। ক্রম: আগে app.py আগের backup-এ ফেরত
-- (KPI route সরানো), তারপর এই down।
BEGIN;
DROP FUNCTION IF EXISTS record_task_score(
    TEXT, TEXT, TEXT, SMALLINT, SMALLINT, SMALLINT, SMALLINT,
    SMALLINT, TEXT, BOOLEAN, TEXT, TEXT);
DROP FUNCTION IF EXISTS record_task_score(
    TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER,
    INTEGER, TEXT, BOOLEAN, TEXT, TEXT);
DROP TABLE IF EXISTS task_scores;
DELETE FROM schema_migrations WHERE version = '0038';
COMMIT;
