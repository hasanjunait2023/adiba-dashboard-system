-- 0074 down — founder_next_moves table + door function সরানো
-- (ops মাত্র; rollback-এ card data যাবে, আগে dump নিন।
-- Dispatch করা board task থাকে, শুধু card link যাবে।)
BEGIN;
DROP FUNCTION IF EXISTS refill_founder_next_moves();
DROP FUNCTION IF EXISTS complete_founder_next_move(TEXT);
DROP FUNCTION IF EXISTS tick_founder_next_move(TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS dispatch_founder_next_move(TEXT);
DROP FUNCTION IF EXISTS upsert_founder_next_move(JSONB);
DROP FUNCTION IF EXISTS founder_next_moves_actor_ok(BOOLEAN);
DROP FUNCTION IF EXISTS founder_next_moves_refill_internal(TEXT);
DROP TABLE IF EXISTS founder_next_moves;
COMMIT;
