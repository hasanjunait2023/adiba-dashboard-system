-- 0103 down (ops মাত্র): agent_functions সরানো। সতর্কতা: down-এর
-- আগে row export বাধ্যতামূলক; Hub UI/API এই table পড়লে আগে সেই
-- query সরাতে হবে। RLS disable করে table রাখা নিষেধ (template
-- নিয়ম): trigger + table DROP।
BEGIN;
DROP TRIGGER IF EXISTS trg_board_notify
    ON public.agent_functions;
DROP TABLE IF EXISTS public.agent_functions;
COMMIT;
