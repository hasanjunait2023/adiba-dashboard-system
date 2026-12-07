#!/usr/bin/env bash
# md5-pin deploy guard fixture (checker শর্ত 2026-12-06, slice A).
# Pin mismatch/format/scope ভুল হলে deploy script SSH/VPS ছোঁয়ার
# আগেই REFUSE/FAIL abort করবে — এই test network ছোঁয় না।
# bash backend/tests/test_deploy_md5_pin.sh
set -u
cd "$(dirname "$0")/../.." || exit 1
SCRIPT="backend/deploy/deploy_dashboard.sh"
fail=0
expect_abort() { # $1=label $2=pattern, rest=args
  local label="$1" pattern="$2"; shift 2
  local out rc
  out="$(bash "$SCRIPT" "$@" 2>&1)"; rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "FAIL: $label — exit 0, abort হয়নি"; fail=1; return
  fi
  case "$out" in
    *"$pattern"*) echo "ok: $label (exit $rc)" ;;
    *) echo "FAIL: $label — pattern '$pattern' নেই: $out"; fail=1 ;;
  esac
}
REAL_MD5="$(md5sum backend/api/dashboard.js | cut -d' ' -f1)"
WRONG_MD5="00000000000000000000000000000000"
[ "$REAL_MD5" != "$WRONG_MD5" ] || WRONG_MD5="11111111111111111111111111111111"

# ১. Pin mismatch: ফাইল বদলেছে ধরে abort, copy নয়
# (dependency-atomic scope-e: core+সব chunk, সব pin)
LEARN_MD5="$(md5sum backend/api/chunk-learning-data.js | cut -d' ' -f1)"
MENTOR_MD5="$(md5sum backend/api/chunk-mentor-discovery-data.js | cut -d' ' -f1)"
TF_MD5="$(md5sum backend/api/chunk-task-flow.js | cut -d' ' -f1)"
expect_abort "pin mismatch abort" "md5 pin mismatch" \
  dashboard.js chunk-learning-data.js chunk-mentor-discovery-data.js \
  chunk-task-flow.js \
  --expect-md5 "dashboard.js=$WRONG_MD5" \
  --expect-md5 "chunk-learning-data.js=$LEARN_MD5" \
  --expect-md5 "chunk-mentor-discovery-data.js=$MENTOR_MD5" \
  --expect-md5 "chunk-task-flow.js=$TF_MD5"
# ২. = আকারেও mismatch abort
expect_abort "pin mismatch (=form) abort" "md5 pin mismatch" \
  dashboard.js chunk-learning-data.js chunk-mentor-discovery-data.js \
  chunk-task-flow.js \
  "--expect-md5=dashboard.js=$WRONG_MD5" \
  --expect-md5 "chunk-learning-data.js=$LEARN_MD5" \
  --expect-md5 "chunk-mentor-discovery-data.js=$MENTOR_MD5" \
  --expect-md5 "chunk-task-flow.js=$TF_MD5"
# ৩. ভুল format REFUSE
expect_abort "pin format refuse" "format" \
  dashboard.js --expect-md5 "dashboard.js=xyz"
expect_abort "pin no-value refuse" "file=md5" \
  dashboard.js --expect-md5
# ৪. Scope-এর বাইরের ফাইলে pin REFUSE (অর্থহীন pin নয়)
expect_abort "pin out-of-scope refuse" "scope-এ নেই" \
  dashboard.js --expect-md5 "sw.js=$REAL_MD5"
# ৫. একই ফাইলে দুই আলাদা pin REFUSE
expect_abort "duplicate conflicting pin refuse" "দুই আলাদা" \
  dashboard.js --expect-md5 "dashboard.js=$REAL_MD5" \
  --expect-md5 "dashboard.js=$WRONG_MD5"
# ৭. Dependency-atomic guard (slice A checker শর্ত): core একা
# subset deploy REFUSE — chunk scope-এ নেই (pin ঠিক থাকলেও)
expect_abort "core subset refuse" "dependency-atomic" \
  dashboard.js --expect-md5 "dashboard.js=$REAL_MD5"
# ৮. Chunk একা subset-ও REFUSE — core scope-এ নেই
expect_abort "chunk subset refuse" "dependency-atomic" \
  chunk-task-flow.js --expect-md5 "chunk-task-flow.js=$TF_MD5"
# ৯. Core+সব chunk scope-এ, কিন্তু এক ফাইলে pin নেই — REFUSE
expect_abort "atomic unpinned refuse" "pin nei" \
  dashboard.js chunk-learning-data.js chunk-mentor-discovery-data.js \
  chunk-task-flow.js \
  --expect-md5 "dashboard.js=$REAL_MD5" \
  --expect-md5 "chunk-learning-data.js=$LEARN_MD5" \
  --expect-md5 "chunk-mentor-discovery-data.js=$MENTOR_MD5"
# ১০. Core+chunk atomic scope + সব pin, একটা ভুল — atomic guard
# পেরিয়ে pin mismatch-এ abort (SSH ছোঁয়ার আগেই)
expect_abort "atomic all-pinned wrong pin abort" "md5 pin mismatch" \
  dashboard.js chunk-learning-data.js chunk-mentor-discovery-data.js \
  chunk-task-flow.js \
  --expect-md5 "dashboard.js=$WRONG_MD5" \
  --expect-md5 "chunk-learning-data.js=$LEARN_MD5" \
  --expect-md5 "chunk-mentor-discovery-data.js=$MENTOR_MD5" \
  --expect-md5 "chunk-task-flow.js=$TF_MD5"
# ১১. Atomic guard wiring probe
for probe in "CHUNK_FILES=" "dependency-atomic" "EXPLICIT_SCOPE"; do
  if grep -qF "$probe" "$SCRIPT"; then
    echo "ok: wiring $probe"
  else
    echo "FAIL: wiring নেই: $probe"; fail=1
  fi
done
# ৬. Guard-এর wiring: copy-র আগে + scp-র আগে recheck আছে
for probe in 'check_md5_pins "শুরু"' 'check_md5_pins "copy-র আগে"' \
             'check_md5_pins "scp $f-এর আগে"' "SNAPSHOT_MD5"; do
  if grep -qF "$probe" "$SCRIPT"; then
    echo "ok: wiring $probe"
  else
    echo "FAIL: wiring নেই: $probe"; fail=1
  fi
done
bash -n "$SCRIPT" && echo "ok: bash -n syntax" || fail=1
if [ "$fail" -eq 0 ]; then echo "deploy md5-pin guard test PASS"; fi
exit "$fail"
