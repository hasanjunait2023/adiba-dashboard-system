#!/usr/bin/env bash
# Dashboard deploy — static-only বদলে service restart নয় (2026-12-05)।
#
# কেন: প্রতিটা deploy restart-এ SSE connection drop হতো, Alex-এর
# dashboard-এ "Disconnected" দেখাত — অথচ dashboard.js/css/html বদলাতে
# restart লাগে না, app.py static ফাইল mtime দেখে নিজে refresh করে
# (_static_entry) আর HTML-এ versioned asset URL (?v=<hash>) বসায়।
# Restart শুধু code (app.py / brain.py) বদলালে।
#
# ব্যবহার:
#   bash backend/deploy/deploy_dashboard.sh                 # সব পরিচিত ফাইল
#   bash backend/deploy/deploy_dashboard.sh dashboard.js    # নির্দিষ্ট ফাইল
#   bash backend/deploy/deploy_dashboard.sh --dry-run       # শুধু দেখাও
#   bash backend/deploy/deploy_dashboard.sh dashboard.js \
#     --expect-md5 dashboard.js=<md5>   # pin: ফাইল বদলালে abort
# md5-pin guard (checker শর্ত 2026-12-06): --expect-md5 pin শুরুতে,
# copy-র ঠিক আগে ও প্রতিটা ফাইলের scp-র আগে যাচাই হয়; mismatch
# হলে কোনো ফাইল VPS-এ যাওয়ার আগেই abort। Pin ছাড়াও deploy
# চলাকালে copy-হবে এমন ফাইল বদলালে snapshot guard abort করে।
#
# নিয়ম: md5 মিললে copy নয়; VPS-এ timestamp backup; atomic mv;
# static-only হলে PID অপরিবর্তিত যাচাই; শেষে health + versioned URL যাচাই।
# sha256 manifest hook (2026-12-06): scope ফাইলের নাম+size+sha256
# manifest (deploy_manifest.py) deploy-এর আগে বানিয়ে fail-closed
# gate, পরে VPS sha256 যাচাই + আগের manifest-এর সঙ্গে diff print +
# /opt/adiba-backend/deploy/manifests/.deploy-manifest-<ts>.json-এ
# সংরক্ষণ (served dir-এ নয়)। Dry-run-এ manifest লেখা হয় না,
# শুধু preview+diff দেখায়।
set -euo pipefail

VPS="root@77.216.198.68"
# Host-key pin (2026-12-05): OpenSSH reads known_hosts from passwd
# home (/root), not $HOME=/home/hatch — pin real file + strict check.
KEY="/home/hatch/.ssh/adiba_vps2"
SSH_OPTS="-o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/home/hatch/.ssh/known_hosts"
REMOTE_DIR="/opt/adiba-backend/api"
LOCAL_DIR="$(cd "$(dirname "$0")/../api" && pwd)"
STATIC_FILES="dashboard.html dashboard.js dashboard.css adiba-avatar.webp icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png sw.js manifest.webmanifest office.js three.module.min.js THREE-LICENSE.txt gltf-loader.js buffer-geometry-utils.js ceo-cabin-desk.glb Geist-Variable.woff2 GeistMono-Variable.woff2 GEIST-LICENSE.txt voice-call.js voice-call.css presence-anim.js presence-anim.css loading-polish.js chunk-learning-data.js chunk-mentor-discovery-data.js chunk-task-flow.js adiba-presence-poster.webp adiba-presence-idle.mp4 adiba-presence-working.mp4 adiba-presence-making.mp4 adiba-presence-milestone.mp4 mentor-trader-dale.webp mentor-daviddtech.webp mentor-kevin-davey.webp mentor-secret-mindset.webp mentor-bob-volman.webp mentor-lance-beggs.webp mentor-smb-capital.webp mentor-brad-goh.webp mentor-smart-risk.webp mentor-tom-hougaard.webp mentor-al-brooks.webp mentor-linda-raschke.webp mentor-trading-rush.webp mentor-andrew-aziz.webp mentor-anna-coulling.webp mentor-andrew-aziz-v2.webp mentor-anna-coulling-v2.webp mentor-01.webp mentor-02.webp mentor-03.webp mentor-trader-dale-stage.webp mentor-bob-volman-stage.webp mentor-daviddtech-stage.webp mentor-brad-goh-stage.webp mentor-kevin-davey-stage.webp mentor-jadecap-stage.webp mentor-secret-mindset-stage.webp"
CODE_FILES="app.py brain.py roadmap.py webpush.py flow_metrics.py ops_health.py evidence_registry.py kpi_metrics.py ops_probes.py presence_sla.py resilience.py voice_calls.py watcher_config.py"
DRY_RUN=0
FILES=()
EXPECT_PINS=()
EXPLICIT_SCOPE=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --expect-md5)
      [ "$#" -ge 2 ] || { echo "REFUSE: --expect-md5-এর পরে file=md5 লাগবে" >&2; exit 2; }
      EXPECT_PINS+=("$2"); shift ;;
    --expect-md5=*) EXPECT_PINS+=("${1#--expect-md5=}") ;;
    *) FILES+=("$1"); EXPLICIT_SCOPE=1 ;;
  esac
  shift
