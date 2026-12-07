#!/usr/bin/env python3
"""Strategy Discovery weekly refresh cron (0066, Alex 2026-12-06)।

প্রতি শনিবার 10:00 Asia/Dhaka (systemd timer, new VPS; mentor
refresh 09:00-এর ১ ঘণ্টা পরে — একই সময়ে দুই Research task-এর
queue চাপ এড়াতে): schedule_strategy_discovery_refresh() ডাকে —
ওই সপ্তাহের Research Team refresh task schedule/activate হয়,
duplicate হয় না। Cron নিজে research/score বানায় না; আসল
evidence-based refresh Research Team করে DB function দিয়ে
candidate update করে, Strategy Builder fit-check ও QA audit
করে (maker≠checker)।

Manual proof run (আগামী শনিবারের run schedule + idempotent যাচাই):
  python3 strategy_discovery_refresh.py
Timer মুহূর্তে একই command run activate করে; Persistent timer
missed শনিবারের পর চললে সেই শনিবারের run-ই activate হয়।
Secret নেই; psql subprocess, peer auth (adiba user)।
"""

import argparse
import subprocess
import sys
from datetime import datetime, time, timedelta, timezone

DHAKA = timezone(timedelta(hours=6))  # Asia/Dhaka, DST নেই
REFRESH_TIME = time(10, 0)


def scheduled_for(now):
    """এই run কোন শনিবার 10:00 Dhaka-র জন্য।

    শনিবার 10:00-এর আগে চললে আজই; শনিবার/রবিবার timer বা
    Persistent catch-up চললে চলতি/সদ্য-পেরোনো শনিবার; অন্য দিনে
    manual proof চললে আগামী শনিবার schedule হবে।
    """
    local = now.astimezone(DHAKA)
    # Python weekday: Mon=0 ... Sat=5, Sun=6
    if local.weekday() == 5:
        return datetime.combine(local.date(), REFRESH_TIME, DHAKA)
    if local.weekday() == 6:
        return datetime.combine(
            local.date() - timedelta(days=1), REFRESH_TIME, DHAKA)
    days_ahead = (5 - local.weekday()) % 7
    return datetime.combine(
        local.date() + timedelta(days=days_ahead),
        REFRESH_TIME, DHAKA)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dbname", default="adiba_system")
    ap.add_argument("--user", default="adiba")
    ap.add_argument("--host", default="/var/run/postgresql")
    ap.add_argument("--dry-run", action="store_true",
                    help="শুধু schedule দেখাও, DB ছোঁয়ো না")
    args = ap.parse_args()

    when = scheduled_for(datetime.now(DHAKA))
    if args.dry_run:
        print(f"dry-run: scheduled_for={when.isoformat()}")
        return
    sql = (
        "SELECT set_config('app.tenant_id','adiba',false), "
        "set_config('app.owner_view','off',false), "
        "set_config('app.actor','strategy-discovery-cron',false); "
        f"SELECT schedule_strategy_discovery_refresh("
        f"'{when.isoformat()}'::timestamptz);")
    r = subprocess.run(
        ["psql", "-h", args.host, "-U", args.user, "-d", args.dbname,
         "-v", "ON_ERROR_STOP=1", "-qAt", "-c", sql],
        capture_output=True, text=True)
    if r.returncode != 0:
        sys.stderr.write(r.stdout + r.stderr)
        raise SystemExit(
            f"strategy discovery refresh ব্যর্থ (exit {r.returncode})")
    # set_config-এর তিন লাইন বাদে শেষ লাইনই JSON receipt।
    lines = [line for line in r.stdout.splitlines() if line.strip()]
    print(lines[-1] if lines else "")


if __name__ == "__main__":
    main()
