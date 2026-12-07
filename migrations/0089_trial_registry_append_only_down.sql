-- 0089 down — trial_registry পুরোপুরি সরানো (RLS খুলে table
-- রেখে দেওয়া নয়)। সতর্ক: আসল trial row থাকলে এই down চালালে
-- খাতা হারাবে — চালানোর আগে row count যাচাই বাধ্যতামূলক।
BEGIN;
DROP FUNCTION IF EXISTS record_trial_entry(JSONB);
DROP FUNCTION IF EXISTS trial_registry_count(TEXT, TEXT);
DROP TABLE IF EXISTS public.trial_registry;
DROP FUNCTION IF EXISTS trial_registry_append_only();
DROP FUNCTION IF EXISTS trial_registry_cap_guard();
COMMIT;
