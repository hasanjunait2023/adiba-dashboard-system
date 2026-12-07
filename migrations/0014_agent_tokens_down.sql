-- 0014 down: token registry ও admin দরজা সরানো; audit ইতিহাস থাকে।
-- সতর্কতা: সব agent token বাতিল হয়ে যাবে (dashboard owner cookie
-- session অপরিবর্তিত)। grant registry (0012) থাকে, শুধু admin
-- দরজা যায়; grant policy 0013-এর ops-only রূপে ফেরে।
BEGIN;
DROP POLICY IF EXISTS definer_select ON tenant_sharing_grants;
DROP POLICY IF EXISTS definer_select ON agents;
DROP POLICY IF EXISTS definer_select ON tenants;
DROP POLICY IF EXISTS definer_select ON agent_tokens;
DROP TRIGGER IF EXISTS trg_board_notify ON agent_tokens;
DROP FUNCTION IF EXISTS admin_access_overview();
DROP FUNCTION IF EXISTS admin_revoke_sharing_grant(UUID,TEXT);
DROP FUNCTION IF EXISTS
    admin_create_sharing_grant(TEXT,TEXT,TEXT,TEXT,INT,TEXT,TEXT);
DROP FUNCTION IF EXISTS admin_revoke_token(UUID,TEXT);
DROP FUNCTION IF EXISTS admin_rotate_token(UUID,TEXT,INT);
DROP FUNCTION IF EXISTS
    admin_issue_token(TEXT,TEXT,TEXT,TEXT,TEXT[],INT,INT);
DROP FUNCTION IF EXISTS app_require_alex();
DROP FUNCTION IF EXISTS verify_agent_token(TEXT);
DROP TABLE IF EXISTS agent_tokens;
DROP FUNCTION IF EXISTS agent_token_audit();
-- grant policy ops-only (0013 রূপ)
DROP POLICY IF EXISTS tenant_insert ON tenant_sharing_grants;
CREATE POLICY tenant_insert ON tenant_sharing_grants FOR INSERT
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
DROP POLICY IF EXISTS tenant_update ON tenant_sharing_grants;
CREATE POLICY tenant_update ON tenant_sharing_grants FOR UPDATE
    USING ((SELECT session_user = 'adiba'
                OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER')))
    WITH CHECK ((SELECT session_user = 'adiba'
                     OR pg_has_role(session_user::text, 'adiba_ops',
                                    'MEMBER')));
-- audit insert policy 0013 রূপে ফেরে (definer current_user পথ সরানো)
DROP POLICY IF EXISTS tenant_insert ON audit_log;
CREATE POLICY tenant_insert ON audit_log FOR INSERT WITH CHECK (
    (SELECT session_user = 'adiba'
            OR pg_has_role(session_user::text, 'adiba_ops', 'MEMBER'))
    OR (current_setting('app.owner_view', true) IS DISTINCT FROM 'on'
        AND tenant_id = (SELECT nullif(
                current_setting('app.tenant_id', true), ''))
        AND (SELECT EXISTS (SELECT 1 FROM pg_roles
                             WHERE rolname = 'tenant_' || nullif(
                                       current_setting('app.tenant_id',
                                                       true), '')
                               AND pg_has_role(session_user::text, rolname,
                                               'MEMBER')))));
COMMIT;
