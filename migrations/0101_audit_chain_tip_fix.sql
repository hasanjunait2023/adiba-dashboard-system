-- 0101 Audit chain tip fix (board
-- audit-chain-fork-cross-task-fix-20261207, 2026-12-07).
-- Root cause: identity seq is assigned BEFORE the BEFORE INSERT
-- trigger takes advisory lock 727272. Two concurrent inserts can
-- therefore commit in opposite seq order: seq 14004 committed
-- first (prev = seq 14002 hash), then seq 14003 (prev = seq 14004
-- hash). The old trigger picked prev = row_hash of max(seq)
-- (14004), which was already used as prev_hash by seq 14003, so
-- every later audit insert failed audit_log_prev_hash_unique and
-- cross_task_create (adiba -> hermes) could not create rows.
-- The hash chain itself is intact: traversal from GENESIS visits
-- all 13878 rows, 0 hash mismatches, true tip = seq 14003.
-- Fix (no audit row mutation, append-only preserved):
--  1. Trigger selects the TRUE tip: highest-seq row whose
--     row_hash is not yet used as any row's prev_hash (index
--     probes on audit_log_prev_hash_unique; normally 1 probe).
--  2. Trigger reassigns seq via nextval AFTER the advisory lock,
--     so future seq order matches chain order (gaps are normal).
--  3. audit_chain_verify() traverses hash links from GENESIS
--     instead of assuming seq order == chain order; it still
--     recomputes every row_hash and requires visited == total,
--     so a disconnected/forked component reports not-ok with
--     first_broken_seq = min unvisited (or hash-mismatch) seq.
-- Idempotent. Down: 0101_audit_chain_tip_fix_down.sql (ops only;
-- down restores the max(seq) tip and will re-break inserts while
-- the 14003/14004 inversion exists).
BEGIN;

CREATE OR REPLACE FUNCTION audit_log_chain_insert() RETURNS trigger AS $$
DECLARE
    prev TEXT;
    cand RECORD;
BEGIN
    PERFORM pg_advisory_xact_lock(727272);
    -- owner-context (definer দরজা/ops) হলে policy-র audit_chain পথে
    -- global শেষ row দেখা যায়; অন্য session-এ এই GUC bypass দেয় না
    PERFORM set_config('app.audit_chain', 'on', true);
    -- True tip: row_hash এখনো কারো prev_hash নয় (seq inversion
    -- থাকলেও সঠিক; max(seq) ধরে নিলে prev_hash unique collide করে)
    prev := NULL;
    FOR cand IN SELECT row_hash FROM audit_log ORDER BY seq DESC LOOP
        IF NOT EXISTS (SELECT 1 FROM audit_log
                        WHERE prev_hash = cand.row_hash) THEN
            prev := cand.row_hash;
            EXIT;
        END IF;
    END LOOP;
    NEW.prev_hash := coalesce(prev, 'GENESIS');
    -- seq lock-এর পরে আবার নেওয়া: ভবিষ্যতে seq order = chain order
    NEW.seq := nextval(pg_get_serial_sequence('public.audit_log', 'seq'));
    NEW.row_hash := audit_row_hash(NEW.prev_hash, NEW.actor, NEW.action,
        NEW.table_name, NEW.record_id, NEW.old_value, NEW.new_value,
        NEW.acted_at, NEW.created_by);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE FUNCTION audit_chain_verify()
RETURNS TABLE (ok BOOLEAN, total BIGINT, first_broken_seq BIGINT) AS $$
DECLARE
    v_total BIGINT;
    v_visited BIGINT;
    v_broken BIGINT;
BEGIN
    PERFORM set_config('app.audit_chain', 'on', true);
    WITH RECURSIVE chain AS (
        SELECT seq, row_hash, prev_hash, actor, action, table_name,
               record_id, old_value, new_value, acted_at, created_by
          FROM audit_log WHERE prev_hash = 'GENESIS'
        UNION ALL
        SELECT a.seq, a.row_hash, a.prev_hash, a.actor, a.action,
               a.table_name, a.record_id, a.old_value, a.new_value,
               a.acted_at, a.created_by
          FROM audit_log a JOIN chain c ON a.prev_hash = c.row_hash
    ),
    stats AS (
        SELECT count(*) AS visited,
               min(seq) FILTER (
                   WHERE row_hash <> audit_row_hash(
                       prev_hash, actor, action, table_name, record_id,
                       old_value, new_value, acted_at, created_by)
               ) AS mismatch_seq
          FROM chain
    ),
    unvisited AS (
        SELECT min(a.seq) AS min_seq FROM audit_log a
         WHERE NOT EXISTS (SELECT 1 FROM chain c WHERE c.seq = a.seq)
    )
    SELECT (SELECT count(*) FROM audit_log), stats.visited,
           coalesce(stats.mismatch_seq, unvisited.min_seq)
      INTO v_total, v_visited, v_broken
      FROM stats, unvisited;
    IF v_visited = v_total AND v_broken IS NULL THEN
        RETURN QUERY SELECT true, v_total, NULL::BIGINT;
    ELSE
        RETURN QUERY SELECT false, v_total, v_broken;
    END IF;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION audit_chain_verify() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION audit_chain_verify() TO adiba_api;
    END IF;
END $$;

COMMIT;
