#!/usr/bin/env python3
"""Agent presence / SLA summary (2026-12-05, Mama order-এর presence ধাপ)।

Pure logic মাত্র: DB/network/file কিছুই ছোঁয় না। Caller (app.py) বিদ্যমান
payload থেকে প্রতি agent-এর ছোট dict দেয়, এখানে শুধু হিসাব হয়:

    summarize_presence([
        {"slug": "hermes", "name": "Hermes",
         "presence_status": "online",
         "last_heartbeat_at": "2026-12-05T17:26:20+00:00",
         "pending_since": "2026-12-05T16:00:00+00:00",
         "pending_count": 2, "read_only": False},
        ...
    ], now=...)

Presence নিয়ম (সৎ unknown-ই মূল কথা, কখনো fake online নয়):
- online  : heartbeat বয়স < ৯০ সেকেন্ড (dashboard.js / app.py-র
            `interval '90 seconds'`-এর সঙ্গে একই threshold) এবং
            declared status "offline" নয়।
- stale   : heartbeat বয়স ৯০ সেকেন্ড – ৩০ মিনিটের কম; অথবা fresh
            heartbeat থাকলেও declared "offline" (পরস্পরবিরোধী প্রমাণ)।
- offline : heartbeat বয়স >= ৩০ মিনিট; অথবা heartbeat নেই কিন্তু
            declared status স্পষ্ট "offline"।
- unknown : heartbeat নেই/পড়া যায় না এবং declared "offline"-ও নয়।
            Declared "online" একা online প্রমাণ করে না — heartbeat-ই
            প্রমাণ। Read-only agent (Brother) নীরব থাকলে unknown,
            fake online/offline কোনোটাই নয়।

SLA নিয়ম (Watchdog: pending কাজে action না হলে):
- pending বয়স < ৩০ মিনিট -> ok; >= ৩০ মিনিট -> reminder;
  >= ২ ঘণ্টা -> alert; >= ৬ ঘণ্টা -> blocker।
- Pending আছে কিন্তু বয়স জানা নেই, বা pending তথ্যই আসেনি -> unknown
  (অনুমানে ok নয়)। pending_count == 0 হলে ok।
- Read-only agent-এর SLA প্রযোজ্য নয় (sla_applicable=False): level
  হিসাব করে দেখানো হয়, কিন্তু worst/escalation তালিকায় ওঠে না —
  যাকে কাজ দেওয়াই যায় না, তাকে watchdog তাড়া দেবে না।

Input-এর whitelist-বহির্ভূত field output-এ যায় না (secret echo-র পথ
বন্ধ)। Trading সিদ্ধান্ত এখানে নেই। Demo Gate LOCKED।
"""

from datetime import datetime, timezone

ONLINE_MAX_AGE_SECONDS = 90          # dashboard.js / app.py-র সঙ্গে মিলিয়ে
STALE_MAX_AGE_SECONDS = 30 * 60      # এর পর offline
SLA_REMINDER_SECONDS = 30 * 60
SLA_ALERT_SECONDS = 2 * 60 * 60
SLA_BLOCKER_SECONDS = 6 * 60 * 60

PRESENCE_LABELS_BN = {
    "online": "অনলাইন",
    "stale": "ঝিমিয়ে আছে (heartbeat পুরনো)",
    "offline": "অফলাইন",
    "unknown": "অজানা (heartbeat নেই)",
}
SLA_LABELS_BN = {
    "ok": "ঠিক আছে",
    "reminder": "মনে করিয়ে দিতে হবে (৩০ মিনিট+ pending)",
    "alert": "সতর্কতা (২ ঘণ্টা+ pending)",
    "blocker": "Blocker (৬ ঘণ্টা+ pending)",
    "unknown": "অজানা (pending বয়স জানা নেই)",
}
_SLA_RANK = {"ok": 0, "unknown": 1, "reminder": 2, "alert": 3, "blocker": 4}
_BN_DIGITS = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")


def _parse_dt(value):
    """datetime / ISO string / None -> aware datetime অথবা None।
    Naive datetime UTC ধরা হয় (DB timestamptz সবসময় aware আসে)।"""
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            dt = datetime.fromisoformat(text.replace("Z", "+00:00")
                                        .replace("z", "+00:00"))
        except ValueError:
            return None
    else:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _clean_text(value, limit=80):
    if value is None:
        return None
    text = str(value).strip()
    return text[:limit] if text else None


def _first(agent, *keys):
    for key in keys:
        if agent.get(key) is not None:
            return agent[key]
    return None


