-- 0067 down: priority/evidence column সরানো, 0016 create +
-- 0051 mirror আকারে ফেরত। Data: priority/evidence মান হারাবে
-- (rollback সিদ্ধান্তে সচেতন)।
BEGIN;

DROP FUNCTION IF EXISTS
    cross_task_create(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT,TEXT);

CREATE OR REPLACE FUNCTION cross_task_create(
    p_to_tenant TEXT, p_to_agent TEXT, p_title TEXT, p_body TEXT,
    p_from_agent TEXT, p_actor TEXT)
RETURNS JSONB AS $$
DECLARE
    v_from TEXT := app_current_tenant();
    v_id UUID;
    v_title TEXT := btrim(coalesce(p_title, ''));
    v_body TEXT := coalesce(p_body, '');
BEGIN
    IF v_from IS NULL OR NOT app_tenant_member(v_from) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true) = 'on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    PERFORM set_config('app.access_door', 'on', true);
    IF p_to_tenant IS NULL
       OR p_to_tenant !~ '^[a-z][a-z0-9-]{1,40}$' THEN
        RAISE EXCEPTION 'invalid_to_tenant';
    END IF;
    IF p_to_tenant = v_from THEN
        RAISE EXCEPTION 'same_tenant';
    END IF;
    IF char_length(v_title) NOT BETWEEN 1 AND 200
       OR char_length(v_body) > 4000 THEN
        RAISE EXCEPTION 'invalid_title_body';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = v_from AND status = 'active') THEN
        RAISE EXCEPTION 'tenant_suspended: %', v_from;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants WHERE slug = p_to_tenant) THEN
        RAISE EXCEPTION 'tenant_not_found: %', p_to_tenant;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM tenants
                    WHERE slug = p_to_tenant AND status = 'active') THEN
        RAISE EXCEPTION 'tenant_suspended: %', p_to_tenant;
    END IF;
    IF p_to_agent IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM agents
             WHERE tenant_id = p_to_tenant AND agent_key = p_to_agent
               AND status = 'active') THEN
        RAISE EXCEPTION 'agent_not_found: %', p_to_agent;
    END IF;
    IF EXISTS (SELECT 1 FROM cross_task_pair_blocks
                WHERE tenant_a = least(v_from, p_to_tenant)
                  AND tenant_b = greatest(v_from, p_to_tenant)) THEN
        RAISE EXCEPTION 'pair_blocked';
    END IF;
    INSERT INTO cross_tasks(from_tenant, from_agent, to_tenant, to_agent,
                            title, body)
    VALUES (v_from, p_from_agent, p_to_tenant, p_to_agent,
            v_title, v_body)
    RETURNING id INTO v_id;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (v_from,
            coalesce(nullif(btrim(p_actor), ''), p_from_agent),
            'CROSS_TASK_CREATED', 'cross_tasks', v_id::text, NULL,
            jsonb_build_object('from_tenant', v_from,
                               'from_agent', p_from_agent,
                               'to_tenant', p_to_tenant,
                               'to_agent', p_to_agent,
                               'title', v_title, 'status', 'pending'),
            now(), 'cross-task-bus');
    RETURN jsonb_build_object('id', v_id, 'from_tenant', v_from,
                              'from_agent', p_from_agent,
                              'to_tenant', p_to_tenant,
                              'to_agent', p_to_agent,
                              'title', v_title, 'status', 'pending');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION
    cross_task_create(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            cross_task_create(TEXT,TEXT,TEXT,TEXT,TEXT,TEXT)
            TO adiba_api;
    END IF;
END $$;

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


ALTER TABLE cross_tasks
    DROP COLUMN IF EXISTS priority,
    DROP COLUMN IF EXISTS evidence_ref;

DELETE FROM schema_migrations WHERE version = '0067';
COMMIT;
