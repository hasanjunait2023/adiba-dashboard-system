#!/usr/bin/env bash
# pg-basebackup.sh — adiba_system daily base backup + rotation + off-VPS copy
# (Alex 2026-12-05 18:34 +06; DB audit 18:23-এর বাকি কাজ ১)
#
# কী করে:
#   1. pg_basebackup (tar+gzip, WAL stream) -> /var/lib/postgresql/basebackups/
#   2. pg_verifybackup দিয়ে যাচাই; যাচাই পাস ছাড়া final নাম পায় না
#   3. adiba-owned কপি ~/backups/postgres/basebackups/ (sha256 সহ)
#   4. Rotation: newest 7 base backup; সফল নতুন backup-এর পরই পুরনো মোছে
#   5. Off-VPS: newest 7 base + newest 7 logical dump rsync -> পুরনো VPS
#      /root/adiba-db-backup (restricted key, rrsync write-only; secret নেই)
# WAL archive retention 10 দিন (adiba-wal-cleanup) — oldest base (7 দিন)
# থেকে PITR-এর WAL যেন থাকে। ব্যর্থতা status file + nonzero exit-এ দৃশ্যমান।
set -euo pipefail
umask 077

KEEP=7
PG_BIN="/usr/lib/postgresql/16/bin"
BASE_ROOT="/var/lib/postgresql/basebackups"
MIRROR_DIR="${HOME}/backups/postgres/basebackups"
DUMP_DIR="${HOME}/backups/postgres"
OFFVPS_STAGE="${HOME}/backups/postgres/offvps-mirror"
STATUS_FILE="${HOME}/backups/postgres/basebackup-status.txt"
# Ops probe marker (app user পড়তে পারে; backup dir 700)। Fail হলেও
# এখানে FAIL লিখতে হবে — নইলে পুরনো OK marker 26h stale threshold
# পর্যন্ত dashboard-এ ভুয়া ok দেখায় (2026-12-05 fix)।
MARKER="${ADIBA_BACKUP_MARKER:-/var/lib/adiba-monitoring/backup-status.txt}"
OFFVPS_HOST="root@72.62.228.196"
SSH_OPTS=(-i "${HOME}/.ssh/adiba_offvps_ed25519" -o BatchMode=yes
          -o StrictHostKeyChecking=yes
          -o "UserKnownHostsFile=${HOME}/.ssh/known_hosts_offvps"
          -o ConnectTimeout=15)

# Status line status file + marker দুটোতেই (probe format: "OK|FAIL <iso> ...")।
_FAIL_WRITTEN=0
write_status() {
  mkdir -p "$(dirname "${STATUS_FILE}")" "$(dirname "${MARKER}")" 2>/dev/null || true
  echo "$1" > "${STATUS_FILE}" 2>/dev/null || true
  echo "$1" > "${MARKER}" 2>/dev/null && chmod 644 "${MARKER}" 2>/dev/null || true
}
fail() {
  _FAIL_WRITTEN=1
  write_status "FAIL $(date -Is) $*"
  echo "base backup FAILED: $*" >&2
  exit 1
}
# fail() ছাড়া অন্য যেকোনো command ব্যর্থ হলেও (set -e) marker-এ FAIL —
# পুরনো OK যেন থেকে না যায়।
on_err() {
  local rc="$1"
  if [ "${_FAIL_WRITTEN}" = "0" ]; then
    _FAIL_WRITTEN=1
    write_status "FAIL $(date -Is) basebackup exit=${rc}"
    echo "base backup FAILED: exit=${rc}" >&2
  fi
  exit "${rc}"
}
trap 'on_err $?' ERR

mkdir -p "${MIRROR_DIR}" "${OFFVPS_STAGE}/base" "${OFFVPS_STAGE}/dump"
chmod 700 "${HOME}/backups" "${DUMP_DIR}" "${MIRROR_DIR}" "${OFFVPS_STAGE}"

# একসঙ্গে দুটি run নয়
exec 9>"${DUMP_DIR}/.basebackup.lock"
flock -n 9 || { echo "আরেকটি base backup চলছে — বাদ"; exit 0; }

STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="base-${STAMP}"
TMP_DIR="${BASE_ROOT}/.${NAME}.tmp"
FINAL_DIR="${BASE_ROOT}/${NAME}"

sudo install -d -o postgres -g postgres -m 700 "${BASE_ROOT}"
sudo rm -rf "${TMP_DIR}"

sudo -u postgres "${PG_BIN}/pg_basebackup" -h /var/run/postgresql \
  -D "${TMP_DIR}" -Ft -z -X stream -c fast \
  -l "adiba daily base ${STAMP}" || fail "pg_basebackup"