def format_age_bn(seconds):
    """বয়সের বাংলা রূপ: '৪৫ সেকেন্ড আগে' / '১২ মিনিট আগে' ইত্যাদি।"""
    if seconds is None:
        return "জানা নেই"
    seconds = max(0, int(seconds))
    if seconds < 60:
        value, unit = seconds, "সেকেন্ড"
    elif seconds < 3600:
        value, unit = seconds // 60, "মিনিট"
    elif seconds < 86400:
        value, unit = seconds // 3600, "ঘণ্টা"
    else:
        value, unit = seconds // 86400, "দিন"
    return f"{str(value).translate(_BN_DIGITS)} {unit} আগে"


def _presence(declared, heartbeat_age):
    """(status, note_bn) — heartbeat-ই প্রমাণ, declared একা নয়।"""
    if heartbeat_age is None:
        if declared == "offline":
            return "offline", "heartbeat নেই, declared offline"
        return "unknown", "heartbeat পাওয়া যায়নি — online ধরা যাবে না"
    if heartbeat_age < ONLINE_MAX_AGE_SECONDS:
        if declared == "offline":
            return "stale", "fresh heartbeat কিন্তু declared offline"
        return "online", None
    if heartbeat_age < STALE_MAX_AGE_SECONDS:
        return "stale", None
    return "offline", None


def _sla_level(pending_age, pending_count, has_pending_info):
    if pending_age is not None:
        if pending_age >= SLA_BLOCKER_SECONDS:
            return "blocker"
        if pending_age >= SLA_ALERT_SECONDS:
            return "alert"
        if pending_age >= SLA_REMINDER_SECONDS:
            return "reminder"
        return "ok"
    if pending_count is not None:
        # pending আছে কিন্তু সবচেয়ে পুরনোটার বয়স জানা নেই -> unknown।
        return "ok" if pending_count == 0 else "unknown"
    return "unknown" if not has_pending_info else "ok"


def summarize_agent(agent, now):
    """এক agent-এর presence+SLA হিসাব। Whitelist output মাত্র।"""
    if not isinstance(agent, dict):
        agent = {}
    slug = _clean_text(_first(agent, "slug", "tenant_id", "agent_key"))
    name = _clean_text(_first(agent, "name", "display_name", "agent_name")) \
        or slug
    declared = _clean_text(_first(agent, "presence_status", "status",
                                  "agent_presence_status"), limit=32)
    declared = declared.lower() if declared else None
    read_only = bool(_first(agent, "read_only", "is_read_only", "readonly"))

    heartbeat = _parse_dt(_first(agent, "last_heartbeat_at",
                                 "agent_last_heartbeat_at"))
    heartbeat_age = None
    heartbeat_in_future = False
    if heartbeat is not None:
        raw_age = (now - heartbeat).total_seconds()
        heartbeat_in_future = raw_age < -5
        heartbeat_age = max(0, int(raw_age))
    status, note = _presence(declared, heartbeat_age)
    if read_only and status == "unknown":
        note = "read-only agent নীরব — heartbeat নেই, অনুমান করা হয়নি"

    pending_since = _parse_dt(_first(agent, "pending_since",
                                     "oldest_pending_at",
                                     "pending_oldest_since"))
    pending_age = None
    raw_age = _first(agent, "pending_age_seconds",
                     "oldest_pending_age_seconds")
    if pending_since is not None:
        pending_age = max(0, int((now - pending_since).total_seconds()))
    elif isinstance(raw_age, (int, float)) and not isinstance(raw_age, bool):
        pending_age = max(0, int(raw_age))
    raw_count = _first(agent, "pending_count", "cross_in_pending")
    pending_count = None
    if isinstance(raw_count, (int, float)) \
            and not isinstance(raw_count, bool):
        pending_count = max(0, int(raw_count))
    has_pending_info = pending_since is not None or raw_age is not None \
        or pending_count is not None
    sla_level = _sla_level(pending_age, pending_count, has_pending_info)

    return {
        "slug": slug,
        "name": name,
        "presence_status": status,
        "presence_label_bn": PRESENCE_LABELS_BN[status],
        "declared_status": declared,
        "last_heartbeat_at": heartbeat.isoformat() if heartbeat else None,
        "heartbeat_age_seconds": heartbeat_age,
        "heartbeat_age_bn": format_age_bn(heartbeat_age)
        if heartbeat_age is not None else None,
        "heartbeat_in_future": heartbeat_in_future,
        "read_only": read_only,
        "pending_count": pending_count,
        "pending_since": pending_since.isoformat()
        if pending_since else None,
        "pending_age_seconds": pending_age,
        "pending_age_bn": format_age_bn(pending_age)
        if pending_age is not None else None,
        "sla_level": sla_level,
        "sla_label_bn": SLA_LABELS_BN[sla_level],
        "sla_applicable": not read_only,
        "note_bn": note,
    }


