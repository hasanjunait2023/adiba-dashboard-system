-- 0070 — Board title professional English only (Alex 2026-12-05,
-- board board-title-english-rule-20261205)। Bangla-English
-- hodgepodge title আর কোনো পথে ঢুকবে না: dispatch CLI guard
-- (board_dispatch.py guard_title_english) + এই DB trigger সব
-- insert/update পথে (automation, dashboard quick-dispatch,
-- cross-task mirror, clone transaction)।
-- Scope: শুধু adiba tenant — অন্য tenant (Sara/Zara/Hermes/
-- brother) নিজেদের board নিজেরা চালায়, তাদের insert ভাঙা নয়।
-- Note/description Bengali হতে পারে; নিয়ম শুধু title-এ।
-- বিদ্যমান মিশ্র title পরিষ্কার আলাদা audited cleanup-এ
-- (teams/frontend/BOARD-TITLE-ENGLISH-RULE-REPORT-2026-12-06.md);
-- trigger শুধু নতুন/বদলানো title আটকায়, status update নয়।
BEGIN;

CREATE OR REPLACE FUNCTION board_title_english_guard()
RETURNS trigger AS $$
BEGIN
  IF NEW.tenant_id = 'adiba' AND NEW.title IS NOT NULL AND (
       NEW.title ~ '[\u0980-\u09FF\u0900-\u097F\u0600-\u06FF\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]'
       OR length(btrim(NEW.title)) = 0
       OR length(NEW.title) > 240) THEN
    RAISE EXCEPTION
      'board title professional English only (Alex rule): %',
      NEW.title
      USING HINT = 'Rewrite the title in professional English '
                   '(max 240 chars); Bengali detail belongs '
                   'in the note/description.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

DROP TRIGGER IF EXISTS trg_tasks_title_english ON tasks;
CREATE TRIGGER trg_tasks_title_english
  BEFORE INSERT OR UPDATE OF title ON tasks
  FOR EACH ROW EXECUTE FUNCTION board_title_english_guard();

DROP TRIGGER IF EXISTS trg_subtasks_title_english ON subtasks;
CREATE TRIGGER trg_subtasks_title_english
  BEFORE INSERT OR UPDATE OF title ON subtasks
  FOR EACH ROW EXECUTE FUNCTION board_title_english_guard();

-- Clone transaction-এর hardcoded মিশ্র title English করা, নইলে
-- Alex-এর Clone click trigger-এ আটকে যেত। Function body-র
-- বাকি অংশ অপরিবর্তিত — শুধু title literal বদল।
DO $$
DECLARE
  fn text;
  def text;
  new_def text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['clone_mentor_candidate',
                            'clone_strategy_candidate'] LOOP
    SELECT pg_get_functiondef(oid) INTO def
      FROM pg_proc
     WHERE proname = fn AND pronamespace = 'public'::regnamespace
     LIMIT 1;
    IF def IS NULL THEN
      CONTINUE;
    END IF;
    new_def := replace(def,
      ' — intake ও resource map', ' — intake and resource map');
    new_def := replace(new_def,
      ' + Muse side chat খোলা', ' + open Muse side chat');
    IF new_def <> def THEN
      EXECUTE new_def;
    END IF;
  END LOOP;
END;
$$;

COMMIT;
