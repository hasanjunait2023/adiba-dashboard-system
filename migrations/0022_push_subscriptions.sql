-- 0022_push_subscriptions.sql — PWA Web Push (Alex 2026-12-05
-- ~16:53 +06: Chrome PWA install app-এ push notification)।
-- Planning: backend/PWA-PUSH-NOTIFICATION-PLANNING-2026-12-05.md
-- * push_subscriptions: browser subscription (endpoint + keys)।
--   Endpoint নিজেই capability-ধাঁচের — তাই tenant দেয়ালের ভেতরে,
--   API response-এ কখনো ফেরত নয়, log-এ নয়।
-- * push_notifications: পাঠানোর audit log (কী, কে, কয়টা গেল/ব্যর্থ)।
-- দুটোতেই FORCE RLS, 0013/0018 pattern। Sharing grant policy নেই —
-- push subscription কখনো grant দিয়ে দেখা যাবে না।

BEGIN;

CREATE TABLE IF NOT EXISTS push_subscriptions (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id     TEXT NOT NULL REFERENCES tenants(slug)
                  ON DELETE RESTRICT ON UPDATE CASCADE,
    endpoint      TEXT NOT NULL,
    endpoint_hash TEXT NOT NULL,
    p256dh        TEXT NOT NULL,
    auth          TEXT NOT NULL,
    user_agent    TEXT NOT NULL DEFAULT '',
    failure_count INT NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
    disabled_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, endpoint_hash),
    CHECK (endpoint LIKE 'https://%'),
    CHECK (char_length(endpoint) BETWEEN 20 AND 1024),
    CHECK (endpoint_hash ~ '^[0-9a-f]{64}$'),
    CHECK (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
    CHECK (auth ~ '^[A-Za-z0-9_-]{20,30}$'),
    CHECK (char_length(user_agent) <= 300)
);
CREATE INDEX IF NOT EXISTS idx_push_subs_tenant_active
    ON push_subscriptions (tenant_id) WHERE disabled_at IS NULL;

CREATE TABLE IF NOT EXISTS push_notifications (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    TEXT NOT NULL REFERENCES tenants(slug)
                 ON DELETE RESTRICT ON UPDATE CASCADE,
    title        TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
    body         TEXT NOT NULL DEFAULT ''
                 CHECK (char_length(body) <= 1000),
    url          TEXT NOT NULL DEFAULT '/#/alerts'
                 CHECK (char_length(url) <= 300),
    tag          TEXT NOT NULL DEFAULT 'adiba'
                 CHECK (tag ~ '^[A-Za-z0-9._-]{1,64}$'),
    source       TEXT NOT NULL DEFAULT 'dashboard'
                 CHECK (source ~ '^[a-z0-9._-]{1,40}$'),
    created_by   TEXT NOT NULL DEFAULT 'Alex',
    sent_count   INT NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
    failed_count INT NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_notif_tenant_created
    ON push_notifications (tenant_id, created_at DESC);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['push_subscriptions','push_notifications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_own ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_insert ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_update ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_delete ON %I', t);
    -- SELECT: ops / owner view (নিজের বাছা tenant বা all) /
    -- নিজের tenant-এর সদস্য। Grant policy ইচ্ছে করেই নেই।
    EXECUTE format($p$CREATE POLICY tenant_select_own ON %I FOR SELECT
        USING ((SELECT app_is_ops())
            OR ((SELECT app_owner_view())
                AND ((SELECT app_current_tenant()) IN ('all', '')
                     OR tenant_id = (SELECT app_current_tenant())))
            OR (tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    -- লেখা: ops অথবা নিজের tenant (owner_view on থাকলে read-only)।
    EXECUTE format($p$CREATE POLICY tenant_insert ON %I FOR INSERT
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_update ON %I FOR UPDATE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))
        WITH CHECK ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format($p$CREATE POLICY tenant_delete ON %I FOR DELETE
        USING ((SELECT app_is_ops())
            OR (current_setting('app.owner_view', true)
                    IS DISTINCT FROM 'on'
                AND tenant_id = (SELECT app_current_tenant())
                AND (SELECT app_tenant_member(
                    (SELECT app_current_tenant())))))$p$, t);
    EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        EXECUTE format(
            'GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO adiba_api', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
