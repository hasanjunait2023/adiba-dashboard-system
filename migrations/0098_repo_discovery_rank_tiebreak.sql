-- 0098 Repository Discovery rank tie-break fix (checker condition
-- C1, board repo-discovery-rank-tiebreak-fix-20261206, checker
-- repo-discovery-c123-checker-20261206)।
-- Research tie-break: score_total DESC, fit DESC, maintenance DESC,
-- candidate_key (teams/research/REPO-DISCOVERY-BATCH1-2026-12-06.md)।
-- 0097-এর recompute শুধু score DESC, candidate_key ছিল বলে
-- 79-group live ক্রম openbb/riskfolio-lib/vectorbt, research ক্রম
-- vectorbt(3)/openbb(4)/riskfolio-lib(5) — এই migration function
-- replace করে সব tenant-এর rank recompute করে। Table/data অপরিবর্তিত,
-- rejected rank NULL অটুট, Demo Gate LOCKED।

BEGIN;

CREATE OR REPLACE FUNCTION repo_discovery_recompute_ranks(
    p_tenant TEXT
) RETURNS VOID AS $$
BEGIN
    WITH ranked AS (
        SELECT candidate_key,
               row_number() OVER (
                   ORDER BY score_total DESC,
                            (scores->>'fit')::int DESC,
                            (scores->>'maintenance')::int DESC,
                            candidate_key)::int AS rn
        FROM repo_discovery_candidates
        WHERE tenant_id=p_tenant
          AND status IN ('shortlisted','conditional')
    )
    UPDATE repo_discovery_candidates c
    SET rank=r.rn, updated_at=now()
    FROM ranked r
    WHERE c.tenant_id=p_tenant AND c.candidate_key=r.candidate_key;
    UPDATE repo_discovery_candidates
    SET rank=NULL, updated_at=now()
    WHERE tenant_id=p_tenant AND status='rejected'
      AND rank IS NOT NULL;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION repo_discovery_recompute_ranks(TEXT) FROM PUBLIC;

-- বিদ্যমান সব tenant-এর rank নতুন tie-break-এ recompute।
DO $$
DECLARE t TEXT;
BEGIN
    FOR t IN SELECT DISTINCT tenant_id FROM repo_discovery_candidates
    LOOP
        PERFORM repo_discovery_recompute_ranks(t);
    END LOOP;
END $$;

COMMIT;