done
if [ "${#FILES[@]}" -eq 0 ]; then
  # shellcheck disable=SC2206
  FILES=($STATIC_FILES $CODE_FILES)
fi

for f in "${FILES[@]}"; do
  case " $STATIC_FILES $CODE_FILES " in
    *" $f "*) ;;
    *) echo "REFUSE: অজানা ফাইল '$f' — static: $STATIC_FILES | code: $CODE_FILES" >&2; exit 2 ;;
  esac
  [ -f "$LOCAL_DIR/$f" ] || { echo "REFUSE: local ফাইল নেই $LOCAL_DIR/$f" >&2; exit 2; }
done

# md5-pin guard: pin শুধু deploy scope-এর ফাইলের জন্য, format
# file=<32-hex md5>; একই ফাইলে দুই আলাদা pin হলে REFUSE।
declare -A PIN_MD5=()
for pin in "${EXPECT_PINS[@]:-}"; do
  [ -n "$pin" ] || continue
  pin_file="${pin%%=*}"; pin_md5="${pin#*=}"
  if [ "$pin_file" = "$pin" ] || ! [[ "$pin_md5" =~ ^[a-f0-9]{32}$ ]]; then
    echo "REFUSE: --expect-md5 format file=<32-hex md5> নয়: '$pin'" >&2; exit 2
  fi
  case " ${FILES[*]} " in
    *" $pin_file "*) ;;
    *) echo "REFUSE: md5 pin-এর ফাইল deploy scope-এ নেই: $pin_file" >&2; exit 2 ;;
  esac
  if [ -n "${PIN_MD5[$pin_file]:-}" ] && [ "${PIN_MD5[$pin_file]}" != "$pin_md5" ]; then
    echo "REFUSE: একই ফাইলে দুই আলাদা md5 pin: $pin_file" >&2; exit 2
  fi
  PIN_MD5["$pin_file"]="$pin_md5"
done

