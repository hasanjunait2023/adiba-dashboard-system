#!/usr/bin/env python3
"""গুরুত্বপূর্ণ alert push dispatcher (Alex অনুমোদন 2026-12-05 23:40 +06)।

PWA Web Push আগেই live (backend/api/webpush.py, migration 0022,
send_push.py CLI)। এই worker প্রতি ৫ মিনিটে (systemd timer, new VPS)
DB দেখে শুধু গুরুত্বপূর্ণ ঘটনায় নিজে থেকে push পাঠায়:

  * Mama verdict — mentor_gate_status-এ নতুন verdict (48h window),
    অথবা Mama-gate task সম্পন্ন (completed_at 48h window)
  * Blocker — নতুন OPEN blocker; next-action overdue (high);
    24h+ overdue (critical, Needs Action নিয়মের সঙ্গে মিলিয়ে)
  * Blocked task — ২ ঘণ্টা+ blocked থাকলে high (blocked_at ভিত্তিক,
    Alex অনুমোদন 2026-12-05 23:52 +06; একই episode-এ একবারই)
  * Decision — নতুন pending decision (tier_c হলে critical);
    72h+ pending হলে critical escalation
  * Critical Needs Action (aggregate, count বাড়লেই আবার) —
    stale L3 task (≥120m, চলছে/verification), Mama SLA ≥24h,
    team queue >4, new_vps offline/stale
  * Stale L2 (≥60m) aggregate high; Mama SLA ≥12h aggregate high

নিয়ম:
  * Dedupe: push_notifications-এ source='alert-push' + tag=event key।
    সফল পাঠানো (sent_count>0) বা baseline row থাকলে একই ঘটনায়
    আবার push নয়। ব্যর্থ পাঠানো audit-এ থাকে কিন্তু dedupe আটকায়
    না — পরের run-এ retry, একই tag-এ 24h-এ সর্বোচ্চ 3 ব্যর্থ চেষ্টা।
  * Baseline: প্রথম চালুতে --baseline বর্তমান সব ঘটনা push ছাড়া
    record করে — পুরনো জমে থাকা ঘটনায় flood নয়, শুধু নতুন ঘটনা।
  * Quiet hours 23:00–07:00 Asia/Dhaka: critical ছাড়া সব deferred
    (record হয় না; সকালে ঘটনা তখনো থাকলে তখন যাবে, মিটে গেলে
    যাবেই না)। Critical quiet hours পেরিয়ে যায়।
  * Rate cap: Dhaka দিনে non-critical সর্বোচ্চ 12, এক run-এ
    সর্বোচ্চ 4 (critical আগে); বাকি deferred, হারায় না।
  * Payload generic: lock screen-এ sensitive বিস্তারিত নয় — task/
    decision-এর title, টাকার অঙ্ক, secret কিছুই নয়; শুধু ঘটনার
    ধরন + সংখ্যা। Tap করলে Decision Inbox / Needs Action খোলে।
  * Alex Needs Action-এ ack/snooze করে থাকলে সেই item-এ push নয়।
  * Tier C: শুধু জানানো — কোনো trade/Demo/money action নয়।

চালানো (new VPS, root — VAPID key পড়ে adiba user-এ drop, DB peer
auth; send_push.py-র একই pattern):
  python3 /opt/adiba-backend/worker/alert_push.py [--dry-run]
  python3 /opt/adiba-backend/worker/alert_push.py --baseline
  python3 /opt/adiba-backend/worker/alert_push.py --test
"""

import argparse
import hashlib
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

try:
    import psycopg2 as pg
except ImportError:  # pragma: no cover
    try:
        import psycopg as pg
    except ImportError:
        pg = None  # unit test-এ DB লাগে না; live-এ VPS-এ আছে

