#!/usr/bin/env bash
# bluegreen_deploy.sh gate test — systemctl/curl/sleep stub, আসল service নয়।
# Board devops-bluegreen-health-gate-20261206 (2026-12-06)।
set -uo pipefail
SCRIPT="$(cd "$(dirname "$0")/../deploy" && pwd)/bluegreen_deploy.sh"
PASS=0; FAIL=0

setup() {
  TMP="$(mktemp -d)"; STUB="$TMP/bin"; STATE="$TMP/state"
  mkdir -p "$STUB" "$STATE" "$TMP/app/api"
  chmod 755 "$TMP" "$TMP/app" "$TMP/app/api"
  echo 'x=1' > "$TMP/app/api/app.py"
  echo 'var x=1;' > "$TMP/app/api/dashboard.js"
  echo ':root{}' > "$TMP/app/api/dashboard.css"
  chmod 644 "$TMP/app/api/app.py" "$TMP/app/api/dashboard.js" "$TMP/app/api/dashboard.css"
  export STUB_STATE="$STATE"
  echo ok > "$STATE/health_8090"; echo ok > "$STATE/health_8092"
  echo ok > "$STATE/health_8094"
  echo 200 > "$STATE/warm_8090";  echo 200 > "$STATE/warm_8092"
  echo 200 > "$STATE/warm_8094"
  echo br > "$STATE/encoding_8090"; echo br > "$STATE/encoding_8092"
  echo br > "$STATE/encoding_8094"
  echo 200 > "$STATE/public"
  : > "$STATE/log"
  cat > "$STUB/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "systemctl $*" >> "$STUB_STATE/log"
if [ "$1" = restart ]; then
  case "$2" in
    adiba-backend-api) port=8090 ;;
    adiba-backend-api-green) port=8092 ;;
    *) port=0 ;;
  esac
  # restart_result_<port>: পরপর restart-এর ফল (ok/fail), শেষটা পুনরাবৃত্ত
  f="$STUB_STATE/restart_result_$port"
  if [ -f "$f" ]; then
    read -r first rest < "$f" || true
    [ -n "${rest:-}" ] && echo "$rest" > "$f"
    echo "$first" > "$STUB_STATE/health_$port"
  else
    echo ok > "$STUB_STATE/health_$port"
  fi
fi
exit 0
EOF
  cat > "$STUB/docker" <<'EOF'
#!/usr/bin/env bash
echo "docker $*" >> "$STUB_STATE/log"
if [ "$1" = compose ]; then  # container_gate: compose force-recreate (2026-12-07)
  f="$STUB_STATE/restart_result_8094"
  if [ -f "$f" ]; then
    read -r first rest < "$f" || true
    [ -n "${rest:-}" ] && echo "$rest" > "$f"
    echo "$first" > "$STUB_STATE/health_8094"
  else
    echo ok > "$STUB_STATE/health_8094"
  fi
fi
exit 0
EOF
  cat > "$STUB/curl" <<'EOF'
#!/usr/bin/env bash
url="${!#}"
echo "curl $url" >> "$STUB_STATE/log"
case "$url" in
  *127.0.0.1:8090/api/v1/health*) port=8090 ;;
  *127.0.0.1:8092/api/v1/health*) port=8092 ;;
  *127.0.0.1:8094/api/v1/health*) port=8094 ;;
  *127.0.0.1:8090/*) port=8090 ;;
  *127.0.0.1:8092/*) port=8092 ;;
  *127.0.0.1:8094/*) port=8094 ;;
  *board.junno.qzz.io*) echo "$(cat "$STUB_STATE/public")"; exit 0 ;;
  *) echo "000"; exit 0 ;;
esac
case "$url" in
  */api/v1/health*)
    if [ "$(cat "$STUB_STATE/health_$port")" = ok ]; then
      echo '{"status":"ok"}'
    else
      echo '{"status":"fail"}'; exit 22
    fi
    ;;
  *)
    # warm: header dump + শেষ লাইনে code/time (আসল curl -D - -w আকার)
    printf 'HTTP/1.1 %s OK\r\nContent-Encoding: %s\r\n\r\n\n%s 0.010' \
      "$(cat "$STUB_STATE/warm_$port")" \
      "$(cat "$STUB_STATE/encoding_$port")" \
      "$(cat "$STUB_STATE/warm_$port")"
    ;;
