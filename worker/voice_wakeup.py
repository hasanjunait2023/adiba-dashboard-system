#!/usr/bin/env python3
"""Auto wake-up call trigger (Alex অনুমোদন 2026-12-06 ~00:22 +06;
planning backend/elevenlabs-voice-2026-12-06/
PLANNING-LIVE-VOICE-FIX-2026-12-06.md; board
live-voice-mic-latency-wakeup-20261206)।

প্রতি ৫ মিনিটে (systemd timer, new VPS) DB দেখে শুধু আসল
প্রয়োজনে Adiba নিজে থেকে wake-up call তৈরি করে (push→tap→call
screen→live voice), প্রতিটি call-এর আলাদা purpose/subjectসহ:

  ১. Pending decision (ack/snooze করা বাদ) -> decision_batch
  ২. Overdue OPEN blocker (next_action পেরিয়েছে ২৪h-এর মধ্যে,
     ack/snooze বাদ) -> blocker
  ৩. নতুন Mama verdict (২৪h, baseline-এর পরে) -> mama_verdict।
     Baseline = worker প্রথম চালুর মুহূর্ত (state file): চালুর
     আগের পুরনো verdict নিয়ে সকালে call নয় (alert-push baseline
     একই নীতি)। Pending decision/overdue blocker চলমান প্রয়োজন
     বলে baseline-এর বাইরে নয়।

Guard সব DB দরজাতেই (migration 0056, create_voice_call):
settings.enabled (Alex Settings থেকে বন্ধ করতে পারেন), quiet
hours 23:00–07:00 Asia/Dhaka, daily cap 5, cooldown 120m, একই
purpose 24h-এ বারবার নয়, চলমান call থাকলে deduplicated।
Worker শুধু প্রার্থী বেছে subject/briefing বানায় (DB সত্য) আর
voice_calls.create_auto_call ডাকে actor='Adiba-system' হিসেবে —
guard পেরোনোর কোনো পথ এখানে নেই।

Tier C: call-এ শুধু জানানো; approval কখনো নয় — Decision
Inbox-এ লিখিত confirm আগের মতোই। Demo Gate LOCKED।

চালানো (new VPS, root — VAPID key পড়ে adiba user-এ drop, DB
peer auth; alert_push.py-র একই pattern):
  python3 /opt/adiba-backend/worker/voice_wakeup.py [--dry-run]
"""

import argparse
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "api"))
try:
    import webpush  # noqa: E402
except ImportError:  # cryptography ছাড়া pure logic test চলবে
    webpush = None
import voice_calls as vc  # noqa: E402

try:
    import psycopg2 as pg
except ImportError:  # pragma: no cover
    try:
        import psycopg as pg
    except ImportError:
        pg = None  # unit test-এ DB লাগে না; live-এ VPS-এ আছে

DHAKA = timezone(timedelta(hours=6))  # Asia/Dhaka, DST নেই
TENANT = "adiba"
# Guard refuse মানেই deferred (পরের run-এ আবার দেখা হবে) — error নয়।
DEFER_CODES = {"auto_call_disabled", "quiet_hours",
               "daily_cap_reached", "cooldown_active",
               "duplicate_purpose"}

_ACK_EXCLUDE = """
  AND NOT EXISTS (SELECT 1 FROM attention_actions aa
                  WHERE aa.item_id = {item}
                    AND (aa.acknowledged_at IS NOT NULL
                         OR aa.snoozed_until > now()))
"""

QUERIES = {
    "settings": """
        SELECT enabled, quiet_start, quiet_end, cooldown_minutes,
               daily_cap FROM voice_call_settings
        WHERE tenant_id = 'adiba'""",
    "decisions": """
        SELECT request_key, title, tier FROM decision_requests
        WHERE tenant_id = 'adiba'
          AND (status = 'pending'
               OR (status = 'deferred'
                   AND (deferred_until IS NULL
                        OR deferred_until <= now())))
        """ + _ACK_EXCLUDE.format(item="'decision:' || request_key")
        + " ORDER BY CASE tier WHEN 'tier_c' THEN 0 ELSE 1 END, "
          "created_at LIMIT 20",
    # Overdue blocker: next_action পেরিয়েছে কিন্তু ২৪h-এর বেশি
    # পুরনো নয় — বহুদিনের জমে থাকা overdue-তে হঠাৎ call নয়,
    # সেটা alert-push/Needs Action-এর কাজ। Voice সবচেয়ে
    # intrusive, তাই window সরু।
    "blockers": """
        SELECT blocker_key, title FROM blockers
        WHERE tenant_id = 'adiba' AND status = 'OPEN'
          AND next_action_at < now()
          AND next_action_at >= now() - interval '24 hours'
        """ + _ACK_EXCLUDE.format(item="'blocker:' || blocker_key")
        + " ORDER BY next_action_at LIMIT 10",
    "mama_verdict": """
        SELECT mentor_id, stage, verdict FROM mentor_gate_status
        WHERE tenant_id = 'adiba' AND verdict <> 'UNKNOWN'
          AND updated_at > now() - interval '24 hours'
          AND updated_at > %s
        ORDER BY updated_at DESC LIMIT 5""",
    # Dedupe pre-check (DB দরজা authoritative; এখানে শুধু
    # পরের প্রার্থীতে যাওয়ার জন্য)।
    "recent_auto": """
        SELECT trigger_source, subject, decision_keys
        FROM voice_calls
        WHERE tenant_id = 'adiba'
          AND trigger_source IN ('decision_batch','blocker',
                                 'mama_verdict')
          AND created_at > now() - interval '24 hours'""",
}