DHAKA = timezone(timedelta(hours=6))  # Asia/Dhaka, DST নেই
SOURCE = "alert-push"
QUIET_START_HOUR = 23
QUIET_END_HOUR = 7
DAILY_NONCRITICAL_CAP = 12
PER_RUN_CAP = 4
MAX_FAILED_ATTEMPTS_24H = 3
BASELINE_TITLE = "alert-push baseline (no push)"
# Decision/blocker discrete ঘটনা daily cap-এর বাইরে (dedupe-ই সীমা);
# cap শুধু informational aggregate-এর জন্য, যাতে সেগুলো আসল
# decision push-এর জায়গা খেয়ে না ফেলে।
DAILY_CAP_EXEMPT = {"decision-pending", "blocker-open",
                    "blocker-overdue", "mama-verdict", "test",
                    "task-blocked-2h"}
# Quiet hours পেরোয় শুধু discrete critical (Tier C decision,
# 72h decision, 24h+ overdue blocker)। Daily aggregate critical
# (queue/stale/SLA) রাত ১২টায় date বদলেই বাজবে না — সকালে যাবে।
QUIET_EXEMPT = {"decision-tier-c", "decision-critical",
                "blocker-critical"}

# kind -> (severity, title, body_template, url, urgency)
# body-তে শুধু {n} সংখ্যা বসে — title/বিস্তারিত কখনো নয়।
KINDS = {
    "mama-verdict": ("high", "বস, Mama verdict এসেছে",
                     "Mentor gate-এ নতুন verdict record হয়েছে। "
                     "Dashboard-এ দেখুন।", "/#/alerts", "normal"),
    "mama-gate-done": ("high", "বস, Mama gate-এর কাজ সম্পন্ন",
                       "গত ২৪ ঘণ্টায় Mama gate পেরিয়ে {n}টি কাজ "
                       "সম্পন্ন হয়েছে।", "/#/alerts", "normal"),
    "blocker-open": ("high", "বস, নতুন blocker খুলেছে",
                     "একটি নতুন OPEN blocker আছে। Needs Action-এ "
                     "দেখুন।", "/#/alerts", "normal"),
    "blocker-overdue": ("high", "বস, blocker-এর next action overdue",
                        "একটি blocker-এর নির্ধারিত সময় পেরিয়ে "
                        "গেছে।", "/#/alerts", "normal"),
    "blocker-critical": ("critical", "বস, critical blocker",
                         "একটি blocker ২৪ ঘণ্টার বেশি overdue। "
                         "এখনই দেখুন।", "/#/alerts", "high"),
    "task-blocked-2h": ("high", "বস, কাজ ২ ঘণ্টা+ blocked",
                        "একটি কাজ ২ ঘণ্টার বেশি blocked আছে। "
                        "Needs Action-এ দেখুন।", "/#/alerts", "normal"),
    "decision-pending": ("high", "বস, আপনার সিদ্ধান্ত দরকার",
                         "Decision Inbox-এ নতুন pending decision "
                         "আছে।", "/#/decisions", "normal"),
    "decision-tier-c": ("critical", "বস, Tier C সিদ্ধান্ত দরকার",
                        "Decision Inbox-এ Tier C pending decision "
                        "আছে।", "/#/decisions", "high"),
    "decision-critical": ("critical", "বস, decision ৭২ ঘণ্টা pending",
                          "একটি decision অনেকক্ষণ ধরে pending। "
                          "Decision Inbox-এ দেখুন।",
                          "/#/decisions", "high"),
    "stale-l2": ("high", "বস, stale কাজ জমেছে",
                 "{n}টি কাজ ৬০ মিনিটের বেশি update পায়নি।",
                 "/#/alerts", "normal"),
    "stale-l3": ("critical", "বস, critical stale কাজ",
                 "{n}টি কাজ ১২০ মিনিটের বেশি update পায়নি "
                 "(STALE L3)।", "/#/alerts", "high"),
    "mama-sla-high": ("high", "বস, Mama SLA ঝুঁকিতে",
                      "{n}টি Mama-gate কাজ ১২ ঘণ্টা পেরিয়েছে।",
                      "/#/alerts", "normal"),
    "mama-sla-critical": ("critical", "বস, Mama SLA breach",
                          "{n}টি Mama-gate কাজ ২৪ ঘণ্টা পেরিয়েছে।",
                          "/#/alerts", "high"),
    "queue-critical": ("critical", "বস, queue alarm",
                       "{n}টি team-এর queue ৪-এর বেশি।",
                       "/#/alerts", "high"),
    "device-critical": ("critical", "বস, new VPS offline/stale",
                        "Device metrics আসছে না বা device offline।",
                        "/#/devices", "high"),
    "test": ("high", "বস, alert push test",
             "গুরুত্বপূর্ণ alert push চালু হয়েছে — এটা একটাই "
             "test notification।", "/#/alerts", "normal"),
}


