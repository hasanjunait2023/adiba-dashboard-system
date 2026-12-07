-- 0071 — Decision Inbox title professional English only
-- (Alex 2026-12-05; board decision-inbox-title-english-20261206)।
-- 0070 board title guard-এর একই নিয়ম decision_requests-এ:
-- Bangla-English hodgepodge decision title আর কোনো পথে ঢুকবে
-- না — dispatch CLI guard (board_dispatch.py decision-create,
-- guard_title_english kind='decision') + এই DB trigger সব
-- insert/update পথে।
-- Scope: শুধু adiba tenant — অন্য tenant (Sara/Zara/Hermes/
-- brother) নিজেদের decision নিজেরা চালায়, তাদের insert ভাঙা নয়।
-- Context/recommendation Bengali হতে পারে; নিয়ম শুধু title-এ।
-- বিদ্যমান ১১টা Bengali + ১টা Roman-Bengali title audited
-- cleanup-এ English করা হয়েছে
-- (teams/frontend/DECISION-INBOX-TITLE-ENGLISH-REPORT-2026-12-06.md);
-- trigger শুধু নতুন/বদলানো title আটকায়, status update নয়।
BEGIN;

CREATE OR REPLACE FUNCTION decision_title_english_guard()
RETURNS trigger AS $$
BEGIN
  IF NEW.tenant_id = 'adiba' AND NEW.title IS NOT NULL AND (
       NEW.title ~ '[\u0980-\u09FF\u0900-\u097F\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]'
       OR length(btrim(NEW.title)) = 0
       OR length(NEW.title) > 240) THEN
    RAISE EXCEPTION
      'decision title professional English only (Alex rule): %',
      NEW.title
      USING HINT = 'Rewrite the title in professional English '
                   '(max 240 chars); Bengali detail belongs '
                   'in the context.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_decision_requests_title_english
  ON decision_requests;
CREATE TRIGGER trg_decision_requests_title_english
  BEFORE INSERT OR UPDATE OF title ON decision_requests
  FOR EACH ROW EXECUTE FUNCTION decision_title_english_guard();

COMMIT;