def decide(decisions, blockers, verdicts, recent_auto):
    """Pure: প্রার্থী বাছাই। (source, subject, decision_keys) | None।

    decisions: [(request_key, title, tier)], blockers:
    [(blocker_key, title)], verdicts: [(mentor, stage, verdict)],
    recent_auto: [(source, subject, decision_keys)] 24h।
    একই purpose সম্প্রতি হয়ে থাকলে পরের প্রার্থী; সব duplicate
    হলে None (DB দরজাও একই নিয়মে refuse করবে)।"""
    recent_subjects = {(s, subj) for s, subj, _ in recent_auto}
    called_keys = set()
    for source, _subj, keys in recent_auto:
        if source == "decision_batch":
            called_keys.update(keys or [])

    if decisions:
        keys = [d[0] for d in decisions]
        subject = (f"{len(decisions)}টা decision বাকি — "
                   f"প্রথমটা: {str(decisions[0][1])[:120]}")
        if any(d[2] == "tier_c" for d in decisions):
            subject += " (Tier C আছে — শুধু জানানো)"
        subject = subject[:300]
        # নতুন decision না এলে (সব key আগের call-এ ছিল) আবার নয়।
        if not set(keys) <= called_keys \
                and ("decision_batch", subject) not in recent_subjects:
            return "decision_batch", subject, keys
    if blockers:
        subject = (f"{len(blockers)}টা blocker overdue — "
                   f"{str(blockers[0][1])[:120]}")[:300]
        if ("blocker", subject) not in recent_subjects:
            return "blocker", subject, []
    if verdicts:
        mentor, stage, verdict = verdicts[0]
        subject = (f"Mama verdict এসেছে — {mentor} {stage}: "
                   f"{verdict}")[:300]
        if ("mama_verdict", subject) not in recent_subjects:
            return "mama_verdict", subject, []
    return None


# --- DB / push dependency (voice_calls.init-এ বসে) ---------------------------

def db_connect():
    conn = pg.connect(host="/var/run/postgresql", dbname="adiba_system",
                      user=os.environ.get("ADIBA_PUSH_DB_USER", "adiba"),
                      connect_timeout=5,
                      application_name="adiba-voice-wakeup")
    return conn


def set_tenant_context(cur, tenant, actor):
    cur.execute(
        "SELECT set_config('app.tenant_id', %s, true), "
        "set_config('app.owner_view', 'off', true), "
        "set_config('app.actor', %s, true)", (tenant, actor))


def send_push(title, body, url="/#/alerts", tag="voice-call",
              source="voice-call", created_by="Adiba-system",
              urgency="high", kind="voice_call"):
    """alert_push.py pattern: subscription-এ পাঠিয়ে audit record।
    (status, payload) — voice_calls.create_auto_call-এর contract।"""
    conn = db_connect()
    try:
        cur = conn.cursor()
        set_tenant_context(cur, TENANT, "Adiba-system")
        cur.execute(
            "SELECT id::text, endpoint, p256dh, auth "
            "FROM push_subscriptions WHERE tenant_id = %s "
            "AND disabled_at IS NULL ORDER BY created_at", (TENANT,))
        subs = cur.fetchall()
        conn.commit()
        cur.close()
    finally:
        conn.close()
    payload = {"title": title, "body": body, "url": url, "tag": tag,
               "kind": kind}
    sent = failed = 0
    dead, fail, ok = [], [], []
    for sub_id, endpoint, p256dh, auth in subs:
        try:
            status, _ = webpush.send_push(
                endpoint, p256dh, auth, payload, urgency=urgency,
                topic=re.sub(r"[^A-Za-z0-9_-]", "-", tag)[:32])
        except Exception:
            status = 0
        if 200 <= status < 300:
            sent += 1
            ok.append(sub_id)
        else:
            failed += 1
            (dead if status in (404, 410) else fail).append(sub_id)
    conn = db_connect()
    try:
        cur = conn.cursor()
        set_tenant_context(cur, TENANT, "Adiba-system")
        if dead:
            cur.execute(
                "UPDATE push_subscriptions SET disabled_at = now(), "
                "failure_count = failure_count + 1 "
                "WHERE tenant_id = %s AND id = ANY(%s::uuid[])",
                (TENANT, dead))
        if fail:
            cur.execute(
                "UPDATE push_subscriptions "
                "SET failure_count = failure_count + 1 "
                "WHERE tenant_id = %s AND id = ANY(%s::uuid[])",
                (TENANT, fail))
        if ok:
            cur.execute(
                "UPDATE push_subscriptions SET failure_count = 0, "
                "last_seen_at = now() "
                "WHERE tenant_id = %s AND id = ANY(%s::uuid[])",
                (TENANT, ok))
        cur.execute(
            "INSERT INTO push_notifications (tenant_id, title, body, "
            "url, tag, source, created_by, sent_count, failed_count) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (TENANT, title[:200], body[:1000], url[:300], tag[:64],
             source[:40], created_by[:80], sent, failed))
        conn.commit()
        cur.close()
    finally:
        conn.close()
    return 200, {"ok": True, "sent": sent, "failed": failed,
                 "subscriptions": len(subs)}


