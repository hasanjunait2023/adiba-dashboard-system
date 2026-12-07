-- 0003_live_task_board.sql — Live Task Board ধাপ ১: data model
-- Planning: teams/planning/LIVE-TASK-BOARD-CLICKUP-STYLE-PLANNING-2026-12-05.md
-- Additive only: বিদ্যমান ১৪ table অপরিবর্তিত। Secrets-ধরনের column নেই।
-- Idempotent: CREATE TABLE/INDEX IF NOT EXISTS, trigger drop+create।

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS spaces (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    space_key   TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    description TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT
);

CREATE TABLE IF NOT EXISTS lists (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    list_key    TEXT NOT NULL UNIQUE,
    space_id    UUID NOT NULL REFERENCES spaces(id) ON DELETE RESTRICT,
    name        TEXT NOT NULL,
    description TEXT,
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_key       TEXT NOT NULL UNIQUE,          -- seed/dispatch idempotency key
    list_id        UUID NOT NULL REFERENCES lists(id) ON DELETE RESTRICT,
    title          TEXT NOT NULL,
    description    TEXT,
    status         TEXT NOT NULL DEFAULT 'পাওয়া'
                   CHECK (status IN ('পাওয়া','planning','অনুমোদন-অপেক্ষা',
                                     'চলছে','verification','সম্পন্ন',
                                     'blocked','parked')),
    assignee_team  TEXT,
    assignee_agent TEXT,
    device         TEXT CHECK (device IN ('VM','new_vps','old_vps','pc','multiple','unknown')),
    gate           TEXT NOT NULL DEFAULT 'none'
                   CHECK (gate IN ('none','mama','alex_tier_c','mama_then_alex')),
    priority       TEXT NOT NULL DEFAULT 'normal'
                   CHECK (priority IN ('low','normal','high','urgent')),
    progress_pct   INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
    evidence_link  TEXT,                          -- file path / commit / report pointer
    source_ref     TEXT,                          -- BOARD.md/PENDING/BLOCKER pointer
    due_at         TIMESTAMPTZ,
    started_at     TIMESTAMPTZ,
    completed_at   TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT,
    CHECK (status <> 'সম্পন্ন' OR progress_pct = 100),
    CHECK (status <> 'সম্পন্ন' OR evidence_link IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS subtasks (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subtask_key    TEXT NOT NULL UNIQUE,
    task_id        UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title          TEXT NOT NULL,
    status         TEXT NOT NULL DEFAULT 'পাওয়া'
                   CHECK (status IN ('পাওয়া','planning','অনুমোদন-অপেক্ষা',
                                     'চলছে','verification','সম্পন্ন',
                                     'blocked','parked')),
    assignee_team  TEXT,
    assignee_agent TEXT,
    device         TEXT CHECK (device IN ('VM','new_vps','old_vps','pc','multiple','unknown')),
    progress_pct   INTEGER NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
    evidence_link  TEXT,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT
);

-- কে কাকে দিল — dispatch/handoff chain, append-only ধাঁচে ব্যবহার
CREATE TABLE IF NOT EXISTS chain_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_key   TEXT NOT NULL UNIQUE,
    task_id     UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    from_actor  TEXT NOT NULL,
    to_actor    TEXT NOT NULL,
    event_type  TEXT NOT NULL DEFAULT 'dispatch'
                CHECK (event_type IN ('dispatch','handoff','submit','verify','report','decision','status_change')),
    note        TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by  TEXT
);

-- Mama/Alex-কে পাঠানোর receipt — receipt ছাড়া "পাঠানো" দাবি নয়
CREATE TABLE IF NOT EXISTS receipts (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_key    TEXT NOT NULL UNIQUE,
    task_id        UUID REFERENCES tasks(id) ON DELETE CASCADE,
    recipient      TEXT NOT NULL,
    submission_id  TEXT NOT NULL,
    submitted_at   TIMESTAMPTZ NOT NULL,
    note           TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT,
    UNIQUE (recipient, submission_id)
);

CREATE TABLE IF NOT EXISTS blockers (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    blocker_key    TEXT NOT NULL UNIQUE,          -- যেমন B-001
    task_id        UUID REFERENCES tasks(id) ON DELETE SET NULL,
    title          TEXT NOT NULL,
    reason         TEXT NOT NULL,
    owner          TEXT NOT NULL,
    next_action    TEXT NOT NULL,
    next_action_at TIMESTAMPTZ,
    escalation_step TEXT,
    status         TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVED')),
    opened_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at    TIMESTAMPTZ,
    resolution     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT
);

-- status বদলের সময় record (কোন ধাপে কতক্ষণ)
CREATE TABLE IF NOT EXISTS task_status_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id     UUID NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    from_status TEXT,
    to_status   TEXT NOT NULL,
    actor       TEXT,
    note        TEXT,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION board_record_status_change() RETURNS trigger AS $$
BEGIN
    IF OLD.status IS DISTINCT FROM NEW.status THEN
        INSERT INTO task_status_events(task_id, from_status, to_status, actor)
        VALUES (NEW.id, OLD.status, NEW.status, NEW.created_by);
        IF NEW.status = 'সম্পন্ন' AND NEW.completed_at IS NULL THEN
            NEW.completed_at = now();
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS spaces_set_updated_at ON spaces;
CREATE TRIGGER spaces_set_updated_at BEFORE UPDATE ON spaces
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS lists_set_updated_at ON lists;
CREATE TRIGGER lists_set_updated_at BEFORE UPDATE ON lists
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS tasks_set_updated_at ON tasks;
CREATE TRIGGER tasks_set_updated_at BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS subtasks_set_updated_at ON subtasks;
CREATE TRIGGER subtasks_set_updated_at BEFORE UPDATE ON subtasks
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS blockers_set_updated_at ON blockers;
CREATE TRIGGER blockers_set_updated_at BEFORE UPDATE ON blockers
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
DROP TRIGGER IF EXISTS tasks_record_status ON tasks;
CREATE TRIGGER tasks_record_status BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION board_record_status_change();

CREATE INDEX IF NOT EXISTS idx_lists_space ON lists(space_id);
CREATE INDEX IF NOT EXISTS idx_tasks_list_status ON tasks(list_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_team ON tasks(assignee_team);
CREATE INDEX IF NOT EXISTS idx_tasks_device ON tasks(device);
CREATE INDEX IF NOT EXISTS idx_tasks_gate ON tasks(gate);
CREATE INDEX IF NOT EXISTS idx_subtasks_task ON subtasks(task_id);
CREATE INDEX IF NOT EXISTS idx_chain_events_task_time ON chain_events(task_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_receipts_task ON receipts(task_id);
CREATE INDEX IF NOT EXISTS idx_blockers_status_owner ON blockers(status, owner);
CREATE INDEX IF NOT EXISTS idx_blockers_task ON blockers(task_id);
CREATE INDEX IF NOT EXISTS idx_task_status_events_task ON task_status_events(task_id, occurred_at);

CREATE OR REPLACE VIEW board_task_overview AS
SELECT s.name AS space, l.name AS list, t.task_key, t.title, t.status,
       t.assignee_team, t.assignee_agent, t.device, t.gate, t.priority,
       t.progress_pct, t.evidence_link, t.source_ref,
       t.created_at, t.updated_at,
       (SELECT count(*) FROM blockers b WHERE b.task_id = t.id AND b.status='OPEN') AS open_blockers,
       (SELECT count(*) FROM receipts r WHERE r.task_id = t.id) AS receipts
FROM tasks t
JOIN lists l ON l.id = t.list_id
JOIN spaces s ON s.id = l.space_id;

COMMIT;
