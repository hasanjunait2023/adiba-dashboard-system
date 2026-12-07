-- 0008_canonical_registry_mentor_gates.sql — P0-1 + P0-2 (2026-12-05)
-- Planning: backend/CANONICAL-REGISTRY-MENTOR-GATES-PLAN-2026-12-05.md
-- Recommendation: teams/planning/live-task-board/
--   DASHBOARD-NEXT-DEVELOPMENT-RECOMMENDATION-2026-12-05.md §P0-1/§P0-2
-- Additive + idempotent: নতুন table/column, বিদ্যমান data মুছে না।
-- assignee_team free-text থাকে; backfill-এ canonical নাম বসে (মূল নাম
-- team_aliases + migration report-এ সংরক্ষিত)। Trade control নয়।
BEGIN;

CREATE TABLE IF NOT EXISTS teams (
    team_key        TEXT PRIMARY KEY,
    name            TEXT NOT NULL UNIQUE,
    kind            TEXT NOT NULL DEFAULT 'standing'
                    CHECK (kind IN ('standing','advisory','owner','mentor','project')),
    parent_team_key TEXT REFERENCES teams(team_key) ON DELETE SET NULL,
    is_standing     BOOLEAN NOT NULL DEFAULT true,
    sort_order      INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS team_aliases (
    alias_normalized TEXT PRIMARY KEY,
    alias_raw        TEXT NOT NULL,
    team_key         TEXT NOT NULL REFERENCES teams(team_key) ON DELETE CASCADE,
    source           TEXT NOT NULL DEFAULT 'migration-0008',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agents (
    agent_key  TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    team_key   TEXT REFERENCES teams(team_key) ON DELETE SET NULL,
    kind       TEXT NOT NULL DEFAULT 'agent',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tasks    ADD COLUMN IF NOT EXISTS team_id  TEXT REFERENCES teams(team_key) ON DELETE SET NULL;
ALTER TABLE tasks    ADD COLUMN IF NOT EXISTS agent_id TEXT REFERENCES agents(agent_key) ON DELETE SET NULL;
ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS team_id  TEXT REFERENCES teams(team_key) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_team_id ON tasks(team_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_team_id ON subtasks(team_id);

-- নাম normalize: lower + trim + একাধিক whitespace -> এক space
CREATE OR REPLACE FUNCTION normalize_team_name(p text) RETURNS text AS $$
    SELECT NULLIF(regexp_replace(lower(trim(coalesce(p,''))), '\s+', ' ', 'g'), '');
$$ LANGUAGE sql IMMUTABLE;

CREATE OR REPLACE FUNCTION resolve_team(p text) RETURNS text AS $$
    SELECT COALESCE(
        (SELECT team_key FROM team_aliases
          WHERE alias_normalized = normalize_team_name(p)),
        (SELECT team_key FROM teams
          WHERE normalize_team_name(name) = normalize_team_name(p)
             OR team_key = normalize_team_name(p)));
$$ LANGUAGE sql STABLE;

-- Canonical team registry (teams/ ফোল্ডার + board-এর বাস্তব নাম থেকে)।
-- R&D / Quality Upgrade = project label, standing নয় (recommendation §P0-1)।
INSERT INTO teams(team_key, name, kind, is_standing, sort_order) VALUES
 ('ceo-office','CEO Office','standing',true,10),
 ('planning','Planning','standing',true,20),
 ('deep-analysis','Deep Analysis','standing',true,30),
 ('research','Research Team','standing',true,40),
 ('strategy-builder','Strategy Builder','standing',true,50),
 ('mentor-01-team','Mentor 01 team','mentor',true,60),
 ('mentor-02-team','Mentor 02 team','mentor',true,70),
 ('mentor-03-team','Mentor 03 team','mentor',true,80),
 ('backend','Backend Team','standing',true,90),
 ('software-development','Software Development','standing',true,100),
 ('frontend','Frontend Team','standing',true,110),
 ('data-engineering','Data Engineering','standing',true,120),
 ('devops-infrastructure','DevOps & Infrastructure','standing',true,130),
 ('security','Security Team','standing',true,140),
 ('qa-scientific-validation','QA & Scientific Validation','standing',true,150),
 ('risk-compliance','Risk & Compliance','standing',true,160),
 ('monitoring','Monitoring','standing',true,170),
 ('hr-coordination','HR Coordination','standing',true,180),
 ('knowledge-documentation','Knowledge & Documentation','standing',true,190),
 ('trading-operations','Trading Operations','standing',true,200),
 ('portfolio-management','Portfolio Management','standing',true,210),
 ('finance','Finance','standing',true,220),
 ('owner-advisory','Owner Advisory','standing',true,230),
 ('conversation-support','Conversation Support / Thinker','standing',true,240),
 ('blocker-solver','Blocker-Solver','standing',true,250),
 ('red-team','Red Team','standing',true,260),
 ('communicators','Communicators','standing',true,270),
 ('android-application','Android Application','standing',true,280),
 ('mama-advisory','Mama (advisory)','advisory',false,900),
 ('alex-owner','Alex (Tier C)','owner',false,910),
 ('rnd','R&D','project',false,920),
 ('quality-upgrade','Quality Upgrade','project',false,930)
ON CONFLICT (team_key) DO UPDATE
  SET name=EXCLUDED.name, kind=EXCLUDED.kind,
      is_standing=EXCLUDED.is_standing, sort_order=EXCLUDED.sort_order;

-- Alias: live board-এ দেখা প্রতিটা free-text নাম (2026-12-05) + সাধারণ রূপ।
-- Composite নাম primary (প্রথম) team-এ; মূল নাম alias_raw-তে থাকে।
INSERT INTO team_aliases(alias_normalized, alias_raw, team_key)
SELECT DISTINCT ON (normalize_team_name(v.alias))
  normalize_team_name(v.alias), v.alias, v.team_key FROM (VALUES
 ('Frontend Team','frontend'),('Frontend','frontend'),
 ('Frontend/Design Team','frontend'),('Frontend/Design','frontend'),
 ('Design Development Team (Frontend)','frontend'),('Design','frontend'),
 ('Frontend+Security','frontend'),('Frontend Team + Monitoring','frontend'),
 ('Backend team','backend'),('Backend Team','backend'),('Backend','backend'),
 ('Backend worker','backend'),
 ('Software Development','software-development'),
 ('Development Team (Software Development + Planning + Deep Analysis + Monitoring)','software-development'),
 ('Development Team','software-development'),
 ('Planning','planning'),('Planning worker A','planning'),
 ('Planning + Deep Analysis','planning'),
 ('Planning + Software Development','planning'),
 ('Planning/Backend worker A','planning'),
 ('Deep Analysis','deep-analysis'),
 ('Strategy Builder','strategy-builder'),('Strategy Building','strategy-builder'),
 ('Mentor 01 team','mentor-01-team'),('Mentor 01','mentor-01-team'),
 ('Mentor 02 team','mentor-02-team'),('Mentor 02','mentor-02-team'),
 ('Mentor 03 team','mentor-03-team'),('Mentor 03','mentor-03-team'),
 ('HR Coordination','hr-coordination'),('HR & Coordination','hr-coordination'),
 ('HR','hr-coordination'),('HR Coordination + Monitoring','hr-coordination'),
 ('HR replica teams','hr-coordination'),
 ('DevOps','devops-infrastructure'),('DevOps/Adiba','devops-infrastructure'),
 ('DevOps & Infrastructure','devops-infrastructure'),
 ('Security Team','security'),('Security','security'),
 ('Security/DevOps','security'),
 ('Knowledge & Documentation','knowledge-documentation'),
 ('Knowledge & Documentation + HR','knowledge-documentation'),
 ('Knowledge','knowledge-documentation'),
 ('Alex (Tier C)','alex-owner'),('Alex','alex-owner'),('Owner','alex-owner'),
 ('Mama (advisory)','mama-advisory'),('Mama','mama-advisory'),
 ('Owner Advisory / Founder Office','owner-advisory'),
 ('Owner Advisory','owner-advisory'),('Founder Office','owner-advisory'),
 ('Conversation Support / Thinker','conversation-support'),
 ('Conversation Support','conversation-support'),('Thinker','conversation-support'),
 ('Blocker-Solver/Adiba','blocker-solver'),('Blocker-Solver','blocker-solver'),
 ('Data Engineering','data-engineering'),
 ('Research Team','research'),('Research','research'),
 ('Trading Operations + Risk','trading-operations'),
 ('Trading Operations','trading-operations'),
 ('Integration + QA/Risk','qa-scientific-validation'),
 ('QA/Software Development','qa-scientific-validation'),
 ('QA','qa-scientific-validation'),
 ('QA & Scientific Validation','qa-scientific-validation'),
 ('Risk & Compliance','risk-compliance'),('Risk','risk-compliance'),
 ('Monitoring','monitoring'),
 ('Portfolio Management','portfolio-management'),
 ('Finance','finance'),('CEO Office','ceo-office'),
 ('Red Team','red-team'),('Communicators','communicators'),
 ('Android Application','android-application'),
 ('R&D','rnd'),('Quality Upgrade','quality-upgrade')
) AS v(alias, team_key)
ORDER BY normalize_team_name(v.alias), v.alias
ON CONFLICT (alias_normalized) DO UPDATE
  SET alias_raw=EXCLUDED.alias_raw, team_key=EXCLUDED.team_key;

INSERT INTO agents(agent_key, name, team_key, kind) VALUES
 ('adiba','Adiba','ceo-office','ceo'),
 ('mama','Mama','mama-advisory','advisor'),
 ('alex','Alex','alex-owner','owner'),
 ('mentor-01-coordinator','Mentor 01 coordinator','mentor-01-team','coordinator'),
 ('mentor-02-coordinator','Mentor 02 coordinator','mentor-02-team','coordinator'),
 ('mentor-03-coordinator','Mentor 03 coordinator','mentor-03-team','coordinator'),
 ('backend-team','Backend Team','backend','team')
ON CONFLICT (agent_key) DO UPDATE
  SET name=EXCLUDED.name, team_key=EXCLUDED.team_key, kind=EXCLUDED.kind;

-- Backfill: team_id + canonical assignee_team (অজানা নাম অপরিবর্তিত থাকে,
-- verification query-তে ধরা পড়ে — চুপচাপ বানানো mapping নয়)
UPDATE tasks t SET team_id = resolve_team(t.assignee_team)
 WHERE t.assignee_team IS NOT NULL AND resolve_team(t.assignee_team) IS NOT NULL;
UPDATE tasks t SET assignee_team = tm.name
  FROM teams tm WHERE tm.team_key = t.team_id;
UPDATE subtasks s SET team_id = resolve_team(s.assignee_team)
 WHERE s.assignee_team IS NOT NULL AND resolve_team(s.assignee_team) IS NOT NULL;
UPDATE subtasks s SET assignee_team = tm.name
  FROM teams tm WHERE tm.team_key = s.team_id;
UPDATE tasks t SET agent_id = a.agent_key FROM agents a
 WHERE t.assignee_agent IS NOT NULL
   AND normalize_team_name(a.name) = normalize_team_name(t.assignee_agent);

-- P0-2: Live Mentor Gate Tracker (DB-backed; static MENTOR_DEEP-এর বদলি উৎস)
CREATE TABLE IF NOT EXISTS mentor_gate_status (
    mentor_id          TEXT NOT NULL REFERENCES mentors(mentor_id) ON DELETE CASCADE,
    project_key        TEXT REFERENCES spaces(space_key) ON DELETE SET NULL,
    stage              TEXT NOT NULL,
    gate               TEXT NOT NULL,
    verdict            TEXT NOT NULL DEFAULT 'UNKNOWN',
    conditions         TEXT,
    condition_progress TEXT,
    fidelity_metric    TEXT,
    fidelity_value     DOUBLE PRECISION,
    fidelity_n         INTEGER,
    candidate_state    TEXT,
    spec_state         TEXT,
    ready_for_test     INTEGER NOT NULL DEFAULT 0 CHECK (ready_for_test >= 0),
    next_action        TEXT,
    owner_team_key     TEXT REFERENCES teams(team_key) ON DELETE SET NULL,
    due_at             TIMESTAMPTZ,
    evidence_ref       TEXT,
    source_hash        TEXT,
    updated_by         TEXT,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (mentor_id, gate)
);

CREATE TABLE IF NOT EXISTS project_milestones (
    milestone_key  TEXT PRIMARY KEY,
    project_key    TEXT REFERENCES spaces(space_key) ON DELETE SET NULL,
    title          TEXT NOT NULL,
    stage          TEXT,
    verdict        TEXT NOT NULL DEFAULT 'UNKNOWN',
    next_action    TEXT,
    owner_team_key TEXT REFERENCES teams(team_key) ON DELETE SET NULL,
    due_at         TIMESTAMPTZ,
    evidence_ref   TEXT,
    updated_by     TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Fresh DB reproducibility: gate seed-এর FK লক্ষ্য আগে নিশ্চিত করা
-- (বিদ্যমান row অপরিবর্তিত; data_0001 runner-এর বাইরে বলে এখানে guard)
INSERT INTO mentors(mentor_id, name, status) VALUES
 ('MENTOR-001','Inner Circle Trader','ACTIVE'),
 ('MENTOR-002','Rayner Teo','ACTIVE'),
 ('MENTOR-003','The Trading Channel','ACTIVE')
ON CONFLICT (mentor_id) DO NOTHING;
INSERT INTO spaces(space_key, name, sort_order) VALUES
 ('mentor-01','Mentor 01',10),('mentor-02','Mentor 02',20),
 ('mentor-03','Mentor 03',30),('strategy','Strategy',40)
ON CONFLICT (space_key) DO NOTHING;

-- Seed: evidence-সমর্থিত বর্তমান gate অবস্থা (2026-12-05); UNKNOWN সৎভাবে।
INSERT INTO mentor_gate_status(mentor_id, project_key, stage, gate, verdict,
    conditions, condition_progress, fidelity_metric, fidelity_value, fidelity_n,
    candidate_state, spec_state, ready_for_test, next_action, owner_team_key,
    evidence_ref, source_hash, updated_by) VALUES
 ('MENTOR-001','mentor-01','extraction-pilot','double-extraction-pilot',
  'PASS_WITH_CONDITIONS',
  'Candidate register gated; stop/invalidation এখনো blocked; weak quote candidate ধাপে VTT দিয়ে পুনর্যাচাই; Dhaka/DST রূপান্তর বাকি',
  'Pilot PASS (সহায়কসহ agreement); candidate ধাপ শুরু হয়নি',
  'cohen_kappa', 0.871, 24,
  'gated (gate ছাড়া candidate register নয়)', 'not_started', 0,
  'Candidate register gate সিদ্ধান্ত + stop/invalidation targeted evidence',
  'mentor-01-team',
  'mentors/mentor-01/research/PILOT-REPORT-2026-12-05.md',
  'bf5e6788e00d5c7337611340c650d294aa3db5e294e9a925bb6403d42f7048cb',
  'Backend Team (seed 0008)'),
 ('MENTOR-002','mentor-02','spec-freeze','spec-freeze',
  'APPROVED_WITH_CONDITIONS',
  'OC-1/OC-2 open condition বন্ধ না হলে pre-registration নয়; মান OUR_PARAMETER, composition mentor claim নয়; audio/frame যাচাই বাকি',
  'Canonical Spec V1 লেখা হয়েছে; holdout untouched, labeling শুরু হয়নি',
  NULL, NULL, NULL,
  'candidate register আছে (34 record)', 'canonical_v1_frozen_with_conditions', 0,
  'OC-1/OC-2 Mama সিদ্ধান্ত + fidelity holdout labeling প্রস্তুতি',
  'mentor-02-team',
  'mentors/mentor-02/strategy/CANONICAL-SPEC-V1-2026-12-05.md',
  '557f06013cebea2ece02718fe372fc14a857351cee0743b1ff5bb5ce0f8fd92d',
  'Backend Team (seed 0008)'),
 ('MENTOR-003','mentor-03','transcript-batch-a','batch-a-transcript',
  'ACCEPTED_WITH_CONDITIONS',
  'Caption transcript + numeric audit + completeness মাত্র; rule extraction নয়; caption accuracy NOT_VERIFIED',
  'Batch A 10/10 সম্পন্ন ও গৃহীত',
  NULL, NULL, NULL,
  'not_started', 'not_started', 0,
  'Targeted Batch B + double-extraction pilot',
  'mentor-03-team',
  'mentors/mentor-03/transcripts/BATCH-A-MANIFEST.md',
  '83c7abfda743fdafac0730f65f5362139093fdccb3094e41294fbc4d5a2127ff',
  'Backend Team (seed 0008)')
ON CONFLICT (mentor_id, gate) DO UPDATE SET
  project_key=EXCLUDED.project_key, stage=EXCLUDED.stage,
  verdict=EXCLUDED.verdict, conditions=EXCLUDED.conditions,
  condition_progress=EXCLUDED.condition_progress,
  fidelity_metric=EXCLUDED.fidelity_metric,
  fidelity_value=EXCLUDED.fidelity_value, fidelity_n=EXCLUDED.fidelity_n,
  candidate_state=EXCLUDED.candidate_state, spec_state=EXCLUDED.spec_state,
  ready_for_test=EXCLUDED.ready_for_test, next_action=EXCLUDED.next_action,
  owner_team_key=EXCLUDED.owner_team_key, evidence_ref=EXCLUDED.evidence_ref,
  source_hash=EXCLUDED.source_hash, updated_by=EXCLUDED.updated_by,
  updated_at=now();

INSERT INTO project_milestones(milestone_key, project_key, title, stage,
    verdict, next_action, owner_team_key, evidence_ref, updated_by) VALUES
 ('demo-gate','strategy','Demo Gate','locked','LOCKED',
  'Validated strategy + Alex Tier C অনুমোদন ছাড়া Demo/forward test নয়',
  'alex-owner','company/DECISIONS.md','Backend Team (seed 0008)')
ON CONFLICT (milestone_key) DO UPDATE SET
  verdict=EXCLUDED.verdict, next_action=EXCLUDED.next_action,
  updated_at=now();

GRANT SELECT ON teams, team_aliases, agents, mentor_gate_status,
    project_milestones TO adiba_api;

-- SSE refresh: board_notify() থাকলে (0005/0006) নতুন table-এও trigger
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname='board_notify') THEN
    DROP TRIGGER IF EXISTS trg_board_notify ON mentor_gate_status;
    CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
      ON mentor_gate_status FOR EACH ROW EXECUTE FUNCTION board_notify();
    DROP TRIGGER IF EXISTS trg_board_notify ON project_milestones;
    CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
      ON project_milestones FOR EACH ROW EXECUTE FUNCTION board_notify();
    DROP TRIGGER IF EXISTS trg_board_notify ON teams;
    CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
      ON teams FOR EACH ROW EXECUTE FUNCTION board_notify();
  END IF;
END $$;

COMMIT;
