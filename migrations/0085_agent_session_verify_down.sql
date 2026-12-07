-- 0085 down: agent session verify দরজা সরানো (cookie session তখন
-- fail-closed 401; Bearer token পথ অক্ষত)।
BEGIN;
DROP FUNCTION IF EXISTS verify_agent_session(UUID);
COMMIT;
