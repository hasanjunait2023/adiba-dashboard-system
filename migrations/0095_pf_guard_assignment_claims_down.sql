-- Down 0095: assignment_claims + guard trigger/function সরানো
-- (board pf-guard-staging-migrations-20261206-1849; শর্ত F1)।
-- ⚠ Claim ইতিহাস (active + released row) মুছে যাবে — staging
-- rollback proof-এর জন্য; live-এ চালানোর আগে backup + checker/
-- lead সিদ্ধান্ত বাধ্যতামূলক। schema_migrations থেকে 0095 সারি
-- তোলা হয় (0094 down ধাঁচ)। RLS DISABLE করে table রেখে দেওয়া
-- নয় (G7 নিয়ম) — পুরো table-ই drop।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.assignment_claims') IS NOT NULL THEN
        DROP TRIGGER IF EXISTS trg_assignment_claims_guard
            ON assignment_claims;
    END IF;
END $$;
DROP TABLE IF EXISTS assignment_claims;
DROP FUNCTION IF EXISTS pf_guard_assignment_claims_guard();

DELETE FROM schema_migrations WHERE version = '0095';

COMMIT;
