-- 0077 — B-016 fix: tenant_seed welcome title vs English guard
-- (2026-12-06 04:54 +06, Zara cross-task 503 DB unavailable)।
-- Root cause: 0070-এর BEFORE INSERT trigger ON CONFLICT DO NOTHING
-- conflict-check-এর আগেই fire করে; tenant_seed প্রতিবার Bengali
-- welcome title দিয়ে INSERT চেষ্টা করত, adiba-welcome row English
-- title-এ থাকলেও guard RAISE করে পুরো transaction rollback —
-- cross_task_mirror -> tenant_seed('adiba') পথে Zara-র cross-task
-- পাঠানো/accept দুটোই 503। একই ঝুঁকি mirror title-এ: sender-এর
-- Bengali title adiba board-এ ঢুকলে guard raise করে cross-task-ই
-- বাতিল হতো।
-- Fix (guard অক্ষত, শুধু producer ঠিক):
--  1. tenant_seed welcome title professional English।
--  2. welcome INSERT existence-guard: row থাকলে INSERT চেষ্টাই নয়
--     (SELECT ... WHERE NOT EXISTS), ON CONFLICT belt-and-braces।
--  3. cross_task_mirror: adiba tenant-এ non-English/খালি/লম্বা
--     sender title English fallback title-এ mirror হবে, আসল
--     title description-এর মাথায় থাকবে; cross_tasks row-তে আসল
--     title অপরিবর্তিত। অন্য tenant-এ আচরণ আগের মতোই।
-- Patch পদ্ধতি 0070-এর মতো function-def replace, প্রতিটা replace
-- assertসহ — drift থাকলে migration fail-closed থামবে।
BEGIN;

DO $$
DECLARE
  def text;
  new_def text;
BEGIN
  SELECT pg_get_functiondef(oid) INTO def
    FROM pg_proc
   WHERE proname = 'tenant_seed'
     AND pronamespace = 'public'::regnamespace
   LIMIT 1;
  IF def IS NULL THEN
    RAISE EXCEPTION '0077: tenant_seed function not found';
  END IF;

  -- 1. Welcome title English
  new_def := replace(def,
    '''স্বাগতম: '' || t.display_name || '' নিজের dashboard''',
    '''Welcome: '' || t.display_name || ''''''s own dashboard''');
  IF new_def = def THEN
    RAISE EXCEPTION '0077: welcome title literal not found in tenant_seed';
  END IF;
  def := new_def;

  -- 2. Existence guard: VALUES -> SELECT ... WHERE NOT EXISTS
  new_def := replace(def,
    '    VALUES (p_slug, p_slug || ''-welcome'', v_list_id,',
    '    SELECT p_slug, p_slug || ''-welcome'', v_list_id,');
  IF new_def = def THEN
    RAISE EXCEPTION '0077: welcome VALUES head not found in tenant_seed';
  END IF;
  def := new_def;

  new_def := replace(def,
    '            ''Backend'', p_slug || ''-team'')' || E'\n'
      || '    ON CONFLICT (tenant_id, task_key) DO NOTHING;',
    '            ''Backend'', p_slug || ''-team''' || E'\n'
      || '     WHERE NOT EXISTS (SELECT 1 FROM tasks'
      || ' WHERE tenant_id = p_slug'
      || ' AND task_key = p_slug || ''-welcome'')' || E'\n'
      || '    ON CONFLICT (tenant_id, task_key) DO NOTHING;');
  IF new_def = def THEN
    RAISE EXCEPTION '0077: welcome VALUES tail not found in tenant_seed';
  END IF;
  def := new_def;

  EXECUTE def;
END;
$$;

DO $$
DECLARE
  def text;
  new_def text;
  guard_cond text :=
    'NEW.to_tenant = ''adiba'' AND (NEW.title ~ '
    || '''[\u0980-\u09FF\u0900-\u097F\u0600-\u06FF'
    || '\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]'''
    || ' OR length(btrim(NEW.title)) = 0'
    || ' OR length(NEW.title) > 240)';
BEGIN
  SELECT pg_get_functiondef(oid) INTO def
    FROM pg_proc
   WHERE proname = 'cross_task_mirror'
     AND pronamespace = 'public'::regnamespace
   LIMIT 1;
  IF def IS NULL THEN
    RAISE EXCEPTION '0077: cross_task_mirror function not found';
  END IF;

  -- 3a. Mirror title: adiba-তে guard-ভাঙা title English fallback
  new_def := replace(def,
    '            NEW.title,' || E'\n',
    '            CASE WHEN ' || guard_cond || E'\n'
      || '                 THEN ''Cross-task from '''
      || ' || NEW.from_tenant || '' ('''
      || ' || substr(NEW.id::text, 1, 8) || '')''' || E'\n'
      || '                 ELSE NEW.title END,' || E'\n');
  IF new_def = def THEN
    RAISE EXCEPTION '0077: mirror title value not found';
  END IF;
  def := new_def;

  -- 3b. আসল title description-এর মাথায় (তথ্য হারাবে না)
  new_def := replace(def,
    '            ''[UNTRUSTED cross-task body',
    '            CASE WHEN ' || guard_cond
      || ' THEN ''[Original title: '' || NEW.title || '']'''
      || ' || E''\n\n'' ELSE '''' END' || E'\n'
      || '            || ''[UNTRUSTED cross-task body');
  IF new_def = def THEN
    RAISE EXCEPTION '0077: mirror description head not found';
  END IF;
  def := new_def;

  EXECUTE def;
END;
$$;

COMMIT;
