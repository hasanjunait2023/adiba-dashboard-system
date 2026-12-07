-- 0101 down (ops মাত্র): 0013 অবস্থায় ফেরত — max(seq) tip +
-- seq-order verify। সতর্কতা: seq 14003/14004 inversion থাকা
-- অবস্থায় down চালালে audit insert আবার prev_hash unique-এ
-- collide করবে; down শুধু জরুরি rollback পরিকল্পনাসহ।
BEGIN;

CREATE OR REPLACE FUNCTION audit_log_chain_insert() RETURNS trigger AS $$
DECLARE
    prev TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(727272);
    PERFORM set_config('app.audit_chain', 'on', true);
    SELECT row_hash INTO prev FROM audit_log ORDER BY seq DESC LIMIT 1;
    NEW.prev_hash := coalesce(prev, 'GENESIS');
    NEW.row_hash := audit_row_hash(NEW.prev_hash, NEW.actor, NEW.action,
        NEW.table_name, NEW.record_id, NEW.old_value, NEW.new_value,
        NEW.acted_at, NEW.created_by);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE OR REPLACE FUNCTION audit_chain_verify()
RETURNS TABLE (ok BOOLEAN, total BIGINT, first_broken_seq BIGINT) AS $$
DECLARE
    r RECORD;
    prev TEXT := 'GENESIS';
    expected TEXT;
    n BIGINT := 0;
BEGIN
    PERFORM set_config('app.audit_chain', 'on', true);
    FOR r IN SELECT * FROM audit_log ORDER BY seq LOOP
        n := n + 1;
        expected := audit_row_hash(prev, r.actor, r.action, r.table_name,
            r.record_id, r.old_value, r.new_value, r.acted_at, r.created_by);
        IF r.prev_hash <> prev OR r.row_hash <> expected THEN
            RETURN QUERY SELECT false, n, r.seq;
            RETURN;
        END IF;
        prev := r.row_hash;
    END LOOP;
    RETURN QUERY SELECT true, n, NULL::BIGINT;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;
REVOKE ALL ON FUNCTION audit_chain_verify() FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION audit_chain_verify() TO adiba_api;
    END IF;
END $$;

DELETE FROM schema_migrations WHERE version = '0101';
COMMIT;
