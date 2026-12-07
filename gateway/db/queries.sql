-- Perf Phase 3 gateway /api/v2 read slice (sqlc source of truth).
-- Generated Go lives in internal/db; regenerate with `sqlc generate`
-- (sqlc.yaml). Queries mirror api/app.py fetch_tasks_v2 exactly:
-- keyset (updated_at,id) DESC, tenant explicit + RLS context set by
-- caller inside the same transaction.

-- name: ListTasksByTenant :many
SELECT t.id::text AS id, t.tenant_id, t.task_key, t.title, t.status,
       t.assignee_team, t.assignee_agent, t.team_id, t.device, t.gate,
       t.priority, t.progress_pct, l.list_key, s.space_key,
       t.created_at, t.updated_at, t.completed_at, t.blocked_at
FROM tasks t
LEFT JOIN lists l ON l.id = t.list_id AND l.tenant_id = t.tenant_id
LEFT JOIN spaces s ON s.id = l.space_id AND s.tenant_id = t.tenant_id
WHERE t.tenant_id = sqlc.arg(tenant_id)
  AND (sqlc.narg(cursor_updated_at)::timestamptz IS NULL
       OR (t.updated_at, t.id) < (sqlc.narg(cursor_updated_at)::timestamptz,
                                  sqlc.narg(cursor_id)::uuid))
ORDER BY t.updated_at DESC, t.id DESC
LIMIT sqlc.arg(row_limit);

-- name: ListTasksAllTenants :many
SELECT t.id::text AS id, t.tenant_id, t.task_key, t.title, t.status,
       t.assignee_team, t.assignee_agent, t.team_id, t.device, t.gate,
       t.priority, t.progress_pct, l.list_key, s.space_key,
       t.created_at, t.updated_at, t.completed_at, t.blocked_at
FROM tasks t
LEFT JOIN lists l ON l.id = t.list_id AND l.tenant_id = t.tenant_id
LEFT JOIN spaces s ON s.id = l.space_id AND s.tenant_id = t.tenant_id
WHERE (sqlc.narg(cursor_updated_at)::timestamptz IS NULL
       OR (t.updated_at, t.id) < (sqlc.narg(cursor_updated_at)::timestamptz,
                                  sqlc.narg(cursor_id)::uuid))
ORDER BY t.updated_at DESC, t.id DESC
LIMIT sqlc.arg(row_limit);

-- name: MaxChangeSeqByTenant :one
SELECT COALESCE(MAX(seq), 0)::bigint AS seq FROM change_log
WHERE tenant_id = sqlc.arg(tenant_id);

-- name: MaxChangeSeqAll :one
SELECT COALESCE(MAX(seq), 0)::bigint AS seq FROM change_log;

-- name: TenantExists :one
SELECT EXISTS (SELECT 1 FROM tenants
               WHERE slug = sqlc.arg(slug) AND status <> 'deleted') AS ok;
