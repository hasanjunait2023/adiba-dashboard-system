#!/usr/bin/env bash
# setup_api_user.sh — M1 hardening deploy (নতুন VPS-এ sudo দিয়ে চালাতে হবে)
# Idempotent: আবার চালানো যায়।
#   1. system user adiba_api (nologin, home নেই, sudo নেই)
#   2. DB role adiba_api (LOGIN, peer auth — password নেই), শুধু SELECT grant
#   3. API code /opt/adiba-backend/api-তে (root-owned, API user শুধু পড়তে পারে)
#   4. systemd unit বসিয়ে restart + health যাচাই
set -euo pipefail

SRC="${1:-$HOME/adiba-backend}"   # workspace থেকে sync করা ফোল্ডার

# 1. OS system user
if ! id adiba_api >/dev/null 2>&1; then
    sudo useradd --system --no-create-home \
        --shell /usr/sbin/nologin adiba_api
    echo "system user adiba_api তৈরি"
else
    echo "system user adiba_api আগেই আছে"
fi
# sudo group-এ নেই নিশ্চিত করা
if id -nG adiba_api | grep -qw sudo; then
    echo "ERROR: adiba_api sudo group-এ আছে — থামানো হলো" >&2
    exit 1
fi

# 2. DB role + grant (postgres superuser দিয়ে, peer auth)
sudo -u postgres psql -d adiba_system -v ON_ERROR_STOP=1 -q <<'SQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_api') THEN
        CREATE ROLE adiba_api LOGIN;
    END IF;
END $$;
ALTER ROLE adiba_api NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT CONNECT ON DATABASE adiba_system TO adiba_api;
GRANT USAGE ON SCHEMA public TO adiba_api;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM adiba_api;
GRANT SELECT ON mentors, engines, jobs TO adiba_api;
-- board table থাকলেই grant (fresh DB-তে 0003-এর আগে চালালে ভাঙবে না)
DO $$
BEGIN
    IF to_regclass('public.board_task_overview') IS NOT NULL THEN
        EXECUTE 'GRANT SELECT ON spaces, lists, tasks, subtasks, chain_events, receipts, blockers, board_task_overview TO adiba_api';
    END IF;
    -- Dashboard App (0006): decision পড়া + সরু submit function মাত্র
    IF to_regclass('public.decision_requests') IS NOT NULL THEN
        EXECUTE 'GRANT SELECT ON decision_requests, decision_responses, strategies, trading_rules, backtest_runs, journal_trades, risk_configs, approvals, decisions, audit_log, signals, order_records, position_records TO adiba_api';
        EXECUTE 'REVOKE INSERT, UPDATE, DELETE ON decision_requests, decision_responses FROM adiba_api';
        EXECUTE 'GRANT EXECUTE ON FUNCTION submit_decision(TEXT,TEXT,TEXT,TEXT) TO adiba_api';
    END IF;
END $$;
SQL
echo "DB role adiba_api: mentors/engines/jobs + board table-এ শুধু SELECT"

# 3. Code /opt-এ (API user লিখতে পারবে না)
sudo mkdir -p /opt/adiba-backend/api
sudo install -o root -g root -m 0644 "$SRC/api/app.py" \
    /opt/adiba-backend/api/app.py
# Live Task Board dashboard (থাকলে) — /board-এ serve হয়, localhost-only
for f in dashboard.html dashboard.css dashboard.js; do
    if [ -f "$SRC/api/$f" ]; then
        sudo install -o root -g root -m 0644 "$SRC/api/$f" \
            "/opt/adiba-backend/api/$f"
    fi
done
echo "API code /opt/adiba-backend/api/app.py-তে বসানো"

# 4. systemd unit + restart + health
sudo install -o root -g root -m 0644 "$SRC/api/adiba-backend-api.service" \
    /etc/systemd/system/adiba-backend-api.service
sudo systemctl daemon-reload
sudo systemctl enable adiba-backend-api >/dev/null
sudo systemctl restart adiba-backend-api
sleep 2
curl -sf http://127.0.0.1:8090/api/v1/health
echo
echo "setup_api_user সম্পন্ন"
