#!/usr/bin/env python3
"""Project Next Steps auto-planning worker (0028, Alex 2026-12-05 রাত)।

প্রতিদিন সকালে (systemd timer, new VPS):
1. reconcile_project_next_steps() — board task সম্পন্ন (evidenceসহ)
   হলে item done (list থেকে অদৃশ্য), চলছে হলে running।
2. generate_project_next_steps() — mentor gate next_action থেকে
   queued stub (evidence_refসহ, 'needs curation')। Curate না হলে
   Ready নয়, Ready না হলে dispatch নয় — ভুয়া কাজ তৈরি হয় না।
Pipeline অগ্রগতি (Research → Analysis → Planning → Ready) team-রা
advance_project_next_step() দিয়ে evidenceসহ করে, একটার পর একটা
(WIP limit DB-তে)। Idempotent: deterministic key, আবার চালালে
নতুন row নয়।

চালানো (new VPS-এ adiba user হিসেবে, peer auth):
  python3 project_next_steps_generate.py
  python3 project_next_steps_generate.py --dry-run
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
    ap.add_argument("--dry-run", action="store_true",
                    help="শুধু পরিকল্পনা দেখাও, DB ছোঁয়ো না")
    args = ap.parse_args()

    if args.dry_run:
        print("dry-run: reconcile_project_next_steps() + "
              "generate_project_next_steps()")
        return
    sql = ("SELECT reconcile_project_next_steps(); "
           "SELECT generate_project_next_steps();")
    r = subprocess.run(
        ["psql", "-h", args.host, "-U", args.user, "-d", args.dbname,
         "-v", "ON_ERROR_STOP=1", "-qAt", "-c", sql],
        capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit(
            f"project_next_steps worker ব্যর্থ (exit {r.returncode})")
    print(r.stdout.strip())


if __name__ == "__main__":
    main()
