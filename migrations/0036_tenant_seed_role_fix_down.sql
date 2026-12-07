-- 0036 down (ops মাত্র): 0032-এর tenant_seed ফেরত আনতে হলে
-- 0032 ফাইলের function অংশ আবার চালাতে হবে (role_ready আবার
-- ভাঙবে — শুধু জরুরি rollback-এ)। এখানে data/policy অপরিবর্তিত।
BEGIN;
SELECT '0036 down: 0032 tenant_seed manually restore করুন' AS note;
COMMIT;
