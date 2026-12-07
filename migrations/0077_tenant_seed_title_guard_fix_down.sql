-- 0077 down — tenant_seed/cross_task_mirror আগের (B-016) আচরণে
-- ফেরত। সতর্কতা: down চালালে adiba cross-task আবার 503-এ
-- আটকাবে যতক্ষণ 0070 guard আছে; শুধু rollback পরীক্ষায়।
BEGIN;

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
    RAISE EXCEPTION '0077 down: cross_task_mirror not found';
  END IF;

  new_def := replace(def,
    '            CASE WHEN ' || guard_cond
      || ' THEN ''[Original title: '' || NEW.title || '']'''
      || ' || E''\n\n'' ELSE '''' END' || E'\n'
      || '            || ''[UNTRUSTED cross-task body',
    '            ''[UNTRUSTED cross-task body');
  IF new_def = def THEN
    RAISE EXCEPTION '0077 down: mirror description patch not found';
  END IF;
  def := new_def;

  new_def := replace(def,
    '            CASE WHEN ' || guard_cond || E'\n'
      || '                 THEN ''Cross-task from '''
      || ' || NEW.from_tenant || '' ('''
      || ' || substr(NEW.id::text, 1, 8) || '')''' || E'\n'
      || '                 ELSE NEW.title END,' || E'\n',
    '            NEW.title,' || E'\n');
  IF new_def = def THEN
    RAISE EXCEPTION '0077 down: mirror title patch not found';
  END IF;
  def := new_def;

  EXECUTE def;
END;
$$;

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
    RAISE EXCEPTION '0077 down: tenant_seed not found';
  END IF;

  new_def := replace(def,
    '            ''Backend'', p_slug || ''-team''' || E'\n'
      || '     WHERE NOT EXISTS (SELECT 1 FROM tasks'
      || ' WHERE tenant_id = p_slug'
      || ' AND task_key = p_slug || ''-welcome'')' || E'\n'
      || '    ON CONFLICT (tenant_id, task_key) DO NOTHING;',
    '            ''Backend'', p_slug || ''-team'')' || E'\n'
      || '    ON CONFLICT (tenant_id, task_key) DO NOTHING;');
  IF new_def = def THEN
    RAISE EXCEPTION '0077 down: welcome existence guard not found';
  END IF;
  def := new_def;

  new_def := replace(def,
    '    SELECT p_slug, p_slug || ''-welcome'', v_list_id,',
    '    VALUES (p_slug, p_slug || ''-welcome'', v_list_id,');
  IF new_def = def THEN
    RAISE EXCEPTION '0077 down: welcome SELECT head not found';
  END IF;
  def := new_def;

  new_def := replace(def,
    '''Welcome: '' || t.display_name || ''''''s own dashboard''',
    '''স্বাগতম: '' || t.display_name || '' নিজের dashboard''');
  IF new_def = def THEN
    RAISE EXCEPTION '0077 down: English welcome title not found';
  END IF;
  def := new_def;

  EXECUTE def;
END;
$$;

COMMIT;
