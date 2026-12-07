-- 0108 down — 0107 grant অবস্থা ফেরত: 5-arg EXECUTE শুধু
-- postgres+adiba_api (adiba helper আবার denied হবে — এটাই
-- পুরনো অবস্থা, জেনে-বুঝে rollback)। 3/4-arg grant আগেই
-- ছিল, ছোঁয়া হয়নি। Live DB-তে postgres হিসেবে apply
-- (5-arg owner postgres)।
BEGIN;

REVOKE EXECUTE ON FUNCTION
    cross_task_decide(UUID,TEXT,TEXT,TEXT,TEXT) FROM adiba;

DELETE FROM schema_migrations WHERE version = '0108';

COMMIT;
