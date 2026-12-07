-- Minimal schema snapshot for sqlc type checking only (not applied).
-- Source: migrations 0003/0008/0012/0110/0111 + later tenant columns.
CREATE TABLE tenants (
  slug TEXT PRIMARY KEY, display_name TEXT, kind TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE spaces (
  id UUID PRIMARY KEY, tenant_id TEXT NOT NULL, space_key TEXT NOT NULL
);
CREATE TABLE lists (
  id UUID PRIMARY KEY, tenant_id TEXT NOT NULL, space_id UUID,
  list_key TEXT NOT NULL
);
CREATE TABLE tasks (
  id UUID PRIMARY KEY, tenant_id TEXT NOT NULL, task_key TEXT NOT NULL,
  list_id UUID, title TEXT NOT NULL, status TEXT NOT NULL,
  assignee_team TEXT, assignee_agent TEXT, team_id TEXT,
  device TEXT, gate TEXT NOT NULL DEFAULT 'none',
  priority TEXT NOT NULL DEFAULT 'normal',
  progress_pct INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ, blocked_at TIMESTAMPTZ
);
CREATE TABLE change_log (
  seq BIGSERIAL PRIMARY KEY, tenant_id TEXT NOT NULL, entity TEXT NOT NULL,
  op TEXT NOT NULL, entity_key TEXT NOT NULL, row_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
