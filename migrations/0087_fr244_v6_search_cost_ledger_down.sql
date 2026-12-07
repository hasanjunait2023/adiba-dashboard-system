-- 0087 down (rollback) — FR244 Lane E।
-- V6 rollback এক statement: নিচের প্রথম CREATE OR REPLACE-ই
-- 0017-এর মূল search_evidence() হুবহু ফেরায় (schema/index/data
-- অপরিবর্তিত, খরচ শূন্য)। শুধু search ফেরাতে হলে ওই এক
-- statement-ই যথেষ্ট, বাকিটা চালাবেন না।
-- পুরো down চালালে cost_ledger data যাবে — আগে dump নিন।
BEGIN;

CREATE OR REPLACE FUNCTION search_evidence(p_query TEXT, p_limit INTEGER)
RETURNS TABLE (
    tenant_id TEXT, source_type TEXT, source_key TEXT, title TEXT,
    evidence_ref TEXT, snippet TEXT, rank REAL,
    updated_at TIMESTAMPTZ)
AS $$
DECLARE
    v_query TSQUERY;
    v_limit INTEGER := least(greatest(coalesce(p_limit, 20), 1), 100);
BEGIN
    IF p_query IS NULL OR char_length(btrim(p_query)) NOT BETWEEN 2 AND 200 THEN
        RAISE EXCEPTION 'invalid_search_query';
    END IF;
    v_query := websearch_to_tsquery('simple', btrim(p_query));
    IF v_query::text = '' THEN
        RETURN;
    END IF;
    RETURN QUERY
    SELECT d.tenant_id, d.source_type, d.source_key, d.title,
           d.evidence_ref,
           ts_headline('simple',
               coalesce(nullif(d.body, ''), d.title), v_query,
               'StartSel=<<, StopSel=>>, MaxFragments=2, '
               'MaxWords=28, MinWords=8') AS snippet,
           ts_rank_cd(d.search_vector, v_query) AS rank,
           d.updated_at
      FROM evidence_search_documents d
     WHERE d.search_vector @@ v_query
     ORDER BY rank DESC, d.updated_at DESC NULLS LAST
     LIMIT v_limit;
END;
$$ LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public;

DROP FUNCTION IF EXISTS cost_ledger_summary(TIMESTAMPTZ, TIMESTAMPTZ);
DROP FUNCTION IF EXISTS record_cost_event(JSONB);
DROP TABLE IF EXISTS cost_ledger;
DROP FUNCTION IF EXISTS cost_ledger_append_only();

COMMIT;
