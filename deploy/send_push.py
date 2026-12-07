#!/usr/bin/env python3
"""Adiba-র push পাঠানোর CLI (Alex 2026-12-05 ~16:53 +06)।

Alex বললে Adiba VPS-এ root হিসেবে চালান:
  python3 /opt/adiba-backend/deploy/send_push.py \
      --title "বস, ..." --body "..." [--url /#/alerts] [--tag x]
      [--urgency high] [--source adiba-cli]

DB থেকে Alex-এর active subscription, VAPID file থেকে key;
push_notifications-এ audit row থাকে (source/created_by সহ)।
Endpoint/keys/private key কখনো print নয় — শুধু sent/failed সংখ্যা।
Trade/Demo notification এই CLI দিয়ে নয় (Tier C আলাদা gate)।
"""

import argparse
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "api"))
import webpush  # noqa: E402

try:
    import psycopg2 as pg
except ImportError:
    import psycopg as pg

SECRET_RE = re.compile(
    r"(password|passwd|api[_-]?key|secret|private[_-]?key|"
    r"BEGIN [A-Z ]*PRIVATE|sk-[A-Za-z0-9]{16,})", re.IGNORECASE)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--title", required=True)
    ap.add_argument("--body", default="")
    ap.add_argument("--url", default="/#/alerts")
    ap.add_argument("--tag", default="adiba")
    ap.add_argument("--urgency", default="normal",
                    choices=["very-low", "low", "normal", "high"])
    ap.add_argument("--source", default="adiba-cli")
    ap.add_argument("--created-by", default="Adiba")
    args = ap.parse_args()

    title, body = args.title.strip(), args.body.strip()
    if not (1 <= len(title) <= 150) or len(body) > 800:
        print("title/body সীমার বাইরে", file=sys.stderr)
        return 2
    if SECRET_RE.search(title + body):
        print("secret-ধাঁচের লেখা push-এ পাঠানো যাবে না",
              file=sys.stderr)
        return 2
    if not re.fullmatch(r"/#[A-Za-z0-9/_-]*", args.url):
        print("url শুধু dashboard-এর ভেতরের path (/#/...)",
              file=sys.stderr)
        return 2
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", args.tag) \
            or not re.fullmatch(r"[a-z0-9._-]{1,40}", args.source):
        print("tag/source format ঠিক নয়", file=sys.stderr)
        return 2
    if webpush.vapid_public_key() is None:
        print("VAPID key configure হয়নি — setup_vapid.py চালান",
              file=sys.stderr)
        return 1
    # root হিসেবে চালালে: VAPID key আগেই memory-তে পড়া হয়েছে
    # (load_vapid_key cache), এবার adiba user-এ drop — DB peer auth
    # adiba চায়, root দিয়ে peer ব্যর্থ (gate-এ ধরা পড়া bug)।
    if os.geteuid() == 0:
        try:
            import pwd
            entry = pwd.getpwnam("adiba")
            os.setgroups([])
            os.setgid(entry.pw_gid)
            os.setuid(entry.pw_uid)
        except Exception as exc:
            print(f"adiba user-এ drop ব্যর্থ: {type(exc).__name__}",
                  file=sys.stderr)
            return 1

    conn = pg.connect(host="/var/run/postgresql", dbname="adiba_system",
                      user=os.environ.get("ADIBA_PUSH_DB_USER", "adiba"),
                      connect_timeout=3,
                      application_name="adiba-send-push")
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT set_config('app.tenant_id', 'adiba', true), "
            "set_config('app.owner_view', 'off', true), "
            "set_config('app.actor', 'Adiba', true)")
        cur.execute(
            "SELECT id::text, endpoint, p256dh, auth "
            "FROM push_subscriptions WHERE tenant_id = 'adiba' "
            "AND disabled_at IS NULL ORDER BY created_at")
        rows = cur.fetchall()
        conn.commit()
        cur.close()
    finally:
        conn.close()

    payload = {"title": title, "body": body, "url": args.url,
               "tag": args.tag}
    sent = failed = 0
    dead_ids, fail_ids, ok_ids = [], [], []
    for sub_id, endpoint, p256dh, auth in rows:
        try:
            status, _ = webpush.send_push(
                endpoint, p256dh, auth, payload, urgency=args.urgency,
                topic=re.sub(r"[^A-Za-z0-9_-]", "-", args.tag)[:32])
        except webpush.PushError:
            status = 0
        if 200 <= status < 300:
            sent += 1
            ok_ids.append(sub_id)
        else:
            failed += 1
            (dead_ids if status in (404, 410) else fail_ids).append(sub_id)

    conn = pg.connect(host="/var/run/postgresql", dbname="adiba_system",
                      user=os.environ.get("ADIBA_PUSH_DB_USER", "adiba"),
                      connect_timeout=3,
                      application_name="adiba-send-push")
    try:
        cur = conn.cursor()
        cur.execute(
            "SELECT set_config('app.tenant_id', 'adiba', true), "
            "set_config('app.owner_view', 'off', true), "
            "set_config('app.actor', 'Adiba', true)")
        if dead_ids:
            cur.execute(
                "UPDATE push_subscriptions SET disabled_at = now(), "
                "failure_count = failure_count + 1 "
                "WHERE tenant_id = 'adiba' AND id = ANY(%s::uuid[])",
                (dead_ids,))
        if fail_ids:
            cur.execute(
                "UPDATE push_subscriptions "
                "SET failure_count = failure_count + 1 "
                "WHERE tenant_id = 'adiba' AND id = ANY(%s::uuid[])",
                (fail_ids,))
        if ok_ids:
            cur.execute(
                "UPDATE push_subscriptions SET failure_count = 0, "
                "last_seen_at = now() "
                "WHERE tenant_id = 'adiba' AND id = ANY(%s::uuid[])",
                (ok_ids,))
        cur.execute(
            "INSERT INTO push_notifications (tenant_id, title, body, "
            "url, tag, source, created_by, sent_count, failed_count) "
            "VALUES ('adiba', %s, %s, %s, %s, %s, %s, %s, %s)",
            (title, body, args.url, args.tag, args.source,
             args.created_by[:80], sent, failed))
        conn.commit()
        cur.close()
    finally:
        conn.close()

    print(f"push: subscriptions={len(rows)} sent={sent} "
          f"failed={failed} dead_disabled={len(dead_ids)}")
    if not rows:
        print("কোনো active subscription নেই — Alex-কে PWA Settings "
              "থেকে Enable করতে হবে।")
        return 3
    return 0 if sent else 1


if __name__ == "__main__":
    raise SystemExit(main())
