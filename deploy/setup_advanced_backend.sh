#!/usr/bin/env bash
# setup_advanced_backend.sh — 0017 pre/post setup (new VPS, root)।
# pre: PgBouncer install/config, worker OS/DB role, pg_stat_statements
#      preload + slow-query log (প্রয়োজনে PostgreSQL restart)।
# post: migration 0017-এর পর worker unit install/start + summary job।
# Rollback: systemctl disable --now adiba-pgbouncer adiba-job-worker;
#           app pool fallback direct DB; 0017 down migration আলাদা।
set -euo pipefail

PHASE="${1:-}"
SRC_DIR="${ADIBA_BACKEND_SRC:-/opt/adiba-backend}"
DEPLOY_DIR="$SRC_DIR/deploy"

if [ "$(id -u)" -ne 0 ]; then
  echo "REFUSE: root হিসেবে চালাও" >&2
  exit 2
fi
case "$PHASE" in
  pre|post) ;;
  *) echo "ব্যবহার: $0 pre|post" >&2; exit 2 ;;
esac
for f in pgbouncer.ini pgbouncer.hba pgbouncer.userlist \
         adiba-pgbouncer.service adiba-job-worker.service; do
  [ -f "$DEPLOY_DIR/$f" ] || { echo "REFUSE: $DEPLOY_DIR/$f নেই" >&2; exit 2; }
done

if [ "$PHASE" = "pre" ]; then
  export DEBIAN_FRONTEND=noninteractive
  if ! command -v pgbouncer >/dev/null 2>&1; then
    apt-get update -qq
    apt-get install -y -qq pgbouncer >/dev/null
  fi
  # Package-এর default service আমাদের socket-only unit-এর সঙ্গে দ্বন্দ্ব
  # করবে; বন্ধ করে নিজের unit-ই একমাত্র PgBouncer রাখো।
  systemctl disable --now pgbouncer >/dev/null 2>&1 || true

  if ! id adiba_worker >/dev/null 2>&1; then
    useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin \
      adiba_worker
  fi

  install -d -o root -g adiba_api -m 0750 /etc/adiba-pgbouncer
  install -o root -g adiba_api -m 0640 \
    "$DEPLOY_DIR/pgbouncer.ini" /etc/adiba-pgbouncer/pgbouncer.ini
  install -o root -g adiba_api -m 0640 \
    "$DEPLOY_DIR/pgbouncer.hba" /etc/adiba-pgbouncer/pgbouncer.hba
  install -o root -g adiba_api -m 0640 \
    "$DEPLOY_DIR/pgbouncer.userlist" /etc/adiba-pgbouncer/userlist.txt
  install -o root -g root -m 0644 \
    "$DEPLOY_DIR/adiba-pgbouncer.service" \
    /etc/systemd/system/adiba-pgbouncer.service

  # Worker DB role: login peer-auth, tenant_adiba + owner_view (summary
  # aggregate read-only), pg_stat_scan_tables (ANALYZE)। Table write
  # সরাসরি নয় — 0017 definer দরজা।
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d adiba_system <<'SQL'
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'adiba_worker') THEN
        CREATE ROLE adiba_worker LOGIN NOSUPERUSER NOBYPASSRLS
            NOCREATEDB NOCREATEROLE NOREPLICATION;
    END IF;
END $$;
ALTER ROLE adiba_worker LOGIN NOSUPERUSER NOBYPASSRLS
    NOCREATEDB NOCREATEROLE NOREPLICATION;
GRANT CONNECT ON DATABASE adiba_system TO adiba_worker;
GRANT tenant_adiba TO adiba_worker;
GRANT adiba_owner_view TO adiba_worker;
GRANT pg_stat_scan_tables TO adiba_worker;
GRANT pg_read_all_stats TO adiba;
SQL

  CURRENT_PRELOAD="$(sudo -u postgres psql -X -d adiba_system -Atc \
    "SELECT current_setting('shared_preload_libraries')")"
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d adiba_system <<'SQL'
ALTER SYSTEM SET shared_preload_libraries = 'pg_stat_statements';
ALTER SYSTEM SET log_min_duration_statement = '500ms';
ALTER SYSTEM SET log_checkpoints = 'on';
ALTER SYSTEM SET log_lock_waits = 'on';
SQL
  if [ "$CURRENT_PRELOAD" != "pg_stat_statements" ]; then
    echo "PostgreSQL restart হচ্ছে (shared_preload_libraries)…"
    systemctl restart postgresql
  else
    sudo -u postgres psql -X -d adiba_system -Atc \
      "SELECT pg_reload_conf()" >/dev/null
  fi
  # Extension তৈরি superuser কাজ; migration adiba owner হিসেবে চলে।
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d adiba_system \
    -c "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" >/dev/null
  # pg_stat_statements.* GUC preload-এর পরেই চেনা যায়।
  sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d adiba_system <<'SQL'
ALTER SYSTEM SET pg_stat_statements.max = 5000;
ALTER SYSTEM SET pg_stat_statements.track = 'top';
SELECT pg_reload_conf();
SQL

  systemctl daemon-reload
  systemctl enable --now adiba-pgbouncer >/dev/null
  for _ in $(seq 1 15); do
    if sudo -u adiba_api psql -h /run/adiba-pgbouncer -p 6432 \
         -U adiba_api -d adiba_system -Atc 'SELECT 1' 2>/dev/null \
         | grep -qx 1; then
      break
    fi
    sleep 1
  done
  sudo -u adiba_api psql -h /run/adiba-pgbouncer -p 6432 \
    -U adiba_api -d adiba_system -Atc 'SELECT 1' | grep -qx 1
  echo "pre ok: PgBouncer socket pool + worker role + pg_stat preload"
  exit 0
fi

# post: migration 0017 প্রয়োগের পরেই worker চালু।
[ -f "$SRC_DIR/worker/job_worker.py" ] || {
  echo "REFUSE: $SRC_DIR/worker/job_worker.py নেই" >&2; exit 2; }
HAS_0017="$(sudo -u adiba psql -h /var/run/postgresql -d adiba_system \
  -Atc "SELECT count(*) FROM schema_migrations WHERE version='0017'")"
if [ "$HAS_0017" != "1" ]; then
  echo "REFUSE: migration 0017 এখনো apply হয়নি" >&2
  exit 2
fi
install -o root -g root -m 0644 \
  "$DEPLOY_DIR/adiba-job-worker.service" \
  /etc/systemd/system/adiba-job-worker.service
chown -R root:root "$SRC_DIR/worker"
chmod 0755 "$SRC_DIR/worker"
chmod 0644 "$SRC_DIR/worker/job_worker.py"
systemctl daemon-reload
systemctl enable --now adiba-job-worker >/dev/null
sleep 2
systemctl is-active --quiet adiba-job-worker
echo "post ok: adiba-job-worker active"
