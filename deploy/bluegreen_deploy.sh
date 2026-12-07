#!/usr/bin/env bash
# Blue-green deploy (advanced infra ধাপ ১, 2026-12-05; health-gate
# শক্ত করা 2026-12-06, board devops-bluegreen-health-gate-20261206)।
# Caddy active-passive: blue 8090 আগে, green 8092 standby;
# health_interval 5s, fail_duration 10s, lb_try_duration 5s।
#
# 503 window শূন্যের নিয়ম:
#   ১. flock lock — parallel deploy interleave হবে না (একজনের green
#      restart আরেকজনের blue restart-এর সঙ্গে মিলতেই পারবে না)।
#   ২. Pre-flight: যেটা serving, সেটা সবার শেষে restart। দুটোই down
#      হলে abort — কোনোটাই restart নয়।
#   ৩. Standby restart → ২-বার consecutive deep health → warm root/
#      asset সব 200 → Caddy settle (>= health_interval, default 7s)
#      → re-health। এর একটা fail মানেই পরের restart নয় (exit 3,
#      serving instance অক্ষত = rollback অবস্থা)।
#   ৪. দ্বিতীয় restart-এর gate fail হলে একবার retry; তবু fail হলে
#      প্রথমটা (নতুন code, সুস্থ) serving রেখে exit 4 — serving
#      instance-এ হাত নয়।
#   ৫. শেষে দুটো deep health + public root 200 — না হলে exit 1,
#      "সম্পন্ন" দাবি নয়।
set -euo pipefail

BLUE_UNIT=adiba-backend-api;        BLUE_PORT=8090
GREEN_UNIT=adiba-backend-api-green; GREEN_PORT=8092
SETTLE_SECONDS="${BLUEGREEN_SETTLE_SECONDS:-7}"
LOCK_FILE="${BLUEGREEN_LOCK_FILE:-/run/lock/adiba-bluegreen-deploy.lock}"
LOCK_WAIT="${BLUEGREEN_LOCK_WAIT:-300}"
APP_DIR="${ADIBA_BACKEND_DIR:-/opt/adiba-backend}"
SERVICE_USER="${ADIBA_SERVICE_USER:-adiba_api}"

health_once() {  # $1=port — একবার deep health
  curl -sf -m 2 "http://127.0.0.1:$1/api/v1/health?deep=1" \
    | grep -q '"status":"ok"'
}

health_gate() {  # $1=port — ২-বার consecutive deep health (flap pass নয়)
  local ok=0
  for _ in $(seq 1 30); do
    if health_once "$1"; then
      ok=$((ok + 1))
      if [ "$ok" -ge 2 ]; then echo "health ok (2x): port $1"; return 0; fi
    else
      ok=0
    fi
    sleep 1
  done
  echo "HEALTH FAIL: port $1" >&2
  return 1
}

warm() {  # $1=port — gate: root/asset সব 200 না হলে return 1
  # restart-এর পর প্রথম visitor যেন cold-cache না খায় (2026-12-05
  # latency root-cause: cold root ~5s)। Timing marker site-monitor
  # পড়ে (<=200ms ok, >200ms warn, >1s crit); marker লেখা fail হলে
  # deploy আটকাবে না, শুধু সতর্কবার্তা — কিন্তু code != 200 আটকাবে।
  local marker="${FIRST_ROOT_LOG:-/var/lib/adiba-monitoring/first-root.jsonl}"
  local rc=0
  for path in / /dashboard.js /dashboard.css; do
    local out meta code sec encoding
    # Encoding assert (2026-12-06 parity audit): js/css-এ br চাইলে
    # Content-Encoding: br-ই আসতে হবে। Container image-এ brotli
    # missing থাকলে app নীরবে gzip fallback দিত আর সেই variant
    # Cloudflare cache-এ জমত — শুধু HTTP 200 দেখলে ধরা পড়ত না।
    out="$(curl -s -D - -o /dev/null -m 15 \
      -H 'Accept-Encoding: br' \
      -w '\n%{http_code} %{time_total}' \
      "http://127.0.0.1:$1$path")" || out=$'\n000 0'
    meta="${out##*$'\n'}"
    code="${meta%% *}"; sec="${meta##* }"
    encoding="$(printf '%s\n' "$out" \
      | awk 'tolower($1)=="content-encoding:" {gsub(/\r/,"",$2); print tolower($2); exit}')"
    case "$code" in (*[!0-9]*|'') code=000 ;; esac
    case "$sec" in (*[!0-9.]*|'') sec=0 ;; esac
    echo "warm port $1 $path: $code ${sec}s encoding=${encoding:-none}"
    if [ "$code" != "200" ]; then
      echo "warm FAIL: port $1 $path code $code" >&2
      rc=1
    fi
    case "$path" in
      /dashboard.js|/dashboard.css)
        if [ "$encoding" != "br" ]; then
          echo "warm FAIL: port $1 $path encoding ${encoding:-none}, expected br" >&2
          rc=1
        fi
        ;;
    esac
    { mkdir -p "$(dirname "$marker")" && printf \
      '{"ts":"%s","port":%s,"path":"%s","code":%s,"seconds":%s}\n' \
      "$(date '+%Y-%m-%dT%H:%M:%S%:z')" "$1" "$path" "$code" "$sec" \
      >> "$marker"; } || echo "first-root marker লেখা যায়নি: $marker" >&2
  done
  return "$rc"
}

