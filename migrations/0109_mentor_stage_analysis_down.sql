-- 0109 down (ops মাত্র): analysis coverage column সরানো।
BEGIN;
ALTER TABLE public.mentor_resource_ledger
    DROP CONSTRAINT IF EXISTS mentor_ledger_analysis_bounds,
    DROP COLUMN IF EXISTS analysis_done,
    DROP COLUMN IF EXISTS analysis_total;
COMMIT;
