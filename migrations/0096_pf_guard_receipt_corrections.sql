-- 0096_pf_guard_receipt_corrections.sql — PF Guard B-023 receipt
-- timestamp correction audit (board
-- pf-guard-staging-migrations-20261206-1849, Backend Team, Jamal
-- handover; batch checker pf-guard-staging-checker-20261206-1849,
-- maker≠checker)।
-- উৎস: teams/backend/PF-GUARD-BACKEND-PATCH-DRAFT-2026-12-06-1849.md
-- §২ + checker teams/quality-gate/
-- PF-GUARD-BACKEND-PATCH-CHECKER-2026-12-06-1849.md
-- (PASS WITH CONDITIONS A–F; এই ফাইলে A, B, C, D, F1/F3/F4 বাঁধা)।
--
-- ⚠ STAGING ছাড়া LIVE নয়: staging proof (apply → down → re-apply,
-- correction REFUSED/ALLOWED matrix, cross-tenant REFUSED) +
-- checker PASS ছাড়া live apply নিষেধ। B-023 নিজের ক্ষেত্রে আসল
-- send প্রমাণ নেই বলে correction হবে না (floor +
-- record_lag_unknown) — এই table fake backdate-এর পথ নয়।
-- Tier C শুধু Alex, Mama verdict শুধু Mama, Sara info-only,
-- Demo LOCKED, READY 0।
--
-- নকশা: append-only audit row; কার্যকর মান receipts-এ update CLI
-- একই transaction-এ করে (correction row + receipts update +
-- chain_event)। DB দেয়াল: proof equality CHECK, tenant FK,
-- replay unique, trigger-এ old_value সত্যতা + checker purpose
-- bind + chain (শর্ত A/B/D), FORCE RLS (receipts 0013+0015 ধাঁচ)।
-- Down: 0096_pf_guard_receipt_corrections_down.sql।
BEGIN;

-- পূর্বশর্ত (শর্ত F3): tenantসহ composite FK-র unique target বসানোর
-- আগে duplicate pre-check — duplicate থাকলে স্পষ্ট বন্ধ, অর্ধেক
-- অবস্থা নয়। (Lead Step 0 live read-only-তে duplicate 0 যাচাই
-- করেছে; এই DO block staging/live apply-এর মুহূর্তে আবার যাচাই।)
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM receipts
        GROUP BY tenant_id, receipt_key
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION
            'REFUSED: receipts (tenant_id, receipt_key) duplicate আছে — 0096 বন্ধ, আগে duplicate নিষ্পত্তি';
    END IF;
END $$;

-- শর্ত F4 (live lock ঝুঁকি): এই CREATE UNIQUE INDEX transaction-এর
-- ভেতরে receipts-এ lock নেবে। Live apply-এর আগে বাইরে
--   CREATE UNIQUE INDEX CONCURRENTLY receipts_tenant_receipt_key_uq
--       ON receipts (tenant_id, receipt_key);
-- চালিয়ে নিলে এই ধাপ IF NOT EXISTS-এ skip হবে (lock ঝুঁকি তখন
-- concurrent build-এ সীমিত)। Staging-এ BEGIN…COMMIT রূপই চলবে।
-- বিদ্যমান uq_receipts_tenant_receipt_key অপরিবর্তিত থাকে।
CREATE UNIQUE INDEX IF NOT EXISTS receipts_tenant_receipt_key_uq
    ON receipts (tenant_id, receipt_key);