check_md5_pins() { # $1=stage label; mismatch হলে abort (কিছু copy হয়নি)
  local f actual
  for f in "${!PIN_MD5[@]}"; do
    actual="$(md5sum "$LOCAL_DIR/$f" | cut -d' ' -f1)"
    if [ "$actual" != "${PIN_MD5[$f]}" ]; then
      echo "FAIL: md5 pin mismatch ($1) — $f expected=${PIN_MD5[$f]} actual=$actual; ফাইল বদলেছে, deploy abort, কোনো ফাইল পাঠানো হয়নি।" >&2
      exit 2
    fi
  done
}
# Dependency-atomic guard (checker shorto 2026-12-06, slice A
# timeline: core subset deploy-e purono chunk live theke route
# bhengechilo): explicit scope-e dashboard.js (core) thakle sob
# route chunk-o eki scope-e thakte hobe, chunk thakle core-o;
# subset REFUSE. Emon deploy-e scope-er protita file-e
# --expect-md5 pin baddhotamulok. No-arg full deploy atomic-i
# (sob file), sekhane pin oicchik, snapshot guard thake.
# Guard SSH-er agei chole — refuse hole VPS chhoya hoy na.
CHUNK_FILES="chunk-learning-data.js chunk-mentor-discovery-data.js chunk-task-flow.js"
if [ "$EXPLICIT_SCOPE" -eq 1 ]; then
  HAS_CORE=0; HAS_CHUNK=0; MISSING_CHUNKS=""
  case " ${FILES[*]} " in *" dashboard.js "*) HAS_CORE=1 ;; esac
  for cf in $CHUNK_FILES; do
    case " ${FILES[*]} " in
      *" $cf "*) HAS_CHUNK=1 ;;
      *) MISSING_CHUNKS="${MISSING_CHUNKS:+$MISSING_CHUNKS }$cf" ;;
    esac
  done
  if [ "$HAS_CORE" -eq 1 ] && [ -n "$MISSING_CHUNKS" ]; then
    echo "REFUSE: dependency-atomic deploy — dashboard.js scope-e ache kintu chunk scope-e nei: $MISSING_CHUNKS; core+chunk eki scope-e pin shoho deploy koro, subset noy।" >&2; exit 2
  fi
  if [ "$HAS_CHUNK" -eq 1 ] && [ "$HAS_CORE" -eq 0 ]; then
    echo "REFUSE: dependency-atomic deploy — chunk scope-e ache kintu dashboard.js nei; core+chunk eki scope-e pin shoho deploy koro, subset noy।" >&2; exit 2
  fi
  if [ "$HAS_CORE" -eq 1 ] || [ "$HAS_CHUNK" -eq 1 ]; then
    UNPINNED=""
    for f in "${FILES[@]}"; do
      [ -n "${PIN_MD5[$f]:-}" ] || UNPINNED="${UNPINNED:+$UNPINNED }$f"
    done
    if [ -n "$UNPINNED" ]; then
      echo "REFUSE: dependency-atomic deploy-e scope-er protita file-e --expect-md5 pin baddhotamulok; pin nei: $UNPINNED" >&2; exit 2
    fi
  fi
fi
check_md5_pins "শুরু"
if [ "${#PIN_MD5[@]}" -gt 0 ]; then
  echo "md5 pin: ${#PIN_MD5[@]} ফাইল pin মিলেছে (শুরুতে যাচাইকৃত)"
fi

ssh_vps() { ssh -i "$KEY" $SSH_OPTS -o ConnectTimeout=15 "$VPS" "$@"; }

# sha256 manifest hook (2026-12-06) — helper local-এ চলে, JSON VPS-এ
# deploy/manifests/-এ থাকে (root 750/640; served api dir-এ নয়)।
MANIFEST_REMOTE_DIR="/opt/adiba-backend/deploy/manifests"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

manifest_build() { # $1=deploy_ts $2=out path; fail হলে nonzero (fail-closed)
  local csv="" f
  for f in "${CHANGED_STATIC[@]:-}" "${CHANGED_CODE[@]:-}"; do
    [ -n "$f" ] && csv="${csv:+$csv,}$f"
  done
  python3 "$SCRIPT_DIR/deploy_manifest.py" build \
    --local-dir "$LOCAL_DIR" --remote-dir "$REMOTE_DIR" \
    --deploy-ts "$1" --changed "$csv" --out "$2" "${FILES[@]}"
}

manifest_diff_vs_prev() { # $1=নতুন manifest local path; আগেরটা VPS থেকে পড়ে diff
  local prev_local prev_remote rc=0
  prev_local="$(mktemp)"
  prev_remote="$(ssh_vps "ls -t $MANIFEST_REMOTE_DIR/.deploy-manifest-*.json 2>/dev/null | head -1" || true)"
  if [ -n "$prev_remote" ]; then
    if ! ssh_vps "cat $prev_remote" > "$prev_local"; then
      echo "FAIL: আগের manifest পড়া যায়নি ($prev_remote)" >&2
      rm -f "$prev_local"; return 1
    fi
    echo "আগের manifest: $prev_remote"
  fi
  python3 "$SCRIPT_DIR/deploy_manifest.py" diff \
    --prev "$prev_local" --new "$1" || rc=$?
  rm -f "$prev_local"
  return "$rc"
}

