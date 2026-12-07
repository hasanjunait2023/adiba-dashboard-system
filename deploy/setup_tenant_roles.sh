#!/usr/bin/env bash
# setup_tenant_roles.sh — A-to-Z ধাপ ২ পূর্বশর্ত (নতুন VPS-এ sudo দিয়ে)
# Cluster-level role migration (adiba) তৈরি করতে পারে না, তাই আলাদা
# ops script (setup_api_user.sh-এর ধাঁচ)। Idempotent।
#
# Role নকশা (সব NOLOGIN, NOSUPERUSER, NOBYPASSRLS):
#   adiba_ops        — ops bypass policy-র সদস্য (adiba account)
#   adiba_owner_view — Alex All view (read-only policy); ধাপ ৪ থেকে
#                      adiba_api সদস্য, কিন্তু app.owner_view GUC API
#                      শুধু Alex owner cookie session-এ 'on' বসায়
#                      (owner-kind gate; agent token-এ কখনো নয়)।
#                      GUC off থাকলে membership কোনো row খোলে না।
#   tenant_<slug>    — প্রতি tenant-এর সদস্যপদ (adiba/hermes/brother);
#                      adiba_api + adiba সদস্য (Hermes live pattern)।
#                      API GUC token-এর tenant থেকে বাঁধে; membership
#                      একা অন্য tenant খোলে না। নতুন tenant-এ এখানে
#                      slug যোগ করতে হবে। 0032 থেকে admin_create_tenant
#                      দরজা নিজেই role তৈরি করে (adiba CREATEROLE,
#                      নিচে grant); এই script fallback/repair।
# কোনো password নেই, কোনো LOGIN role তৈরি হয় না।
set -euo pipefail

sudo -u postgres psql -d adiba_system -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$
DECLARE r TEXT;
BEGIN
    FOREACH r IN ARRAY ARRAY['adiba_ops','adiba_owner_view',
                             'tenant_adiba','tenant_hermes',
                             'tenant_brother','tenant_sara',
                             'tenant_zara']
    LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', r);
        END IF;
        EXECUTE format(
            'ALTER ROLE %I NOLOGIN NOSUPERUSER NOBYPASSRLS '
            'NOCREATEDB NOCREATEROLE NOREPLICATION', r);
    END LOOP;
END $$;
GRANT adiba_ops TO adiba;
GRANT adiba_owner_view TO adiba;
GRANT tenant_adiba TO adiba;
GRANT tenant_adiba TO adiba_api;
GRANT tenant_hermes TO adiba;
GRANT tenant_hermes TO adiba_api;
GRANT tenant_brother TO adiba;
GRANT tenant_brother TO adiba_api;
GRANT tenant_sara TO adiba;
GRANT tenant_sara TO adiba_api;
GRANT tenant_zara TO adiba;
GRANT tenant_zara TO adiba_api;
-- 0032 অটো-সিড: definer দরজা নতুন tenant_<slug> role তৈরি+grant
-- করবে। adiba superuser/bypassrls নয়, শুধু CREATEROLE।
ALTER ROLE adiba CREATEROLE;
-- ops দেয়াল: adiba_api কখনো ops সদস্য নয়। Owner view ধাপ ৪:
-- membership আছে, কিন্তু GUC gate owner session ছাড়া on হয় না।
REVOKE adiba_ops FROM adiba_api;
GRANT adiba_owner_view TO adiba_api;
SQL
echo "tenant roles ঠিক আছে: adiba_ops/adiba_owner_view/tenant_* (NOLOGIN, NOBYPASSRLS) + adiba CREATEROLE (0032 অটো-সিড)"
