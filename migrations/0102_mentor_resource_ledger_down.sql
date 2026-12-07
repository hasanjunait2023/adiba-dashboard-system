-- 0102 down (ops মাত্র): mentor_resource_ledger সরানো।
-- সতর্কতা: down চালানোর আগে row export বাধ্যতামূলক
-- (provenance হারানো নয়), আর app.py payload query আগে সরাতে
-- হবে — query রেখে table ফেললে পুরো dashboard 503।
-- RLS disable করে table রাখা নিষেধ (template নিয়ম): trigger +
-- table DROP।
BEGIN;
DROP TRIGGER IF EXISTS trg_board_notify
    ON public.mentor_resource_ledger;
DROP TABLE IF EXISTS public.mentor_resource_ledger;
COMMIT;
