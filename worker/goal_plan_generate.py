#!/usr/bin/env python3
"""Goal plan auto-generation (Alex 2026-12-05 18:29; migration 0024)।

Cadence (Dhaka): monthly plan মাসের ১ তারিখে curated seed/update,
weekly প্রতি শনিবার সকালে, daily প্রতিদিন সকালে। এই script parent
period item থেকে child stub তৈরি করে generate_goal_plan() দিয়ে —
stub-এর source 'auto-generation: needs curation', অর্থাৎ Adiba/team
আসল কাজ বসিয়ে curate না করা পর্যন্ত dispatch করা উচিত নয়। ভুয়া
কাজ তৈরি হয় না; chain (month→week→day) অটুট থাকে। Idempotent:
deterministic key, আবার চালালে নতুন row নয়।

চালানো (new VPS-এ adiba user হিসেবে, peer auth):
  python3 goal_plan_generate.py week   # এই সপ্তাহের stub (month থেকে)
  python3 goal_plan_generate.py day    # আজকের stub (week থেকে)
  python3 goal_plan_generate.py day --label 2026-12-06 --due "6 Dec"

Cron-ready (ইনস্টল Adiba/Alex সিদ্ধান্তে; উদাহরণ):
  0 8 * * 6  adiba  python3 /opt/adiba-backend/worker/goal_plan_generate.py week
  0 8 * * *  adiba  python3 /opt/adiba-backend/worker/goal_plan_generate.py day
Monthly item curated (Founder Office/Planning বসায়), auto stub নয়।
Secret নেই; psql subprocess, peer auth।
"""

import argparse
import datetime
import subprocess
import sys


def default_label(period, today):
    if period == "week":
        iso = today.isocalendar()
        return f"{iso[0]}-W{iso[1]:02d}", f"Week of {today.day} {today:%b}"
    return today.isoformat(), f"{today.day} {today:%b}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("period", choices=("week", "day"))
    ap.add_argument("--label", default=None,
                    help="period_label (default: আজকের ISO week/date)")
    ap.add_argument("--due", default=None, help="due_label")
    ap.add_argument("--dbname", default="adiba_system")
    ap.add_argument("--user", default="adiba")
    ap.add_argument("--host", default="/var/run/postgresql")
    ap.add_argument("--dry-run", action="store_true",
                    help="শুধু label দেখাও, DB ছোঁয়ো না")
    args = ap.parse_args()

    today = datetime.date.today()
    label, due = default_label(args.period, today)
    label = args.label or label
    due = args.due or due
    if args.dry_run:
        print(f"dry-run: period={args.period} label={label} due={due}")
        return
    sql = ("SELECT generate_goal_plan("
           f"'{args.period}', '{label}', '{due}');")
    # label/due argparse থেকে এলেও SQL-এ বসার আগে কড়া যাচাই —
    # DB function-ও label regex যাচাই করে (দ্বিতীয় দেয়াল)।
    import re
    if not re.fullmatch(r"[A-Za-z0-9-]{1,40}", label) \
            or not re.fullmatch(r"[A-Za-z0-9 ,-]{0,80}", due):
        raise SystemExit("label/due ঠিক নয়")
    r = subprocess.run(
        ["psql", "-h", args.host, "-U", args.user, "-d", args.dbname,
         "-v", "ON_ERROR_STOP=1", "-qAt", "-c", sql],
        capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit(f"generate_goal_plan ব্যর্থ (exit {r.returncode})")
    print(r.stdout.strip())


if __name__ == "__main__":
    main()
