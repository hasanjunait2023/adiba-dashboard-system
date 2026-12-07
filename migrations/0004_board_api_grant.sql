-- 0004_board_api_grant.sql — Live Task Board ধাপ ৩ (2026-12-05)
-- API read-only role adiba_api-কে শুধু board table/view-এ SELECT।
-- Write নয়, অন্য table নয়। Idempotent (GRANT পুনরায় চালানো যায়)।
-- সতর্কতা: 0002_hardening/setup_api_user.sh-এর পুরনো রূপ পুনরায় চালালে
-- REVOKE ALL-এ এই grant মুছবে — setup_api_user.sh হালনাগাদ করা হয়েছে;
-- 0002 applied migration বলে ইতিহাস বদলানো হয়নি।
BEGIN;
GRANT SELECT ON spaces, lists, tasks, subtasks, chain_events, receipts,
    blockers, board_task_overview TO adiba_api;
COMMIT;
