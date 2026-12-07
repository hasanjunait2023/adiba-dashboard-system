#!/usr/bin/env bash
# backup-verify.sh — automatic backup run-এর পর যাচাই (2026-12-05)।
# 03:30 dump + 03:45 basebackup-এর পর 03:50-তে one-shot timer চালায়;
# agent cron একই script চালিয়ে board/alert করে। শুধু পড়ে, backup
# ছোঁয় না। ফল log file + stdout, exit 0=PASS 1=FAIL।
# যাচাই: marker OK ও তাজা, দুই service-এর শেষ Result, WAL archive fail,
# off-VPS LAST-WAL-SYNC marker 30min-এর কম পুরনো (WAL timer 15min)।
set -uo pipefail

MARKER="${ADIBA_BACKUP_MARKER:-/var/lib/adiba-monitoring/backup-status.txt}"
LOG="${ADIBA_BACKUP_VERIFY_LOG:-/var/lib/adiba-monitoring/backup-verify.log}"
MAX_AGE_S="${ADIBA_BACKUP_VERIFY_MAX_AGE_S:-5400}"  # 90min: 03:45 run 03:50-তে ~5min পুরনো
WAL_MARKER="${ADIBA_WAL_SYNC_MARKER:-${HOME}/backups/postgres/offvps-mirror/LAST-WAL-SYNC.txt}"
WAL_MAX_AGE_S="${ADIBA_WAL_SYNC_MAX_AGE_S:-1800}"  # <30min; 15min timer-এর এক run মিস ধরবে
NOW_ISO="$(date -Is)"
FAIL_REASONS=()
DETAILS=()

# 1) Marker: OK + বয়স সীমার মধ্যে
if [ ! -r "${MARKER}" ]; then
  FAIL_REASONS+=("marker পড়া যায় না: ${MARKER}")
else
  LINE="$(tail -n 1 "${MARKER}")"
  DETAILS+=("marker: ${LINE}")
  VERDICT="$(awk '{print $1}' <<<"${LINE}")"
  STAMP="$(awk '{print $2}' <<<"${LINE}")"
  case "${VERDICT}" in
    OK) ;;
    FAIL|FAILED) FAIL_REASONS+=("marker FAIL: ${LINE}") ;;
    *) FAIL_REASONS+=("marker format অচেনা: ${LINE}") ;;
  esac
  EPOCH="$(date -d "${STAMP}" +%s 2>/dev/null || echo "")"
  if [ -z "${EPOCH}" ]; then
    FAIL_REASONS+=("marker timestamp parse হয় না: ${STAMP}")
  else
    AGE=$(( $(date +%s) - EPOCH ))
    DETAILS+=("marker_age_s=${AGE} max_age_s=${MAX_AGE_S}")
    [ "${AGE}" -le "${MAX_AGE_S}" ] \
      || FAIL_REASONS+=("marker পুরনো: ${AGE}s > ${MAX_AGE_S}s (automatic run হয়নি?)")
  fi
fi

# 2) Timer/service শেষ ফল (adiba user unit)
if [ "${ADIBA_BACKUP_VERIFY_SKIP_SYSTEMD:-0}" != "1" ]; then
  for unit in adiba-pg-backup.service adiba-pg-basebackup.service; do
    RESULT="$(systemctl --user show "${unit}" -p Result --value 2>/dev/null || echo unknown)"
    EXIT_CODE="$(systemctl --user show "${unit}" -p ExecMainStatus --value 2>/dev/null || echo unknown)"
    DETAILS+=("${unit} Result=${RESULT} ExecMainStatus=${EXIT_CODE}")
    [ "${RESULT}" = "success" ] \
      || FAIL_REASONS+=("${unit} Result=${RESULT} (success নয়)")
  done
  for timer in adiba-pg-backup.timer adiba-pg-basebackup.timer; do
    NEXT="$(systemctl --user show "${timer}" -p NextElapseUSecRealtime --value 2>/dev/null || echo unknown)"
    DETAILS+=("${timer} next=${NEXT}")
  done
fi

# 3) WAL archiver ব্যর্থতা (peer auth; না পেলে unknown, FAIL নয়)
if [ "${ADIBA_BACKUP_VERIFY_SKIP_PSQL:-0}" != "1" ]; then
  WAL="$(psql -h /var/run/postgresql -d adiba_system -tA \
    -c "SELECT archived_count || '/' || failed_count FROM pg_stat_archiver" \
    2>/dev/null || echo "")"
  if [ -n "${WAL}" ]; then
    DETAILS+=("wal archived/failed=${WAL}")
    [ "${WAL##*/}" = "0" ] || FAIL_REASONS+=("WAL archive failed_count=${WAL##*/}")
  else
    DETAILS+=("wal: unknown (psql পাওয়া যায়নি)")
  fi
fi

# 4) Off-VPS WAL sync marker: আছে + timestamp parse + বয়স <30min
# Format (pg-wal-shipping.sh): "<ISO timestamp> count=<n> latest=<segment.gz>"
if [ ! -r "${WAL_MARKER}" ]; then
  FAIL_REASONS+=("LAST-WAL-SYNC marker পড়া যায় না: ${WAL_MARKER}")
else
  WAL_LINE="$(tail -n 1 "${WAL_MARKER}")"
  DETAILS+=("wal_sync_marker: ${WAL_LINE}")
  WAL_STAMP="$(awk '{print $1}' <<<"${WAL_LINE}")"
  WAL_EPOCH="$(date -d "${WAL_STAMP}" +%s 2>/dev/null || echo "")"
  if [ -z "${WAL_EPOCH}" ]; then
    FAIL_REASONS+=("LAST-WAL-SYNC timestamp parse হয় না: ${WAL_STAMP}")
  else
    WAL_AGE=$(( $(date +%s) - WAL_EPOCH ))
    DETAILS+=("wal_sync_age_s=${WAL_AGE} wal_sync_max_age_s=${WAL_MAX_AGE_S}")
    if [ "${WAL_AGE}" -lt 0 ]; then
      FAIL_REASONS+=("LAST-WAL-SYNC timestamp ভবিষ্যতে: age=${WAL_AGE}s")
    elif [ "${WAL_AGE}" -ge "${WAL_MAX_AGE_S}" ]; then
      FAIL_REASONS+=("LAST-WAL-SYNC পুরনো: ${WAL_AGE}s >= ${WAL_MAX_AGE_S}s (WAL shipping timer থেমেছে?)")
    fi
  fi
fi

if [ "${#FAIL_REASONS[@]}" -eq 0 ]; then
  VERDICT_LINE="PASS ${NOW_ISO} backup verify ok"
  RC=0
else
  VERDICT_LINE="FAIL ${NOW_ISO} backup verify: $(IFS='; '; echo "${FAIL_REASONS[*]}")"
  RC=1
fi

mkdir -p "$(dirname "${LOG}")" 2>/dev/null || true
{
  echo "${VERDICT_LINE}"
  printf '  %s\n' "${DETAILS[@]}"
} | tee -a "${LOG}" 2>/dev/null || echo "${VERDICT_LINE}"
chmod 644 "${LOG}" 2>/dev/null || true
exit "${RC}"
