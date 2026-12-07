#!/usr/bin/env bash
# onboard_brother.sh — A-to-Z ধাপ ৫ Brother onboarding (নতুন VPS-এ
# root/sudo দিয়ে; idempotent)। Hermes live pattern অনুসরণ।
#
# Alex সংশোধন: Brother read-only নয় — নিজের ঘরে লেখা হ্যাঁ
# (read:own, write:own, decision:submit, brain:read,
# brain:write-inbox); অন্যের data শুধু Alex approval grant-এ।
# Token এখানে issue হয় না — raw শুধু PC-র
# C:\Users\hp\AdibaPrivate\brother-agent-access.txt-তে যাবে,
# আলাদা নিরাপদ ধাপে (chat/log/report-এ raw নয়)।
#
# পূর্বশর্ত: setup_tenant_roles.sh (tenant_brother role) + migration
# 0016। এই script: tenant+agent+space/list+প্রথম task+Brain folder।
set -euo pipefail

sudo -u adiba psql -h /var/run/postgresql -d adiba_system \
    -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO tenants(slug, display_name, owner_name, kind, status)
VALUES ('brother', 'Brother', 'Alex', 'family', 'active')
ON CONFLICT (slug) DO UPDATE
    SET display_name = EXCLUDED.display_name,
        kind = EXCLUDED.kind, updated_at = now();

INSERT INTO agents(tenant_id, agent_key, name, team_key, kind, status)
VALUES ('brother', 'brother', 'Brother Agent', NULL, 'family-agent',
        'active')
ON CONFLICT (tenant_id, agent_key) DO UPDATE
    SET name = EXCLUDED.name, kind = EXCLUDED.kind,
        status = 'active', updated_at = now();

INSERT INTO spaces(tenant_id, space_key, name, description, sort_order,
                   created_by)
VALUES ('brother', 'brother', 'Brother', 'Brother tenant space', 0,
        'Adiba')
ON CONFLICT (tenant_id, space_key) DO NOTHING;

INSERT INTO lists(tenant_id, list_key, space_id, name, description,
                  sort_order, created_by)
SELECT 'brother', 'brother-main', id, 'Brother Main',
       'Brother tenant task list', 0, 'Adiba'
  FROM spaces WHERE tenant_id = 'brother' AND space_key = 'brother'
ON CONFLICT (tenant_id, list_key) DO NOTHING;

INSERT INTO tasks(tenant_id, task_key, list_id, title, description,
                  status, assignee_agent, device, gate, priority,
                  created_by)
SELECT 'brother', 'brother-welcome-20261205', id,
       'স্বাগতম: নিজের board + Brain পরিচিতি',
       'Brother tenant live। নিজের space/list/Brain folder '
       '(tenants/brother/) ব্যবহার করুন; অন্য tenant-এর data '
       'শুধু Alex approval grant-এ। Cross-task এলে accept/reject '
       'আপনার সিদ্ধান্ত।',
       'পাওয়া', 'brother', 'pc', 'none', 'normal', 'Adiba'
  FROM lists WHERE tenant_id = 'brother' AND list_key = 'brother-main'
ON CONFLICT (tenant_id, task_key) DO NOTHING;
SQL

# Brain folder: vault working copy-তে tenants/brother/ + inbox + MOC
# (overwrite নয়; brain inbox sync timer commit+push করবে)।
VAULT="${VAULT_DIR:-/home/adiba/second-brain-vault}"
if [ -d "$VAULT/tenants" ]; then
    sudo -u adiba mkdir -p "$VAULT/tenants/brother/inbox"
    if [ ! -e "$VAULT/tenants/brother/00-Brother Tenant MOC.md" ]; then
        sudo -u adiba tee \
            "$VAULT/tenants/brother/00-Brother Tenant MOC.md" \
            >/dev/null <<'MD'
# Brother Tenant MOC

Brother tenant-এর নিজের second brain (`tenants/brother/`)।
নিজের note এখানে; নতুন note `inbox/` দিয়ে আসে
(brain:write-inbox)। অন্য tenant-এর folder দেখা যায় না —
shared/ শুধু পড়া, লেখা Alex/Adiba অনুমোদনে।
MD
    fi
    if [ ! -e "$VAULT/tenants/brother/inbox/00-Brother Inbox MOC.md" ]; then
        sudo -u adiba tee \
            "$VAULT/tenants/brother/inbox/00-Brother Inbox MOC.md" \
            >/dev/null <<'MD'
# Brother Inbox MOC

API/MCP দিয়ে আসা নতুন note প্রথমে এখানে পড়ে।
MD
    fi
    echo "Brain folder ঠিক আছে: tenants/brother/ + inbox/ + MOC"
else
    echo "সতর্কতা: vault নেই ($VAULT) — Brain folder বাদ" >&2
fi

echo "Brother onboarding ঠিক আছে: tenant/agent/space/list/task (token আলাদা নিরাপদ ধাপে)"
