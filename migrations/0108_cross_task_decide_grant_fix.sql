-- 0108 — cross_task_decide nested privilege fix
-- (board backend-cross-task-decide-privilege-20261207,
-- Backend Team Lead, Jamal handover; checker batch
-- eco0944-checker-zara-next-tasks-20261207)।
-- Pattern (live verified 2026-12-07 ~09:52 +06):
--   adiba_cross_task_accept.py accept 048d83bf
--   -> ERROR permission denied for function cross_task_decide
--      CONTEXT: SQL function "cross_task_decide" statement 1 (x2)
-- Root cause: 0107 postgres হিসেবে apply হয়েছিল, তাই নতুন
-- 5-arg overload-এর owner postgres এবং EXECUTE শুধু
-- postgres+adiba_api। পুরনো 3-arg/4-arg wrapper-এর owner
-- adiba (SECURITY DEFINER) — nested call-এ current_user=adiba,
-- adiba-র 5-arg EXECUTE নেই (adiba_api member-ও নয়), তাই
-- helper (psql -U adiba) accept/reject/done সবই denied।
-- API (adiba_api, সরাসরি 5-arg) ঠিক ছিল — ভাঙন শুধু
-- adiba-side helper/wrapper পথে। Zara idle request 048d83bf
-- pending-ই ছিল; fake ack/direct UPDATE করা হয়নি।
-- Fix (Karpathy surgical, grant-only, function body অপরিবর্তিত):
--   * তিন overload-এই (3/4/5-arg) PUBLIC REVOKE নিশ্চিত +
--     adiba ও adiba_api দুজনকেই explicit EXECUTE।
--     adiba wrapper owner হিসেবে এমনিতেই এই দরজা দিয়ে
--     পৌঁছানোর কথা — direct 5-arg EXECUTE নতুন ক্ষমতা নয়,
--     tenant/receiver check function-এর ভিতরেই অপরিবর্তিত।
--   * adiba-কে adiba_api membership নয় (অতিরিক্ত প্রশস্ত)।
--   * Owner বদল নয় (SECURITY DEFINER আচরণ অপরিবর্তিত)।
-- Apply note: live DB-তে 5-arg owner postgres, তাই এই
-- migration postgres হিসেবে apply করতে হবে (adiba apply
-- করলে GRANT-এ permission denied — সৎ fail, অর্ধেক নয়,
-- পুরো transaction rollback)। Fresh DB-তে runner user
-- adiba সব overload-এর owner, সেখানে adiba apply-ই চলবে।
-- ভবিষ্যৎ migration-এ নতুন overload এলে adiba+adiba_api
-- দুজনকেই EXECUTE দিতে হবে, নইলে এই ভাঙন ফিরবে।
-- Tier C নয়, Sara info-only, Demo LOCKED READY 0।
-- Down: 0108..._down.sql (0107 grant অবস্থা ফেরত)।
BEGIN;

DO $$
BEGIN
    IF to_regprocedure('public.cross_task_decide(uuid,text,text)')
            IS NULL
       OR to_regprocedure('public.cross_task_decide(uuid,text,text,text)')
            IS NULL
       OR to_regprocedure(
            'public.cross_task_decide(uuid,text,text,text,text)')
            IS NULL THEN
        RAISE EXCEPTION '0108 পূর্বশর্ত ব্যর্থ: cross_task_decide '
            'overload নেই (0016/0084/0107)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba') THEN
        RAISE EXCEPTION '0108 পূর্বশর্ত ব্যর্থ: adiba role নেই';
    END IF;
END $$;

REVOKE ALL ON FUNCTION cross_task_decide(UUID,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION cross_task_decide(UUID,TEXT,TEXT,TEXT)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT)
    FROM PUBLIC;

GRANT EXECUTE ON FUNCTION cross_task_decide(UUID,TEXT,TEXT) TO adiba;
GRANT EXECUTE ON FUNCTION cross_task_decide(UUID,TEXT,TEXT,TEXT)
    TO adiba;
GRANT EXECUTE ON FUNCTION cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT)
    TO adiba;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION cross_task_decide(UUID,TEXT,TEXT)
            TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            cross_task_decide(UUID,TEXT,TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