# Parallel deploy lock (2026-12-06): একই VM থেকে দুই worker-এর deploy
# interleave হবে না — file copy + restart একটার পর একটা। VPS-এর
# bluegreen lock অন্য device থেকেও restart serialize করে।
if [ "$DRY_RUN" -eq 0 ]; then
  exec 9>/tmp/adiba-deploy-dashboard.lock
  flock -w 600 9 || { echo "FAIL: deploy lock পাওয়া যায়নি (আরেকটা deploy চলছে)" >&2; exit 1; }
fi

# Migrations deploy-sync + drift guard (2026-12-07, board
# backend-migrations-deploysync-20261207; ledger checker condition):
# আগে এই deploy শুধু api/ sync করত, migrations folder+runner কোনো
# পথেই যেত না — DB 0109 applied হলেও VPS copy 0101/0105 stale ছিল।
# এখন প্রতিটা deploy-এ migrations দুই VPS copy-তে sync + DB applied
# বনাম deploy copy checksum guard; mismatch হলে ALARM exit 2,
# deploy এগোবে না (fail-closed)। Dry-run-এ শুধু guard check।
# Migration apply এখানে হয় না — apply আলাদা ধাপ (runner)।
# FEBE1705 guard preflight (Junait deploy approval 2026-12-08 17:14):
# unregistered migration guard; WARN-HELD 0103 dispositionসহ এগোয়,
# plain WARN/CHECK-FAILED-এ fail-closed থামে। Env pin canonical পথে।
GUARD_SCRIPT="$SCRIPT_DIR/unregistered_migration_guard.py" \
  bash "$SCRIPT_DIR/guard_preflight_wrapper.sh" \
  --migrations-dir "$SCRIPT_DIR/../migrations" \
  --runner "$SCRIPT_DIR/../migrations/apply_migrations.py"
if [ "$DRY_RUN" -eq 1 ]; then
  bash "$SCRIPT_DIR/sync_migrations.sh" --check
else
  bash "$SCRIPT_DIR/sync_migrations.sh"
fi

PID_BEFORE="$(ssh_vps 'systemctl show adiba-backend-api -p MainPID --value')"
echo "service PID আগে: $PID_BEFORE"

CHANGED_STATIC=()
CHANGED_CODE=()
declare -A SNAPSHOT_MD5=()
for f in "${FILES[@]}"; do
  local_md5="$(md5sum "$LOCAL_DIR/$f" | cut -d' ' -f1)"
  SNAPSHOT_MD5["$f"]="$local_md5"
  remote_md5="$(ssh_vps "md5sum $REMOTE_DIR/$f 2>/dev/null | cut -d' ' -f1" || true)"
  if [ "$local_md5" = "$remote_md5" ]; then
    echo "অপরিবর্তিত: $f ($local_md5)"
  else
    echo "বদলেছে: $f local=$local_md5 remote=${remote_md5:-নেই}"
    case " $CODE_FILES " in
      *" $f "*) CHANGED_CODE+=("$f") ;;
      *) CHANGED_STATIC+=("$f") ;;
    esac
  fi
done

if [ "${#CHANGED_STATIC[@]}" -eq 0 ] && [ "${#CHANGED_CODE[@]}" -eq 0 ]; then
  echo "কিছু deploy করার নেই।"
  if [ "$DRY_RUN" -eq 1 ]; then
    # Dry-run preview: manifest বানিয়ে diff দেখাও, VPS-এ কিছু লিখো না।
    PREVIEW_MANIFEST="$(mktemp)"
    manifest_build "dry-run-$(date +%Y%m%d-%H%M%S)" "$PREVIEW_MANIFEST" \
      || { rm -f "$PREVIEW_MANIFEST"; echo "FAIL: manifest preview বানানো যায়নি" >&2; exit 1; }
    manifest_diff_vs_prev "$PREVIEW_MANIFEST" \
      || { rm -f "$PREVIEW_MANIFEST"; exit 1; }
    rm -f "$PREVIEW_MANIFEST"
    echo "DRY-RUN: manifest preview দেখানো হলো, VPS-এ লেখা হয়নি।"
  fi
  exit 0
fi