def is_quiet(now_dhaka):
    """23:00–07:00 Dhaka quiet hours কিনা।"""
    return now_dhaka.hour >= QUIET_START_HOUR \
        or now_dhaka.hour < QUIET_END_HOUR


def make_tag(kind, key):
    """push_notifications.tag (pattern ^[A-Za-z0-9._-]{1,64}$) —
    readable dedupe key; লম্বা হলে truncate + hash suffix।"""
    raw = re.sub(r"[^A-Za-z0-9._-]", "-", f"ap-{kind}-{key}")
    raw = re.sub(r"-+", "-", raw).strip("-.")
    if len(raw) <= 64:
        return raw
    digest = hashlib.sha256(raw.encode()).hexdigest()[:8]
    return raw[:55].rstrip("-.") + "-" + digest


def build_event(kind, key, count=1):
    severity, title, body, url, urgency = KINDS[kind]
    return {"kind": kind, "key": key, "tag": make_tag(kind, key),
            "severity": severity, "title": title,
            "body": body.format(n=count), "url": url,
            "urgency": urgency, "count": count}


def select_events(events, done_tags, failed_counts, now_dhaka,
                  sent_today_noncritical):
    """Pure selection: (to_send, deferred[(event, reason)])।

    done_tags: আগেই সফল/baseline tag-এর set (dedupe)।
    failed_counts: tag -> 24h ব্যর্থ চেষ্টা সংখ্যা।
    Critical quiet hours ও daily cap পেরোয়, কিন্তু per-run cap
    সবার জন্য (flood রক্ষা; বাকি পরের run-এ)।"""
    quiet = is_quiet(now_dhaka)
    ordered = sorted(events, key=lambda e: (
        0 if e["severity"] == "critical" else 1, e["kind"], e["key"]))
    to_send, deferred = [], []
    noncritical_today = sent_today_noncritical
    for ev in ordered:
        if ev["tag"] in done_tags:
            deferred.append((ev, "dedupe"))
        elif failed_counts.get(ev["tag"], 0) >= MAX_FAILED_ATTEMPTS_24H:
            deferred.append((ev, "failed-cap"))
        elif quiet and ev["kind"] not in QUIET_EXEMPT:
            deferred.append((ev, "quiet-hours"))
        elif ev["severity"] != "critical" \
                and ev["kind"] not in DAILY_CAP_EXEMPT \
                and noncritical_today >= DAILY_NONCRITICAL_CAP:
            deferred.append((ev, "daily-cap"))
        elif len(to_send) >= PER_RUN_CAP:
            deferred.append((ev, "per-run-cap"))
        else:
            to_send.append(ev)
            if ev["severity"] != "critical" \
                    and ev["kind"] not in DAILY_CAP_EXEMPT:
                noncritical_today += 1
    return to_send, deferred


# --- DB থেকে বর্তমান ঘটনা -------------------------------------------------
# সব query tenant 'adiba' — Alex-এর subscription ওই tenant-এই।
# Ack/snooze করা Needs Action item বাদ (attention_actions, 0010)।