CREATE TABLE IF NOT EXISTS receipt_time_corrections (
    id                     BIGSERIAL PRIMARY KEY,
    tenant_id              TEXT NOT NULL DEFAULT 'adiba'
                           REFERENCES tenants (slug),
    receipt_key            TEXT NOT NULL,
    field                  TEXT NOT NULL
                           CHECK (field IN ('submitted_at', 'verdict_at')),
    old_value              TIMESTAMPTZ NOT NULL,
    new_value              TIMESTAMPTZ NOT NULL,
    proof_type             TEXT NOT NULL
                           CHECK (proof_type IN ('message_timestamp',
                               'submission_receipt', 'system_log')),
    proof_pointer          TEXT NOT NULL
                           CHECK (btrim(proof_pointer) <> ''),
    proof_timestamp        TIMESTAMPTZ NOT NULL,
    proposed_by            TEXT NOT NULL,
    checker_agent          TEXT NOT NULL,
    checker_task_key       TEXT NOT NULL,
    checker_evidence       TEXT NOT NULL,
    reason                 TEXT NOT NULL,
    -- শর্ত D: আগের correction-এর chain reference (trigger-এ
    -- সর্বশেষ আগের id-এর সঙ্গে হুবহু মিল বাধ্যতামূলক)।
    previous_correction_id BIGINT,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (proposed_by <> checker_agent),
    -- শর্ত ৩: new_value প্রমাণের timestamp-এর হুবহু সমান।
    CHECK (new_value = proof_timestamp),
    CHECK (new_value <> old_value),
    -- tenantসহ FK: ভুল tenant/receipt/checker-এ correction নয়।
    FOREIGN KEY (tenant_id, receipt_key)
        REFERENCES receipts (tenant_id, receipt_key),
    FOREIGN KEY (tenant_id, checker_task_key)
        REFERENCES tasks (tenant_id, task_key)
);

-- Self-FK-র target (শর্ত D): tenantসহ (tenant_id, id) unique।
CREATE UNIQUE INDEX IF NOT EXISTS receipt_time_corrections_tenant_id_uq
    ON receipt_time_corrections (tenant_id, id);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'receipt_time_corrections_previous_fk'
          AND conrelid = 'receipt_time_corrections'::regclass
    ) THEN
        ALTER TABLE receipt_time_corrections
            ADD CONSTRAINT receipt_time_corrections_previous_fk
            FOREIGN KEY (tenant_id, previous_correction_id)
            REFERENCES receipt_time_corrections (tenant_id, id);
    END IF;
END $$;

-- শর্ত A replay রোধ: এক checker task এক receipt+field-এ একবারই।
CREATE UNIQUE INDEX IF NOT EXISTS receipt_time_corrections_replay_uq
    ON receipt_time_corrections
       (tenant_id, checker_task_key, receipt_key, field);

CREATE INDEX IF NOT EXISTS idx_receipt_corrections_receipt
    ON receipt_time_corrections (tenant_id, receipt_key, field, created_at);