# Credential scan gate (Alex proceed 2026-12-06): বদলানো text ফাইলে
# chunked scan (100% coverage, REA 256KB cap-এর ফাঁক বন্ধ) — finding
# থাকলে deploy BLOCK, কোনো ফাইল VPS-এ যাবে না। Findings শুধু
# class+file+line, মান কখনো log-এ নয়। Binary asset scan-এর বাইরে।
SCAN_FILES=()
for f in "${CHANGED_STATIC[@]:-}" "${CHANGED_CODE[@]:-}"; do
  [ -n "$f" ] || continue
  case "$f" in
    *.js|*.css|*.html|*.py|*.webmanifest|*.txt|*.json) SCAN_FILES+=("$LOCAL_DIR/$f") ;;
    *) echo "scan gate: binary বাদ $f" ;;
  esac
done
if [ "${#SCAN_FILES[@]}" -gt 0 ]; then
  echo "scan gate: ${#SCAN_FILES[@]} text ফাইল chunked credential scan হচ্ছে…"
  if ! python3 "$(dirname "$0")/bundle_chunked_scan.py" "${SCAN_FILES[@]}"; then
    echo "FAIL: scan gate BLOCK — credential-pattern finding আছে, deploy বন্ধ। উপরে class+file+line দেখো, মান সরিয়ে আবার চালাও।" >&2
    exit 1
  fi
  echo "scan gate: CLEAN — deploy এগোচ্ছে।"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  echo "DRY-RUN: static=[${CHANGED_STATIC[*]:-}] code=[${CHANGED_CODE[*]:-}]"
  if [ "${#CHANGED_CODE[@]}" -eq 0 ]; then
    echo "DRY-RUN: static-only — restart হবে না।"
  else
    echo "DRY-RUN: code বদলেছে — restart হবে।"
  fi
  PREVIEW_MANIFEST="$(mktemp)"
  manifest_build "dry-run-$(date +%Y%m%d-%H%M%S)" "$PREVIEW_MANIFEST" \
    || { rm -f "$PREVIEW_MANIFEST"; echo "FAIL: manifest preview বানানো যায়নি" >&2; exit 1; }
  manifest_diff_vs_prev "$PREVIEW_MANIFEST" \
    || { rm -f "$PREVIEW_MANIFEST"; exit 1; }
  rm -f "$PREVIEW_MANIFEST"
  echo "DRY-RUN: manifest preview দেখানো হলো, VPS-এ লেখা হয়নি।"
  exit 0
fi

TS="$(date +%Y%m%d-%H%M%S)"

# Manifest pre-gate (fail-closed, scan gate-এর মতো): expected
# sha256 manifest deploy শুরুর আগেই বানাও — বানানো না গেলে কোনো
# ফাইল VPS-এ যাবে না। Deploy-পর VPS sha256 এর সঙ্গে মিলিয়ে
# manifest সংরক্ষণ হয় (নিচে)।
MANIFEST_LOCAL="$(mktemp)"
trap 'rm -f "$MANIFEST_LOCAL"' EXIT
if ! manifest_build "$TS" "$MANIFEST_LOCAL"; then
  echo "FAIL: manifest বানানো যায়নি — deploy বন্ধ, কোনো ফাইল পাঠানো হয়নি।" >&2
  exit 1
fi

# Copy-র ঠিক আগের guard: pin আবার + snapshot (deploy চলাকালে
# অন্য lane ফাইল বদলে থাকলে অযাচাইকৃত hunk live যাবে না)।
check_md5_pins "copy-র আগে"
for f in "${CHANGED_STATIC[@]}" "${CHANGED_CODE[@]}"; do
  now_md5="$(md5sum "$LOCAL_DIR/$f" | cut -d' ' -f1)"
  if [ "$now_md5" != "${SNAPSHOT_MD5[$f]:-}" ]; then
    echo "FAIL: deploy চলাকালে ফাইল বদলেছে — $f snapshot=${SNAPSHOT_MD5[$f]:-} actual=$now_md5; deploy abort, কোনো ফাইল পাঠানো হয়নি।" >&2
    exit 2
  fi
done

