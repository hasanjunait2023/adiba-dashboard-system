-- 0099 Repository Discovery score history (append-only snapshot)
-- Board: repo-discovery-weekly-refresh-20261206
-- (checker repo-discovery-weekly-refresh-checker-20261206 আগে)।
-- 0097 candidate ranking-এর সাপ্তাহিক score/rank/status ইতিহাস:
-- weekly refresh cron প্রতিবার upsert-এর পর এক batch snapshot
-- নেয়, যাতে score বদল প্রমাণসহ দেখা যায়। ইতিহাস append-only
-- (0089 trial registry pattern): UPDATE/DELETE statement trigger-এ
-- বন্ধ, সংশোধন মানে নতুন snapshot, পুরনো row বদলায় না।
-- Idempotent: একই (tenant, run_id, candidate_key) একবারই —
-- cron retry-তে duplicate snapshot নয়।
-- কোনো repo strategy Demo/live নয়, Demo Gate LOCKED; evidence
-- দাবি এই table বানায় না (NOT_VERIFIED label candidate-এই থাকে)।
-- Cost Tier C; secret নয়। Down:
-- 0099_repo_discovery_score_history_down.sql

BEGIN;

CREATE TABLE IF NOT EXISTS repo_discovery_score_history (
    id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(slug)
        ON DELETE RESTRICT ON UPDATE CASCADE,
    candidate_key TEXT NOT NULL
        CHECK (candidate_key ~ '^[a-z0-9][a-z0-9-]{1,60}$'),
    run_id TEXT NOT NULL
        CHECK (run_id ~ '^[a-z0-9][a-z0-9-]{7,119}$'),
    score_total INTEGER NOT NULL CHECK (score_total BETWEEN 0 AND 100),
    scores JSONB NOT NULL CHECK (jsonb_typeof(scores)='object'),
    rank INTEGER CHECK (rank IS NULL OR rank > 0),
    status TEXT NOT NULL
        CHECK (status IN ('shortlisted','conditional','rejected')),
    evidence_status TEXT NOT NULL DEFAULT 'not_verified'
        CHECK (evidence_status IN ('audited_live','verified_paper',
            'backtest_only','claimed_unverified','not_verified',
            'disputed')),
    snapshot_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    source TEXT NOT NULL CHECK (length(btrim(source)) >= 8),
    change_reason TEXT NOT NULL
        CHECK (length(btrim(change_reason)) >= 8),
    recorded_by TEXT NOT NULL
        CHECK (length(btrim(recorded_by)) BETWEEN 1 AND 128),
    UNIQUE (tenant_id, run_id, candidate_key),
    CHECK (status <> 'rejected' OR rank IS NULL),
    CHECK (score_total =
        coalesce((scores->>'license')::int, -1000)
        + coalesce((scores->>'maintenance')::int, -1000)
        + coalesce((scores->>'security')::int, -1000)
        + coalesce((scores->>'fit')::int, -1000)
        + coalesce((scores->>'evidence')::int, -1000)
        + coalesce((scores->>'integration')::int, -1000)),
    CHECK ((scores->>'license')::int BETWEEN 0 AND 15
        AND (scores->>'maintenance')::int BETWEEN 0 AND 15
        AND (scores->>'security')::int BETWEEN 0 AND 15
        AND (scores->>'fit')::int BETWEEN 0 AND 20
        AND (scores->>'evidence')::int BETWEEN 0 AND 20
        AND (scores->>'integration')::int BETWEEN 0 AND 15),
    FOREIGN KEY (tenant_id, candidate_key)
        REFERENCES repo_discovery_candidates(tenant_id, candidate_key)
        ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_repo_discovery_history_candidate
    ON repo_discovery_score_history
    (tenant_id, candidate_key, snapshot_at DESC);
CREATE INDEX IF NOT EXISTS idx_repo_discovery_history_run
    ON repo_discovery_score_history (tenant_id, run_id, rank);

-- FORCE RLS 0097 pattern; append-only বলে UPDATE/DELETE policy
-- নেই — শুধু SELECT/INSERT।
ALTER TABLE repo_discovery_score_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE repo_discovery_score_history FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_select_own
    ON repo_discovery_score_history;
CREATE POLICY tenant_select_own ON repo_discovery_score_history
    FOR SELECT USING (
        (SELECT app_is_ops())
        OR ((SELECT app_owner_view())
            AND ((SELECT app_current_tenant()) IN ('all','')
                 OR tenant_id=(SELECT app_current_tenant())))
        OR (tenant_id=(SELECT app_current_tenant())
            AND (SELECT app_tenant_member(
                (SELECT app_current_tenant())))));
DROP POLICY IF EXISTS tenant_insert ON repo_discovery_score_history;
CREATE POLICY tenant_insert ON repo_discovery_score_history
    FOR INSERT WITH CHECK (
        (SELECT app_is_ops())
        OR (current_setting('app.owner_view',true)
                IS DISTINCT FROM 'on'
            AND tenant_id=(SELECT app_current_tenant())
            AND (SELECT app_tenant_member(
                (SELECT app_current_tenant())))));
REVOKE ALL ON repo_discovery_score_history FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='adiba_api') THEN
        GRANT SELECT ON repo_discovery_score_history TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE
            ON repo_discovery_score_history FROM adiba_api;
    END IF;