-- ======================================================================
-- Trigger guard (শর্ত A+B+D): INSERT-এ সব যাচাই DB-স্তরে —
-- CLI bypass করে সরাসরি SQL লিখলেও একই দেয়াল।
-- SECURITY INVOKER (default): receipts/tasks SELECT caller-এর RLS
-- মানে; অদৃশ্য row = REFUSED (fail-closed)। Writer ops/adiba
-- context ধরা (adiba_api শুধু SELECT, নিচে)।
-- ======================================================================
CREATE OR REPLACE FUNCTION pf_guard_receipt_corrections_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_submitted     TIMESTAMPTZ;
    v_verdict       TIMESTAMPTZ;
    v_current       TIMESTAMPTZ;
    v_chk_status    TEXT;
    v_chk_agent     TEXT;
    v_chk_evidence  TEXT;
    v_chk_source    TEXT;
    v_chk_desc      TEXT;
    v_token         TEXT;
    v_prev_id       BIGINT;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION
            'REFUSED: receipt_time_corrections append-only — UPDATE/DELETE নয়';
    END IF;

    -- একই receipt+field-এ সমান্তরাল correction serialize
    -- (old_value/chain যাচাই race-মুক্ত)।
    PERFORM pg_advisory_xact_lock(hashtextextended(
        'pf-guard-receipt-correction|' || NEW.tenant_id || '|'
        || NEW.receipt_key || '|' || NEW.field, 0));

    -- শর্ত B: receipts row lock + old_value বর্তমান মানের হুবহু।
    SELECT r.submitted_at, r.verdict_at
      INTO v_submitted, v_verdict
      FROM receipts r
     WHERE r.tenant_id = NEW.tenant_id
       AND r.receipt_key = NEW.receipt_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION
            'REFUSED: receipt পাওয়া যায়নি (tenant %, receipt %)',
            NEW.tenant_id, NEW.receipt_key;
    END IF;
    v_current := CASE NEW.field
                     WHEN 'submitted_at' THEN v_submitted
                     ELSE v_verdict
                 END;
    IF v_current IS NULL THEN
        RAISE EXCEPTION
            'REFUSED: receipts.% এখন NULL — correction-এর old_value নেই (receipt %)',
            NEW.field, NEW.receipt_key;
    END IF;
    IF NEW.old_value IS DISTINCT FROM v_current THEN
        RAISE EXCEPTION
            'REFUSED: old_value বর্তমান receipts.% মানের সঙ্গে মেলে না (receipt %)',
            NEW.field, NEW.receipt_key;
    END IF;

    -- Future guard দুই field-এই (+5m tolerance, cmd_receipt ধাঁচ)।
    IF NEW.new_value > clock_timestamp() + interval '5 minutes' THEN
        RAISE EXCEPTION
            'REFUSED: new_value ভবিষ্যতে হতে পারে না (receipt %, field %)',
            NEW.receipt_key, NEW.field;
    END IF;

    -- Ordering দুই দিকেই (শর্ত B): submitted < verdict কঠোর।
    IF NEW.field = 'submitted_at' AND v_verdict IS NOT NULL
       AND NEW.new_value >= v_verdict THEN
        RAISE EXCEPTION
            'REFUSED: corrected submitted_at verdict_at-এর আগে হতে হবে (receipt %)',
            NEW.receipt_key;
    END IF;
    IF NEW.field = 'verdict_at' AND NEW.new_value <= v_submitted THEN
        RAISE EXCEPTION
            'REFUSED: corrected verdict_at submitted_at-এর পরে হতে হবে (receipt %)',
            NEW.receipt_key;
    END IF;

    -- শর্ত A+২: checker task row lock; সম্পন্ন verdict + assignee +
    -- evidence bind + purpose token (এই receipt+field+proof-এর
    -- জন্যই verdict — পুরনো সম্পর্কহীন checker task পুনঃব্যবহার নয়)।
    SELECT t.status, t.assignee_agent, t.evidence_link,
           t.source_ref, t.description
      INTO v_chk_status, v_chk_agent, v_chk_evidence,
           v_chk_source, v_chk_desc
      FROM tasks t
     WHERE t.tenant_id = NEW.tenant_id
       AND t.task_key = NEW.checker_task_key
     FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION
            'REFUSED: checker task পাওয়া যায়নি (tenant %, task %)',
            NEW.tenant_id, NEW.checker_task_key;
    END IF;
    IF v_chk_status <> 'সম্পন্ন' THEN
        RAISE EXCEPTION
            'REFUSED: checker task সম্পন্ন বাধ্যতামূলক (task %, status %)',
            NEW.checker_task_key, v_chk_status;
    END IF;
    IF v_chk_agent IS DISTINCT FROM NEW.checker_agent THEN
        RAISE EXCEPTION
            'REFUSED: checker_agent checker task assignee_agent-এর সঙ্গে মেলে না (task %)',
            NEW.checker_task_key;
    END IF;
    IF NEW.checker_evidence IS DISTINCT FROM v_chk_evidence THEN
        RAISE EXCEPTION
            'REFUSED: checker_evidence checker task evidence_link-এর হুবহু হতে হবে (task %)',
            NEW.checker_task_key;
    END IF;
    v_token := 'receipt-correction:' || NEW.receipt_key || ':'
               || NEW.field || ':' || NEW.proof_pointer;
    IF position(v_token IN coalesce(v_chk_source, '')) = 0
       AND position(v_token IN coalesce(v_chk_desc, '')) = 0 THEN
        RAISE EXCEPTION
            'REFUSED: checker task-এ purpose token নেই (%) — এই receipt+field+proof-এর verdict নয়',
            v_token;
    END IF;

    -- শর্ত D chain: আগের correction থাকলে previous = সর্বশেষ
    -- আগের id, না থাকলে NULL — অন্য কিছু REFUSED।
    SELECT max(c.id) INTO v_prev_id
      FROM receipt_time_corrections c
     WHERE c.tenant_id = NEW.tenant_id
       AND c.receipt_key = NEW.receipt_key
       AND c.field = NEW.field;
    IF NEW.previous_correction_id IS DISTINCT FROM v_prev_id THEN
        RAISE EXCEPTION
            'REFUSED: previous_correction_id chain মেলে না (প্রত্যাশিত %, দেওয়া %) — receipt %, field %',
            coalesce(v_prev_id::text, 'NULL'),
            coalesce(NEW.previous_correction_id::text, 'NULL'),
            NEW.receipt_key, NEW.field;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_receipt_corrections_guard
    ON receipt_time_corrections;
