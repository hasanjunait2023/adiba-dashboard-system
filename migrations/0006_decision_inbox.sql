-- 0006_decision_inbox.sql — Dashboard App Decision Inbox (2026-12-05)
-- Alex approval ~13:17 +06, architecture Option ক (Python API বাড়ানো)।
-- Planning: DASHBOARD-APP-FULL-PLANNING-2026-12-05.md
--
-- নকশা (সরু দরজা):
-- * decision_requests  — Alex-এর pending সিদ্ধান্ত (Adiba তৈরি করেন)
-- * decision_responses — Alex-এর দেওয়া সিদ্ধান্ত (verdict + note হুবহু)
-- * API role adiba_api-র সরাসরি table write নেই; শুধু
--   submit_decision() SECURITY DEFINER function EXECUTE করতে পারে।
--   Function এক transaction-এ: response insert + request status
--   (pending -> decision_given / deferred) + chain_event + audit_log।
-- * approve মানেই trade নয় — scope-বাঁধা record মাত্র; execution আগের
--   Tier C gate দিয়েই যাবে। App থেকে order পথ নেই।
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE / ON CONFLICT DO NOTHING।

BEGIN;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS decision_requests (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_key    TEXT NOT NULL UNIQUE,
    task_id        UUID REFERENCES tasks(id) ON DELETE SET NULL,
    project_key    TEXT,               -- space_key (mentor-01/backend-infra/owner…)
    title          TEXT NOT NULL,
    context        TEXT,
    options        JSONB,              -- [{"key":"ক","label":"…"}, …]
    recommendation TEXT,               -- Adiba-র সুপারিশ (কারণসহ)
    risk_note      TEXT,
    tier           TEXT NOT NULL DEFAULT 'owner'
                   CHECK (tier IN ('tier_c','owner','info')),
    status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','deferred',
                                     'decision_given','cancelled')),
    requested_by   TEXT NOT NULL DEFAULT 'Adiba',
    due_at         TIMESTAMPTZ,
    deferred_until TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by     TEXT
);

CREATE TABLE IF NOT EXISTS decision_responses (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id      UUID NOT NULL REFERENCES decision_requests(id)
                    ON DELETE CASCADE,
    verdict         TEXT NOT NULL
                    CHECK (verdict IN ('approve','reject','defer','note')),
    note            TEXT,              -- Alex-এর লেখা হুবহু
    decided_by      TEXT NOT NULL DEFAULT 'Alex',
    source          TEXT NOT NULL DEFAULT 'dashboard',
    decided_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    acknowledged_at TIMESTAMPTZ,       -- Adiba দেখেছেন/নিয়েছেন
    acknowledged_by TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS decision_requests_set_updated_at ON decision_requests;
CREATE TRIGGER decision_requests_set_updated_at BEFORE UPDATE
    ON decision_requests
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX IF NOT EXISTS idx_decision_requests_status
    ON decision_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_decision_requests_task
    ON decision_requests(task_id);
CREATE INDEX IF NOT EXISTS idx_decision_responses_request
    ON decision_responses(request_id, decided_at);
CREATE INDEX IF NOT EXISTS idx_decision_responses_unack
    ON decision_responses(acknowledged_at) WHERE acknowledged_at IS NULL;

-- Real-time: decision বদলালেই SSE (0005-এর board_notify; fresh DB-তে
-- 0005 না থাকলেও চলবে বলে এখানে একই সংজ্ঞা আবার দেওয়া হলো)
-- (বিদ্যমান board_notify অন্য owner-এর হতে পারে — থাকলে ছোঁয়া নয়)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'board_notify') THEN
        EXECUTE $f$
        CREATE FUNCTION board_notify() RETURNS trigger AS $body$
        DECLARE k text;
        BEGIN
          IF TG_TABLE_NAME = 'tasks' THEN
            k := COALESCE(NEW.task_key, OLD.task_key);
          ELSE
            k := '';
          END IF;
          PERFORM pg_notify('board_events',
                            TG_TABLE_NAME || ':' || TG_OP || ':' || k);
          RETURN NULL;
        END;
        $body$ LANGUAGE plpgsql
        $f$;
    END IF;
END $$;

DROP TRIGGER IF EXISTS trg_board_notify ON decision_requests;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON decision_requests
    FOR EACH ROW EXECUTE FUNCTION board_notify();
DROP TRIGGER IF EXISTS trg_board_notify ON decision_responses;
CREATE TRIGGER trg_board_notify AFTER INSERT OR UPDATE OR DELETE
    ON decision_responses
    FOR EACH ROW EXECUTE FUNCTION board_notify();

-- সরু write দরজা: শুধু এই function; ভেতরে সব যাচাই।
CREATE OR REPLACE FUNCTION submit_decision(
    p_request_key TEXT,
    p_verdict     TEXT,
    p_note        TEXT,
    p_actor       TEXT DEFAULT 'Alex'
) RETURNS JSONB AS $$
DECLARE
    r decision_requests%ROWTYPE;
    resp_id UUID;
    new_status TEXT;
