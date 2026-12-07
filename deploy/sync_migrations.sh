#!/usr/bin/env bash
# Migrations deploy-sync (2026-12-07, board
# backend-migrations-deploysync-20261207)।
#
# কেন: deploy_dashboard.sh শুধু api/ ফাইল sync করত; migrations
# folder+runner কোনো deploy পথেই ছিল না, তাই DB 0109 পর্যন্ত
# applied হলেও VPS deploy copy 0101/0105-এ stale ছিল (ledger
# checker PASS WITH CONDITIONS-এর condition)।
#
# কী করে: local backend/migrations/ (সব .sql + apply_migrations.py
# সহ) দুই VPS deploy copy-তে rsync, তারপর drift guard
# (migrations_drift_guard.py) — deploy copy বনাম DB applied
# mismatch হলে exit 2 ALARM, নীরব নয়। Migration APPLY করে না;
# apply আগের মতোই আলাদা ধাপ (runner), এই script শুধু copy sync।
# --delete নয়: VPS-এর .bak/test ফাইল মুছবে না।
#
# ব্যবহার:
#   bash backend/deploy/sync_migrations.sh            # sync + guard
#   bash backend/deploy/sync_migrations.sh --check    # শুধু guard
#   bash backend/deploy/sync_migrations.sh --dry-run  # rsync -n + guard
# deploy_dashboard.sh প্রতিটা deploy-এ এটা চালায় (dry-run-এ --check)।
set -euo pipefail

VPS="root@77.216.198.68"
KEY="/home/hatch/.ssh/adiba_vps2"
SSH_OPTS="-o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/home/hatch/.ssh/known_hosts -o ConnectTimeout=15"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOCAL_DIR="$(cd "$SCRIPT_DIR/../migrations" && pwd)"
DEPLOY_DIRS="/home/adiba/adiba-backend/migrations /opt/adiba-backend/migrations"
MODE="sync"
case "${1:-}" in
  --check) MODE="check" ;;
  --dry-run) MODE="dry-run" ;;
  "") ;;
  *) echo "REFUSE: অজানা option '$1' (--check|--dry-run)" >&2; exit 2 ;;
esac

if [ "$MODE" != "check" ]; then
  # Parallel sync interleave নয় (deploy lock-এর মতোই আলাদা lock)।
  exec 8>/tmp/adiba-sync-migrations.lock
  flock -w 300 8 || { echo "FAIL: migrations sync lock পাওয়া যায়নি" >&2; exit 1; }
  RSYNC_FLAGS=(-az --exclude '__pycache__' --exclude '*.pyc'
               --chmod=F640 --chown=adiba:adiba)
  [ "$MODE" = "dry-run" ] && RSYNC_FLAGS+=(-n -i)
  for d in $DEPLOY_DIRS; do
    echo "migrations sync: $LOCAL_DIR/ -> $VPS:$d/"
    rsync "${RSYNC_FLAGS[@]}" -e "ssh -i $KEY $SSH_OPTS" \
      "$LOCAL_DIR/" "$VPS:$d/"
  done
  [ "$MODE" = "dry-run" ] && echo "DRY-RUN: উপরের itemize-ই বদলাত, কিছু লেখা হয়নি।"
fi

# Drift guard সব mode-এই: sync-এর পরেও mismatch থাকলে (যেমন repo
# DB-র পেছনে) স্পষ্ট ALARM + exit 2 — deploy এগোবে না।
python3 "$SCRIPT_DIR/migrations_drift_guard.py"
