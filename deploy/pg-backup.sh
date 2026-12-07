#!/usr/bin/env bash
# pg-backup.sh — adiba_system daily pg_dump (P12 ধাপ 2, 2026-12-05)
# Peer auth (unix socket), কোনো password নেই। Dump VPS-এর ভেতরে থাকে;
# off-VM কপি আলাদা ধাপ। সফল+যাচাইকৃত dump-এর পরই 30 দিনের পুরনো prune।
set -euo pipefail
umask 077

BACKUP_DIR="${HOME}/backups/postgres"
# Ops probe marker: fail হলে এখানে FAIL লিখতে হবে — নইলে পুরনো OK
# marker dashboard-এ ভুয়া ok দেখায় (2026-12-05 fix)।
MARKER="${ADIBA_BACKUP_MARKER:-/var/lib/adiba-monitoring/backup-status.txt}"
on_err() {
  local rc="$1"
  mkdir -p "$(dirname "${MARKER}")" 2>/dev/null || true
  echo "FAIL $(date -Is) dump exit=${rc}" > "${MARKER}" 2>/dev/null \
    && chmod 644 "${MARKER}" 2>/dev/null || true
  echo "backup FAILED: exit=${rc}" >&2
  exit "${rc}"
}
trap 'on_err $?' ERR

mkdir -p "${BACKUP_DIR}"
chmod 700 "${HOME}/backups" "${BACKUP_DIR}"

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${BACKUP_DIR}/adiba_system-${STAMP}.dump"
TMP="${OUT}.tmp"

# 0013 FORCE RLS: --enable-row-security ছাড়া pg_dump owner-এর policy-তে
# ব্যর্থ হয়। Ops session (adiba) policy-তে সব tenant দেখে, তাই dump সম্পূর্ণ।
# PGAPPNAME scoped (2026-12-07, pooling-pgappname-fix-20261207): শুধু এই
# service-এর connection-ই adiba-pg-backup নাম পায়; pooling guard-এর
# KNOWN_APP_NAMES-এ ওই নাম known, bare pg_dump এখনো unknown-app alarm।
PGAPPNAME=adiba-pg-backup pg_dump -h /var/run/postgresql -d adiba_system -Fc --enable-row-security -f "${TMP}"
pg_restore --list "${TMP}" > /dev/null
mv "${TMP}" "${OUT}"
# basename-only: absolute path থাকলে off-VPS কপিতে sha256sum -c ভাঙে
# (2026-12-06 old VPS যাচাইয়ে ধরা পড়েছে)।
(cd "${BACKUP_DIR}" && sha256sum "$(basename "${OUT}")" > "$(basename "${OUT}").sha256")

find "${BACKUP_DIR}" -name 'adiba_system-*.dump' -mtime +30 -delete
find "${BACKUP_DIR}" -name 'adiba_system-*.dump.sha256' -mtime +30 -delete

# সফল dump marker শুধু তখনই লেখে যখন marker নেই — basebackup
# status-ই প্রধান প্রমাণ; dump success যেন base FAIL ঢেকে না দেয়।
if [ ! -f "${MARKER}" ]; then
  mkdir -p "$(dirname "${MARKER}")" 2>/dev/null || true
  echo "OK $(date -Is) dump-${STAMP} bytes=$(stat -c%s "${OUT}")" \
    > "${MARKER}" 2>/dev/null \
    && chmod 644 "${MARKER}" 2>/dev/null || true
fi

echo "backup ok: ${OUT} ($(stat -c%s "${OUT}") bytes)"
