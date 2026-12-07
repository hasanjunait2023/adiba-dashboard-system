#!/usr/bin/env bash
# PITR restore test (2026-12-05): newest base backup + WAL archive ->
# isolated instance port 5433, socket /tmp. Live DB untouched.
set -euo pipefail
BASE="/var/lib/postgresql/basebackups/$(sudo ls -1 /var/lib/postgresql/basebackups | grep -E '^base-[0-9]' | sort | tail -1)"
DIR=/var/lib/postgresql/pitr-test
echo "BASE=${BASE}"
sudo rm -rf "${DIR}"
sudo install -d -o postgres -g postgres -m 700 "${DIR}"
sudo -u postgres bash -c "
  tar -xzf '${BASE}/base.tar.gz' -C '${DIR}'
  mkdir -p '${DIR}/pg_wal'
  tar -xzf '${BASE}/pg_wal.tar.gz' -C '${DIR}/pg_wal'
  rm -f '${DIR}/postgresql.conf' '${DIR}/pg_hba.conf' '${DIR}/pg_ident.conf'
  cat > '${DIR}/postgresql.conf' <<'CONF'
port = 5433
listen_addresses = ''
unix_socket_directories = '/tmp'
archive_mode = off
wal_level = replica
max_wal_senders = 10
restore_command = 'cp /var/lib/postgresql/wal-archive/%f %p'
recovery_target_action = 'promote'
CONF
  printf 'local all all trust\n' > '${DIR}/pg_hba.conf'
  : > '${DIR}/postgresql.auto.conf'
  touch '${DIR}/recovery.signal'
  chmod 700 '${DIR}'
"
sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D "${DIR}" \
  -l "${DIR}/pitr-test.log" -w -t 120 start
echo "--- recovery log tail ---"
sudo tail -n 15 "${DIR}/pitr-test.log"
sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D "${DIR}" -w promote
echo "--- restored DB checks ---"
psql -h /tmp -p 5433 -U postgres -d adiba_system -Atc "
  SELECT 'tasks=' || count(*) FROM tasks;
  SELECT 'done=' || count(*) FROM tasks WHERE status='সম্পন্ন';
  SELECT 'migrations=' || count(*) FROM schema_migrations;
  SELECT 'latest_migration=' || version FROM schema_migrations
    ORDER BY applied_at DESC LIMIT 1;
  SELECT 'force_rls_tables=' || count(*) FROM pg_class
    WHERE relnamespace='public'::regnamespace AND relforcerowsecurity;
  SELECT 'in_recovery=' || pg_is_in_recovery();
  SELECT 'done_completed_null=' || count(*) FROM tasks
    WHERE status='সম্পন্ন' AND completed_at IS NULL;"
sudo -u postgres /usr/lib/postgresql/16/bin/pg_ctl -D "${DIR}" -w stop
sudo rm -rf "${DIR}"
echo "PITR_TEST_DONE cleanup_ok"