_ACK_EXCLUDE = """
  AND NOT EXISTS (SELECT 1 FROM attention_actions aa
                  WHERE aa.item_id = {item}
                    AND (aa.acknowledged_at IS NOT NULL
                         OR aa.snoozed_until > now()))
"""

QUERIES = {
    # Mama verdict: mentor gate-এ নতুন verdict (UNKNOWN নয়)
    "mama_verdict": """
        SELECT mentor_id || ':' || stage || ':' || verdict || ':'
               || extract(epoch FROM updated_at)::bigint
        FROM mentor_gate_status
        WHERE tenant_id = 'adiba' AND verdict <> 'UNKNOWN'
          AND updated_at > now() - interval '48 hours'""",
    # Mama-gate task সম্পন্ন (verdict-পরবর্তী closure proxy)
    "mama_gate_done": """
        SELECT task_key FROM tasks
        WHERE tenant_id = 'adiba'
          AND gate IN ('mama', 'mama_then_alex')
          AND status = 'সম্পন্ন'
          AND completed_at > now() - interval '24 hours'""",
    "blocker_open": """
        SELECT blocker_key FROM blockers
        WHERE tenant_id = 'adiba' AND status = 'OPEN'
          AND opened_at > now() - interval '48 hours'"""
        + _ACK_EXCLUDE.format(item="'blocker:' || blocker_key"),
    "blocker_overdue": """
        SELECT blocker_key FROM blockers
        WHERE tenant_id = 'adiba' AND status = 'OPEN'
          AND next_action_at < now()
          AND next_action_at >= now() - interval '24 hours'"""
        + _ACK_EXCLUDE.format(item="'blocker:' || blocker_key"),
    "blocker_critical": """
        SELECT blocker_key FROM blockers
        WHERE tenant_id = 'adiba' AND status = 'OPEN'
          AND next_action_at < now() - interval '24 hours'"""
        + _ACK_EXCLUDE.format(item="'blocker:' || blocker_key"),
    # Blocked task ২ ঘণ্টা+ (blocked_at = আসল blocked মুহূর্ত,
    # migration 0041+0043)। Key-তে blocked_at epoch: একই episode-এ
    # dedupe, re-block হলে নতুন episode। Guard meta task বাদ।
    "blocked_2h": """
        SELECT task_key || ':'
               || extract(epoch FROM blocked_at)::bigint
        FROM tasks
        WHERE tenant_id = 'adiba' AND status = 'blocked'
          AND blocked_at < now() - interval '2 hours'
          AND task_key NOT LIKE 'stale-escalation-%'
          AND coalesce(source_ref, '') NOT LIKE 'stale-task-guard:%'"""
        + _ACK_EXCLUDE.format(item="'task:' || task_key"),
    "decision_pending": """
        SELECT request_key, tier,
               extract(epoch FROM (now() - created_at)) / 3600
        FROM decision_requests
        WHERE tenant_id = 'adiba'
          AND (status = 'pending'
               OR (status = 'deferred'
                   AND (deferred_until IS NULL
                        OR deferred_until <= now())))"""
        + _ACK_EXCLUDE.format(item="'decision:' || request_key"),
    # Stale aggregate (Needs Action isStaleTask নিয়ম: guard task বাদ)
    "stale": """
        SELECT count(*) FILTER (WHERE updated_at
                   < now() - interval '120 minutes'),
               count(*) FILTER (WHERE updated_at
                   >= now() - interval '120 minutes')
        FROM tasks
        WHERE tenant_id = 'adiba'
          AND status IN ('চলছে', 'verification')
          AND updated_at < now() - interval '60 minutes'
          AND task_key NOT LIKE 'stale-escalation-%'
          AND coalesce(source_ref, '') NOT LIKE 'stale-task-guard:%'"""
        + _ACK_EXCLUDE.format(item="'task:' || task_key"),
    # Mama SLA aggregate: receipt বা তৈরি থেকে বয়স (dashboard.js নিয়ম)
    "mama_sla": """
        SELECT count(*) FILTER (WHERE age_h >= 24),
               count(*) FILTER (WHERE age_h >= 12 AND age_h < 24)
        FROM (
          SELECT extract(epoch FROM (now() - coalesce(
                   (SELECT max(r.submitted_at) FROM receipts r
                    WHERE r.task_id = t.id), t.created_at))) / 3600
                   AS age_h
          FROM tasks t
          WHERE t.tenant_id = 'adiba'
            AND t.gate IN ('mama', 'mama_then_alex')
            AND t.status NOT IN ('parked', 'সম্পন্ন')
        ) s""",
    "queue": """
        SELECT count(*) FROM (
          SELECT team_id FROM tasks
          WHERE tenant_id = 'adiba' AND team_id IS NOT NULL
            AND status IN ('পাওয়া', 'planning', 'অনুমোদন-অপেক্ষা',
                           'চলছে', 'verification', 'blocked')
          GROUP BY team_id HAVING count(*) > 4
        ) q""",
    "device": """
        SELECT count(*) FROM device_metrics
        WHERE tenant_id = 'adiba' AND device_key = 'new_vps'
          AND (NOT online
               OR checked_at < now() - interval '10 minutes')""",
}


