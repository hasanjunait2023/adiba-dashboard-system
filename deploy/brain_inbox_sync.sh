#!/usr/bin/env bash
# Brain inbox sync (A-to-Z ধাপ ৬) — new VPS-এ adiba user-এ চলে,
# systemd timer প্রতি ২ মিনিটে। দুটো কাজ:
#  1. API staging (/opt/adiba-backend/brain-inbox/<tenant>/inbox/*.md)
#     -> vault working copy tenants/<tenant>/inbox/ (overwrite নয়)
#  2. Vault working copy hub-এর সঙ্গে sync: MCP সরাসরি লেখা note
#     commit, hub থেকে ff/rebase pull, push (push-এই dashboard
#     mirror হালনাগাদ হয় post-receive hook-এ)।
# Tenant slug/filename আবার যাচাই — staging-এ অচেনা কিছু থাকলে
# সরানো নয়, log-এ জানিয়ে রেখে দেওয়া।
# Permanent fix 2026-12-07 (tenant-vault-sync-divergence-20261207):
# unreadable + gitignored file (যেমন *token* pattern-এ পড়া root-owned
# 640 note) exclude pathspec-এ explicit উল্লেখ হলেই `git add` exit 1
# ("paths are ignored") — 2026-12-07 02:25 থেকে প্রতি tick sync stall,
# staged Zara/Hermes note commit/push হয়নি। Ignored path-এর exclude
# দরকারই নেই (`git add tenants/` নিজেই skip করে) — তাই check-ignore
# দিয়ে বাদ; ALARM + partial exit 2 আগের মতোই সৎভাবে থাকবে।
# Permanent fix 2026-12-06 (brain-inbox-sync-permanent-fix-20261206):
# একটা unreadable tenant note (যেমন root-owned 640) পুরো sync আটকাবে
# না — ওই file skip + ALARM log, বাকি tenant sync/commit/push চলবে,
# শেষে exit 2 (partial) দিয়ে সৎভাবে জানানো হবে। আগে `git add
# tenants/` এক file-এ fatal হয়ে সব tenant-এর sync ঘণ্টার পর ঘণ্টা
# থামিয়ে রেখেছিল (2026-12-06 zara note ঘটনা)।
set -uo pipefail

STAGING="${BRAIN_INBOX_DIR:-/opt/adiba-backend/brain-inbox}"
VAULT="${VAULT_DIR:-$HOME/second-brain-vault}"
exec 9>/tmp/brain-inbox-sync.lock
flock -n 9 || { echo "আগের sync চলছে, বাদ"; exit 0; }

cd "$VAULT" || { echo "vault নেই: $VAULT" >&2; exit 1; }

