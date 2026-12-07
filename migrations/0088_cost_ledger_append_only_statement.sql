-- 0088 — cost_ledger append-only trigger statement-level fix।
-- Board: fr244-lane-e-v6-cost-20261206 (0087-এর live rollback
-- test-এ ধরা: UPDATE/DELETE policy না থাকায় RLS 0 row মেলায়,
-- row-level trigger জ্বলেই না — নীরব no-op, স্পষ্ট refuse নয়)।
-- Statement-level trigger যেকোনো UPDATE/DELETE চেষ্টায়ই
-- cost_ledger_append_only raise করে, row মিলুক বা না মিলুক।
-- Idempotent। Down: 0088_cost_ledger_append_only_statement_down.sql
BEGIN;
DROP TRIGGER IF EXISTS trg_cost_ledger_append_only ON cost_ledger;
CREATE TRIGGER trg_cost_ledger_append_only
    BEFORE UPDATE OR DELETE ON cost_ledger
    FOR EACH STATEMENT EXECUTE FUNCTION cost_ledger_append_only();
COMMIT;