def events_from_rows(rows, today_dhaka):
    """Query ফল -> event তালিকা। Aggregate ঘটনার key-তে তারিখ +
    count: দিনে একবার, count বাড়লে আবার (কমলে নয়)।"""
    events = []
    for key in rows.get("mama_verdict", []):
        events.append(build_event("mama-verdict", key[0]))
    done_n = len(rows.get("mama_gate_done", []))
    if done_n:
        # প্রতি completion-এ push নয়: দিনে count-এর 3-bucket বাড়লেই
        bucket = (done_n + 2) // 3
        events.append(build_event(
            "mama-gate-done", f"{today_dhaka}:b{bucket}", done_n))
    for key in rows.get("blocker_open", []):
        events.append(build_event("blocker-open", key[0]))
    for key in rows.get("blocker_overdue", []):
        events.append(build_event(
            "blocker-overdue", f"{key[0]}:{today_dhaka}"))
    for key in rows.get("blocker_critical", []):
        events.append(build_event(
            "blocker-critical", f"{key[0]}:{today_dhaka}"))
    for key in rows.get("blocked_2h", []):
        events.append(build_event("task-blocked-2h", key[0]))
    for request_key, tier, age_h in rows.get("decision_pending", []):
        if tier == "tier_c":
            events.append(build_event("decision-tier-c", request_key))
        elif age_h is not None and float(age_h) >= 72:
            events.append(build_event("decision-critical", request_key))
        else:
            events.append(build_event("decision-pending", request_key))
    stale = rows.get("stale", [(0, 0)])[0]
    if stale[0]:
        events.append(build_event(
            "stale-l3", f"{today_dhaka}:n{stale[0]}", stale[0]))
    if stale[1]:
        events.append(build_event(
            "stale-l2", f"{today_dhaka}:n{stale[1]}", stale[1]))
    sla = rows.get("mama_sla", [(0, 0)])[0]
    if sla[0]:
        events.append(build_event(
            "mama-sla-critical", f"{today_dhaka}:n{sla[0]}", sla[0]))
    if sla[1]:
        events.append(build_event(
            "mama-sla-high", f"{today_dhaka}:n{sla[1]}", sla[1]))
    queue = rows.get("queue", [(0,)])[0][0]
    if queue:
        events.append(build_event(
            "queue-critical", f"{today_dhaka}:n{queue}", queue))
    if rows.get("device", [(0,)])[0][0]:
        events.append(build_event("device-critical", today_dhaka))
    return events