for f in "${CHANGED_STATIC[@]}" "${CHANGED_CODE[@]}"; do
  # প্রতিটা scp-র ঠিক আগে শেষ যাচাই (copy loop চলাকালের race-ও বন্ধ)
  check_md5_pins "scp $f-এর আগে"
  now_md5="$(md5sum "$LOCAL_DIR/$f" | cut -d' ' -f1)"
  if [ "$now_md5" != "${SNAPSHOT_MD5[$f]:-}" ]; then
    echo "FAIL: deploy চলাকালে ফাইল বদলেছে — $f snapshot=${SNAPSHOT_MD5[$f]:-} actual=$now_md5; $f পাঠানো হয়নি, deploy abort।" >&2
    exit 2
  fi
  scp -i "$KEY" $SSH_OPTS -o ConnectTimeout=15 -q "$LOCAL_DIR/$f" "$VPS:$REMOTE_DIR/.$f.tmp-$TS"
  # মালিক/permission: service adiba user-এ চলে — scp-র root 640 ফাইল
  # Permission denied-এ service ফেলেছিল (2026-12-05)। mv-এর আগেই ঠিক করো।
  ssh_vps "cp -a $REMOTE_DIR/$f $REMOTE_DIR/$f.bak-$TS 2>/dev/null || true; chown adiba:adiba $REMOTE_DIR/.$f.tmp-$TS; chmod 644 $REMOTE_DIR/.$f.tmp-$TS; mv $REMOTE_DIR/.$f.tmp-$TS $REMOTE_DIR/$f"
  echo "deploy: $f (backup $f.bak-$TS)"
done

if [ "${#CHANGED_CODE[@]}" -gt 0 ]; then
  # Blue-green (2026-12-05; health-gate 2026-12-06): standby আগে,
  # gate+settle pass হলেই serving restart — 503 window শূন্য।
  # সরাসরি restart আর নয়। আগে bluegreen script-টাই VPS-এ sync
  # (drift নয়); চলমান deploy-এর script বদলানো নয় বলে VPS lock
  # ধরে atomic mv।
  echo "code বদলেছে (${CHANGED_CODE[*]}) — blue-green deploy হচ্ছে…"
  DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
  scp -i "$KEY" $SSH_OPTS -o ConnectTimeout=15 -q \
    "$DEPLOY_DIR/bluegreen_deploy.sh" \
    "$VPS:/opt/adiba-backend/deploy/.bluegreen_deploy.sh.tmp-$TS"
  ssh_vps "flock -w 300 /run/lock/adiba-bluegreen-deploy.lock bash -c 'chmod 755 /opt/adiba-backend/deploy/.bluegreen_deploy.sh.tmp-$TS && mv /opt/adiba-backend/deploy/.bluegreen_deploy.sh.tmp-$TS /opt/adiba-backend/deploy/bluegreen_deploy.sh'"
  BG_RC=0
  ssh_vps 'bash /opt/adiba-backend/deploy/bluegreen_deploy.sh deploy' || BG_RC=$?
  if [ "$BG_RC" -eq 3 ]; then
    # প্রথম (standby) gate fail: serving অক্ষত, নতুন code চলেনি।
    # Code backup ফিরিয়ে standby-কে পুরনো code-এ gateসহ তোলো।
    echo "ROLLBACK: standby gate fail — code backup ($TS) ফেরানো হচ্ছে…" >&2
    for f in "${CHANGED_CODE[@]}"; do
      ssh_vps "cp -a $REMOTE_DIR/$f.bak-$TS $REMOTE_DIR/$f && chown adiba:adiba $REMOTE_DIR/$f && chmod 644 $REMOTE_DIR/$f" || true
    done
    ssh_vps 'bash /opt/adiba-backend/deploy/bluegreen_deploy.sh restart-one green' || \
      echo "সতর্কতা: rollback-পর green gate pass হয়নি — blue serving আছে, green হাতে দেখো" >&2
    echo "FAIL: deploy rollback হয়েছে, serving instance পুরনো code-এ অক্ষত।" >&2
    exit 1
  elif [ "$BG_RC" -ne 0 ]; then
    echo "FAIL: blue-green deploy exit $BG_RC — serving instance-এ হাত দেওয়া হয়নি, উপরের log দেখো।" >&2
    exit 1
  fi
else
  echo "static-only deploy — restart নয় (SSE disconnect এড়াতে)।"
fi

PID_AFTER="$(ssh_vps 'systemctl show adiba-backend-api -p MainPID --value')"
echo "service PID পরে: $PID_AFTER"
if [ "${#CHANGED_CODE[@]}" -eq 0 ] && [ "$PID_BEFORE" != "$PID_AFTER" ]; then
  echo "FAIL: static-only deploy-এ PID বদলে গেছে ($PID_BEFORE -> $PID_AFTER)" >&2
  exit 1