restart_gate() {  # $1=unit $2=port $3=label — restart + পুরো gate + settle
  echo "restart: $3 ($1, port $2)…"
  systemctl restart "$1"
  health_gate "$2" || return 1
  warm "$2" || return 1
  # Caddy settle: active healthcheck interval 5s — green সুস্থ হলেও
  # Caddy-র পরের check না হওয়া পর্যন্ত সে upstream down-ই ভাবে।
  # এই অপেক্ষা ছাড়া পরের restart-এ দুটোই down দেখায় → 503
  # (23:49:46-এর 5.32s 503 ≈ lb_try_duration 5s)।
  echo "Caddy settle ${SETTLE_SECONDS}s (port $2 healthy চেনার অপেক্ষা)…"
  sleep "$SETTLE_SECONDS"
  if ! health_once "$2"; then
    echo "SETTLE-পর HEALTH FAIL: port $2" >&2
    return 1
  fi
  echo "gate pass: $3 (port $2)"
}

perm_gate() {  # restart-এর আগে permission gate (2026-12-07 green crash-loop)
  # Deploy copy2/rsync source mode বসালে 660 file / 770 dir হয়, adiba_api
  # app.py পড়তে / api/-তে chdir করতে পারে না — green crash-loop, blue-ও
  # পরের restart-এ ভাঙত। তাই যেকোনো restart-এর আগে: dirs 755, files
  # 644 (exec হলে 755), sensitive-নামের file 600 — তারপর service user
  # দিয়ে আসল read/traverse যাচাই। Fail = restart নয়, serving অক্ষত।
  if [ ! -d "$APP_DIR" ]; then
    if [ -n "${ADIBA_BACKEND_DIR:-}" ]; then
      echo "PERM FAIL: APP_DIR নেই: $APP_DIR" >&2; return 1
    fi
    echo "perm gate skip: $APP_DIR নেই (dev machine?)"
    return 0
  fi
  find "$APP_DIR" -path '*/node_modules' -prune -o -type d \
    -exec chmod 755 {} + 2>/dev/null || true
  find "$APP_DIR" -path '*/node_modules' -prune -o -regextype posix-extended -type f \
    \( -iregex '.*(key|secret|token|password|credential).*\.(conf|env|ini|txt|json|yaml|yml)' \
       -o -iname '*.env' -o -iname '*.env.*' \) \
    -exec chmod 600 {} + 2>/dev/null || true
  find "$APP_DIR" -path '*/node_modules' -prune -o -regextype posix-extended -type f \
    ! -iregex '.*(key|secret|token|password|credential).*\.(conf|env|ini|txt|json|yaml|yml)' \
    ! -iname '*.env' ! -iname '*.env.*' -perm /111 \
    -exec chmod 755 {} + 2>/dev/null || true
  find "$APP_DIR" -path '*/node_modules' -prune -o -regextype posix-extended -type f \
    ! -iregex '.*(key|secret|token|password|credential).*\.(conf|env|ini|txt|json|yaml|yml)' \
    ! -iname '*.env' ! -iname '*.env.*' ! -perm /111 \
    -exec chmod 644 {} + 2>/dev/null || true
  # যাচাই: mode bit নয়, service user-এর আসল access (user থাকলে)।
  local f
  for f in "$APP_DIR" "$APP_DIR/api" "$APP_DIR/api/app.py" \
           "$APP_DIR/api/dashboard.js" "$APP_DIR/api/dashboard.css"; do
    [ -e "$f" ] || continue
    if id "$SERVICE_USER" >/dev/null 2>&1 && command -v runuser >/dev/null; then
      if [ -d "$f" ]; then
        runuser -u "$SERVICE_USER" -- sh -c 'test -r "$1" && test -x "$1"' _ "$f" \
          || { echo "PERM FAIL: $SERVICE_USER traverse পারে না: $f" >&2; return 1; }
      else
        runuser -u "$SERVICE_USER" -- test -r "$f" \
          || { echo "PERM FAIL: $SERVICE_USER পড়তে পারে না: $f" >&2; return 1; }
      fi
    else
      local mode
      mode="$(stat -c '%a' "$f")"
      case "$mode" in
        755|644) ;;
        *) echo "PERM FAIL: $f mode $mode (755/644 চাই)" >&2; return 1 ;;
      esac
    fi
  done
  echo "perm gate pass: dirs 755, files 644/755, sensitive 600 ($APP_DIR)"
}

