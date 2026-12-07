-- 0029 down (ops মাত্র): শুধু record সরানো; function 0028 সংস্করণে
-- ফেরত যাওয়া মানে resume bug ফেরত — ইচ্ছে করে function ছোঁয়া হয়নি।
BEGIN;
DELETE FROM schema_migrations WHERE version = '0029';
COMMIT;