fi

HEALTH="$(ssh_vps 'curl -s -m 5 http://127.0.0.1:8090/api/v1/health')"
echo "health: $HEALTH"
case "$HEALTH" in *'"status":"ok"'*) ;; *) echo "FAIL: health ok নয়" >&2; exit 1 ;; esac

HTML="$(ssh_vps 'curl -s -m 5 http://127.0.0.1:8090/')"
if echo "$HTML" | grep -q 'dashboard\.js?v=[a-f0-9]' \
   && echo "$HTML" | grep -q 'dashboard\.css?v=[a-f0-9]'; then
  echo "versioned asset URL: ঠিক আছে ($(echo "$HTML" | grep -o 'dashboard\.js?v=[a-f0-9]*' | head -1))"
else
  echo "FAIL: HTML-এ versioned asset URL নেই" >&2; exit 1
fi

for f in "${CHANGED_STATIC[@]}" "${CHANGED_CODE[@]}"; do
  local_md5="$(md5sum "$LOCAL_DIR/$f" | cut -d' ' -f1)"
  remote_md5="$(ssh_vps "md5sum $REMOTE_DIR/$f | cut -d' ' -f1")"
  [ "$local_md5" = "$remote_md5" ] || { echo "FAIL: md5 মেলেনি $f" >&2; exit 1; }
done
echo "OK: deploy সম্পন্ন, md5 local=VPS।"

# Manifest post-gate: VPS-এর আসল sha256 manifest-এর সঙ্গে মেলাও,
# আগের manifest-এর সঙ্গে diff দেখাও, তারপর atomic mv-তে সংরক্ষণ।
# যেকোনো ধাপ fail হলে exit 1 (fail-closed signal — ফাইল deploy
# হয়ে গেছে, rollback নয়; operator manifest ছাড়া deploy-কে
# সম্পন্ন ধরবে না)।
REMOTE_SHA="$(mktemp)"
if ! ssh_vps "cd $REMOTE_DIR && sha256sum ${FILES[*]}" > "$REMOTE_SHA"; then
  rm -f "$REMOTE_SHA"
  echo "FAIL: VPS sha256 পড়া যায়নি — manifest সংরক্ষণ হয়নি।" >&2; exit 1
fi
if ! python3 "$SCRIPT_DIR/deploy_manifest.py" verify-remote \
      --manifest "$MANIFEST_LOCAL" --remote-sha256 "$REMOTE_SHA"; then
  rm -f "$REMOTE_SHA"
  echo "FAIL: manifest sha256 যাচাই fail — manifest সংরক্ষণ হয়নি।" >&2; exit 1
fi
rm -f "$REMOTE_SHA"
manifest_diff_vs_prev "$MANIFEST_LOCAL" || exit 1
ssh_vps "mkdir -p $MANIFEST_REMOTE_DIR && chmod 750 $MANIFEST_REMOTE_DIR" \
  || { echo "FAIL: manifest dir তৈরি হয়নি ($MANIFEST_REMOTE_DIR)" >&2; exit 1; }
scp -i "$KEY" $SSH_OPTS -o ConnectTimeout=15 -q "$MANIFEST_LOCAL" \
  "$VPS:$MANIFEST_REMOTE_DIR/.deploy-manifest-$TS.json.tmp-$TS" \
  || { echo "FAIL: manifest upload হয়নি" >&2; exit 1; }
ssh_vps "chmod 640 $MANIFEST_REMOTE_DIR/.deploy-manifest-$TS.json.tmp-$TS && mv $MANIFEST_REMOTE_DIR/.deploy-manifest-$TS.json.tmp-$TS $MANIFEST_REMOTE_DIR/.deploy-manifest-$TS.json && ln -sfn .deploy-manifest-$TS.json $MANIFEST_REMOTE_DIR/latest.json" \
  || { echo "FAIL: manifest atomic mv/latest হয়নি" >&2; exit 1; }
echo "manifest সংরক্ষিত: $MANIFEST_REMOTE_DIR/.deploy-manifest-$TS.json (latest.json হালনাগাদ)"