acquire_lock() {
  exec 9>"$LOCK_FILE"
  if ! flock -w "$LOCK_WAIT" 9; then
    echo "LOCK FAIL: আরেকটা deploy চলছে (${LOCK_WAIT}s অপেক্ষা শেষ) — restart হয়নি" >&2
    exit 1
  fi
}

container_gate() {  # container primary (cutover 2026-12-06): code deploy-এ
  # container-ও restart+gate, নইলে primary stale code serve করবে। Static
  # bind-mount-এ এমনিতেই live (restart নয়)। Container না থাকলে skip নয় —
  # fail: systemd fallback serving থাকবে (Caddy health failover), exit 5।
  # compose force-recreate (2026-12-07 OOM cap fix): plain `docker restart`
  # compose-এর mem_limit/cpus বদল apply করে না — 512m cap-এ cgroup
  # OOM-kill loop-এর fix gate পথেই লাগাতে recreate বাধ্যতামূলক।
  # --no-deps: worker/monitoring container-এ হাত নয়।
  echo "৩/৩ container (8094) recreate + gate (traffic systemd fallback-এ)…"
  docker compose -f "${COMPOSE_FILE:-/opt/adiba-infra/compose.yaml}" \
    up -d --no-deps --force-recreate api-container >/dev/null || return 1
  health_gate 8094 || return 1
  warm 8094 || return 1
  sleep "$SETTLE_SECONDS"
  health_once 8094 || { echo "SETTLE-পর HEALTH FAIL: container" >&2; return 1; }
  echo "gate pass: container (port 8094)"
}