CREATE TRIGGER trg_receipt_corrections_guard
    BEFORE INSERT OR UPDATE OR DELETE ON receipt_time_corrections
    FOR EACH ROW EXECUTE FUNCTION pf_guard_receipt_corrections_guard();

REVOKE ALL ON FUNCTION pf_guard_receipt_corrections_guard() FROM PUBLIC;

-- ======================================================================
-- RLS (শর্ত C): ENABLE + FORCE + receipts-এর হুবহু policy ধাঁচ
-- (0013 write/grant + 0015 scoped owner select_own)। Append-only
-- trigger থাকলেও update/delete policy ধাঁচ অনুযায়ী বসে (interface);
-- আসল দেয়াল trigger + adiba_api SELECT-only grant।
-- ======================================================================
ALTER TABLE receipt_time_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipt_time_corrections FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_select_own ON receipt_time_corrections;
CREATE POLICY tenant_select_own ON receipt_time_corrections
FOR SELECT USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR ((SELECT current_setting('app.owner_view', true) = 'on'
            AND pg_has_role(session_user::text, 'adiba_owner_view',
                            'MEMBER'))
        AND ((SELECT nullif(current_setting('app.tenant_id', true), ''))
                 IS NULL
             OR (SELECT nullif(current_setting('app.tenant_id', true), ''))
                 = 'all'
             OR tenant_id =
                 (SELECT nullif(current_setting('app.tenant_id', true),
                                ''))))
    OR (tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

DROP POLICY IF EXISTS tenant_select_grant ON receipt_time_corrections;
CREATE POLICY tenant_select_grant ON receipt_time_corrections
FOR SELECT USING (
    tenant_id = ANY (ARRAY(
        SELECT g.grantor_tenant_id
          FROM tenant_sharing_grants g
         WHERE g.grantee_tenant_id =
                   (SELECT nullif(current_setting('app.tenant_id', true),
                                  ''))
           AND g.scope_table IN ('receipt_time_corrections', '*')
           AND g.revoked_at IS NULL
           AND g.expires_at > now()))
    AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                         WHERE rolname = 'tenant_'
                             || nullif(current_setting(
                                    'app.tenant_id', true), '')
                           AND pg_has_role(session_user::text,
                                           rolname, 'MEMBER')))
);

DROP POLICY IF EXISTS tenant_insert ON receipt_time_corrections;
CREATE POLICY tenant_insert ON receipt_time_corrections
FOR INSERT WITH CHECK (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

DROP POLICY IF EXISTS tenant_update ON receipt_time_corrections;
CREATE POLICY tenant_update ON receipt_time_corrections FOR UPDATE
USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
)
WITH CHECK (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

DROP POLICY IF EXISTS tenant_delete ON receipt_time_corrections;
CREATE POLICY tenant_delete ON receipt_time_corrections FOR DELETE USING (
    (SELECT session_user = 'adiba'
        OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id =
            (SELECT nullif(current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_'
                                 || nullif(current_setting(
                                        'app.tenant_id', true), '')
                               AND pg_has_role(session_user::text,
                                               rolname, 'MEMBER'))))
);

-- Grant: PUBLIC কিছু নয়; adiba_api শুধু SELECT (receipts ধাঁচ)।
REVOKE ALL ON receipt_time_corrections FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE 'GRANT SELECT ON receipt_time_corrections TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE '
                'ON receipt_time_corrections FROM adiba_api';
    END IF;
END $$;

-- Verify fail-closed (G7 template)। (F2: staging introspection
-- assert lead-এর staging proof-এ আলাদা করে হবে।)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'receipt_time_corrections'
          AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION
            'receipt_time_corrections: RLS ENABLE/FORCE নেই — বন্ধ';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'receipt_time_corrections'
          AND cmd IN ('SELECT', 'ALL')
    ) THEN
        RAISE EXCEPTION
            'receipt_time_corrections: SELECT policy নেই — বন্ধ';
    END IF;
END $$;

COMMIT;
