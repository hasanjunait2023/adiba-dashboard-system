-- 0081 down — watcher role adiba-র SELECT + দরজা EXECUTE তুলে
-- নেওয়া (watcher আবার permission denied exit 1 দেবে — সৎ
-- CHECK FAILED, নীরব OK নয়)। Card data থাকে।
BEGIN;
REVOKE EXECUTE ON FUNCTION record_adiba_kanban_watcher(
    TEXT, TEXT, TEXT) FROM adiba;
REVOKE SELECT ON adiba_personal_tasks FROM adiba;
COMMIT;
