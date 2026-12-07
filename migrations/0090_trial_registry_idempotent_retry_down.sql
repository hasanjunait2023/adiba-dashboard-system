-- 0090 down — 0089-এর record_trial_entry সংজ্ঞায় ফেরত
-- (idempotent pre-check ছাড়া; cap-পূর্ণ retry আবার error হবে)।
-- আসল rollback দরকার হলে 0089 ফাইলের function অংশ আবার চালান।
BEGIN;
SELECT '0090 down: 0089 function restore manually if needed' AS note;
COMMIT;