def db_connect():
    conn = pg.connect(host="/var/run/postgresql", dbname="adiba_system",
                      user=os.environ.get("ADIBA_PUSH_DB_USER", "adiba"),
                      connect_timeout=5,
                      application_name="adiba-alert-push")
    cur = conn.cursor()
    cur.execute(
        "SELECT set_config('app.tenant_id', 'adiba', true), "
        "set_config('app.owner_view', 'off', true), "
        "set_config('app.actor', 'Adiba', true)")
    cur.close()
    return conn


def fetch_state(conn):
    cur = conn.cursor()
    rows = {}
    for name, sql in QUERIES.items():
        cur.execute(sql)
        rows[name] = cur.fetchall()
    # Dedupe: সফল পাঠানো বা baseline row-এর tag
    cur.execute(
        "SELECT DISTINCT tag FROM push_notifications "
        "WHERE tenant_id = 'adiba' AND source = %s "
        "AND (sent_count > 0 OR title = %s)", (SOURCE, BASELINE_TITLE))
    done_tags = {r[0] for r in cur.fetchall()}
    cur.execute(
        "SELECT tag, count(*) FROM push_notifications "
        "WHERE tenant_id = 'adiba' AND source = %s "
        "AND sent_count = 0 AND failed_count > 0 "
        "AND created_at > now() - interval '24 hours' GROUP BY tag",
        (SOURCE,))
    failed_counts = {r[0]: r[1] for r in cur.fetchall()}
    # আজ (Dhaka) non-critical পাঠানো সংখ্যা — critical tag চেনা যায়
    # kind থেকে; title মিলিয়ে গোনা সহজ ও নির্ভরযোগ্য।
    critical_titles = [v[1] for v in KINDS.values()
                       if v[0] == "critical"]
    cur.execute(
        "SELECT count(*) FROM push_notifications "
        "WHERE tenant_id = 'adiba' AND source = %s AND sent_count > 0 "
        "AND title <> ALL(%s) "
        "AND (created_at AT TIME ZONE 'Asia/Dhaka')::date "
        "    = (now() AT TIME ZONE 'Asia/Dhaka')::date",
        (SOURCE, critical_titles))
    sent_today = cur.fetchone()[0]
    cur.execute(
        "SELECT id::text, endpoint, p256dh, auth "
        "FROM push_subscriptions WHERE tenant_id = 'adiba' "
        "AND disabled_at IS NULL ORDER BY created_at")
    subs = cur.fetchall()
    conn.commit()
    cur.close()
    return rows, done_tags, failed_counts, sent_today, subs


def record_and_update(conn, ev, sent, failed, dead, fail, ok,
                      title=None):
    cur = conn.cursor()
    cur.execute(
        "SELECT set_config('app.tenant_id', 'adiba', true), "
        "set_config('app.owner_view', 'off', true), "
        "set_config('app.actor', 'Adiba', true)")
    if dead:
        cur.execute(
            "UPDATE push_subscriptions SET disabled_at = now(), "
            "failure_count = failure_count + 1 "
            "WHERE tenant_id = 'adiba' AND id = ANY(%s::uuid[])",
            (dead,))
    if fail:
        cur.execute(
            "UPDATE push_subscriptions "
            "SET failure_count = failure_count + 1 "
            "WHERE tenant_id = 'adiba' AND id = ANY(%s::uuid[])",
            (fail,))
    if ok:
        cur.execute(
            "UPDATE push_subscriptions SET failure_count = 0, "
            "last_seen_at = now() "
            "WHERE tenant_id = 'adiba' AND id = ANY(%s::uuid[])",
            (ok,))
    cur.execute(
        "INSERT INTO push_notifications (tenant_id, title, body, url, "
        "tag, source, created_by, sent_count, failed_count) "
        "VALUES ('adiba', %s, %s, %s, %s, %s, 'alert-push', %s, %s)",
        (title or ev["title"], ev["body"], ev["url"], ev["tag"],
         SOURCE, sent, failed))
    conn.commit()
    cur.close()


