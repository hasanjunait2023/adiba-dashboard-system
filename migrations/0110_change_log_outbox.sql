-- ======================================================================
-- 0110 — change_log outbox (Perf Phase 2.1, Alex 2026-12-07 15:37:
-- parallel, checker শুধু; Jamal handover, Backend Worker A)।
-- Plan: docs/PERFORMANCE-REARCHITECTURE-PLAN.md §5.2/§6.7/Phase 2.1
-- (change_log outbox + seq + trigger, append-only migration pair)।
--
-- উদ্দেশ্য: write txn-এর ভেতরেই trigger দিয়ে প্রতিটা row-change
-- change_log-এ (seq, tenant, entity, op, key, row_json) লেখা +
-- pg_notify('chg', seq)। Realtime hub LISTEN করে seq > last batch
-- পড়ে per-tenant SSE delta পাঠাবে (Phase 2.2/3, এই lane নয়);
-- reconnect-এ Last-Event-ID replay এই seq দিয়েই হবে।
--
-- এই migration-এ শুধু tasks table-এ capture trigger বসে (প্রথম
-- entity); বাকি entity পরে আলাদা append-only migration-এ একই
-- function reuse করে বসবে। Audit chain-এ হাত নয় — এটা আলাদা
-- outbox, audit খাতা নয়।
--
-- নকশা-সিদ্ধান্ত:
--  - seq BIGSERIAL PK: global monotonic ক্রম। Rollback/concurrent
--    txn-এ gap থাকতে পারে এবং commit order seq order-এর সমান
--    নাও হতে পারে — hub replay-কে gap সহ্য করতে হবে (seq > last
--    পড়া, exact +1 আশা নয়)।
--  - Index (tenant_id, seq): tenant-leading (plan §6.1) — per-tenant
--    replay scan; global scan PK দিয়েই হয়।
--  - RLS template (template_table_rls.sql.example) হুবহু: ENABLE +
--    FORCE + SELECT/INSERT policy। Append-only table বলে
--    UPDATE/DELETE policy নেই (0087/0089 pattern, কারণ এইটাই);
--    তার বদলে statement trigger-এ UPDATE/DELETE স্পষ্ট refuse।
--    Retention পরে partition drop / আলাদা migration-এ (plan §6.3
--    daily partition, 7–14 দিন) — row DELETE দিয়ে নয়।
--  - লেখা শুধু change_log_capture() trigger দিয়ে: SECURITY
--    DEFINER সরু দরজা (house pattern), তাই adiba_api-কে INSERT
--    grant লাগে না এবং সরাসরি ভুয়া outbox row বসানো যায় না।
--    tenant_id/entity/key/row_json আসল বদলানো row থেকেই আসে,
--    caller বানাতে পারে না। Cross-tenant mirror write (0032
--    SECURITY DEFINER) -এও capture ভাঙে না।
--  - adiba_api শুধু SELECT (RLS tenant দেয়ালের ভেতরে) — hub/API
--    replay পড়ার জন্য; লেখা/মোছা নয়।
--  - entity_key: tasks-এর natural key task_key (tenant-প্রতি
--    unique, 0012); ভবিষ্যৎ entity-তে task_key না থাকলে id
--    fallback। row_json = পুরো row (DELETE-এ OLD row), যাতে
--    client delta apply করতে পারে snapshot ছাড়াই।
-- Demo LOCKED; Tier C কিছুই এখানে নয়, trading code নয়।
-- Idempotent। Down: 0110_change_log_outbox_down.sql (ops মাত্র)।
-- ======================================================================

BEGIN;

-- পূর্বশর্ত fail-closed: tasks + tenant_id/task_key column (0003 +
-- 0012) আর tenants registry না থাকলে অর্ধেক apply নয়, থামো।
DO $$
BEGIN
    IF to_regclass('public.tasks') IS NULL
       OR to_regclass('public.tenants') IS NULL THEN
        RAISE EXCEPTION
          '0110 পূর্বশর্ত ব্যর্থ: public.tasks/tenants নেই — আগে '
          '0003/0012 প্রয়োগ করতে হবে';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'tasks'
          AND column_name = 'tenant_id'
    ) OR NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'tasks'
          AND column_name = 'task_key'
    ) THEN
        RAISE EXCEPTION
          '0110 পূর্বশর্ত ব্যর্থ: tasks.tenant_id/task_key column নেই '
          '(0012 tenant registry আগে লাগবে)';
    END IF;
END $$;