def summarize_presence(agents, now=None):
    """সব agent-এর summary: per-agent তালিকা, counts, worst তালিকা।

    worst = SLA প্রযোজ্য এবং level ok নয় এমন agent, খারাপ থেকে
    কম খারাপ ক্রমে (level, তারপর pending বয়স)। Read-only agent
    worst-এ ওঠে না।"""
    now_dt = _parse_dt(now) or datetime.now(timezone.utc)
    rows = [summarize_agent(a, now_dt) for a in (agents or [])]

    presence_counts = {key: 0 for key in PRESENCE_LABELS_BN}
    sla_counts = {key: 0 for key in SLA_LABELS_BN}
    sla_not_applicable = 0
    for row in rows:
        presence_counts[row["presence_status"]] += 1
        if row["sla_applicable"]:
            sla_counts[row["sla_level"]] += 1
        else:
            sla_not_applicable += 1
    presence_counts["total"] = len(rows)

    worst = [r for r in rows
             if r["sla_applicable"] and r["sla_level"] != "ok"]
    worst.sort(key=lambda r: (_SLA_RANK[r["sla_level"]],
                              r["pending_age_seconds"] or 0),
               reverse=True)
    worst_sla = worst[0]["sla_level"] if worst else "ok"

    return {
        "generated_at": now_dt.isoformat(),
        "thresholds": {
            "online_max_age_seconds": ONLINE_MAX_AGE_SECONDS,
            "stale_max_age_seconds": STALE_MAX_AGE_SECONDS,
            "sla_reminder_seconds": SLA_REMINDER_SECONDS,
            "sla_alert_seconds": SLA_ALERT_SECONDS,
            "sla_blocker_seconds": SLA_BLOCKER_SECONDS,
        },
        "agents": rows,
        "presence_counts": presence_counts,
        "sla_counts": sla_counts,
        "sla_not_applicable": sla_not_applicable,
        "worst_sla": worst_sla,
        "worst_sla_label_bn": SLA_LABELS_BN[worst_sla],
        "worst": [{"slug": r["slug"], "name": r["name"],
                   "presence_status": r["presence_status"],
                   "sla_level": r["sla_level"],
                   "sla_label_bn": r["sla_label_bn"],
                   "pending_since": r["pending_since"],
                   "pending_age_seconds": r["pending_age_seconds"],
                   "pending_age_bn": r["pending_age_bn"]}
                  for r in worst],
    }


def agent_from_tenant_overview(row, pending_since=None, read_only=False):
    """tenant_overview row (fetch_hub_payload) -> summarize input।
    row-তে presence_status/last_heartbeat_at থাকে; pending-এর
    নির্ভুল উৎস SQL aggregate-এর oldest_pending_at +
    cross_in_pending_live (একই snapshot)। Live count থাকলে
    summary-র cross_in_pending (১২০s পর্যন্ত পুরনো হতে পারে)
    ব্যবহার হয় না; pending_since স্পষ্টভাবে দিলে সেটাই জেতে।"""
    row = row if isinstance(row, dict) else {}
    live_count = row.get("cross_in_pending_live")
    return {
        "slug": row.get("slug") or row.get("tenant_id"),
        "name": row.get("display_name"),
        "presence_status": row.get("presence_status"),
        "last_heartbeat_at": row.get("last_heartbeat_at"),
        "pending_since": pending_since
        if pending_since is not None else row.get("oldest_pending_at"),
        "pending_count": live_count if live_count is not None
        else row.get("cross_in_pending"),
        "read_only": read_only,
    }


def oldest_pending_since(cross_tasks, slug):
    """cross_tasks payload থেকে slug-এর সবচেয়ে পুরনো pending
    (to_tenant=slug, status='pending') কাজের created_at; না থাকলে None।
    DEPRECATED (2026-12-05 accuracy fix): payload LIMIT 200 বলে
    সবচেয়ে পুরনো pending বাদ পড়তে পারে — production পথে SQL
    aggregate-এর oldest_pending_at ব্যবহার হয়। এটা শুধু পুরনো
    caller/test-এর সামঞ্জস্যের জন্য রাখা।"""
    oldest = None
    for task in cross_tasks or []:
        if not isinstance(task, dict):
            continue
        if task.get("to_tenant") != slug or task.get("status") != "pending":
            continue
        created = _parse_dt(task.get("created_at"))
        if created is not None and (oldest is None or created < oldest):
            oldest = created
    return oldest