END $$;

-- Append-only statement trigger (0088/0089 pattern: RLS 0-row
-- হলেও UPDATE/DELETE চেষ্টায়ই স্পষ্ট refuse, নীরব no-op নয়)।
CREATE OR REPLACE FUNCTION repo_discovery_history_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'repo_discovery_score_history_append_only: '
        '% বন্ধ, নতুন snapshot নিন', TG_OP;
END;
$$ LANGUAGE plpgsql SET search_path = public;
DROP TRIGGER IF EXISTS trg_repo_discovery_history_append_only
    ON repo_discovery_score_history;
CREATE TRIGGER trg_repo_discovery_history_append_only
    BEFORE UPDATE OR DELETE ON repo_discovery_score_history
    FOR EACH STATEMENT
    EXECUTE FUNCTION repo_discovery_history_append_only();

-- Snapshot-এর একমাত্র লেখার দরজা: বর্তমান সব candidate এক
-- batch-এ history-তে কপি। Score এখানে বানানো/বদলানো হয় না —
-- maker gate upsert_repo_discovery_candidate()-এই (0097)।
-- একই run_id আবার চালালে inserted=0 (idempotent)।
CREATE OR REPLACE FUNCTION snapshot_repo_discovery_scores(
    p_run_id TEXT, p_source TEXT, p_change_reason TEXT
) RETURNS JSONB AS $$
DECLARE
    v_tenant TEXT := app_current_tenant();
    v_actor TEXT := nullif(btrim(coalesce(
        current_setting('app.actor', true), '')), '');
    v_candidates INTEGER;
    v_inserted INTEGER;
    v_run_rows INTEGER;
BEGIN
    IF v_tenant IS NULL OR NOT app_tenant_member(v_tenant) THEN
        RAISE EXCEPTION 'tenant_required';
    END IF;
    IF current_setting('app.owner_view', true)='on' THEN
        RAISE EXCEPTION 'owner_view_read_only';
    END IF;
    IF v_actor NOT IN ('Research Team','Jamal','Adiba',
            'Backend Team') THEN
        RAISE EXCEPTION 'snapshot_actor_not_allowed';
    END IF;
    IF p_run_id IS NULL
       OR p_run_id !~ '^[a-z0-9][a-z0-9-]{7,119}$'
       OR length(btrim(coalesce(p_source,''))) < 8
       OR length(btrim(coalesce(p_change_reason,''))) < 8 THEN
        RAISE EXCEPTION 'invalid_snapshot_request';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(
        v_tenant || '|repo-history|' || p_run_id, 0));
    SELECT count(*) INTO v_candidates
    FROM repo_discovery_candidates WHERE tenant_id=v_tenant;
    INSERT INTO repo_discovery_score_history (
        tenant_id, candidate_key, run_id, score_total, scores,
        rank, status, evidence_status, snapshot_at, source,
        change_reason, recorded_by)
    SELECT tenant_id, candidate_key, p_run_id, score_total, scores,
        rank, status, evidence_status, now(), btrim(p_source),
        btrim(p_change_reason), v_actor
    FROM repo_discovery_candidates
    WHERE tenant_id=v_tenant
    ON CONFLICT (tenant_id, run_id, candidate_key) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    SELECT count(*) INTO v_run_rows
    FROM repo_discovery_score_history
    WHERE tenant_id=v_tenant AND run_id=p_run_id;
    RETURN jsonb_build_object(
        'run_id', p_run_id,
        'candidates', v_candidates,
        'inserted', v_inserted,
        'history_rows_for_run', v_run_rows,
        'idempotent', v_inserted = 0 AND v_run_rows > 0,
        'recorded_by', v_actor,
        'demo_gate', 'LOCKED');
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION repo_discovery_history_append_only()
    FROM PUBLIC;
REVOKE ALL ON FUNCTION
    snapshot_repo_discovery_scores(TEXT,TEXT,TEXT) FROM PUBLIC;
-- adiba_api-কে snapshot execute নয় (least privilege): weekly
-- refresh script DB ops পথে (seed script-এর মতো) চালায়; API
-- history পড়লে শুধু SELECT grant-ই যথেষ্ট।

-- Verify fail-closed: RLS+FORCE+SELECT policy না থাকলে বন্ধ।
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname='public'
          AND c.relname='repo_discovery_score_history'
          AND c.relrowsecurity AND c.relforcerowsecurity) THEN
        RAISE EXCEPTION 'repo_discovery_score_history: '
            'RLS ENABLE/FORCE নেই';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname='public'
          AND tablename='repo_discovery_score_history'
          AND cmd IN ('SELECT','ALL')) THEN
        RAISE EXCEPTION 'repo_discovery_score_history: '
            'SELECT policy নেই';
    END IF;
END $$;

COMMIT;
