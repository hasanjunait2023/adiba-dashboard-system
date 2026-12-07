-- 0071 down — decision title English-only trigger তোলা।
-- English করা title ফেরত নয় (Bengali মিশ্র title ফিরিয়ে আনা
-- উদ্দেশ্য নয়)।
BEGIN;
DROP TRIGGER IF EXISTS trg_decision_requests_title_english
  ON decision_requests;
DROP FUNCTION IF EXISTS decision_title_english_guard();
COMMIT;
