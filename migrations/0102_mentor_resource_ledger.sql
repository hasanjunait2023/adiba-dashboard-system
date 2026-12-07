-- 0102 Mentor resource ledger (Alex 2026-12-07: transcript কাজ শেষ
-- হলে mentor stage card-এ live update, কার কী শেষ হচ্ছে দেখা যাবে;
-- board mentor-card-ledger-backend-20261207, checker
-- mentor-card-ledger-checker-20261207, maker!=checker; Jamal
-- handover)। Planning:
-- teams/frontend/TRANSCRIPT-LEDGER-PAYLOAD-REFRESH-PLANNING-2026-12-07.md
-- §৩-৪,৬-৮। Hardcoded JS snapshot-এর বদলে DB row; একমাত্র লেখক
-- shared/scripts/mentor_ledger_sync.py (ফাইল গুনে upsert)।
-- Alex-এর ১০০-লক্ষ্য: target_total default 100 (৬ mentor × ১০০
-- strategy-buildable transcript), target_done = shortlist-এর মধ্যে
-- unique transcript; shortlist source না থাকলে NULL = UNKNOWN
-- (বানানো নয়)। Denominator সততা DB স্তরে: inventory complete
-- ছাড়া total নয়, claimed সংখ্যা শুধু note-এ। RLS template
-- (template_table_rls.sql.example) হুবহু; adiba_api শুধু SELECT;
-- board_notify trigger-এ SSE refresh (নতুন channel নয়)।
-- Rollout ক্রম: এই migration আগে, তারপর ingest backfill, তারপর
-- app.py payload query — উল্টো হলে পুরো dashboard 503 ঝুঁকি।
-- Demo LOCKED; Tier C কিছুই এখানে নয়। Idempotent।
-- Down: 0102_mentor_resource_ledger_down.sql (ops মাত্র; down-এর
-- আগে row export বাধ্যতামূলক — provenance হারানো নয়)।
BEGIN;

CREATE TABLE IF NOT EXISTS public.mentor_resource_ledger (
    tenant_id       TEXT NOT NULL DEFAULT 'adiba'
                    REFERENCES tenants(slug)
                    ON DELETE RESTRICT ON UPDATE CASCADE,
    mentor_key      TEXT NOT NULL
                    CHECK (mentor_key ~ '^mentor-[a-z0-9]+(-[a-z0-9]+)*$'),
    total           INTEGER
                    CHECK (total IS NULL OR total >= 0),
    transcript_done INTEGER
                    CHECK (transcript_done IS NULL OR transcript_done >= 0),
    blocked         INTEGER
                    CHECK (blocked IS NULL OR blocked >= 0),
    target_total    INTEGER NOT NULL DEFAULT 100
                    CHECK (target_total > 0),
    target_done     INTEGER
                    CHECK (target_done IS NULL OR target_done >= 0),
    inventory_state TEXT NOT NULL
                    CHECK (inventory_state IN
                      ('complete','unknown','claimed_unverified',
                       'book_based','not_recorded')),
    inventory_note  TEXT
                    CHECK (inventory_note IS NULL
                           OR char_length(inventory_note) <= 240),
    caption_accuracy TEXT NOT NULL DEFAULT 'NOT_VERIFIED'
                    CHECK (caption_accuracy IN
                      ('NOT_VERIFIED','VERIFIED','UNKNOWN','N/A')),
    source          TEXT NOT NULL
                    CHECK (char_length(btrim(source)) BETWEEN 3 AND 500),
    provenance      JSONB NOT NULL DEFAULT '{}'::jsonb
                    CHECK (jsonb_typeof(provenance) = 'object'
                           AND octet_length(provenance::text) <= 8192),
    counted_at      TIMESTAMPTZ NOT NULL,
    updated_by      TEXT NOT NULL
                    CHECK (char_length(btrim(updated_by)) >= 3),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant_id, mentor_key),
    CHECK ((inventory_state = 'complete') = (total IS NOT NULL)),
    CHECK (total IS NULL OR transcript_done IS NULL
           OR transcript_done + coalesce(blocked,0) <= total),
    CHECK (target_done IS NULL OR target_done <= target_total),
    CHECK (target_done IS NULL OR transcript_done IS NULL
           OR target_done <= transcript_done)
);

ALTER TABLE public.mentor_resource_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mentor_resource_ledger FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_select_own ON public.mentor_resource_ledger;
CREATE POLICY tenant_select_own ON public.mentor_resource_ledger
FOR SELECT USING (
    (SELECT app_is_ops())
    OR ((SELECT app_owner_view())
        AND ((SELECT app_current_tenant()) IN ('all', '')
             OR tenant_id = (SELECT app_current_tenant())))
    OR (tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_insert ON public.mentor_resource_ledger;
CREATE POLICY tenant_insert ON public.mentor_resource_ledger
FOR INSERT WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_update ON public.mentor_resource_ledger;
CREATE POLICY tenant_update ON public.mentor_resource_ledger
FOR UPDATE
USING (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
)
WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_delete ON public.mentor_resource_ledger;
CREATE POLICY tenant_delete ON public.mentor_resource_ledger
FOR DELETE USING (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

REVOKE ALL ON public.mentor_resource_ledger FROM PUBLIC;
GRANT SELECT ON public.mentor_resource_ledger TO adiba_api;

-- SSE refresh: row বদলালেই board_notify -> pg_notify -> client
-- refetch (0008 mentor_gate_status pattern হুবহু)।
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'board_notify') THEN
        DROP TRIGGER IF EXISTS trg_board_notify
            ON public.mentor_resource_ledger;
        CREATE TRIGGER trg_board_notify
            AFTER INSERT OR UPDATE OR DELETE
            ON public.mentor_resource_ledger
            FOR EACH ROW EXECUTE FUNCTION board_notify();
    END IF;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'mentor_resource_ledger'
          AND c.relkind IN ('r', 'p')
          AND c.relrowsecurity
          AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION 'table mentor_resource_ledger: RLS ENABLE/FORCE নেই — migration বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'mentor_resource_ledger'
          AND cmd IN ('SELECT', 'ALL')
    ) THEN
        RAISE EXCEPTION 'table mentor_resource_ledger: SELECT policy নেই — migration বন্ধ';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'mentor_resource_ledger'
          AND (btrim(lower(coalesce(qual, ''))) = 'true'
               OR btrim(lower(coalesce(with_check, ''))) = 'true')
    ) THEN
        RAISE EXCEPTION 'table mentor_resource_ledger: খোলা policy (true) — migration বন্ধ';
    END IF;
END $$;

COMMIT;