BEGIN
    IF p_verdict NOT IN ('approve','reject','defer','note') THEN
        RAISE EXCEPTION 'invalid_verdict: %', p_verdict;
    END IF;
    IF p_note IS NOT NULL AND length(p_note) > 4000 THEN
        RAISE EXCEPTION 'note_too_long';
    END IF;
    IF p_verdict = 'note' AND coalesce(btrim(p_note), '') = '' THEN
        RAISE EXCEPTION 'note_required';
    END IF;

    SELECT * INTO r FROM decision_requests
     WHERE request_key = p_request_key FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'request_not_found: %', p_request_key;
    END IF;
    IF r.status NOT IN ('pending','deferred') THEN
        RAISE EXCEPTION 'already_decided: % (%)', p_request_key, r.status;
    END IF;

    new_status := CASE WHEN p_verdict = 'defer'
                       THEN 'deferred' ELSE 'decision_given' END;

    INSERT INTO decision_responses(request_id, verdict, note, decided_by)
    VALUES (r.id, p_verdict, nullif(btrim(coalesce(p_note,'')), ''),
            coalesce(nullif(btrim(p_actor),''), 'Alex'))
    RETURNING id INTO resp_id;

    UPDATE decision_requests
       SET status = new_status,
           deferred_until = CASE WHEN p_verdict = 'defer'
                                 THEN now() + interval '1 day'
                                 ELSE deferred_until END
     WHERE id = r.id;

    -- Board chain: কে সিদ্ধান্ত দিল, কার কাছে গেল (Adiba)
    IF r.task_id IS NOT NULL THEN
        INSERT INTO chain_events(event_key, task_id, from_actor, to_actor,
                                 event_type, note, created_by)
        VALUES ('decision:' || r.request_key || ':' ||
                substr(resp_id::text, 1, 8),
                r.task_id, coalesce(nullif(btrim(p_actor),''), 'Alex'),
                'Adiba', 'decision',
                'verdict=' || p_verdict ||
                CASE WHEN coalesce(btrim(p_note),'') <> ''
                     THEN ' | ' || left(btrim(p_note), 500) ELSE '' END,
                'dashboard')
        ON CONFLICT (event_key) DO NOTHING;
    END IF;

    -- Audit (hash-chain trigger নিজে prev/row hash বসায়)
    INSERT INTO audit_log(actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (coalesce(nullif(btrim(p_actor),''), 'Alex'),
            CASE WHEN p_verdict = 'defer'
                 THEN 'DECISION_DEFERRED' ELSE 'DECISION_GIVEN' END,
            'decision_requests', r.request_key,
            jsonb_build_object('status', r.status),
            jsonb_build_object('status', new_status,
                               'verdict', p_verdict,
                               'note', nullif(btrim(coalesce(p_note,'')),'')),
            now(), 'dashboard');

    RETURN jsonb_build_object(
        'request_key', r.request_key,
        'status', new_status,
        'verdict', p_verdict,
        'response_id', resp_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- API role: শুধু SELECT (dashboard পড়া) + function EXECUTE; write নয়।
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT SELECT ON decision_requests, decision_responses,
            strategies, trading_rules, backtest_runs, journal_trades,
            risk_configs, approvals, decisions, audit_log,
            signals, order_records, position_records TO adiba_api;
        REVOKE INSERT, UPDATE, DELETE ON decision_requests,
            decision_responses FROM adiba_api;
        GRANT EXECUTE ON FUNCTION submit_decision(TEXT,TEXT,TEXT,TEXT)
            TO adiba_api;
    ELSE
        RAISE NOTICE 'role adiba_api নেই — deploy/setup_api_user.sh চালাতে হবে';
    END IF;
END $$;
REVOKE ALL ON FUNCTION submit_decision(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC;

-- Seed: বর্তমান owner-decisions (Tier C parked) কাজগুলো inbox-এ।
-- Context/option task description ও planning থেকে; সাজানো সিদ্ধান্ত নয়।
INSERT INTO decision_requests(request_key, task_id, project_key, title,
    context, options, recommendation, risk_note, tier, requested_by,
    created_by)
SELECT 'dec-' || t.task_key, t.id, 'owner', t.title, t.description,
    v.options::jsonb, v.recommendation, v.risk_note,
    'tier_c', 'Adiba', 'migration-0006'
FROM tasks t
JOIN (VALUES
  ('p15-tunnel-rotation',
   '[{"key":"ক","label":"এখনই rotation-এর সময় দিন"},{"key":"খ","label":"পরে করব (parked থাকুক)"}]',
   'খ — Alex আগেই বলেছেন পরে করবেন, চাপ নয়। সময় দিলে তখনই করা হবে।',
   'পুরনো credential যতদিন থাকে ততদিন ঝুঁকি; তবে tunnel সীমিত পথে।'),
  ('p17-raw-spread',
   '[{"key":"ক","label":"Raw Spread Demo/spec নেওয়া হোক"},{"key":"খ","label":"Pro Demo-তেই থাকা হোক"},{"key":"গ","label":"Demo ধাপে সিদ্ধান্ত"}]',
   'গ/ক — Demo ধাপের আগে সিদ্ধান্ত দরকার; cost calibration-এর জন্য Raw Spread spec থাকলে মাপ সঠিক হবে।',
   'Pro Demo দিয়ে Raw commission/slippage মাপা যাবে না — ভুল calibration-এর ঝুঁকি।'),
  ('p3-demo-forward-test',
   '[{"key":"ক","label":"Engine validated হলে Demo forward test-এর scope অনুমোদন"},{"key":"খ","label":"এখনো নয়"}]',
   'খ — এখন কোনো validated Engine নেই (Engine ০)। Engine ready হলে scopeসহ আবার আসবে।',
   'Validated engine ছাড়া Demo test অর্থহীন; তাড়াহুড়োয় ভুল সিদ্ধান্তের ঝুঁকি।'),
  ('demo-gate',
   '[{"key":"ক","label":"Demo Gate LOCKED থাকুক"},{"key":"খ","label":"Gate খোলার scope দিন"}]',
   'ক — Validated Engine + scope অনুমোদন ছাড়া gate খোলা নয়।',
   'Gate খুললেই trade পথের দরজা; প্রমাণ ছাড়া খোলা সবচেয়ে বড় ঝুঁকি।')
) AS v(task_key, options, recommendation, risk_note)
  ON v.task_key = t.task_key
ON CONFLICT (request_key) DO NOTHING;

COMMIT;
