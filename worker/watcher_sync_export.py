#!/usr/bin/env python3
"""Watcher sync export — new_vps থেকে old VPS-এ push উপকরণ
(Alex অনুমোদন 2026-12-05 23:52 +06)।

Old VPS watcher-এর new_vps down হলে push পাঠাতে VAPID private
key-র কপি + active subscription snapshot লাগে। এই script প্রতি
৩০ মিনিটে (systemd timer, new VPS) সেগুলো restricted rrsync দিয়ে
old VPS-এর /root/adiba-watcher-sync-এ পাঠায়:

  * Dedicated key ~/.ssh/adiba_watcher_ed25519 (adiba user),
    old VPS-এ command="rrsync -wo /root/adiba-watcher-sync",restrict
    — write-only এক directory, shell নয় (DB backup pattern reuse)।
  * root হিসেবে শুরু: VAPID key memory-তে পড়ে adiba-তে drop
    (alert_push pattern), DB peer auth-এ subscription পড়ে।
  * Staging adiba home-এ 700/600, sync শেষে secret file মুছে ফেলা।
  * Key/endpoint মান কখনো print/log হয় না — শুধু count।

Rollback: adiba-watcher-sync.timer disable + old VPS authorized_keys
থেকে watcher line সরানো + /root/adiba-watcher-sync মুছা।
"""

import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

DHAKA = timezone(timedelta(hours=6))
VAPID_FILE = "/etc/adiba-dashboard/vapid-private.pem"
OLD_VPS = "root@72.62.228.196"


def drop_to_adiba():
    if os.geteuid() != 0:
        return
    import pwd
    entry = pwd.getpwnam("adiba")
    os.setgroups([])
    os.setgid(entry.pw_gid)
    os.setuid(entry.pw_uid)
    os.environ["HOME"] = entry.pw_dir


def fetch_subs():
    try:
        import psycopg2 as pg
    except ImportError:
        import psycopg as pg
    conn = pg.connect(host="/var/run/postgresql", dbname="adiba_system",
                      user="adiba", connect_timeout=5,
                      application_name="adiba-watcher-sync")
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT set_config('app.tenant_id', 'adiba', true), "
            "set_config('app.owner_view', 'off', true), "
            "set_config('app.actor', 'Adiba', true)")
        cur.execute(
            "SELECT endpoint, p256dh, auth FROM push_subscriptions "
            "WHERE tenant_id = 'adiba' AND disabled_at IS NULL "
            "ORDER BY created_at")
        rows = cur.fetchall()
        conn.commit()
        cur.close()
    finally:
        conn.close()
    return [{"endpoint": r[0], "p256dh": r[1], "auth": r[2]}
            for r in rows]


def write_private(path, data_bytes):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, data_bytes)
    finally:
        os.close(fd)
    os.chmod(path, 0o600)


def main():
    # root থাকলে আগে VAPID key memory-তে (adiba পড়তে পারে না)
    vapid_bytes = None
    if os.geteuid() == 0:
        vapid_bytes = Path(VAPID_FILE).read_bytes()
    drop_to_adiba()
    home = Path(os.environ["HOME"])
    staging = home / "adiba-watcher-sync-staging"
    ssh_key = home / ".ssh" / "adiba_watcher_ed25519"
    known_hosts = home / ".ssh" / "known_hosts_offvps"
    if vapid_bytes is None:
        print("root হিসেবে চালাতে হবে (VAPID key পড়ার জন্য)",
              file=sys.stderr)
        return 1
    if not ssh_key.exists():
        print("watcher sync key নেই — setup অসম্পূর্ণ", file=sys.stderr)
        return 1

    subs = fetch_subs()
    staging.mkdir(mode=0o700, exist_ok=True)
    os.chmod(staging, 0o700)
    meta = {"synced_at": datetime.now(DHAKA).isoformat(),
            "synced_at_epoch": time.time(), "subs_count": len(subs),
            "source": "new_vps watcher_sync_export"}
    try:
        write_private(staging / "subs.json",
                      json.dumps(subs).encode())
        write_private(staging / "vapid-private.pem", vapid_bytes)
        write_private(staging / "sync-meta.json",
                      json.dumps(meta).encode())
        ssh_cmd = (f"ssh -i {ssh_key} -o BatchMode=yes "
                   f"-o StrictHostKeyChecking=yes "
                   f"-o UserKnownHostsFile={known_hosts} "
                   f"-o ConnectTimeout=20")
        # rrsync restricted root-ই /root/adiba-watcher-sync — dest "."
        # -a নয়: owner preserve হলে old VPS-এ file অন্য user-এর হয়ে
        # যেত (uid মিলে) — root-owned + 600 বাধ্যতামূলক।
        out = subprocess.run(
            ["rsync", "-rlpt", "--chmod=D700,F600", "--delete",
             "-e", ssh_cmd,
             f"{staging}/", f"{OLD_VPS}:."],
            capture_output=True, text=True, timeout=120)
        if out.returncode != 0:
            print(f"watcher sync rsync ব্যর্থ rc={out.returncode}",
                  file=sys.stderr)
            return 1
    finally:
        # Staging-এ secret ফেলে রাখা নয়
        for name in ("subs.json", "vapid-private.pem"):
            try:
                (staging / name).unlink()
            except FileNotFoundError:
                pass
    print(f"watcher-sync ok subs={len(subs)} "
          f"at={meta['synced_at']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