-- ১) Outbox table। tenant_id-তে DEFAULT নেই ইচ্ছা করে: trigger
--    সবসময় আসল row-এর tenant বসায়, default থাকলে ভুল ঢাকা পড়ত।
CREATE TABLE IF NOT EXISTS public.change_log (
    seq        BIGSERIAL PRIMARY KEY,
    tenant_id  TEXT NOT NULL REFERENCES tenants(slug)
               ON DELETE RESTRICT ON UPDATE CASCADE,
    entity     TEXT NOT NULL
               CHECK (entity ~ '^[a-z][a-z0-9_]{0,62}$'),
    op         TEXT NOT NULL
               CHECK (op IN ('INSERT', 'UPDATE', 'DELETE')),
    entity_key TEXT NOT NULL
               CHECK (char_length(entity_key) BETWEEN 1 AND 512),
    row_json   JSONB NOT NULL
               CHECK (jsonb_typeof(row_json) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tenant-leading replay index (plan §6.1): WHERE tenant_id = ?
-- AND seq > ? ORDER BY seq — index-ordered, sort নয়।
CREATE INDEX IF NOT EXISTS idx_change_log_tenant_seq
    ON public.change_log (tenant_id, seq);

-- ২) RLS ENABLE + FORCE + SELECT/INSERT policy (template হুবহু;
--    append-only বলে UPDATE/DELETE policy নেই, কারণ উপরে)।
ALTER TABLE public.change_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.change_log FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_select_own ON public.change_log;
CREATE POLICY tenant_select_own ON public.change_log FOR SELECT USING (
    (SELECT app_is_ops())
    OR ((SELECT app_owner_view())
        AND ((SELECT app_current_tenant()) IN ('all', '')
             OR tenant_id = (SELECT app_current_tenant())))
    OR (tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

DROP POLICY IF EXISTS tenant_insert ON public.change_log;
CREATE POLICY tenant_insert ON public.change_log FOR INSERT WITH CHECK (
    (SELECT app_is_ops())
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT app_current_tenant())
        AND (SELECT app_tenant_member((SELECT app_current_tenant()))))
);

-- ৩) Grant: PUBLIC-এর কিছু নয়; adiba_api শুধু SELECT।
REVOKE ALL ON public.change_log FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON public.change_log TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON public.change_log
            FROM adiba_api;
    END IF;
END $$;

-- ৪) Append-only guard (0088/0089 pattern): RLS-এ 0-row হলেও
--    UPDATE/DELETE চেষ্টায় স্পষ্ট refuse, নীরব no-op নয়।
CREATE OR REPLACE FUNCTION public.change_log_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'change_log_append_only: % বন্ধ, outbox row '
        'বদলানো/মোছা যায় না (retention partition drop-এ)', TG_OP;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_change_log_append_only
    ON public.change_log;
CREATE TRIGGER trg_change_log_append_only
    BEFORE UPDATE OR DELETE ON public.change_log
    FOR EACH STATEMENT EXECUTE FUNCTION public.change_log_append_only();

-- ৫) Capture function: একমাত্র লেখার দরজা। SECURITY DEFINER +
--    বাঁধা search_path; সব মান আসল row থেকে (TG_*), caller input
--    নেই। pg_notify payload শুধু seq — row content channel-এ নয়,
--    hub table থেকে RLS মেনে পড়বে।
CREATE OR REPLACE FUNCTION public.change_log_capture()
RETURNS TRIGGER AS $$
DECLARE
    v_row  JSONB;
    v_seq  BIGINT;
BEGIN
    IF TG_OP = 'DELETE' THEN
        v_row := to_jsonb(OLD);
    ELSE
        v_row := to_jsonb(NEW);
    END IF;
    INSERT INTO public.change_log
        (tenant_id, entity, op, entity_key, row_json)
    VALUES (
        v_row ->> 'tenant_id',
        TG_TABLE_NAME,
        TG_OP,
        coalesce(nullif(v_row ->> 'task_key', ''),
                 v_row ->> 'id'),
        v_row
    )
    RETURNING seq INTO v_seq;
    PERFORM pg_notify('chg', v_seq::text);
    RETURN NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.change_log_append_only() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.change_log_capture() FROM PUBLIC;

-- ৬) প্রথম entity: tasks-এ capture trigger। বিদ্যমান
--    trg_board_notify (0005) অপরিবর্তিত — দুটোই চলবে, board_events
--    refetch পথ parity শেষ না হওয়া পর্যন্ত থাকবে (plan §5.3)।
DROP TRIGGER IF EXISTS trg_change_log_capture ON public.tasks;
CREATE TRIGGER trg_change_log_capture
    AFTER INSERT OR UPDATE OR DELETE ON public.tasks
    FOR EACH ROW EXECUTE FUNCTION public.change_log_capture();

-- ৭) Verify fail-closed (template pattern + trigger/index): ভাঙা
--    অবস্থা live-এ যাবে না।
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'change_log'
          AND c.relkind IN ('r', 'p')
          AND c.relrowsecurity
          AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION 'table change_log: RLS ENABLE/FORCE নেই — migration বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'change_log'
          AND cmd IN ('SELECT', 'ALL')
    ) THEN
        RAISE EXCEPTION 'table change_log: SELECT policy নেই — migration বন্ধ';
    END IF;
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'change_log'
          AND (btrim(lower(coalesce(qual, ''))) = 'true'
               OR btrim(lower(coalesce(with_check, ''))) = 'true')
    ) THEN
        RAISE EXCEPTION 'table change_log: খোলা policy (true) — migration বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE schemaname = 'public'
          AND tablename = 'change_log'
          AND indexname = 'idx_change_log_tenant_seq'
    ) THEN
        RAISE EXCEPTION 'change_log: (tenant_id, seq) index নেই — migration বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
        WHERE tgname = 'trg_change_log_capture'
          AND tgrelid = 'public.tasks'::regclass
          AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION 'tasks: trg_change_log_capture নেই — migration বন্ধ';
    END IF;
END $$;

COMMIT;
