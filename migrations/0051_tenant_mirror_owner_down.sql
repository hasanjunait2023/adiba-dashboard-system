-- 0051 down (ops মাত্র): assignee_team sync trigger তোলা +
-- cross_task_mirror 0032 আকারে ফেরত। Backfill করা
-- assignee_team ফেরত নয় (team_id-র সত্য নাম; মুছলে আবার
-- "Unassigned" মিথ্যা ফিরবে)।
BEGIN;

DROP TRIGGER IF EXISTS trg_tasks_assignee_team_sync ON tasks;
DROP FUNCTION IF EXISTS tasks_assignee_team_sync();

-- 4. Cross-task own-task mirror (receiver-এর নিজের board)
-- ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cross_task_mirror() RETURNS trigger AS $$
DECLARE
    v_list_id UUID;
    v_status TEXT;
    v_progress INTEGER;
BEGIN
    -- Receiver deleted/suspended হলে mirror নয় (ইতিহাস cross-এই থাকে)
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = NEW.to_tenant
                      AND status = 'active') THEN
        RETURN NULL;
    END IF;
    PERFORM tenant_seed(NEW.to_tenant);
    SELECT id INTO v_list_id FROM lists
     WHERE tenant_id = NEW.to_tenant
       AND list_key = NEW.to_tenant || '-main';
    IF v_list_id IS NULL THEN
        RETURN NULL;
    END IF;
    v_status := CASE NEW.status
        WHEN 'pending' THEN 'পাওয়া'
        WHEN 'accepted' THEN 'চলছে'
        WHEN 'done' THEN 'সম্পন্ন'
        WHEN 'rejected' THEN 'parked'
        ELSE 'পাওয়া' END;
    v_progress := CASE NEW.status
        WHEN 'done' THEN 100
        WHEN 'accepted' THEN 10
        ELSE 0 END;
    INSERT INTO tasks(tenant_id, task_key, list_id, title,
                      description, status, assignee_agent, device,
                      gate, priority, progress_pct, evidence_link,
                      source_ref, completed_at, created_by, team_id,
                      created_at, updated_at)
    VALUES (NEW.to_tenant,
            'cross-' || substr(NEW.id::text, 1, 8),
            v_list_id,
            NEW.title,
            coalesce(nullif(btrim(NEW.body), ''),
                     '(cross-task body খালি)')
                || E'\n\n[cross-task mirror: ' || NEW.from_tenant
                || ' → ' || NEW.to_tenant || ', status '
                || NEW.status || ', id ' || NEW.id::text || ']',
            v_status,
            coalesce(NEW.to_agent, NEW.to_tenant),
            'unknown', 'none', 'normal', v_progress,
            CASE WHEN NEW.status = 'done'
                 THEN 'cross_task:' || NEW.id::text END,
            'cross_task:' || NEW.id::text,
            CASE WHEN NEW.status = 'done'
                 THEN coalesce(NEW.decided_at, now()) END,
            'cross-task-mirror',
            NEW.to_tenant || '-team',
            NEW.created_at, NEW.updated_at)
    ON CONFLICT (tenant_id, task_key) DO UPDATE
       SET title = EXCLUDED.title,
           description = EXCLUDED.description,
           status = EXCLUDED.status,
           progress_pct = EXCLUDED.progress_pct,
           evidence_link = coalesce(EXCLUDED.evidence_link,
                                    tasks.evidence_link),
           completed_at = CASE WHEN EXCLUDED.status = 'সম্পন্ন'
                               THEN coalesce(tasks.completed_at,
                                             EXCLUDED.completed_at)
                               ELSE NULL END,
           updated_at = EXCLUDED.updated_at
     -- হাতে সম্পন্ন করা mirror আবার pending-এ নামবে না: cross status
     ---ই সত্য, কিন্তু done mirror শুধু cross done/rejected-এ বদলায়।
     WHERE tasks.status <> 'সম্পন্ন'
        OR EXCLUDED.status IN ('সম্পন্ন', 'parked');
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_cross_task_mirror ON cross_tasks;
CREATE TRIGGER trg_cross_task_mirror
    AFTER INSERT OR UPDATE OF status, title, body ON cross_tasks
    FOR EACH ROW EXECUTE FUNCTION cross_task_mirror();

DELETE FROM schema_migrations WHERE version = '0051';

COMMIT;
