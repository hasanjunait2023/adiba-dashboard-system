-- 0110 down (ops মাত্র): change_log outbox সরানো।
-- সতর্কতা: down-এ outbox ইতিহাস হারাবে — hub/SSE replay reader
-- (Phase 2.2/3) আগে বন্ধ/সরাতে হবে, নইলে reader ভাঙবে; client-দের
-- snapshot refetch দিয়ে resync করতে হবে। দরকার হলে আগে row
-- export। RLS disable করে table রাখা নিষেধ (template নিয়ম):
-- trigger + function + table DROP। Audit chain-এ হাত নয়।
BEGIN;

-- আগে capture বন্ধ: tasks write যেন মাঝপথে হারানো table-এ লিখতে
-- না যায় (একই txn হলেও ক্রম স্পষ্ট রাখা)।
DROP TRIGGER IF EXISTS trg_change_log_capture ON public.tasks;
DROP TRIGGER IF EXISTS trg_change_log_append_only
    ON public.change_log;
DROP FUNCTION IF EXISTS public.change_log_capture();
DROP FUNCTION IF EXISTS public.change_log_append_only();
DROP TABLE IF EXISTS public.change_log;

-- Runner bookkeeping: version row থাকলে সরাও (table না থাকলে
-- fresh DB-তে down একা চালানোও ভাঙবে না)।
DO $$
BEGIN
    IF to_regclass('public.schema_migrations') IS NOT NULL THEN
        DELETE FROM schema_migrations WHERE version = '0110';
    END IF;
END $$;

COMMIT;
