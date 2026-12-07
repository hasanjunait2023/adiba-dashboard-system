-- 0069 down — problem_decision_registry table সরানো (ops মাত্র;
-- rollback-এ registry data যাবে, আগে dump নিন)।
BEGIN;
DROP TABLE IF EXISTS problem_decision_registry;
COMMIT;
