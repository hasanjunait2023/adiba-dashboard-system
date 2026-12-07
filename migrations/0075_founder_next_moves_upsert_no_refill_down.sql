-- 0075 down — ops মাত্র; 0074-এর upsert (auto-refillসহ) ফেরত
-- আনতে 0074 file-এর upsert function অংশ আবার চালান। Score
-- ক্রম ভাঙার bug ফিরবে, তাই সাধারণত এই down চালাবেন না।
BEGIN;
-- ইচ্ছে করে no-op: সঠিক আচরণ 0075-ই; rollback সিদ্ধান্ত ops-এর।
COMMIT;
