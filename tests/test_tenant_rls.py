"""A-to-Z ধাপ ১-২ static regression (0012/0013 + API tenant context)।

আসল DB আচরণের প্রমাণ: backend/tests/tenant_rls_pentest.sh (VPS test DB)।
এখানে ফাইলের নিয়মগুলো যাতে ভবিষ্যৎ edit-এ চুপচাপ না ভাঙে।
"""

import sys
import unittest
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND / "api"))
import app  # noqa: E402


def read(rel):
    return (BACKEND / rel).read_text(encoding="utf-8")


class TestMigration0012(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0012_tenant_registry.sql")

    def test_tenants_registry_adiba_only_seed(self):
        self.assertIn("CREATE TABLE IF NOT EXISTS tenants", self.sql)
        self.assertIn("'adiba', 'Adiba', 'Alex', 'alex', 'active'",
                      self.sql)
        self.assertNotIn("'brother'", self.sql)

    def test_tenant_id_not_null_default_fk(self):
        self.assertIn("tenant_id TEXT ", self.sql)
        self.assertIn("NOT NULL DEFAULT", self.sql)
        self.assertIn("REFERENCES tenants(slug) ON DELETE RESTRICT",
                      self.sql)

    def test_composite_fk_cross_match_impossible(self):
        self.assertIn("FOREIGN KEY (tenant_id, %I) REFERENCES %I "
                      "(tenant_id, %I)", self.sql)
        self.assertIn("SET NULL (' || quote_ident(r.fk_col) || ')'",
                      self.sql)

    def test_sharing_grant_alex_approval_expiry_revoke_audit(self):
        for token in ("tenant_sharing_grants", "grantee_tenant_id",
                      "scope_table", "'read','analysis','export'",
                      "CHECK (approved_by = 'Alex')",
                      "expires_at       TIMESTAMPTZ NOT NULL",
                      "revoked_at", "TENANT_GRANT_CREATED",
                      "TENANT_GRANT_REVOKED",
                      "sharing_grant_delete_forbidden"):
            self.assertIn(token, self.sql)

    def test_down_migration_exists(self):
        down = read("migrations/0012_tenant_registry_down.sql")
        self.assertIn("DROP TABLE IF EXISTS tenants", down)


class TestMigration0013(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.sql = read("migrations/0013_tenant_rls.sql")

    def test_force_rls_all_tables(self):
        self.assertIn("ENABLE ROW LEVEL SECURITY", self.sql)
        self.assertIn("FORCE ROW LEVEL SECURITY", self.sql)
        for t in ("tenants", "tenant_sharing_grants", "schema_migrations"):
            self.assertIn(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
                          self.sql)

    def test_membership_bound_tenant_wall(self):
        self.assertIn("'tenant_' || p_tenant", self.sql)
        self.assertIn("pg_has_role(session_user::text, rolname, 'MEMBER')",
                      self.sql)

    def test_grant_aware_select_only(self):
        self.assertIn("tenant_select_grant", self.sql)
        self.assertIn("g.scope_table IN (%L, ''*'')", self.sql)
        self.assertIn("g.revoked_at IS NULL", self.sql)
        self.assertIn("g.expires_at > now()", self.sql)
        # grant policy শুধু FOR SELECT; insert/update/delete-এ grant নয়
        self.assertNotIn("tenant_insert_grant", self.sql)
        self.assertNotIn("tenant_update_grant", self.sql)
        self.assertIn("IS DISTINCT FROM ''on''", self.sql)

    def test_policy_inline_initplan_not_per_row_function(self):
        # per-row function call 60k row-এ ~17s ছিল; inline InitPlan বাধ্যতামূলক
        self.assertNotIn("app_can_read_row", self.sql)
        self.assertNotIn("app_can_write_row", self.sql)
        self.assertIn("ARRAY(SELECT g.grantor_tenant_id", self.sql)

    def test_owner_view_role_gated_read_only(self):
        self.assertIn("adiba_owner_view", self.sql)
        self.assertIn("owner_view_read_only", self.sql)

    def test_definer_doors_tenant_aware(self):
        for fn in ("submit_decision", "submit_chat_message",
                   "mark_chat_read", "submit_attention_action"):
            self.assertIn(fn, self.sql)
        self.assertIn("tenant_required", self.sql)
        self.assertIn("ON CONFLICT (tenant_id, item_id)", self.sql)
        self.assertIn("ON CONFLICT (tenant_id, event_key)", self.sql)

    def test_roles_precondition_fail_closed(self):
        self.assertIn("setup_tenant_roles.sh", self.sql)

    def test_down_migration_exists(self):
        down = read("migrations/0013_tenant_rls_down.sql")
        self.assertIn("NO FORCE ROW LEVEL SECURITY", down)


class TestRunnerAndRoles(unittest.TestCase):
    def test_runner_includes_0012_0013_in_order(self):
        runner = read("migrations/apply_migrations.py")
        self.assertLess(runner.index('"0011"'), runner.index('"0012"'))
        self.assertLess(runner.index('"0012"'), runner.index('"0013"'))

    def test_setup_roles_nologin_nobypass(self):
        sh = read("deploy/setup_tenant_roles.sh")
        self.assertIn("NOLOGIN NOSUPERUSER NOBYPASSRLS", sh)
        self.assertIn("GRANT tenant_adiba TO adiba_api", sh)
        # ধাপ ৪: adiba_api owner_view সদস্য, কিন্তু GUC owner-kind
        # gate ছাড়া on হয় না (0015)
        self.assertIn("GRANT adiba_owner_view TO adiba_api", sh)
        self.assertIn("GRANT tenant_brother TO adiba_api", sh)


class TestApiTenantContext(unittest.TestCase):
    def test_api_tenant_is_adiba(self):
        self.assertEqual(app.API_TENANT, "adiba")

    def test_set_tenant_context_is_local_and_owner_off(self):
        calls = []

        class Cur:
            def execute(self, sql, params=None):
                calls.append((sql, params))

        app._set_tenant_context(Cur())
        sql, params = calls[0]
        self.assertIn("set_config('app.tenant_id', %s, true)", sql)
        # ধাপ ৪: owner_view param, default off (owner-kind gate-এই on)।
        self.assertIn("set_config('app.owner_view', %s, true)", sql)
        self.assertIn("set_config('app.actor', %s, true)", sql)
        self.assertEqual(params, ("adiba", "off", "Alex"))

    def test_all_db_paths_set_tenant(self):
        src = read("api/app.py")
        # principal-tenant পথ: decision/attention/cross/advanced/
        # figure/chat-reply ইত্যাদি; _run_queries/cross list view
        # context দিয়ে। Exact count brittle (নতুন endpoint-এ বদলায়)
        # — invariant: প্রতিটা DB পথ context বসায়, সংখ্যা কমে না।
        self.assertGreaterEqual(
            src.count('_set_tenant_context(cur, principal["tenant"]'), 7)
        self.assertIn("_set_tenant_context(cur, tenant_ctx,", src)
        self.assertGreaterEqual(
            src.count('_set_tenant_context(cur, API_TENANT, "Alex")'), 2)

    def test_sse_tenant_filter(self):
        src = read("api/app.py")
        self.assertIn('_sse_broadcast(note.payload, tenant)', src)
        # ধাপ ৪: owner All client ('all') সব tenant-এর event পায়।
        self.assertIn('c["tenant"] in (tenant, "all")', src)


if __name__ == "__main__":
    unittest.main()
