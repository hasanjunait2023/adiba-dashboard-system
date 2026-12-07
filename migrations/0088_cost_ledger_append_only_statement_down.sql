-- 0088 down: row-level trigger-এ ফেরা (0087 রূপ; নীরব no-op
-- ঝুঁকি ফিরবে, শুধু জরুরি rollback-এ কারণ record করে)।
BEGIN;
DROP TRIGGER IF EXISTS trg_cost_ledger_append_only ON cost_ledger;
CREATE TRIGGER trg_cost_ledger_append_only
    BEFORE UPDATE OR DELETE ON cost_ledger
    FOR EACH ROW EXECUTE FUNCTION cost_ledger_append_only();
COMMIT;
