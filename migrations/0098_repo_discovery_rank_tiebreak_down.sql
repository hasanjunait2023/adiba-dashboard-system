-- 0098 down (ops মাত্র): rank tie-break আগের 0097 আচরণে ফেরত
-- (score_total DESC, candidate_key) + rank recompute। Candidate
-- data/dispatch অপরিবর্তিত।
BEGIN;

CREATE OR REPLACE FUNCTION repo_discovery_recompute_ranks(
    p_tenant TEXT
) RETURNS VOID AS $$
BEGIN
    WITH ranked AS (
        SELECT candidate_key,
               row_number() OVER (
                   ORDER BY score_total DESC, candidate_key)::int AS rn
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

DO $$
DECLARE t TEXT;
BEGIN
    FOR t IN SELECT DISTINCT tenant_id FROM repo_discovery_candidates
    LOOP
        PERFORM repo_discovery_recompute_ranks(t);
    END LOOP;
END $$;

DELETE FROM schema_migrations WHERE version = '0098';

COMMIT;
