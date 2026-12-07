-- 0051_tenant_mirror_owner.sql — tenant-mirror owner সত্য করা
-- (Alex অনুমোদন 2026-12-06 00:02 +06; board
-- cross-a312db1e-owner-tenant-mirror-fix-20261206)।
--
-- সমস্যা: 0032 cross_task_mirror() assignee_agent + team_id
-- বসায়, assignee_team বসায় না — mirror ৪০/৪০ NULL, তাই
-- guard/dashboard/CLI-তে owner "Unassigned" (cross-a312db1e
-- zara tenant, L2 60m alarm-এ owner-ই অস্পষ্ট ছিল, অথচ
-- team_id=zara-team, assignee_agent=zara আগেই ছিল)।
--
-- Fix (surgical, status/progress/ack ছোঁয়া নয়):
--  * Backfill: team_id থাকলে খালি/'Unassigned team'
--    assignee_team = teams.name (বিদ্যমান team_id থেকেই —
--    বানানো owner নয়)। updated_at/notify trigger বন্ধ রেখে,
--    যাতে backfill নিজে "touch"/ভুয়া SSE না সাজায় (0050 pattern)।
--  * Trigger trg_tasks_assignee_team_sync: যেকোনো creator
--    team_id বসালে খালি assignee_team পূরণ — explicit নাম
--    overwrite নয়, team না মিললে হাত নয়।
--  * cross_task_mirror(): INSERT-এ assignee_team (teams.name),
--    conflict-এ owner field শুধু খালি থাকলে পূরণ (হাতে
--    reassign করা owner cross update-এ ফিরবে না)।
-- RLS/policy/grant বদল নয়। Idempotent।
-- Down: 0051_tenant_mirror_owner_down.sql (backfill ফেরত নয় —
-- সেটা data সত্য; trigger + mirror function আগের আকারে ফেরে)।
BEGIN;

-- 1. Backfill (সৎ: শুধু team_id-র নিজের নাম)
ALTER TABLE tasks DISABLE TRIGGER tasks_set_updated_at;
ALTER TABLE tasks DISABLE TRIGGER trg_board_notify;

UPDATE tasks t
SET assignee_team = tm.name
FROM teams tm
WHERE tm.tenant_id = t.tenant_id
  AND tm.team_key = t.team_id
  AND t.team_id IS NOT NULL
  AND (t.assignee_team IS NULL
       OR btrim(t.assignee_team) = ''
       OR t.assignee_team = 'Unassigned team');

ALTER TABLE tasks ENABLE TRIGGER trg_board_notify;
ALTER TABLE tasks ENABLE TRIGGER tasks_set_updated_at;

-- 2. সাধারণ invariant trigger: team_id আছে, নাম খালি -> পূরণ
CREATE OR REPLACE FUNCTION tasks_assignee_team_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_name TEXT;
BEGIN
    IF NEW.team_id IS NOT NULL
       AND (NEW.assignee_team IS NULL
            OR btrim(NEW.assignee_team) = ''
            OR NEW.assignee_team = 'Unassigned team') THEN
        SELECT name INTO v_name FROM teams
         WHERE tenant_id = NEW.tenant_id
           AND team_key = NEW.team_id;
        IF v_name IS NOT NULL THEN
            NEW.assignee_team := v_name;
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_tasks_assignee_team_sync ON tasks;
CREATE TRIGGER trg_tasks_assignee_team_sync
    BEFORE INSERT OR UPDATE OF tenant_id, team_id, assignee_team
    ON tasks
    FOR EACH ROW EXECUTE FUNCTION tasks_assignee_team_sync();

-- 3. Mirror function: assignee_teamসহ (0032-এর হুবহু + owner)
CREATE OR REPLACE FUNCTION cross_task_mirror() RETURNS trigger AS $$
DECLARE
    v_list_id UUID;
    v_status TEXT;
    v_progress INTEGER;
    v_team_name TEXT;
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
    SELECT name INTO v_team_name FROM teams
     WHERE tenant_id = NEW.to_tenant
       AND team_key = NEW.to_tenant || '-team';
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
                      description, status, assignee_team,
                      assignee_agent, device,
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
            v_team_name,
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
           -- Owner: খালি থাকলেই পূরণ; হাতে reassign করা
           -- owner/agent cross update-এ revert নয় (0051)।
           assignee_team = CASE
               WHEN tasks.assignee_team IS NULL
                 OR btrim(tasks.assignee_team) = ''
                 OR tasks.assignee_team = 'Unassigned team'
               THEN EXCLUDED.assignee_team
               ELSE tasks.assignee_team END,
           team_id = coalesce(tasks.team_id, EXCLUDED.team_id),
           assignee_agent = coalesce(tasks.assignee_agent,
                                     EXCLUDED.assignee_agent),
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

COMMIT;
