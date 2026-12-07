#!/usr/bin/env python3
"""Dashboard automation trigger engine worker (0030, Alex 2026-12-05)।

প্রতি ৫ মিনিটে (systemd timer, new VPS): run_automation_triggers()
— gate change / stale / queue pressure / schedule / quality FAIL /
team idle / project Ready backlog <3 (0037) থেকে autonomous board
task (reasonসহ, duplicate guard), Tier C-তে শুধু decision
card। Pause kill-switch DB-তেই (automation_settings.paused):
paused থাকলে engine কিছু তৈরি করে না, summary-তে paused=true।
Idempotent: deterministic key, আবার চালালে duplicate নয়।

চালানো (new VPS-এ adiba user হিসেবে, peer auth):
  python3 automation_triggers.py
  python3 automation_triggers.py --dry-run
Secret নেই; psql subprocess, peer auth।
"""

import argparse
import subprocess
import sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dbname", default="adiba_system")
    ap.add_argument("--user", default="adiba")
    ap.add_argument("--host", default="/var/run/postgresql")
    ap.add_argument("--tenant", default="adiba")
    ap.add_argument("--dry-run", action="store_true",
                    help="শুধু পরিকল্পনা দেখাও, DB ছোঁয়ো না")
    args = ap.parse_args()
    if args.tenant not in ("adiba",):
        raise SystemExit("automation v1 শুধু adiba tenant-এর জন্য")
    if args.dry_run:
        print("dry-run: SELECT run_automation_triggers('adiba')")
        return
    r = subprocess.run(
        ["psql", "-h", args.host, "-U", args.user, "-d", args.dbname,
         "-v", "ON_ERROR_STOP=1", "-qAt",
         "-c", "SELECT run_automation_triggers('adiba')"],
        capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit(
            f"automation trigger worker ব্যর্থ (exit {r.returncode})")
    print(r.stdout.strip())


if __name__ == "__main__":
    main()
