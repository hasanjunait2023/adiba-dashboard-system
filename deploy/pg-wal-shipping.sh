#!/usr/bin/env bash
# pg-wal-shipping.sh — off-VPS WAL shipping (Mama Batch-04 PASS WITH
# CONDITIONS; plan OFFVPS-WAL-SHIPPING-PREP-RESTORE-DRILL-PLAN-2026-12-06).
# archive_command অছোঁয়া: 15m timer WAL archive থেকে completed segment
# gzip করে offvps-mirror/wal stage-এ রাখে, restricted rrsync পথে
# পুরনো VPS wal/ subdir-এ পাঠায়। খরচ নেই (বিদ্যমান VPS+key)।
# Rollback: systemctl disable --now adiba-wal-shipping.timer
set -euo pipefail
umask 077

WAL_ARCHIVE="/var/lib/postgresql/wal-archive"
STAGE="/home/adiba/backups/postgres/offvps-mirror/wal"
MARKER="/home/adiba/backups/postgres/offvps-mirror/LAST-WAL-SYNC.txt"
STATUS="/home/adiba/backups/postgres/wal-shipping-status.txt"
OFFVPS_HOST="root@72.62.228.196"
SSH_OPTS=(-i "/home/adiba/.ssh/adiba_offvps_ed25519" -o BatchMode=yes
          -o StrictHostKeyChecking=yes
          -o "UserKnownHostsFile=/home/adiba/.ssh/known_hosts_offvps"
          -o ConnectTimeout=15)
RETENTION_DAYS=10

mkdir -p "${STAGE}"
fail() { echo "FAIL $(date -Is) $*" > "${STATUS}"; echo "wal-shipping FAILED: $*" >&2; exit 1; }

# Completed segment only (24-hex নাম; .partial/.backup বাদ), যেগুলো
# stage-এ নেই সেগুলো gzip (parallel, .tmp -> atomic rename)
export STAGE
ls "${WAL_ARCHIVE}" | grep -E '^[0-9A-F]{24}$' | while read -r f; do
  [ -f "${STAGE}/${f}.gz" ] || echo "${f}"
done | xargs -r -P 4 -I{} bash -c '
  gzip -c "/var/lib/postgresql/wal-archive/{}" > "${STAGE}/{}.gz.tmp" \
    && mv "${STAGE}/{}.gz.tmp" "${STAGE}/{}.gz"' \
  || fail "gzip stage"

# Retention: stage-এ 10 দিনের পুরনো .gz prune (local archive নিয়মের সমান;
# rsync --delete remote-এও prune পৌঁছায়; oldest base 7 দিন < 10 দিন)
find "${STAGE}" -name '*.gz' -mtime +"${RETENTION_DAYS}" -delete

COUNT="$(ls "${STAGE}" | grep -cE '^[0-9A-F]{24}\.gz$' || true)"
LATEST="$(ls "${STAGE}" | grep -E '^[0-9A-F]{24}\.gz$' | sort | tail -1 || true)"
[ "${COUNT}" -gt 0 ] || fail "stage empty"

rsync -a --delete --stats -e "ssh ${SSH_OPTS[*]}" \
  "${STAGE}/" "${OFFVPS_HOST}:wal/" > /tmp/wal-shipping-rsync.log 2>&1 \
  || fail "rsync wal/ (log /tmp/wal-shipping-rsync.log)"

echo "$(date -Is) count=${COUNT} latest=${LATEST}" > "${MARKER}"
rsync -a -e "ssh ${SSH_OPTS[*]}" "${MARKER}" "${OFFVPS_HOST}:LAST-WAL-SYNC.txt" \
  || fail "rsync marker"

chown -R adiba:adiba "${STAGE}" "${MARKER}" 2>/dev/null || true
echo "OK $(date -Is) count=${COUNT} latest=${LATEST}" > "${STATUS}"
chown adiba:adiba "${STATUS}" 2>/dev/null || true
echo "wal-shipping ok count=${COUNT} latest=${LATEST}"
grep -E "Number of files|Total transferred" /tmp/wal-shipping-rsync.log || true
