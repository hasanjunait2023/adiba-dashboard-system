#!/usr/bin/env bash
# FEBE1705 DRAFT wrapper: unregistered-migration guard-এর deploy-preflight সিদ্ধান্ত।
#
# উদ্দেশ্য: FEBE1605 checklist ধাপ ২-এর exit-সারণি যান্ত্রিক করা, যাতে
# deploy_dashboard.sh-এর `set -e` পরিবেশে:
#   - guard exit 0                       -> wrapper exit 0 (এগোও)
#   - guard exit 2, শুধু WARN-HELD 0103  -> disposition ছাপিয়ে wrapper exit 0
#     (plain WARN/missing/duplicate/version অমিল শূন্য থাকলেই)
#   - guard exit 2, plain WARN বা অমিল   -> wrapper exit 3 (থামো)
#   - guard exit 1 CHECK-FAILED          -> wrapper exit 4 (fail-closed থামো)
#   - guard-এর অন্য যেকোনো exit          -> wrapper exit 5 (fail-closed থামো)
#
# এটা DRAFT — canonical deploy script-এ এখনো বসানো হয়নি। বসানোর ধাপ
# teams/backend/FEBE1705-BE-GUARD-WRAPPER-2026-12-08.md-তে।
# Register/apply/DDL/deploy কিছুই করে না; শুধু guard চালিয়ে সিদ্ধান্ত দেয়।
#
# ব্যবহার:
#   febe1705_guard_preflight_wrapper_draft.sh [--migrations-dir DIR] [--runner PATH]
#   (সব argument guard-এ হুবহু পাঠানো হয়)
#   GUARD_SCRIPT=/path/to/guard.py দিয়ে guard পথ বদলানো যায় (fixture/checker)।
#
# set -e ফাঁদ: এখানে ইচ্ছাকৃতভাবে `set -e` নেই। Guard exit 2/1 দিলে
# `set -e` wrapper-কে সিদ্ধান্ত নেওয়ার আগেই মেরে ফেলত — WARN-HELD-এ
# এগোনোর পথটাই হারিয়ে যেত। তার বদলে guard-এর exit হাতে ধরে
# (`|| guard_rc=$?`) নিচের সারণি অনুযায়ী সিদ্ধান্ত হয়। ডাকার দিকের
# script-এ `set -e` থাকলে wrapper-এর non-zero exit-ই deploy থামাবে,
# আর exit 0 হলে এগোবে — সেটাই কাঙ্ক্ষিত আচরণ।

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GUARD_SCRIPT="${GUARD_SCRIPT:-$SCRIPT_DIR/unregistered_migration_guard.py}"
PYTHON_BIN="${PYTHON_BIN:-python3}"

# Guard চালাও; non-zero exit-এ মরে না গিয়ে rc ধরে রাখো।
guard_rc=0
guard_out="$("$PYTHON_BIN" "$GUARD_SCRIPT" "$@" 2>&1)" || guard_rc=$?

# Guard-এর পুরো output হুবহু ছাপাও (preflight record-এর জন্য সংক্ষেপ নয়)।
printf '%s\n' "$guard_out"
printf 'guard-preflight-wrapper: guard_exit=%s\n' "$guard_rc"

case "$guard_rc" in
  0)
    printf 'guard-preflight-wrapper: OK — unregistered/missing/duplicate নেই, এগোনো যাবে (wrapper exit 0)\n'
    exit 0
    ;;
  1)
    printf 'guard-preflight-wrapper: CHECK-FAILED — fail-closed থামো, নীরব OK নয়; কারণ ঠিক করে আবার চালাও (wrapper exit 4)\n'
    exit 4
    ;;
  2)
    # WARN-HELD-only কিনা হুবহু যাচাই: শুধু exit code যথেষ্ট নয়,
    # output-এর প্রতিটা অমিল-ক্ষেত্র শূন্য হতে হবে (FEBE1605 ধাপ ২)।
    held_only=1
    # ঠিক একটা WARN-HELD লাইন, হুবহু 0103 + জানা ফাইলের নামে।
    held_count="$(printf '%s\n' "$guard_out" | grep -c '^WARN-HELD unregistered 0103 0103_agent_hub_functions\.sql:' || true)"
    [ "$held_count" = "1" ] || held_only=0
    # plain WARN লাইন একটাও নয় ("WARN unregistered ..." / "WARN runner/file ...")।
    # '^WARN[[:space:]]' WARN-HELD-কে ধরে না (মাঝে hyphen)।
    if printf '%s\n' "$guard_out" | grep -q '^WARN[[:space:]]'; then
      held_only=0
    fi
    # unregistered তালিকায় শুধু held জোড়াটাই, আর prefix অমিল শুধু 0103।
    printf '%s\n' "$guard_out" | grep -qF "unregistered_up=[('0103', '0103_agent_hub_functions.sql')]" || held_only=0
    printf '%s\n' "$guard_out" | grep -qF "prefix_without_entry=['0103']" || held_only=0
    # বাকি সব অমিল-ক্ষেত্র হুবহু খালি।
    for field in version_without_up_file missing_entry_files \
                 duplicate_runner_versions duplicate_up_prefixes down_without_up; do
      printf '%s\n' "$guard_out" | grep -qF "${field}=[]" || held_only=0
    done

    if [ "$held_only" = "1" ]; then
      printf 'guard-preflight-wrapper: WARN-HELD-only — 0103 WARN-HELD, FEBE1505 disposition অনুযায়ী ইচ্ছাকৃত held, register হয়নি, এই deploy-এ apply হবে না; দেখো teams/backend/FEBE1505-BE-0103-DISPOSITION-2026-12-08.md + teams/backend/RESERVATIONS-ADDENDUM-0103-DRAFT-2026-12-08.md (wrapper exit 0)\n'
      exit 0
    fi
    printf 'guard-preflight-wrapper: BLOCKED — plain WARN বা runner/file অমিল আছে, disposition/register সিদ্ধান্ত ছাড়া deploy/apply নয় (wrapper exit 3)\n'
    exit 3
    ;;
  *)
    printf 'guard-preflight-wrapper: UNEXPECTED guard exit %s — fail-closed থামো (wrapper exit 5)\n' "$guard_rc"
    exit 5
    ;;
esac
