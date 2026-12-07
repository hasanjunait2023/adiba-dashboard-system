-- ======================================================================
-- 0086 — G2 High fix: board_task_overview view-তে security_invoker=true
-- Board: g2-rls-security-invoker-fix-20261206
-- উৎস: teams/security/IDLE0645-RLS-LIVE-RELOPTIONS-2026-12-06.md §৩
--
-- সমস্যা: live reloptions null — view owner (adiba, ops+সব tenant
-- সদস্য) অধিকারে base table RLS মূল্যায়িত হয়; adiba_api-র SELECT
-- grant থাকায় সরাসরি view query সব tenant-এর task metadata দিতে পারে।
-- বর্তমান API পথে tasks join আটকায়, কিন্তু DB দেয়াল ভাঙা।
--
-- Fix: ALTER VIEW ... SET (security_invoker=true) — এরপর invoker-এর
-- অধিকার+GUC দিয়ে base table RLS চলবে। adiba_api-র base table
-- SELECT grant আগেই আছে (setup_api_user.sh); board CLI ops হিসেবে
-- অপরিবর্তিত (ops শাখা policy-তে আছে)।
-- Idempotent: বারবার চালানো নিরাপদ।
-- ======================================================================

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.board_task_overview') IS NULL THEN
        RAISE EXCEPTION '0086 পূর্বশর্ত ব্যর্থ: board_task_overview view নেই';
    END IF;
END $$;

ALTER VIEW public.board_task_overview SET (security_invoker = true);

COMMIT;