# pg_verifybackup tar format সরাসরি পড়ে না — extract করে যাচাই
# (2026-12-05 প্রথম run-এ ধরা পড়েছে; extract-verify PASS প্রমাণিত)।
VERIFY_DIR="${BASE_ROOT}/.verify-tmp"
sudo rm -rf "${VERIFY_DIR}"
sudo -u postgres bash -c "
  mkdir -p '${VERIFY_DIR}/pg_wal' &&
  tar -xzf '${TMP_DIR}/base.tar.gz' -C '${VERIFY_DIR}' &&
  tar -xzf '${TMP_DIR}/pg_wal.tar.gz' -C '${VERIFY_DIR}/pg_wal' &&
  cp '${TMP_DIR}/backup_manifest' '${VERIFY_DIR}/' &&
  '${PG_BIN}/pg_verifybackup' '${VERIFY_DIR}'" > /dev/null \
  || fail "pg_verifybackup"
sudo rm -rf "${VERIFY_DIR}"
sudo mv "${TMP_DIR}" "${FINAL_DIR}"

# adiba-owned কপি (off-VPS rsync-এর উৎস) + sha256
rm -rf "${MIRROR_DIR}/${NAME}"
sudo cp -a "${FINAL_DIR}" "${MIRROR_DIR}/${NAME}"
sudo chown -R "$(id -un):$(id -gn)" "${MIRROR_DIR}/${NAME}"
chmod 700 "${MIRROR_DIR}/${NAME}"
chmod 600 "${MIRROR_DIR}/${NAME}"/*
(cd "${MIRROR_DIR}/${NAME}" && sha256sum base.tar.gz pg_wal.tar.gz \
  backup_manifest > SHA256SUMS)

# Rotation (নতুন verified backup-এর পরই): newest KEEP রাখো
rotate() {  # $1=dir $2=sudo-prefix-or-empty
  local dir="$1" sudo_cmd="$2" name
  # glob নয়: BASE_ROOT postgres-owned 700, adiba shell glob expand হয় না
  # (2026-12-05 প্রথম run-এ ধরা পড়েছে) — ls + grep পথ।
  # shellcheck disable=SC2086
  $sudo_cmd ls -1 "${dir}" | grep -E '^base-[0-9]' | sort -r \
    | tail -n +$((KEEP + 1)) \
    | while read -r name; do
        # shellcheck disable=SC2086
        $sudo_cmd rm -rf "${dir}/${name}"
      done
}
rotate "${BASE_ROOT}" "sudo"
rotate "${MIRROR_DIR}" ""

# Off-VPS staging: newest KEEP base + dump (hardlink, জায়গা বাঁচে)
rm -rf "${OFFVPS_STAGE}/base" "${OFFVPS_STAGE}/dump"
mkdir -p "${OFFVPS_STAGE}/base" "${OFFVPS_STAGE}/dump"
ls -1d "${MIRROR_DIR}"/base-* | sort -r | head -n "${KEEP}" \
  | while read -r d; do cp -al "${d}" "${OFFVPS_STAGE}/base/"; done
# শুধু daily dump (adiba_system-YYYYMMDD-HHMMSS.dump): pre/post-migration
# ad-hoc dump newest-7 slot খেয়ে daily retention কমিয়ে দিত
# (2026-12-06 যাচাই: pre0016 dump sha256 ছাড়াই mirror-এ ছিল)।
ls -1t "${DUMP_DIR}"/adiba_system-[0-9]*.dump 2>/dev/null | head -n "${KEEP}" \
  | while read -r f; do
      cp -al "${f}" "${OFFVPS_STAGE}/dump/"
      [ -f "${f}.sha256" ] && cp -al "${f}.sha256" "${OFFVPS_STAGE}/dump/"
    done
date -Is > "${OFFVPS_STAGE}/LAST-SYNC.txt"

OFFVPS="ok"
# rrsync restricted root-ই /root/adiba-db-backup — dest "." (নাম দিলে
# nested adiba-db-backup/adiba-db-backup হয়; 2026-12-05 প্রথম run প্রমাণ)
rsync -a --delete -e "ssh ${SSH_OPTS[*]}" \
  "${OFFVPS_STAGE}/" "${OFFVPS_HOST}:." \
  || OFFVPS="FAILED"

SIZE="$(du -sb "${MIRROR_DIR}/${NAME}" | cut -f1)"
write_status "OK $(date -Is) ${NAME} bytes=${SIZE} keep=${KEEP} offvps=${OFFVPS}"
echo "base backup ok: ${NAME} (${SIZE} bytes), off-VPS=${OFFVPS}"
[ "${OFFVPS}" = "ok" ] || fail "off-VPS rsync (base backup নিজে ঠিক আছে)"
