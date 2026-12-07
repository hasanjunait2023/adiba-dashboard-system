-- 0039 down (ops মাত্র): record_task_score INTEGER রূপ তুলে
-- 0038-এর SMALLINT রূপ ফেরত (0038 ফাইলের function অংশ আবার
-- চালালেই হয় — এখানে শুধু INTEGER রূপ drop + record মোছা;
-- তারপর 0038 আবার apply করলে SMALLINT দরজা ফিরবে)।
BEGIN;
DROP FUNCTION IF EXISTS record_task_score(
    TEXT, TEXT, TEXT, INTEGER, INTEGER, INTEGER, INTEGER,
    INTEGER, TEXT, BOOLEAN, TEXT, TEXT);
DELETE FROM schema_migrations WHERE version = '0039';
COMMIT;
