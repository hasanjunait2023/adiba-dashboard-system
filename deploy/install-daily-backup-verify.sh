#!/usr/bin/env bash
# install-daily-backup-verify.sh — দৈনিক backup verify timer চালু (2026-12-05 প্রস্তুতি)।
# GATE: 2026-12-06 03:50 one-shot verify PASS হওয়ার পরেই চালানো যাবে।
# Guard: verify log-এর শেষ verdict PASS না হলে refuse (FAIL হলে আগে
# BLOCKER-LOG + Alex alert, নিজে backup আবার চালানো নয়)।
# নতুন VPS-এ adiba user হিসেবে চালাতে হবে। --dry-run: কিছু বদলায় না।
# Rollback: systemctl --user disable --now adiba-backup-verify.timer
set -euo pipefail

DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

LOG="${ADIBA_BACKUP_VERIFY_LOG:-/var/lib/adiba-monitoring/backup-verify.log}"
DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

LAST_VERDICT="$(grep -E '^(PASS|FAIL) ' "$LOG" 2>/dev/null | tail -n 1 || true)"
echo "শেষ verify verdict: ${LAST_VERDICT:-<log নেই>}"
case "$LAST_VERDICT" in
  PASS\ *) ;;
  *) echo "REFUSE: শেষ verdict PASS নয় — দৈনিক timer এখন চালু করা যাবে না।" >&2; exit 1 ;;
esac
# Manual PASS (max-age override) দিয়ে চালু নয়: প্রথম automatic run
# 2026-12-06 03:50 +06-এর পরের PASS লাগবে।
MIN_PASS_ISO="${ADIBA_BACKUP_VERIFY_MIN_PASS_ISO:-2026-12-06T03:50:00+06:00}"
VERDICT_EPOCH="$(date -d "$(awk '{print $2}' <<<"$LAST_VERDICT")" +%s 2>/dev/null || echo 0)"
MIN_EPOCH="$(date -d "$MIN_PASS_ISO" +%s)"
if [ "$VERDICT_EPOCH" -lt "$MIN_EPOCH" ]; then
  echo "REFUSE: PASS-টা $MIN_PASS_ISO-এর আগের (manual?) — automatic 03:50 PASS ছাড়া চালু নয়।" >&2
  exit 1
fi

for unit in adiba-backup-verify.service adiba-backup-verify.timer; do
  [ -f "$DEPLOY_DIR/$unit" ] || { echo "REFUSE: $DEPLOY_DIR/$unit নেই" >&2; exit 1; }
done
[ -x "$DEPLOY_DIR/backup-verify.sh" ] || { echo "REFUSE: backup-verify.sh executable নয়" >&2; exit 1; }

if [ "$DRY_RUN" = "1" ]; then
  echo "DRY-RUN OK: $UNIT_DIR-এ দুই unit copy + daemon-reload + enable --now adiba-backup-verify.timer হতো। কিছু বদলায়নি।"
  exit 0
fi

mkdir -p "$UNIT_DIR"
cp "$DEPLOY_DIR/adiba-backup-verify.service" "$DEPLOY_DIR/adiba-backup-verify.timer" "$UNIT_DIR/"
systemctl --user daemon-reload
systemctl --user enable --now adiba-backup-verify.timer
systemctl --user list-timers adiba-backup-verify.timer --no-pager
echo "OK: দৈনিক backup verify চালু (প্রতিদিন 03:50 Asia/Dhaka)।"
echo "সঙ্গে agent cron দৈনিক 03:55 বসাতে হবে (log পড়ে FAIL হলে board blocked + BLOCKER-LOG + Alex alert)।"