def send_event(conn, ev, subs):
    payload = {"title": ev["title"], "body": ev["body"],
               "url": ev["url"], "tag": ev["tag"]}
    sent = failed = 0
    dead, fail, ok = [], [], []
    for sub_id, endpoint, p256dh, auth in subs:
        try:
            status, _ = webpush.send_push(
                endpoint, p256dh, auth, payload,
                urgency=ev["urgency"],
                topic=re.sub(r"[^A-Za-z0-9_-]", "-", ev["tag"])[:32])
        except webpush.PushError:
            status = 0
        if 200 <= status < 300:
            sent += 1
            ok.append(sub_id)
        else:
            failed += 1
            (dead if status in (404, 410) else fail).append(sub_id)
    record_and_update(conn, ev, sent, failed, dead, fail, ok)
    return sent, failed


def drop_to_adiba():
    """root হলে VAPID key memory-তে পড়ে adiba-তে drop (peer auth)।
    send_push.py-র প্রমাণিত pattern।"""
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
                    help="ঘটনা/selection দেখাও, push/record নয়")
    ap.add_argument("--baseline", action="store_true",
                    help="বর্তমান ঘটনা push ছাড়া record (প্রথম চালু)")
    ap.add_argument("--test", action="store_true",
                    help="একটা স্পষ্ট test alert push (dedupe সহ)")
    args = ap.parse_args()

    if not drop_to_adiba():
        return 1
    now_dhaka = datetime.now(DHAKA)
    today = now_dhaka.date().isoformat()

    conn = db_connect()
    try:
        rows, done_tags, failed, sent_today, subs = fetch_state(conn)
        if args.test:
            events = [build_event("test", today)]
            # Test Alex-এর অনুমোদিত একবারের প্রমাণ: quiet/cap নয়,
            # কিন্তু dedupe প্রযোজ্য (দিনে একবারের বেশি test নয়)।
            to_send = [e for e in events if e["tag"] not in done_tags]
            deferred = [(e, "dedupe") for e in events
                        if e["tag"] in done_tags]
        else:
            events = events_from_rows(rows, today)
            to_send, deferred = select_events(
                events, done_tags, failed, now_dhaka, sent_today)

        print(f"alert-push {now_dhaka.isoformat()} "
              f"quiet={is_quiet(now_dhaka)} subs={len(subs)} "
              f"events={len(events)} send={len(to_send)} "
              f"deferred={len(deferred)} "
              f"sent_today_noncritical={sent_today}")
        for ev, reason in deferred:
            print(f"  deferred {ev['tag']} ({reason})")
        if args.dry_run:
            for ev in to_send:
                print(f"  would-send {ev['tag']} [{ev['severity']}]")
            return 0
        if args.baseline:
            recorded = 0
            for ev in events:
                if ev["tag"] in done_tags:
                    continue
                record_and_update(conn, ev, 0, 0, [], [], [],
                                  title=BASELINE_TITLE)
                recorded += 1
            print(f"baseline recorded={recorded} (push পাঠানো হয়নি)")
            return 0
        if to_send and not subs:
            # Subscription না থাকলে dedupe record নয় — Alex enable
            # করলে pending ঘটনা তখনো পৌঁছাবে।
            print("কোনো active subscription নেই — deferred রাখা হলো")
            return 3
        total_sent = total_failed = 0
        for ev in to_send:
            sent, failed_n = send_event(conn, ev, subs)
            total_sent += sent
            total_failed += failed_n
            print(f"  sent {ev['tag']} [{ev['severity']}] "
                  f"sent={sent} failed={failed_n}")
        print(f"alert-push done: pushed={len(to_send)} "
              f"sent={total_sent} failed={total_failed}")
        return 0 if total_failed == 0 else 1
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