moved=0
partial=0
skipped_unreadable=0
if [ -d "$STAGING" ]; then
  for tenant_dir in "$STAGING"/*/; do
    [ -d "$tenant_dir" ] || continue
    tenant="$(basename "$tenant_dir")"
    if ! [[ "$tenant" =~ ^[a-z][a-z0-9-]{1,40}$ ]]; then
      echo "বাদ: অবৈধ tenant staging '$tenant'" >&2; continue
    fi
    if [ -d "$tenant_dir/inbox" ] && { [ ! -r "$tenant_dir/inbox" ] || [ ! -x "$tenant_dir/inbox" ]; }; then
      echo "ALARM: unreadable staging inbox skip: $tenant/inbox (owner/mode ঠিক করুন; বাকি sync চলছে)" >&2
      partial=1; skipped_unreadable=$((skipped_unreadable + 1))
      continue
    fi
    for f in "$tenant_dir"inbox/*.md; do
      [ -f "$f" ] || continue
      name="$(basename "$f")"
      if ! [[ "$name" =~ ^[A-Za-z0-9][A-Za-z0-9\ _-]{0,118}\.md$ ]]; then
        echo "বাদ: অবৈধ filename '$tenant/$name'" >&2; continue
      fi
      if [ ! -r "$f" ]; then
        echo "ALARM: unreadable staging note skip: $tenant/inbox/$name (owner/mode ঠিক করুন; বাকি sync চলছে)" >&2
        partial=1; skipped_unreadable=$((skipped_unreadable + 1))
        continue
      fi
      dest_dir="$VAULT/tenants/$tenant/inbox"
      mkdir -p "$dest_dir"
      if [ -e "$dest_dir/$name" ]; then
        echo "বাদ: আগেই আছে tenants/$tenant/inbox/$name (overwrite নয়)" >&2
        continue
      fi
      if mv "$f" "$dest_dir/$name"; then
        moved=$((moved + 1))
        echo "sync: tenants/$tenant/inbox/$name"
      else
        echo "ALARM: $tenant/inbox/$name সরানো যায়নি (permission?); বাকি sync চলছে" >&2
        partial=1; skipped_unreadable=$((skipped_unreadable + 1))
      fi
    done
  done
fi

# MCP সরাসরি vault-এ লেখা inbox note + staging থেকে আসা note commit।
# Unreadable vault path (file বা directory) আগেই চিহ্নিত করে ALARM
# দাও (কোন path, কেন) এবং git add থেকে literal pathspec exclude
# করো: বাকি সব tenant stage/commit/push হবে, এক tenant-এর খারাপ
# permission অন্য tenant-কে আটকাবে না। (git add --ignore-errors
# যথেষ্ট নয় — অন্য file stage করলেও nonzero exit দেয়, যাচাই করা।)
# index.lock-জাতীয় আসল git ব্যর্থতা আগের মতোই exit 1।
excludes=()
if [ -d tenants ]; then
  unreadable_list="$(mktemp)"
  if ! find tenants \( \( -type d \( ! -readable -o ! -executable \) \) -o \( -type f ! -readable \) \) -print0 >"$unreadable_list"; then
    echo "ALARM: tenants/ scan ব্যর্থ; বাকি sync চলছে" >&2
    partial=1
  fi
  while IFS= read -r -d '' unreadable; do
    echo "ALARM: unreadable vault path skip: $unreadable (owner/mode ঠিক করুন; বাকি tenant sync চলছে)" >&2
    partial=1; skipped_unreadable=$((skipped_unreadable + 1))
    # Gitignored হলে exclude pathspec নয় — explicit উল্লেখে git add
    # exit 1 হয়; ignored file git add নিজেই নীরবে skip করে।
    if git check-ignore -q -- "$unreadable"; then
      echo "ALARM: unreadable path gitignored-ও বটে, exclude ছাড়াই skip: $unreadable" >&2
    else
      excludes+=(":(exclude,literal)$unreadable")
    fi
  done <"$unreadable_list"
  rm -f "$unreadable_list"
fi
if [ "${#excludes[@]}" -gt 0 ]; then
  git add tenants/ "${excludes[@]}" || { echo "git add ব্যর্থ" >&2; exit 1; }
else
  git add tenants/ || { echo "git add ব্যর্থ" >&2; exit 1; }
fi
if ! git diff --cached --quiet; then
  if git commit -qm "Brain inbox sync: tenant inbox note(s)"; then
    echo "commit: $(git log --oneline -1)"
  else
    echo "git commit ব্যর্থ — note working copy-তেই আছে" >&2
    exit 1
  fi
fi

# Hub-এর সঙ্গে মেলানো: পিছিয়ে থাকলে rebase-pull, এগিয়ে থাকলে push।
git fetch --quiet origin main 2>/dev/null || {
  echo "hub fetch ব্যর্থ — পরের tick-এ আবার" >&2; exit 1; }
if ! git merge-base --is-ancestor origin/main HEAD; then
  if ! git pull --quiet --rebase origin main; then
    git rebase --abort 2>/dev/null || true
    echo "rebase conflict — হাতে দেখতে হবে, কিছু push হয়নি" >&2
    exit 1
  fi
  echo "pull (rebase): $(git log --oneline -1)"
fi
if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
  if ! git push --quiet origin main; then
    # Hub এগিয়ে গেছে (অন্য sync/push) — একবার rebase করে আবার।
    git fetch --quiet origin main \
      && git pull --quiet --rebase origin main \
      && git push --quiet origin main \
      || { echo "push ব্যর্থ — পরের tick-এ আবার" >&2; exit 1; }
  fi
  echo "push: hub হালনাগাদ $(git log --oneline -1)"
fi
if [ "$partial" -ne 0 ]; then
  echo "brain inbox sync PARTIAL (moved=$moved, skipped_unreadable=$skipped_unreadable, head=$(git rev-parse --short HEAD)) — উপরের ALARM file-গুলো sync হয়নি, বাকি সব হয়েছে" >&2
  exit 2
fi
echo "brain inbox sync ok (moved=$moved, head=$(git rev-parse --short HEAD))"
