-- 0081_adiba_kanban_watcher_grant.sql — Watcher role grant fix
-- (Checker FAIL 2026-12-06, teams/quality-gate/
-- ADIBA-PERSONAL-KANBAN-CHECKER-VERDICT-2026-12-06.md কারণ ১)।
-- * সমস্যা: 0080 শুধু adiba_api-কে SELECT + দরজা EXECUTE দিয়েছে;
--   watcher script SSH peer role `adiba` দিয়ে চলে (HEARTBEAT
--   check 31), তার adiba_personal_tasks-এ কোনো grant ছিল না —
--   live dry-run exit 1 "permission denied"।
-- * Fix সরু: adiba-কে শুধু SELECT (re-verify পড়া; RLS ops policy
--   আগেই আছে, tenant filter script-এ explicit) + শুধু
--   record_adiba_kanban_watcher দরজা EXECUTE (auditসহ লেখা)।
--   Direct INSERT/UPDATE/DELETE নয় — দরজা bypass বন্ধ থাকে।
-- * recurred DB status নয় (CHECK unknown/maintained/broken):
--   watcher script broken + note-এ "recurred: ..." লেখে,
--   severity bump alarm logic-এ। এই migration CHECK বদলায় না।
-- * Actor gate অপরিবর্তিত: দরজা app.actor Alex/Adiba + tenant
--   member চায়; watcher app.actor='Adiba' বসায়।
-- * Tier C শুধু Alex, Mama verdict শুধু Mama, Sara info-only,
--   Demo LOCKED। Idempotent।
-- Down: 0081_adiba_kanban_watcher_grant_down.sql।
BEGIN;

DO $$
BEGIN
    IF to_regclass('public.adiba_personal_tasks') IS NULL THEN
        RAISE EXCEPTION '0080 আগে প্রয়োগ করতে হবে '
            '(adiba_personal_tasks নেই)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba') THEN
        RAISE EXCEPTION 'role adiba নেই — watcher peer role তৈরি নয়';
    END IF;
END $$;

GRANT SELECT ON adiba_personal_tasks TO adiba;
REVOKE INSERT, UPDATE, DELETE ON adiba_personal_tasks FROM adiba;
GRANT EXECUTE ON FUNCTION record_adiba_kanban_watcher(
    TEXT, TEXT, TEXT) TO adiba;

COMMIT;
