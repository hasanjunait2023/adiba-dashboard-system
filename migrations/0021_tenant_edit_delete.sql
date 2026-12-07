-- 0021_tenant_edit_delete.sql — tenant/agent edit + delete (Alex
-- 2026-12-05 ~16:28 +06: avatar menu + Settings থেকে edit/delete;
-- Hermes/Sara/Brother আছে, বাকি দুটো নেই — delete উপায় ছিল না)।
-- Delete = soft-delete: status 'deleted', token revoke, agent
-- suspended; data/history/audit থাকে (FK RESTRICT-এর কারণে hard
-- delete ইতিহাস ধ্বংস করত)। List/view থেকে deleted সরে যায়।
-- 'adiba' (owner ঘর) delete নিষেধ। Confirm slug হুবহু লাগবে।

BEGIN;

ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_status_check;
ALTER TABLE tenants ADD CONSTRAINT tenants_status_check
    CHECK (status IN ('active','suspended','deleted'));

CREATE OR REPLACE FUNCTION admin_update_tenant(
    p_slug TEXT, p_display_name TEXT, p_kind TEXT)
RETURNS JSONB AS $$
DECLARE v_old JSONB;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_display_name IS NULL
       OR char_length(trim(p_display_name)) NOT BETWEEN 1 AND 80 THEN
        RAISE EXCEPTION 'invalid_display_name';
    END IF;
    IF p_kind NOT IN ('alex','family','external') THEN
        RAISE EXCEPTION 'invalid_kind: %', p_kind;
    END IF;
    SELECT jsonb_build_object('display_name', display_name,
                              'kind', kind, 'status', status)
      INTO v_old FROM tenants
     WHERE slug = p_slug AND status <> 'deleted' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', p_slug;
    END IF;
    UPDATE tenants SET display_name = trim(p_display_name),
                       kind = p_kind, updated_at = now()
     WHERE slug = p_slug;
    -- একই নামের agent registry-ও sync (avatar/label drift নয়)
    UPDATE agents SET name = trim(p_display_name)
     WHERE tenant_id = p_slug AND agent_key = p_slug;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (p_slug, 'Alex', 'TENANT_UPDATED', 'tenants', p_slug,
            v_old,
            jsonb_build_object('display_name', trim(p_display_name),
                               'kind', p_kind),
            now(), 'tenant-admin');
    RETURN jsonb_build_object('tenant_id', p_slug,
        'display_name', trim(p_display_name), 'kind', p_kind);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION admin_delete_tenant(
    p_slug TEXT, p_confirm TEXT)
RETURNS JSONB AS $$
DECLARE v_old TEXT; v_revoked INT;
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    IF p_slug = 'adiba' THEN
        RAISE EXCEPTION 'adiba_delete_forbidden';
    END IF;
    IF p_confirm IS DISTINCT FROM p_slug THEN
        RAISE EXCEPTION 'invalid_confirm';
    END IF;
    SELECT status INTO v_old FROM tenants
     WHERE slug = p_slug AND status <> 'deleted' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'tenant_not_found: %', p_slug;
    END IF;
    UPDATE agent_tokens
       SET status = 'revoked', revoked_at = now(),
           revoked_by = 'Alex', revoke_reason = 'tenant deleted'
     WHERE tenant_id = p_slug AND status = 'active';
    GET DIAGNOSTICS v_revoked = ROW_COUNT;
    UPDATE agents SET status = 'suspended' WHERE tenant_id = p_slug;
    UPDATE tenants SET status = 'deleted', updated_at = now()
     WHERE slug = p_slug;
    INSERT INTO audit_log(tenant_id, actor, action, table_name, record_id,
                          old_value, new_value, acted_at, created_by)
    VALUES (p_slug, 'Alex', 'TENANT_DELETED', 'tenants', p_slug,
            jsonb_build_object('status', v_old),
            jsonb_build_object('status', 'deleted',
                               'tokens_revoked', v_revoked),
            now(), 'tenant-admin');
    RETURN jsonb_build_object('tenant_id', p_slug, 'status', 'deleted',
                              'tokens_revoked', v_revoked);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Access overview: deleted tenant/agent আর দেখাবে না
CREATE OR REPLACE FUNCTION admin_access_overview()
RETURNS JSONB AS $$
BEGIN
    PERFORM app_require_alex();
    PERFORM set_config('app.access_door', 'on', true);
    RETURN jsonb_build_object(
        'tenants', coalesce((SELECT jsonb_agg(row_to_json(x) ORDER BY x.slug)
            FROM (SELECT slug, display_name, owner_name, kind, status
                    FROM tenants WHERE status <> 'deleted') x),
            '[]'::jsonb),
        'agents', coalesce((SELECT jsonb_agg(row_to_json(x)
                                ORDER BY x.tenant_id, x.agent_key)
            FROM (SELECT a.tenant_id, a.agent_key, a.name, a.kind, a.status
                    FROM agents a JOIN tenants t ON t.slug = a.tenant_id
                   WHERE t.status <> 'deleted') x), '[]'::jsonb),
        'tokens', coalesce((SELECT jsonb_agg(row_to_json(x)
                                ORDER BY x.created_at DESC)
            FROM (SELECT id, tenant_id, agent_key, label, scopes,
                         rate_limit_per_min, status, expires_at,
                         last_used_at, created_at, created_by,
                         revoked_at, revoked_by, revoke_reason
                    FROM agent_tokens) x), '[]'::jsonb),
        'grants', coalesce((SELECT jsonb_agg(row_to_json(x)
                                ORDER BY x.created_at DESC)
            FROM (SELECT id, grantor_tenant_id, grantee_tenant_id,
                         scope_table, access_level, approved_by,
                         approval_ref, reason, expires_at, revoked_at,
                         revoked_by, revoke_reason, created_at
                    FROM tenant_sharing_grants) x), '[]'::jsonb));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION admin_update_tenant(TEXT,TEXT,TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_delete_tenant(TEXT,TEXT) FROM PUBLIC;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        GRANT EXECUTE ON FUNCTION
            admin_update_tenant(TEXT,TEXT,TEXT) TO adiba_api;
        GRANT EXECUTE ON FUNCTION
            admin_delete_tenant(TEXT,TEXT) TO adiba_api;
    END IF;
END $$;

COMMIT;