BASELINE_FILE = os.environ.get(
    "ADIBA_VOICE_WAKEUP_BASELINE",
    "/var/lib/adiba-voice-wakeup/baseline")


def verdict_baseline(write=True):
    """প্রথম চালুর মুহূর্ত; এর আগের verdict wake-up নয়।
    ফাইল না থাকলে এখনই baseline (write হলে সংরক্ষণ)।"""
    try:
        with open(BASELINE_FILE, encoding="utf-8") as fh:
            return datetime.fromisoformat(fh.read().strip())
    except (OSError, ValueError):
        pass
    now = datetime.now(timezone.utc)
    if write:
        try:
            os.makedirs(os.path.dirname(BASELINE_FILE), exist_ok=True)
            with open(BASELINE_FILE, "w", encoding="utf-8") as fh:
                fh.write(now.isoformat() + "\n")
        except OSError as exc:
            print(f"baseline লেখা যায়নি: {type(exc).__name__}",
                  file=sys.stderr)
    return now


def fetch_candidates(conn, baseline):
    cur = conn.cursor()
    set_tenant_context(cur, TENANT, "Adiba-system")
    rows = {}
    for name, sql in QUERIES.items():
        if name == "mama_verdict":
            cur.execute(sql, (baseline,))
        else:
            cur.execute(sql)
        rows[name] = cur.fetchall()
    conn.commit()
    cur.close()
    return rows


def drop_to_adiba():
    """root হলে VAPID key memory-তে পড়ে adiba-তে drop (peer auth)।
    alert_push.py-র প্রমাণিত pattern।"""
    if webpush is None or webpush.vapid_public_key() is None:
        print("VAPID key configure হয়নি", file=sys.stderr)
        return False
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
            return False
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true",
                    help="প্রার্থী/guard দেখাও, call/push তৈরি নয়")
    args = ap.parse_args()

    # Baseline root থাকতেই পড়ো/লেখো (StateDirectory root-এর);
    # drop-এর পর adiba user লিখতে পারবে না।
    baseline = verdict_baseline(write=not args.dry_run)
    if not drop_to_adiba():
        return 1
    now_dhaka = datetime.now(DHAKA)
    vc.init(db_connect=db_connect,
            set_tenant_context=set_tenant_context,
            close_db=lambda conn: conn.close(),
            send_push=send_push, api_tenant=TENANT,
            secret_re=re.compile(r"(password|api[_-]?key|secret)",
                                 re.IGNORECASE))

    conn = db_connect()
    try:
        rows = fetch_candidates(conn, baseline)
    finally:
        conn.close()

    settings = rows["settings"][0] if rows["settings"] else None
    enabled = bool(settings[0]) if settings else False
    candidate = decide(rows["decisions"], rows["blockers"],
                       rows["mama_verdict"], rows["recent_auto"])
    print(f"voice-wakeup {now_dhaka.isoformat()} enabled={enabled} "
          f"decisions={len(rows['decisions'])} "
          f"blockers_overdue={len(rows['blockers'])} "
          f"verdicts={len(rows['mama_verdict'])} "
          f"candidate={candidate[0] if candidate else 'none'}")
    if not enabled:
        print("  deferred: auto wake-up settings-এ বন্ধ "
              "(Alex Settings থেকে চালু করতে পারেন)")
        return 0
    if candidate is None:
        print("  কোনো নতুন প্রয়োজন নেই — call নয়")
        return 0
    source, subject, decision_keys = candidate
    print(f"  candidate {source}: {subject}")
    if args.dry_run:
        print("  dry-run: call/push তৈরি হয়নি")
        return 0
    try:
        _status, payload = vc.create_auto_call(
            source, subject, decision_keys=decision_keys, push=True)
    except vc.VoiceError as exc:
        if exc.code in DEFER_CODES:
            print(f"  deferred ({exc.code}): {exc.message}")
            return 0
        print(f"  FAIL {exc.status} {exc.code}: {exc.message}",
              file=sys.stderr)
        return 1
    push = payload.get("push") or {}
    print(f"  call {payload['call_key']} status={payload['status']} "
          f"deduplicated={payload['deduplicated']} "
          f"push_sent={push.get('sent', 0)}/"
          f"{push.get('subscriptions', 0)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