deploy() {
  acquire_lock
  perm_gate || { echo "ABORT: perm gate fail — কোনো restart নয়" >&2; exit 1; }
  local blue_ok=0 green_ok=0
  health_once "$BLUE_PORT" && blue_ok=1 || true
  health_once "$GREEN_PORT" && green_ok=1 || true
  echo "pre-flight: blue=$blue_ok green=$green_ok"
  if [ "$blue_ok" -eq 0 ] && [ "$green_ok" -eq 0 ]; then
    echo "ABORT: দুটোই down — কোনোটাই restart নয়, আগে হাতে তোলো" >&2
    exit 1
  fi
  # Standby আগে, serving শেষে। দুটোই সুস্থ হলে green আগে (blue serving)।
  local first_unit first_port first_label second_unit second_port second_label
  if [ "$blue_ok" -eq 1 ]; then
    first_unit=$GREEN_UNIT; first_port=$GREEN_PORT; first_label=green
    second_unit=$BLUE_UNIT; second_port=$BLUE_PORT; second_label=blue
  else
    echo "blue down, green serving — ক্রম উল্টো: blue আগে, green শেষে"
    first_unit=$BLUE_UNIT; first_port=$BLUE_PORT; first_label=blue
    second_unit=$GREEN_UNIT; second_port=$GREEN_PORT; second_label=green
  fi

  echo "১/২ standby ($first_label) restart + gate (traffic $second_label-তে অক্ষত)…"
  if ! restart_gate "$first_unit" "$first_port" "$first_label"; then
    echo "GATE FAIL ($first_label): $second_label restart হয়নি, serving অক্ষত — rollback অবস্থা" >&2
    exit 3
  fi

  echo "২/২ serving ($second_label) restart + gate (traffic $first_label-তে failover)…"
  if ! restart_gate "$second_unit" "$second_port" "$second_label"; then
    echo "gate fail ($second_label) — একবার retry…" >&2
    if ! restart_gate "$second_unit" "$second_port" "$second_label"; then
      echo "GATE FAIL ($second_label, retry-সহ): $first_label serving আছে, তাতে হাত দেওয়া হয়নি" >&2
      exit 4
    fi
  fi

  if ! container_gate; then
    echo "GATE FAIL (container): systemd blue/green নতুন code-এ সুস্থ, Caddy failover-এ traffic systemd-তে — container হাতে দেখো" >&2
    exit 5
  fi

  echo "শেষ যাচাই: তিনটা deep health + public root…"
  health_once "$BLUE_PORT" || { echo "FAIL: blue deep health" >&2; exit 1; }
  health_once "$GREEN_PORT" || { echo "FAIL: green deep health" >&2; exit 1; }
  health_once 8094 || { echo "FAIL: container deep health" >&2; exit 1; }
  local code=000
  for _ in $(seq 1 10); do
    code="$(curl -s -o /dev/null -w '%{http_code}' -m 5 \
      https://board.junno.qzz.io/)" || code=000
    [ "$code" = "200" ] && break
    sleep 2
  done
  echo "public root: $code"
  [ "$code" = "200" ] || { echo "FAIL: public root 200 নয়" >&2; exit 1; }
  echo "blue-green deploy সম্পন্ন — একটা-করে restart, health-gate pass, 503 window শূন্য।"
}

case "${1:-deploy}" in
  deploy) deploy ;;
  restart-one)  # $2=green|blue — শুধু একটা, অন্যটা সুস্থ থাকলেই (rollback মেরামত)
    acquire_lock
    perm_gate || { echo "ABORT: perm gate fail — restart নয়" >&2; exit 1; }
    case "${2:-}" in
      green) unit=$GREEN_UNIT; port=$GREEN_PORT; other=$BLUE_PORT ;;
      blue)  unit=$BLUE_UNIT;  port=$BLUE_PORT;  other=$GREEN_PORT ;;
      *) echo "ব্যবহার: $0 restart-one <green|blue>" >&2; exit 2 ;;
    esac
    if ! health_once "$other"; then
      echo "REFUSE: অন্য instance (port $other) সুস্থ নয় — restart-one-এ serving শূন্য হবে" >&2
      exit 1
    fi
    restart_gate "$unit" "$port" "$2"
    ;;
  perm-check)  # শুধু permission normalize + service-user যাচাই, restart নয়
    acquire_lock
    perm_gate
    ;;
  warm)  # শুধু এক port-এর health+warm (standby restart-পর প্রমাণ/মেরামত)
    health_gate "${2:?ব্যবহার: $0 warm <port>}"
    warm "$2"
    ;;
  status)
    systemctl is-active adiba-backend-api adiba-backend-api-green caddy
    curl -s -m 2 http://127.0.0.1:8090/api/v1/health?deep=1; echo
    curl -s -m 2 http://127.0.0.1:8092/api/v1/health?deep=1; echo
    curl -s -m 2 http://127.0.0.1:8094/api/v1/health?deep=1; echo
    ;;
  *)
    echo "ব্যবহার: $0 [deploy|restart-one <green|blue>|warm <port>|status]" >&2; exit 2 ;;
esac