esac
EOF
  cat > "$STUB/sleep" <<'EOF'
#!/usr/bin/env bash
echo "sleep $1" >> "$STUB_STATE/log"
EOF
  chmod +x "$STUB"/*
}

run_deploy() {  # অতিরিক্ত env caller export করে
  PATH="$STUB:$PATH" FIRST_ROOT_LOG="$TMP/first-root.jsonl" \
    ADIBA_BACKEND_DIR="$TMP/app" \
    BLUEGREEN_LOCK_FILE="$TMP/deploy.lock" BLUEGREEN_LOCK_WAIT="${LOCK_WAIT:-5}" \
    BLUEGREEN_SETTLE_SECONDS=7 bash "$SCRIPT" deploy > "$TMP/out" 2>&1
  echo $?
}

check() {  # $1=নাম $2=শর্তের exit code
  if [ "$2" -eq 0 ]; then PASS=$((PASS+1)); echo "PASS: $1";
  else FAIL=$((FAIL+1)); echo "FAIL: $1"; sed 's/^/  /' "$TMP/out" "$STATE/log" 2>/dev/null | head -n 40; fi
}
order_ok() {  # log-এ $1 লাইন $2 লাইনের আগে
  local a b
  a=$(grep -n -Fx "$1" "$STATE/log" | head -1 | cut -d: -f1)
  b=$(grep -n -Fx "$2" "$STATE/log" | head -1 | cut -d: -f1)
  [ -n "$a" ] && [ -n "$b" ] && [ "$a" -lt "$b" ]
}
absent() { ! grep -q -F "$1" "$STATE/log"; }

# ১. স্বাভাবিক: green আগে, settle 7, তারপর blue; exit 0
setup; rc=$(run_deploy)
[ "$rc" -eq 0 ] && order_ok "systemctl restart adiba-backend-api-green" "systemctl restart adiba-backend-api" \
  && grep -q "^sleep 7" "$STATE/log" \
  && order_ok "sleep 7" "systemctl restart adiba-backend-api"
check "স্বাভাবিক ক্রম green→settle→blue, exit 0" $?

# ২. green health fail: blue restart নয়, exit 3
setup; echo fail > "$STATE/restart_result_8092"; rc=$(run_deploy)
[ "$rc" -eq 3 ] && absent "restart adiba-backend-api" || \
  { [ "$rc" -eq 3 ] && ! grep -qx "systemctl restart adiba-backend-api" "$STATE/log"; }
check "green gate fail → blue অক্ষত, exit 3" $?

# ৩. green warm root 503: blue restart নয়, exit 3
setup; echo 503 > "$STATE/warm_8092"; rc=$(run_deploy)
[ "$rc" -eq 3 ] && ! grep -qx "systemctl restart adiba-backend-api" "$STATE/log"
check "green warm 503 → blue অক্ষত, exit 3" $?

# ৪. blue প্রথমবার fail, retry-তে ok: exit 0, blue restart ২ বার
setup; echo "fail ok" > "$STATE/restart_result_8090"; rc=$(run_deploy)
[ "$rc" -eq 0 ] && [ "$(grep -cx 'systemctl restart adiba-backend-api' "$STATE/log")" -eq 2 ]
check "blue gate fail → এক retry → exit 0" $?

# ৫. blue দুইবারই fail: exit 4, green আর restart নয় (মোট green ১ বার)
setup; echo fail > "$STATE/restart_result_8090"; rc=$(run_deploy)
[ "$rc" -eq 4 ] && [ "$(grep -cx 'systemctl restart adiba-backend-api-green' "$STATE/log")" -eq 1 ]
check "blue gate fail x2 → exit 4, serving green অক্ষত" $?

# ৬. blue আগে থেকেই down, green serving: ক্রম উল্টো (blue আগে)
setup; echo fail > "$STATE/health_8090"; rc=$(run_deploy)
[ "$rc" -eq 0 ] && order_ok "systemctl restart adiba-backend-api" "systemctl restart adiba-backend-api-green"
check "blue down → blue আগে, green শেষে" $?

# ৭. দুটোই down: abort, কোনো restart নয়
setup; echo fail > "$STATE/health_8090"; echo fail > "$STATE/health_8092"; rc=$(run_deploy)
[ "$rc" -ne 0 ] && absent "systemctl restart"
check "দুটোই down → abort, restart শূন্য" $?

# ৮. lock contention: lock ধরা থাকলে অপেক্ষা শেষে exit, restart নয়
setup
( flock -x "$TMP/deploy.lock" sleep 3 ) & holder=$!
sleep 0.3; LOCK_WAIT=1 rc=$(run_deploy); wait "$holder" 2>/dev/null
[ "$rc" -ne 0 ] && absent "systemctl restart"
check "lock contention → restart নয়" $?

# ৯. public root 503: exit 1, সম্পন্ন দাবি নয়
setup; echo 503 > "$STATE/public"; rc=$(run_deploy)
[ "$rc" -eq 1 ] && ! grep -q "সম্পন্ন" "$TMP/out"
check "public 503 → exit 1" $?

# ১০. restart-one: অন্য instance down হলে refuse
setup; echo fail > "$STATE/health_8090"
PATH="$STUB:$PATH" FIRST_ROOT_LOG="$TMP/first-root.jsonl" \
  ADIBA_BACKEND_DIR="$TMP/app" \
  BLUEGREEN_LOCK_FILE="$TMP/deploy.lock" BLUEGREEN_SETTLE_SECONDS=7 \
  bash "$SCRIPT" restart-one green > "$TMP/out" 2>&1; rc=$?
[ "$rc" -ne 0 ] && absent "systemctl restart"
check "restart-one refuse (অন্য instance down)" $?

# ১১. container encoding gzip (brotli missing regression): exit 5
setup; echo gzip > "$STATE/encoding_8094"; rc=$(run_deploy)
[ "$rc" -eq 5 ] && grep -q "docker compose .* up -d --no-deps --force-recreate api-container" "$STATE/log" \
  && grep -q "encoding gzip, expected br" "$TMP/out"
check "container gzip encoding → gate fail, exit 5" $?

# ১২. standby green encoding gzip: blue restart নয়, exit 3
setup; echo gzip > "$STATE/encoding_8092"; rc=$(run_deploy)
[ "$rc" -eq 3 ] && ! grep -qx "systemctl restart adiba-backend-api" "$STATE/log" \
  && grep -q "encoding gzip, expected br" "$TMP/out"
check "green gzip encoding → blue অক্ষত, exit 3" $?

# ১৩. perm gate: 770 dir / 660 file deploy-এর আগে 755/644, sensitive 600
setup
chmod 770 "$TMP/app" "$TMP/app/api"
chmod 660 "$TMP/app/api/app.py" "$TMP/app/api/dashboard.js" "$TMP/app/api/dashboard.css"
mkdir -p "$TMP/app/deploy"; chmod 770 "$TMP/app/deploy"
echo placeholder > "$TMP/app/deploy/voice-key.conf"; chmod 644 "$TMP/app/deploy/voice-key.conf"
rc=$(run_deploy)
[ "$rc" -eq 0 ] \
  && [ "$(stat -c '%a' "$TMP/app/api")" = 755 ] \
  && [ "$(stat -c '%a' "$TMP/app/api/app.py")" = 644 ] \
  && [ "$(stat -c '%a' "$TMP/app/deploy/voice-key.conf")" = 600 ] \
  && grep -q "perm gate pass" "$TMP/out"
check "perm gate 770/660 -> 755/644, sensitive 600, deploy exit 0" $?

# ১৪. perm-check subcommand: restart ছাড়াই normalize
setup
chmod 770 "$TMP/app/api"; chmod 660 "$TMP/app/api/app.py"
PATH="$STUB:$PATH" ADIBA_BACKEND_DIR="$TMP/app" \
  BLUEGREEN_LOCK_FILE="$TMP/deploy.lock" \
  bash "$SCRIPT" perm-check > "$TMP/out" 2>&1; rc=$?
[ "$rc" -eq 0 ] && [ "$(stat -c '%a' "$TMP/app/api/app.py")" = 644 ] \
  && absent "systemctl restart"
check "perm-check normalize, restart শূন্য" $?

echo "---"
echo "PASS=$PASS FAIL=$FAIL"
[ "$FAIL" -eq 0 ]
