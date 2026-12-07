-- 0031 down (ops মাত্র): record সরানো; function 0028 সংস্করণে ফেরত
-- যাওয়া মানে dispatch-আটকে-থাকা bug ফেরত — ইচ্ছে করে ছোঁয়া হয়নি।
BEGIN;
DELETE FROM schema_migrations WHERE version = '0031';
COMMIT;
