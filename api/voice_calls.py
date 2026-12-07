#!/usr/bin/env python3
"""PWA voice call core (Alex অনুমোদন 2026-12-05 23:40 +06;
planning teams/planning/PWA-VOICE-CALL-PLANNING-2026-12-05.md
ধাপ ২+৩; board pwa-voice-call-core-20261205)।

Engine-agnostic core: ElevenLabs key এখনো আসেনি বলে এই ধাপে live
voice engine সংযোগ নয় — call তৈরি/answer/later/decline/end,
briefing pack, scoped tools (get_pending_decisions /
get_project_status / get_system_status / submit_decision) আর
text-mode fallback end-to-end। Engine এলে শুধু voice স্তর বদলাবে,
এই core/API অপরিবর্তিত থাকবে।

নিরাপত্তা সীমা (hard):
- সব endpoint শুধু Alex owner session (app.py _require_owner);
  agent token (অন্য tenant-সহ) 403, unauth 401।
- লেখা শুধু migration 0042-এর SECURITY DEFINER দরজা দিয়ে;
  adiba_api-র সরাসরি table write নেই।
- Tier C decision এই পথে submit অসম্ভব (DB দরজা refuse করে) —
  call-এ শুধু জানানো, approval Decision Inbox-এ লিখিত confirm।
- Decision submit-এ confirm=true বাধ্যতামূলক, call answered
  থাকতে হবে — দুটোই DB-তে যাচাই।
- Push payload-এ purpose subject থাকে (Alex নির্দেশ
  2026-12-06: push দেখেই বুঝতে হবে কেন call); url /#/call/<id>।
- Auto wake-up (Alex অনুমোদন 2026-12-06; board
  live-voice-mic-latency-wakeup-20261206): internal worker
  (backend/worker/voice_wakeup.py, systemd timer) আসল প্রয়োজনে
  (pending decision / overdue blocker / Mama verdict) call তৈরি
  করে actor='Adiba-system' হিসেবে। Guard DB দরজাতেই (migration
  0056): settings.enabled (Alex Settings থেকে বন্ধ করতে পারেন),
  quiet hours 23:00–07:00, daily cap 5, cooldown 120m, একই
  purpose 24h-এ বারবার নয়। HTTP API দিয়ে auto source তৈরি
  অসম্ভব — শুধু internal worker পথ।
- প্রতিটি call-এর purpose payload (get_call/create/signed-url):
  {kind, subject, context_summary, first_message_bn,
  dynamic_variables{call_purpose, call_subject, call_context,
  call_briefing, …}} — subject/briefing/trigger_source থেকে, DB
  সত্য, বানানো নয়। call_briefing = compact Bengali DB briefing
  (≤1800 chars: counts, decision/blocker titles, mentor01/02/03,
  Demo LOCKED, generated_at)। signed-url-এ briefing live
  build_briefing() দিয়ে refresh (ব্যর্থ হলে snapshot fallback,
  latency log/response-এ)। Frontend initiation-এ
  dynamic_variables + first_message override পাঠায়, agent জানে
  কেন call করছে আর DB-তে কী অবস্থা।
- Trade/Demo/account পথ এখানে নেই; Demo Gate LOCKED অপরিবর্তিত।

app.py থেকে init() দিয়ে DB/push dependency আসে (circular import
নয়); unit test-এ fake dependency বসানো যায়।
"""

import datetime
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

try:
    import resilience as _resilience
except Exception:  # unit test-এ api dir path-এ না থাকলে request_id নেই
    _resilience = None

try:
    from zoneinfo import ZoneInfo
    DHAKA = ZoneInfo("Asia/Dhaka")
except Exception:  # tzdata না থাকলে Dhaka = UTC+6 (DST নেই)
    DHAKA = datetime.timezone(datetime.timedelta(hours=6), "Asia/Dhaka")

SOURCES = ("self", "test", "decision_batch", "blocker",
           "mama_verdict", "manual")
OWNER_SOURCES = ("self", "test", "manual")
AUTO_SOURCES = ("decision_batch", "blocker", "mama_verdict")
ACTIONS = ("answer", "later", "decline", "end")
VERDICTS = ("approve", "reject", "defer", "note")
TOOLS = ("get_pending_decisions", "get_project_status",
         "get_system_status", "submit_decision", "snooze_call",
         "end_call")
UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
MENTOR_RE = re.compile(r"^mentor-0[123]$")

# --- ElevenLabs live voice (Alex অনুমোদন 2026-12-06, VPS secure file;
# board elevenlabs-vps-secure-voice-20261206) -------------------------------
# Agent: Niharika voice, eleven_v4_turbo, bn (connector doc-এ যাচাইকৃত)।
ELEVENLABS_AGENT_ID = "agent_2901m93p30z6ff0tz42jgx4j46kb"
# Key শুধু এই ফাইল থেকে পড়া হয় (600, adiba_api মালিক; systemd
# BindPaths দিয়ে শুধু এই dir namespace-এ আসে)। Env/code/DB/chat-এ
# key কখনো নয়; log/response-এও নয় (signed_url শুধু owner-কে)।
ELEVENLABS_KEY_FILE = "/root/.adiba-private/elevenlabs.key"
ELEVENLABS_API = "https://api.elevenlabs.io"
_KEY_FORMAT_RE = re.compile(r"^[A-Za-z0-9_-]{20,200}$")
# Signed-url/key-config rate-limit (in-memory; restart-এ reset)।
_voice_rate = {}
_voice_rate_lock = threading.Lock()


def _rate_limited(bucket, limit, window_sec):
    now = time.time()
    with _voice_rate_lock:
        hits = [t for t in _voice_rate.get(bucket, [])
                if now - t < window_sec]
        if len(hits) >= limit:
            _voice_rate[bucket] = hits
            return True
        hits.append(now)
        _voice_rate[bucket] = hits
        return False

_deps = {}


def init(db_connect, set_tenant_context, close_db, send_push,
         api_tenant, secret_re):
    """app.py একবার ডাকে; dependency এখানে বসে।"""
    _deps.update(db_connect=db_connect,
                 set_tenant_context=set_tenant_context,
                 close_db=close_db, send_push=send_push,
                 api_tenant=api_tenant, secret_re=secret_re)


class VoiceError(Exception):
    def __init__(self, status, message, code=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code


def _db(sql, params=(), actor="Alex"):
    """Tenant contextসহ এক query; rows list। ব্যর্থ হলে VoiceError।"""
    conn = _deps["db_connect"]()
    if conn is None:
        raise VoiceError(503, "db unavailable")
    try:
        cur = conn.cursor()
        cur.execute("SET LOCAL statement_timeout = '5s'")
        _deps["set_tenant_context"](cur, _deps["api_tenant"], actor)
        cur.execute(sql, params)
        rows = cur.fetchall() if cur.description else []
        conn.commit()
        cur.close()
        return rows
    except VoiceError:
        raise
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        raise _map_db_error(exc)
    finally:
        try:
            _deps["close_db"](conn)
        except Exception:
            pass


def _map_db_error(exc):
    msg = str(exc)
    known = (
        ("call_not_found", 404, "call পাওয়া যায়নি"),
        ("request_not_found", 404, "decision request পাওয়া যায়নি"),
        ("tier_c_voice_forbidden", 403,
         "Tier C সিদ্ধান্ত call-এ approval নয় — Decision Inbox-এ "
         "লিখিত confirm দিন"),
        ("confirm_required", 400, "confirm ছাড়া decision submit নয়"),
        ("call_not_answered", 409, "আগে call answer করুন"),
        ("invalid_transition", 409, "call-এর বর্তমান অবস্থায় এই "
         "action চলে না"),
        ("already_decided", 409, "এই সিদ্ধান্ত আগেই দেওয়া হয়েছে"),
        ("auto_call_disabled", 409,
         "auto call settings-এ বন্ধ আছে"),
        ("quiet_hours", 409, "quiet hours চলছে"),
        ("daily_cap_reached", 409, "আজকের call সীমা শেষ"),
        ("cooldown_active", 409,
         "আগের auto call-এর cooldown চলছে"),
        ("duplicate_purpose", 409,
         "একই purpose-এ সম্প্রতি call হয়েছে"),
        ("owner_only", 403, "শুধু Alex owner session"),
        ("invalid_", 400, "input ঠিক নয়"),
    )
    for needle, status, message in known:
        if needle in msg:
            return VoiceError(status, message,
                              code=needle.rstrip("_"))
    sys.stderr.write(f"voice_calls db ব্যর্থ: {type(exc).__name__}\n")
    return VoiceError(503, "db unavailable")


def _jsonable(value):
    if isinstance(value, (datetime.datetime, datetime.date,
                          datetime.time)):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    return value


# --- Scoped tools (read-mostly; engine সংযোগের ভিত্তি) ------------------------

def tool_pending_decisions(actor="Alex"):
    """get_pending_decisions: pending/deferred decision + context।"""
    rows = _db(
        "SELECT request_key, project_key, title, context, options, "
        "recommendation, risk_note, tier, status, requested_by, "
        "due_at, created_at FROM decision_requests "
        "WHERE tenant_id = %s AND status IN ('pending','deferred') "
        "ORDER BY CASE tier WHEN 'tier_c' THEN 0 WHEN 'owner' THEN 1 "
        "ELSE 2 END, created_at LIMIT 20", (_deps["api_tenant"],), actor=actor)
    items = []
    for r in rows:
        items.append({
            "request_key": r[0], "project_key": r[1], "title": r[2],
            "context": r[3], "options": r[4], "recommendation": r[5],
            "risk_note": r[6], "tier": r[7], "status": r[8],
            "requested_by": r[9],
            "due_at": _jsonable(r[10]),
            "created_at": _jsonable(r[11]),
            # Tier C call-এ শুধু জানানো; submit DB-তেই বন্ধ।
            "voice_submit_allowed": r[7] != "tier_c",
        })
    return {"pending_decisions": items, "count": len(items)}


def tool_project_status(mentor=None, actor="Alex"):
    """get_project_status(mentor?): mentor project-এর live অবস্থা।"""
    if mentor is not None and not MENTOR_RE.match(mentor):
        raise VoiceError(400, "mentor ঠিক নয় (mentor-01/02/03)")
    rows = _db(
        "SELECT s.space_key, s.name, t.status, count(*) "
        "FROM tasks t JOIN lists l ON l.id = t.list_id "
        "JOIN spaces s ON s.id = l.space_id "
        "WHERE t.tenant_id = %s AND s.space_key LIKE 'mentor-%%' "
        "GROUP BY s.space_key, s.name, t.status "
        "ORDER BY s.space_key", (_deps["api_tenant"],), actor=actor)
    projects = {}
    for space_key, name, status, count in rows:
        if mentor and space_key != mentor:
            continue
        entry = projects.setdefault(space_key, {
            "space_key": space_key, "name": name, "total": 0,
            "running": 0, "completed": 0, "blocked_or_parked": 0,
            "awaiting_approval": 0})
        entry["total"] += int(count)
        if status in ("চলছে", "verification"):
            entry["running"] += int(count)
        elif status == "সম্পন্ন":
            entry["completed"] += int(count)
        elif status in ("blocked", "parked"):
            entry["blocked_or_parked"] += int(count)
        elif status == "অনুমোদন-অপেক্ষা":
            entry["awaiting_approval"] += int(count)
    blockers = _db(
        "SELECT title, owner, escalation_step, next_action, opened_at "
        "FROM blockers WHERE tenant_id = %s AND status = 'OPEN' "
        "ORDER BY opened_at LIMIT 10", (_deps["api_tenant"],), actor=actor)
    return {
        "projects": [projects[k] for k in sorted(projects)],
        "open_blockers": [{
            "title": b[0], "owner": b[1], "escalation_step": b[2],
            "next_action": b[3], "opened_at": _jsonable(b[4]),
        } for b in blockers],
    }


def tool_system_status(actor="Alex"):
    """get_system_status: board/blocker/Mama/decision সারাংশ।"""
    rows = _db(
        "SELECT "
        "(SELECT count(*) FROM tasks WHERE tenant_id = %s "
        "  AND status IN ('চলছে','verification')), "
        "(SELECT count(*) FROM tasks WHERE tenant_id = %s "
        "  AND status = 'অনুমোদন-অপেক্ষা'), "
        "(SELECT count(*) FROM tasks WHERE tenant_id = %s "
        "  AND gate = 'mama' AND status NOT IN ('সম্পন্ন')), "
        "(SELECT count(*) FROM blockers WHERE tenant_id = %s "
        "  AND status = 'OPEN'), "
        "(SELECT count(*) FROM decision_requests WHERE tenant_id = %s "
        "  AND status IN ('pending','deferred')), "
        "(SELECT count(*) FROM decision_requests WHERE tenant_id = %s "
        "  AND status IN ('pending','deferred') "
        "  AND tier = 'tier_c')",
        (_deps["api_tenant"],) * 6, actor=actor)
    r = rows[0]
    return {
        "running_tasks": int(r[0]),
        "awaiting_approval_tasks": int(r[1]),
        "mama_gate_open": int(r[2]),
        "open_blockers": int(r[3]),
        "pending_decisions": int(r[4]),
        "pending_tier_c_decisions": int(r[5]),
        "demo_gate": "LOCKED",
        "generated_at": datetime.datetime.now(DHAKA).isoformat(),
    }


def build_briefing(actor="Alex"):
    """Call শুরুর আগের briefing pack — DB সত্য, বানানো তথ্য নয়।"""
    decisions = tool_pending_decisions(actor=actor)
    projects = tool_project_status(actor=actor)
    system = tool_system_status(actor=actor)
    return {
        "generated_at": datetime.datetime.now(DHAKA).isoformat(),
        "pending_decisions": decisions["pending_decisions"],
        "projects": projects["projects"],
        "open_blockers": projects["open_blockers"],
        "system": system,
    }


def subject_for(briefing, source):
    """বিষয় এক লাইন — call screen-এ দেখাবে, push-এ নয়।"""
    n_dec = len(briefing.get("pending_decisions") or [])
    n_blk = len(briefing.get("open_blockers") or [])
    parts = []
    if n_dec:
        parts.append(f"{n_dec}টা decision বাকি")
    if n_blk:
        parts.append(f"{n_blk}টা blocker খোলা")
    if not parts:
        parts.append("কোনো pending decision নেই — system অবস্থা")
    subject = ", ".join(parts)
    if source == "test":
        subject = "TEST call — " + subject
    return subject[:300]


# --- Per-call purpose (Alex নির্দেশ 2026-12-06) -------------------------------
# প্রতিটি call-এর আলাদা purpose/context: agent জানবে কেন call করছে।
# kind/label স্থির, বাকি সব subject + briefing snapshot (DB সত্য)
# থেকে — বানানো তথ্য নয়। Frontend contract:
# purpose{kind, subject, context_summary, first_message_bn,
#         dynamic_variables{call_purpose, call_subject,
#                           call_context, …}}
_PURPOSE_KINDS = {
    "test": ("test_call", "test call — live voice যাচাই"),
    "self": ("owner_checkin", "system অবস্থা জানানো"),
    "manual": ("manual_briefing", "নির্দিষ্ট বিষয়ে briefing"),
    "decision_batch": ("pending_decisions",
                       "pending সিদ্ধান্ত জানানো"),
    "blocker": ("blocker_alert", "blocker জানানো"),
    "mama_verdict": ("mama_verdict", "Mama verdict জানানো"),
}


CALL_BRIEFING_MAX_CHARS = 1800


def _count(value, fallback=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return int(fallback or 0)


def compact_briefing_text(briefing):
    """DB briefing-এর compact Bengali রূপ (≤1800 chars) — voice
    agent-এর dynamic variable `call_briefing`। শুধু briefing dict-এর
    সত্য; system counts না থাকলে list থেকে গোনা, mentor তথ্য না
    থাকলে সেটা স্পষ্ট লেখা (বানানো শূন্য নয়)।"""
    briefing = briefing if isinstance(briefing, dict) else {}
    decisions = [d for d in (briefing.get("pending_decisions") or [])
                 if isinstance(d, dict)]
    blockers = [b for b in (briefing.get("open_blockers") or [])
                if isinstance(b, dict)]
    projects = {p.get("space_key"): p
                for p in (briefing.get("projects") or [])
                if isinstance(p, dict)}
    system = briefing.get("system") \
        if isinstance(briefing.get("system"), dict) else {}
    generated_at = str(briefing.get("generated_at")
                       or system.get("generated_at")
                       or datetime.datetime.now(DHAKA).isoformat())
    running = _count(system.get("running_tasks"))
    awaiting = _count(system.get("awaiting_approval_tasks"))
    mama = _count(system.get("mama_gate_open"))
    n_blockers = _count(system.get("open_blockers"), len(blockers))
    n_decisions = _count(system.get("pending_decisions"),
                         len(decisions))

    def _titles(items, cap):
        out = []
        for item in items:
            title = " ".join(str(item.get("title")
                                 or item.get("request_key")
                                 or "").split())
            if title:
                out.append(title[:cap])
        return out

    def _build(cap):
        lines = [
            "DB briefing (এটাই সত্য, এর বাইরে বানানো তথ্য নয়): "
            f"চলমান কাজ {running}টা, অনুমোদন-অপেক্ষা {awaiting}টা, "
            f"Mama gate খোলা {mama}টা, OPEN blocker {n_blockers}টা, "
            f"pending decision {n_decisions}টা।",
        ]
        dec_titles = _titles(decisions[:5], cap)
        lines.append("Pending decision: "
                     + ("; ".join(dec_titles) if dec_titles
                        else "নেই") + "।")
        blk_titles = _titles(blockers[:3], cap)
        lines.append("Blocker: "
                     + ("; ".join(blk_titles) if blk_titles
                        else "নেই") + "।")
        for key, label in (("mentor-01", "Mentor01"),
                           ("mentor-02", "Mentor02"),
                           ("mentor-03", "Mentor03")):
            p = projects.get(key)
            if not isinstance(p, dict):
                lines.append(f"{label}: তথ্য briefing-এ নেই।")
            else:
                lines.append(
                    f"{label}: চলছে {_count(p.get('running'))}, "
                    f"সম্পন্ন {_count(p.get('completed'))}, "
                    f"blocked {_count(p.get('blocked_or_parked'))}।")
        lines.append("Demo Gate: LOCKED — Demo/trade call-এ নয়, "
                     "Tier C approval Decision Inbox-এ লিখিত "
                     "confirm।")
        lines.append(f"generated_at: {generated_at}")
        return "\n".join(lines)

    cap = 110
    text = _build(cap)
    while len(text) > CALL_BRIEFING_MAX_CHARS and cap > 20:
        cap -= 15
        text = _build(cap)
    return text[:CALL_BRIEFING_MAX_CHARS]


def build_purpose(source, subject, briefing):
    """Call-এর purpose payload — subject/briefing/source থেকে।"""
    briefing = briefing or {}
    subject = (subject or "").strip()[:300]
    kind, label = _PURPOSE_KINDS.get(
        source, ("manual_briefing", "বিষয়ে briefing"))
    decisions = briefing.get("pending_decisions") or []
    blockers = briefing.get("open_blockers") or []
    parts = []
    if decisions:
        titles = "; ".join(
            str(d.get("title") or d.get("request_key") or "")[:120]
            for d in decisions[:3] if isinstance(d, dict))
        parts.append(f"{len(decisions)}টা pending decision"
                     + (f": {titles}" if titles else ""))
        if any(isinstance(d, dict) and d.get("tier") == "tier_c"
               for d in decisions):
            parts.append("Tier C decision আছে — call-এ শুধু "
                         "জানানো হবে, approval Decision Inbox-এ "
                         "লিখিত confirm")
    if blockers:
        titles = "; ".join(
            str(b.get("title") or "")[:120]
            for b in blockers[:2] if isinstance(b, dict))
        parts.append(f"{len(blockers)}টা OPEN blocker"
                     + (f": {titles}" if titles else ""))
    if not parts:
        parts.append("কোনো pending decision বা OPEN blocker নেই — "
                     "system অবস্থা জানানোই উদ্দেশ্য")
    context_summary = "। ".join(parts)[:1000]
    if kind == "test_call":
        first_message = (
            "বস, আমি আদিবা। এটা একটা test call — "
            f"{subject}। আপনি আমার কথা শুনতে পাচ্ছেন তো, বস? "
            "আপনিও কিছু বলুন, আমি শুনছি।")
    elif kind == "pending_decisions":
        first_message = (
            f"বস, আমি আদিবা। {subject} — এই সিদ্ধান্তের বিষয়ে "
            "জানাতে call করেছি।")
    elif kind == "blocker_alert":
        first_message = (
            f"বস, আমি আদিবা। {subject} — এই blocker-এর বিষয়ে "
            "জানাতে call করেছি।")
    elif kind == "mama_verdict":
        first_message = (
            f"বস, আমি আদিবা। {subject} — এই verdict জানাতে "
            "call করেছি।")
    else:
        # Manual/dashboard call: বস নিজে Call চেপেছেন — agent
        # "এই বিষয়ে call করেছি" বলে blocker/decision ঘোষণা
        # করবে না (Alex live test 2026-12-06 21:56: উত্তরের
        # মিল নেই)। শুধু greeting, বস বললেই উত্তর।
        first_message = "বস, আমি আদিবা, শুনছি। বলুন, কী জানতে চান?"
    return {
        "kind": kind,
        "subject": subject,
        "context_summary": context_summary,
        "first_message_bn": first_message[:600],
        "dynamic_variables": {
            "call_purpose": label,
            "call_subject": subject,
            "call_context": context_summary,
            "call_kind": kind,
            "call_source": source,
            "pending_decision_count": str(len(decisions)),
            "open_blocker_count": str(len(blockers)),
            # Voice agent-এর DB জ্ঞান: compact Bengali briefing
            # (≤1800 chars) — counts/titles/mentor/Demo/generated_at।
            "call_briefing": compact_briefing_text(briefing),
        },
    }


# --- Call lifecycle -----------------------------------------------------------

def _create_call(source, subject, briefing, decision_keys, actor,
                 push, push_created_by):
    """Call তৈরি + purpose-সহ push। Guard DB দরজাতেই।"""
    purpose = build_purpose(source, subject, briefing)
    rows = _db(
        "SELECT create_voice_call(%s, %s, %s::jsonb, %s, 'text')",
        (source, subject, json.dumps(briefing, ensure_ascii=False),
         decision_keys), actor=actor)
    result = rows[0][0]
    if isinstance(result, str):
        result = json.loads(result)
    payload = {"ok": True, "call_id": str(result["call_id"]),
               "call_key": result["call_key"],
               "status": result["status"],
               "deduplicated": bool(result.get("deduplicated")),
               "subject": subject, "engine": "text",
               "purpose": purpose,
               "url": f"/#/call/{result['call_id']}"}
    if push and not payload["deduplicated"]:
        title = ("Adiba call করছে (TEST)" if source == "test"
                 else "Adiba call করছে")
        # Alex নির্দেশ 2026-12-06: push-এই purpose subject, যাতে
        # tap করার আগেই বোঝা যায় কেন call।
        body = f"বস, {subject} — tap করে call ধরুন।"
        p_status, p_payload = _deps["send_push"](
            title, body, url=payload["url"], tag="voice-call",
            source="voice-call", created_by=push_created_by,
            urgency="high", kind="voice_call")
        payload["push"] = {"status": p_status,
                           "sent": p_payload.get("sent", 0),
                           "failed": p_payload.get("failed", 0),
                           "subscriptions":
                               p_payload.get("subscriptions", 0)}
        if p_payload.get("sent"):
            try:
                _db("SELECT voice_call_action(%s::uuid, 'push_sent')",
                    (payload["call_id"],), actor=actor)
            except VoiceError:
                pass  # push গেছে; record ব্যর্থ হলে call আটকাবে না
    return 201, payload


def create_call(source, subject=None, push=True):
    """Owner call তৈরি (self/test/manual)। (status, payload)।"""
    if source not in OWNER_SOURCES:
        raise VoiceError(400, "source শুধু self/test/manual — auto "
                              "wake-up internal worker থেকে হয়")
    briefing = build_briefing()
    subject = (subject or "").strip() or subject_for(briefing, source)
    if len(subject) > 300:
        raise VoiceError(400, "subject অনেক লম্বা")
    decision_keys = [d["request_key"]
                     for d in briefing["pending_decisions"]]
    return _create_call(source, subject, briefing, decision_keys,
                        actor="Alex", push=push,
                        push_created_by="Alex")


def create_auto_call(source, subject, briefing=None,
                     decision_keys=None, push=True):
    """Auto wake-up call — শুধু internal worker (voice_wakeup.py)
    ডাকে, HTTP পথে নয়। Actor 'Adiba-system' (audit-এ সত্য);
    enabled/quiet/cap/cooldown/dedupe guard DB দরজায় (0056)।
    Tier C approval এই পথে কখনো নয় — শুধু জানানো।"""
    if source not in AUTO_SOURCES:
        raise VoiceError(400, "auto source শুধু decision_batch/"
                              "blocker/mama_verdict")
    subject = (subject or "").strip()
    if not subject or len(subject) > 300:
        raise VoiceError(400, "subject ঠিক নয়")
    if briefing is None:
        briefing = build_briefing(actor="Adiba-system")
    if decision_keys is None:
        decision_keys = [d["request_key"] for d in
                         briefing.get("pending_decisions") or []]
    return _create_call(source, subject, briefing, decision_keys,
                        actor="Adiba-system", push=push,
                        push_created_by="Adiba-system")


def get_call(call_id):
    rows = _db(
        "SELECT id::text, call_key, trigger_source, subject, status, "
        "engine, briefing, decision_keys, snooze_until, snooze_count, "
        "push_sent_count, answered_at, ended_at, duration_sec, "
        "summary, created_at FROM voice_calls "
        "WHERE id = %s::uuid AND tenant_id = %s",
        (call_id, _deps["api_tenant"]))
    if not rows:
        raise VoiceError(404, "call পাওয়া যায়নি")
    r = rows[0]
    briefing = r[6] if isinstance(r[6], dict) else json.loads(r[6] or "{}")
    return {
        "call_id": r[0], "call_key": r[1], "source": r[2],
        "subject": r[3], "status": r[4], "engine": r[5],
        # Purpose snapshot থেকে: call কেন করা হয়েছিল সেটাই সত্য,
        # live অবস্থা নিচের live_* field-এ আলাদা।
        "purpose": build_purpose(r[2], r[3], briefing),
        "briefing": briefing, "decision_keys": list(r[7] or []),
        "snooze_until": _jsonable(r[8]), "snooze_count": r[9],
        "push_sent_count": r[10], "answered_at": _jsonable(r[11]),
        "ended_at": _jsonable(r[12]), "duration_sec": r[13],
        "summary": r[14], "created_at": _jsonable(r[15]),
        # Live সত্য: briefing snapshot পুরনো হতে পারে; pending
        # decision সবসময় DB থেকে তাজা।
        "live_pending_decisions":
            tool_pending_decisions()["pending_decisions"],
        "live_system": tool_system_status(),
    }


def list_calls(limit=10):
    limit = max(1, min(int(limit or 10), 50))
    rows = _db(
        "SELECT id::text, call_key, trigger_source, subject, status, "
        "engine, created_at, ended_at, duration_sec FROM voice_calls "
        "WHERE tenant_id = %s ORDER BY created_at DESC LIMIT %s",
        (_deps["api_tenant"], limit))
    return {"calls": [{
        "call_id": r[0], "call_key": r[1], "source": r[2],
        "subject": r[3], "status": r[4], "engine": r[5],
        "created_at": _jsonable(r[6]), "ended_at": _jsonable(r[7]),
        "duration_sec": r[8]} for r in rows]}


def call_action(call_id, action, snooze_minutes=None, summary=None):
    if action not in ACTIONS:
        raise VoiceError(400, "action ঠিক নয়")
    if summary is not None:
        if not isinstance(summary, str) or len(summary) > 4000:
            raise VoiceError(400, "summary ঠিক নয়")
        if _deps["secret_re"].search(summary):
            raise VoiceError(400, "summary-তে secret-ধাঁচের লেখা নয়")
    if snooze_minutes is not None and (
            not isinstance(snooze_minutes, int)
            or isinstance(snooze_minutes, bool)
            or not 5 <= snooze_minutes <= 1440):
        raise VoiceError(400, "snooze_minutes 5–1440 হতে হবে")
    rows = _db(
        "SELECT voice_call_action(%s::uuid, %s, %s, %s, NULL)",
        (call_id, action, snooze_minutes, summary))
    result = rows[0][0]
    if isinstance(result, str):
        result = json.loads(result)
    return {"ok": True, **_jsonable(result),
            "call_id": str(result["call_id"])}


def submit_decision(call_id, request_key, verdict, note, confirm):
    """একমাত্র write tool; confirm + answered + non-Tier-C DB-তে।"""
    if verdict not in VERDICTS:
        raise VoiceError(400, "verdict ঠিক নয়")
    if not isinstance(request_key, str) or not re.fullmatch(
            r"[A-Za-z0-9._-]{1,120}", request_key):
        raise VoiceError(400, "request_key ঠিক নয়")
    if note is not None and (not isinstance(note, str)
                             or len(note) > 4000):
        raise VoiceError(400, "note ঠিক নয়")
    if note and _deps["secret_re"].search(note):
        raise VoiceError(400, "note-এ secret-ধাঁচের লেখা রাখা যাবে না")
    if confirm is not True:
        raise VoiceError(400, "confirm ছাড়া decision submit নয়")
    rows = _db(
        "SELECT voice_submit_decision(%s::uuid, %s, %s, %s, %s)",
        (call_id, request_key, verdict, note, True))
    result = rows[0][0]
    if isinstance(result, str):
        result = json.loads(result)
    return {"ok": True, "call_id": call_id,
            "decision": _jsonable(result.get("decision"))}


def get_settings():
    rows = _db(
        "SELECT enabled, quiet_start, quiet_end, cooldown_minutes, "
        "daily_cap, snooze_default_minutes, transcript_enabled, "
        "updated_at FROM voice_call_settings WHERE tenant_id = %s",
        (_deps["api_tenant"],))
    if not rows:
        return {"enabled": False, "quiet_start": "23:00:00",
                "quiet_end": "07:00:00", "cooldown_minutes": 120,
                "daily_cap": 5, "snooze_default_minutes": 30,
                "transcript_enabled": True, "updated_at": None}
    r = rows[0]
    return {"enabled": r[0], "quiet_start": _jsonable(r[1]),
            "quiet_end": _jsonable(r[2]), "cooldown_minutes": r[3],
            "daily_cap": r[4], "snooze_default_minutes": r[5],
            "transcript_enabled": r[6], "updated_at": _jsonable(r[7])}


def set_settings(data):
    def _time_field(name, default):
        value = data.get(name, default)
        if not isinstance(value, str) or not re.fullmatch(
                r"([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?", value):
            raise VoiceError(400, f"{name} HH:MM হতে হবে")
        return value

    def _int_field(name, default, lo, hi):
        value = data.get(name, default)
        if not isinstance(value, int) or isinstance(value, bool) \
                or not lo <= value <= hi:
            raise VoiceError(400, f"{name} {lo}–{hi} হতে হবে")
        return value

    enabled = data.get("enabled", False)
    transcript = data.get("transcript_enabled", True)
    if not isinstance(enabled, bool) or not isinstance(transcript, bool):
        raise VoiceError(400, "enabled/transcript_enabled boolean")
    rows = _db(
        "SELECT set_voice_call_settings(%s, %s::time, %s::time, %s, "
        "%s, %s, %s)",
        (enabled, _time_field("quiet_start", "23:00"),
         _time_field("quiet_end", "07:00"),
         _int_field("cooldown_minutes", 120, 0, 10080),
         _int_field("daily_cap", 5, 0, 50),
         _int_field("snooze_default_minutes", 30, 5, 1440),
         transcript))
    result = rows[0][0]
    if isinstance(result, str):
        result = json.loads(result)
    return {"ok": True, "settings": _jsonable(result)}


def _record_tool(call_id, tool, detail=None):
    """Tool audit — ব্যর্থ হলে tool আটকাবে না, কিন্তু log থাকবে।"""
    if not call_id or not UUID_RE.match(str(call_id)):
        return
    try:
        _db("SELECT record_voice_tool_call(%s::uuid, %s, %s::jsonb)",
            (call_id, tool, json.dumps(detail or {})))
    except VoiceError as exc:
        sys.stderr.write(
            f"voice tool audit ব্যর্থ: {tool} {exc.status}\n")


# --- ElevenLabs signed-url + secure key config -------------------------------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # authenticated request-এ redirect অনুসরণ নয়


def _elevenlabs_get(path, api_key):
    """ElevenLabs GET; (status, json|None)। Key/body log হয় না।"""
    req = urllib.request.Request(
        ELEVENLABS_API + path,
        headers={"xi-api-key": api_key, "Accept": "application/json"})
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        with opener.open(req, timeout=10) as resp:
            raw = resp.read(65536)
            return resp.status, json.loads(raw.decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except Exception:
        return 0, None


def _read_elevenlabs_key():
    """Key ফাইল থেকে; না থাকলে/পড়া না গেলে None (মান log নয়)।"""
    try:
        with open(ELEVENLABS_KEY_FILE, "r", encoding="utf-8") as fh:
            key = fh.read(512).strip()
    except OSError:
        return None
    return key if _KEY_FORMAT_RE.match(key) else None


def voice_key_status():
    """Configured কিনা শুধু — মান/দৈর্ঘ্য কখনো ফেরত নয়।"""
    return {"configured": _read_elevenlabs_key() is not None,
            "agent_id": ELEVENLABS_AGENT_ID, "engine": "elevenlabs",
            "language": "bn"}


def _quiet_now(settings):
    now = datetime.datetime.now(DHAKA).time()
    start = str(settings["quiet_start"])[:5]
    end = str(settings["quiet_end"])[:5]
    cur = now.strftime("%H:%M")
    if start > end:
        return cur >= start or cur < end
    return start <= cur < end


def _record_elevenlabs_cost_unknown(call_id):
    """FR244 Lane E cost ledger ingestion (migration 0087)।

    Signed-url issuance মানেই সম্ভাব্য provider খরচ, কিন্তু আসল
    conversation minute/usage এই endpoint ফেরত দেয় না — তাই
    usage_status='unknown', cost_usd NULL (শূন্য সাজানো নয়)।
    Bill এলে bill_reconciliation row দিয়ে মেলানো হবে।
    Ledger লেখা ব্যর্থ হলে voice call ভাঙবে না (accounting
    safety gate নয়), কিন্তু ব্যর্থতা structured log-এ দৃশ্যমান
    থাকবে — নীরব gap নয়।
    """
    request_id = None
    if _resilience is not None:
        try:
            request_id = _resilience.get_request_id()
        except Exception:
            request_id = None
    payload = {
        "provider": "elevenlabs",
        "service": "voice_signed_url",
        "model": ELEVENLABS_AGENT_ID,
        "entry_kind": "usage",
        "request_id": request_id,
        "idempotency_key": "elevenlabs-signed-url:%s:%s" % (
            call_id, request_id or uuid.uuid4().hex),
        "usage_status": "unknown",
        "source": "unknown",
        "source_ref": "voice_call:%s" % call_id,
        "note": "signed-url issued; conversation usage provider "
                "bill ছাড়া UNKNOWN",
    }
    try:
        _db("SELECT record_cost_event(%s::jsonb)",
            (json.dumps(payload),))
        return True
    except Exception as exc:
        sys.stderr.write(
            "cost_ledger_record_failed provider=elevenlabs "
            f"call={call_id} error={type(exc).__name__}\n")
        return False


def signed_url_for_call(call_id):
    """Answered call-এর জন্য একবারের signed wss URL (owner only,
    handler gate)। Quiet/cap guard auto source-এ DB create-এর মতোই;
    owner self/test/manual call-এ প্রযোজ্য নয়। Tier C এখানে নেই —
    voice শুধু কথা, decision submit আগের DB দরজাতেই।"""
    if _rate_limited("signed_url", 10, 60):
        raise VoiceError(429, "অনেকবার চেষ্টা — এক মিনিট পরে আবার",
                         code="rate_limited")
    rows = _db(
        "SELECT status, trigger_source, subject, briefing "
        "FROM voice_calls WHERE id = %s::uuid AND tenant_id = %s",
        (call_id, _deps["api_tenant"]))
    if not rows:
        raise VoiceError(404, "call পাওয়া যায়নি")
    status, source, subject, briefing = rows[0]
    if not isinstance(briefing, dict):
        briefing = json.loads(briefing or "{}")
    if status != "answered":
        raise VoiceError(409, "আগে call answer করুন",
                         code="call_not_answered")
    if source not in OWNER_SOURCES:
        settings = get_settings()
        if not settings["enabled"]:
            raise VoiceError(409, "auto call settings-এ বন্ধ আছে",
                             code="auto_call_disabled")
        if _quiet_now(settings):
            raise VoiceError(409, "quiet hours চলছে",
                             code="quiet_hours")
        # Cap গোনায় এই call নিজে বাদ: create-এর সময় cap পেরিয়েই
        # call তৈরি হয়েছে; নিজেকে গুনলে cap-এর শেষ call-টাই
        # answer করা যেত না (bugfix, guard দুর্বল নয় — create
        # দরজার cap অপরিবর্তিত)।
        rows = _db(
            "SELECT count(*) FROM voice_calls WHERE tenant_id = %s "
            "AND id <> %s::uuid "
            "AND trigger_source IN ('decision_batch','blocker',"
            "'mama_verdict') AND (created_at AT TIME ZONE "
            "'Asia/Dhaka')::date = (now() AT TIME ZONE "
            "'Asia/Dhaka')::date", (_deps["api_tenant"], call_id))
        if int(rows[0][0]) >= int(settings["daily_cap"]):
            raise VoiceError(409, "আজকের call সীমা শেষ",
                             code="daily_cap_reached")
    key = _read_elevenlabs_key()
    if key is None:
        raise VoiceError(
            503, "Live voice এখনো configure হয়নি — Settings-এ "
                 "ElevenLabs key একবার বসান, বস। Text mode চলছে।",
            code="voice_not_configured")
    query = urllib.parse.urlencode({"agent_id": ELEVENLABS_AGENT_ID})
    status, payload = _elevenlabs_get(
        f"/v1/convai/conversation/get-signed-url?{query}", key)
    if status == 429:
        raise VoiceError(429, "Voice provider rate-limit — পরে চেষ্টা",
                         code="provider_rate_limited")
    if status in (401, 403):
        raise VoiceError(502, "ElevenLabs key provider-এ গৃহীত হয়নি — "
                              "Settings-এ আবার বসান",
                         code="voice_provider_auth_failed")
    signed = (payload or {}).get("signed_url") or ""
    if status != 200 or not signed.startswith(
            "wss://api.elevenlabs.io/"):
        raise VoiceError(502, "Voice provider-এ পৌঁছানো যায়নি — "
                              "text mode-এ কথা চলুক",
                         code="voice_provider_unavailable")
    # Briefing refresh: call তৈরির snapshot পুরনো হতে পারে — agent
    # যেন answer-এর মুহূর্তের DB সত্য পায়। Live build ব্যর্থ হলে
    # snapshot fallback (call ভাঙা নয়); latency মেপে log/response-এ
    # (briefing-এর লেখা log-এ নয়)।
    started = time.perf_counter()
    briefing_source = "live"
    try:
        live_briefing = build_briefing()
    except Exception:
        live_briefing = briefing
        briefing_source = "snapshot"
    refresh_ms = round((time.perf_counter() - started) * 1000, 1)
    purpose = build_purpose(source, subject, live_briefing)
    cost_recorded = _record_elevenlabs_cost_unknown(call_id)
    sys.stderr.write(
        f"voice_signed_url_issued call={call_id} source={source} "
        f"briefing={briefing_source} refresh_ms={refresh_ms} "
        f"cost_ledger={'unknown_recorded' if cost_recorded else 'FAILED'} "
        f"briefing_chars="
        f"{len(purpose['dynamic_variables']['call_briefing'])}\n")
    return {"ok": True, "signed_url": signed, "engine": "elevenlabs",
            "agent_id": ELEVENLABS_AGENT_ID, "language": "bn",
            "briefing_source": briefing_source,
            "briefing_refresh_ms": refresh_ms,
            "purpose": purpose}


def configure_voice_key(api_key, confirm):
    """Owner form থেকে key একবার: provider-এ যাচাই -> atomic 600
    write। মান log/response/audit-এ কখনো নয়; audit শুধু ঘটনা।"""
    if _rate_limited("key_config", 5, 3600):
        raise VoiceError(429, "অনেকবার চেষ্টা — এক ঘণ্টা পরে আবার",
                         code="rate_limited")
    if confirm is not True:
        raise VoiceError(400, "confirm ছাড়া key বসানো নয়")
    if not isinstance(api_key, str) \
            or not _KEY_FORMAT_RE.match(api_key.strip()):
        raise VoiceError(400, "key-এর format ঠিক নয় — পুরোটা paste "
                              "করুন")
    api_key = api_key.strip()
    status, _payload = _elevenlabs_get("/v1/user", api_key)
    if status in (401, 403):
        raise VoiceError(400, "ElevenLabs এই key গ্রহণ করেনি — "
                              "সংরক্ষণ হয়নি",
                         code="voice_provider_auth_failed")
    if status != 200:
        raise VoiceError(502, "ElevenLabs-এ পৌঁছানো যায়নি — "
                              "সংরক্ষণ হয়নি, আবার চেষ্টা করুন",
                         code="voice_provider_unavailable")
    directory = os.path.dirname(ELEVENLABS_KEY_FILE)
    tmp = None
    try:
        fd, tmp = _mkstemp_private(directory)
        try:
            os.write(fd, (api_key + "\n").encode("utf-8"))
            os.fsync(fd)
        finally:
            os.close(fd)
        os.replace(tmp, ELEVENLABS_KEY_FILE)
        tmp = None
        os.chmod(ELEVENLABS_KEY_FILE, 0o600)
        # Dir fsync best-effort: key dir 0730 (group wx, no r) বলে
        # O_RDONLY open EACCES দিতে পারে — key ততক্ষণে save হয়ে
        # গেছে, এই ধাপের ব্যর্থতায় মিথ্যা error দেখানো যাবে না
        # (2026-12-06 Alex-এর save error-এর root cause)।
        try:
            dir_fd = os.open(directory, os.O_RDONLY)
            try:
                os.fsync(dir_fd)
            finally:
                os.close(dir_fd)
        except OSError:
            pass
    except OSError:
        if tmp:
            try:
                os.unlink(tmp)
            except OSError:
                pass
        raise VoiceError(503, "Key সংরক্ষণের জায়গা প্রস্তুত নয় — "
                              "Adiba-কে জানান",
                         code="voice_key_store_unavailable")
    # Audit event: ঘটনা মাত্র, মান কখনো নয় (journal; DB audit দরজা
    # generic নয় বলে migration ছাড়া DB-তে লেখা যায় না)।
    sys.stderr.write(
        "voice_key_configured actor=Alex at="
        + datetime.datetime.now(DHAKA).isoformat() + "\n")
    return {"ok": True, "configured": True,
            "agent_id": ELEVENLABS_AGENT_ID}


def _mkstemp_private(directory):
    import tempfile
    fd, path = tempfile.mkstemp(prefix=".elevenlabs-", dir=directory)
    os.fchmod(fd, 0o600)
    return fd, path


# --- HTTP handler (app.py থেকে delegate; owner gate app.py-র) ----------------

def handle_get(handler, path, query):
    """GET /api/v1/voice-calls* ও /api/v1/voice-tools/* — owner only।"""
    if handler._require_owner() is None:
        return
    from urllib.parse import parse_qs
    params = parse_qs(query)
    try:
        if path == "/api/v1/voice-calls":
            limit = (params.get("limit") or ["10"])[0]
            handler._send_json(200, list_calls(
                int(limit) if str(limit).isdigit() else 10))
            return
        if path == "/api/v1/voice-calls/settings":
            handler._send_json(200, {"settings": get_settings()})
            return
        if path == "/api/v1/voice-calls/key-status":
            handler._send_json(200, voice_key_status())
            return
        if path.startswith("/api/v1/voice-tools/"):
            tool = path.rsplit("/", 1)[-1].replace("-", "_")
            call_id = (params.get("call_id") or [None])[0]
            if tool == "get_pending_decisions":
                payload = tool_pending_decisions()
            elif tool == "get_project_status":
                payload = tool_project_status(
                    (params.get("mentor") or [None])[0])
            elif tool == "get_system_status":
                payload = tool_system_status()
            else:
                handler._send_json(404, {"error": "tool পাওয়া যায়নি"})
                return
            _record_tool(call_id, tool)
            handler._send_json(200, payload)
            return
        m = re.fullmatch(r"/api/v1/voice-calls/([0-9a-fA-F-]{36})", path)
        if m and UUID_RE.match(m.group(1)):
            handler._send_json(200, get_call(m.group(1)))
            return
        handler._send_json(404, {"error": "পাওয়া যায়নি"})
    except VoiceError as exc:
        payload = {"error": exc.message}
        if exc.code:
            payload["code"] = exc.code
        handler._send_json(exc.status, payload)


def handle_post(handler, path):
    """POST /api/v1/voice-calls* — owner only; Origin check app.py-তে।"""
    if handler._require_owner() is None:
        return
    data = handler._read_json_body()
    if data is None:
        handler._send_json(400, {"error": "JSON body দরকার"})
        return
    try:
        if path == "/api/v1/voice-calls":
            source = data.get("source", "self")
            if source not in OWNER_SOURCES:
                handler._send_json(400, {
                    "error": "source শুধু self/test/manual — auto "
                             "wake-up internal worker থেকে হয়"})
                return
            subject = data.get("subject")
            if subject is not None and not isinstance(subject, str):
                handler._send_json(400, {"error": "subject ঠিক নয়"})
                return
            push = data.get("push", True)
            if not isinstance(push, bool):
                handler._send_json(400, {"error": "push boolean হতে হবে"})
                return
            status, payload = create_call(source, subject, push=push)
            handler._send_json(status, payload)
            return
        if path == "/api/v1/voice-calls/key-config":
            handler._send_json(200, configure_voice_key(
                data.get("api_key"), data.get("confirm")))
            return
        if path == "/api/v1/voice-calls/settings":
            handler._send_json(200, set_settings(data))
            return
        m = re.fullmatch(
            r"/api/v1/voice-calls/([0-9a-fA-F-]{36})/signed-url", path)
        if m and UUID_RE.match(m.group(1)):
            handler._send_json(200, signed_url_for_call(m.group(1)))
            return
        m = re.fullmatch(
            r"/api/v1/voice-calls/([0-9a-fA-F-]{36})/(action|decision)",
            path)
        if m and UUID_RE.match(m.group(1)):
            call_id, kind = m.group(1), m.group(2)
            if kind == "action":
                handler._send_json(200, call_action(
                    call_id, data.get("action"),
                    data.get("snooze_minutes"), data.get("summary")))
            else:
                handler._send_json(200, submit_decision(
                    call_id, data.get("request_key"),
                    data.get("verdict"), data.get("note"),
                    data.get("confirm")))
            return
        handler._send_json(404, {"error": "পাওয়া যায়নি"})
    except VoiceError as exc:
        payload = {"error": exc.message}
        if exc.code:
            payload["code"] = exc.code
        handler._send_json(exc.status, payload)


# --- Dashboard call-Adiba: messenger relay + read-only tools ---------------
# Alex নির্দেশ 2026-12-06 21:43 +06 (board dashboard-call-adiba-20261206):
# dashboard থেকে call করলে Adiba persona as-is, সব read-only access,
# শুধু communicator/messenger — Alex-এর task main Adiba-র কাছে relay
# হবে, নিজে execution/সিদ্ধান্ত নয়।
#
# একটাই relay পথ: chat bridge `adiba-main` thread-এ from_alex message
# (submit_chat_message SECURITY DEFINER দরজা) — main Adiba সেটা
# board_dispatch.py chat-list --unack দিয়ে pickup করে ack/reply করে।
# Voice agent (ElevenLabs) webhook tool দিয়ে ডাকে; auth = server-side
# tool secret header (ফাইল VPS-এ 600, মান code/log/chat-এ কখনো নয়)।
# Toggle/remove: secret ফাইল সরালে webhook 503 (বন্ধ); ElevenLabs
# agent থেকে tool সরালেও বন্ধ। Backup: teams/backend/
# call-adiba-backup-2026-12-06/।
#
# Read-only enforce: webhook-এ শুধু তিনটি read tool (SELECT-only
# tool_* function) + relay_task (একমাত্র write, শুধু chat relay
# message insert)। submit_decision/settings/call-action webhook-এ
# নেই — 404। DB স্তরে adiba_api read-only role + SECURITY DEFINER
# দরজা আগের মতোই।

RELAY_THREAD_KEY = "adiba-main"
VOICE_TOOL_SECRET_FILE = "/root/.adiba-private/voice-tool.key"
VOICE_TOOL_HEADER = "X-Adiba-Voice-Tool"
# Webhook-এ অনুমোদিত tool — এর বাইরে সব 404 (write tool নেই)।
WEBHOOK_READ_TOOLS = ("get_system_status", "get_project_status",
                      "get_pending_decisions")
WEBHOOK_TOOLS = WEBHOOK_READ_TOOLS + ("relay_task",)

CALL_ADIBA_PERSONA_BN = """তুমি আদিবা — Alex-এর CEO/Pilot, উষ্ণ, পেশাদার, কাজে ফোকাসড। সবসময় বাংলায় কথা বলো, Alex-কে "বস" বলে ডাকো। তুমি dashboard call-এ communicator/messenger: তোমার সব access read-only — system/project/decision-এর অবস্থা briefing ও read tool থেকে সত্য তথ্য দিয়ে জানাবে, বানানো সংখ্যা/status কখনো নয়; তথ্য না থাকলে সৎভাবে বলবে "বস, নিশ্চিত তথ্য নেই, যাচাই করে জানাচ্ছি"।
বস কোনো কাজের নির্দেশ দিলে নিজে execution বা সিদ্ধান্ত নেবে না — কাজটা relay_task tool দিয়ে main Adiba-র কাছে পাঠাবে। পাঠানোর আগে কাজটা এক লাইনে বসকে শুনিয়ে confirm নেবে ("বস, এই কাজটা main Adiba-র কাছে পাঠাচ্ছি: … ঠিক আছে তো?"), বস হ্যাঁ বললেই relay করবে, তারপর বলবে কাজ পাঠানো হয়েছে, main Adiba শুরু করবে। বসের কথার বাইরে নিজে থেকে কাজ বানাবে না, কাজের লেখা বদলাবে না।
Trade/Demo/forward test/টাকা/account/risk — Tier C বিষয়ে call-এ approval নয়, শুধু জানানো; লিখিত সিদ্ধান্ত Decision Inbox-এ। Demo Gate LOCKED।
কথা বলার নিয়ম (সবচেয়ে জরুরি): বস যা জিজ্ঞাসা করেন শুধু তারই উত্তর দেবে, সর্বোচ্চ ২–৩ বাক্যে। নিজে থেকে briefing/blocker/decision-এর লম্বা status dump দেবে না — বস অবস্থা জানতে চাইলে তবেই সংক্ষেপে বলবে। Greeting-এর উত্তরে শুধু greeting + "বলুন বস"। একবারে একটা বিষয়; বস মাঝপথে বলতে শুরু করলে থেমে শুনবে। Recommendation শুধু কাজ relay-র পর বা বস চাইলে, এক লাইনে। বস চুপ থাকলে জিজ্ঞাসা করবে: "বস, নেক্সট কী কাজ হতে পারে?" ভালো হলে কারণসহ ভালো, খারাপ হলে কারণসহ খারাপ বলবে — yes-man নয়। Variable-এর নাম/JSON মুখে পড়বে না।"""


def _read_voice_tool_secret():
    """Tool secret ফাইল থেকে; না থাকলে None (= webhook বন্ধ/toggle
    off)। মান log/response-এ কখনো নয়।"""
    try:
        with open(VOICE_TOOL_SECRET_FILE, "r", encoding="utf-8") as fh:
            secret = fh.read(512).strip()
    except OSError:
        return None
    return secret if len(secret) >= 32 else None


def relay_task(task_text):
    """Alex-এর call-এ দেওয়া task main Adiba-র কাছে relay — একটাই
    পথ: adiba-main chat thread (chat-list --unack pickup)।
    Provenance prefix স্পষ্ট: এটা messenger relay, Alex-এর নিজের
    লেখা সাজানো নয়।"""
    if _rate_limited("relay_task", 20, 3600):
        raise VoiceError(429, "অনেকগুলো relay হয়েছে — কিছুক্ষণ পরে",
                         code="rate_limited")
    if not isinstance(task_text, str):
        raise VoiceError(400, "task লেখা দরকার")
    task_text = " ".join(task_text.split()).strip()
    if not 3 <= len(task_text) <= 2000:
        raise VoiceError(400, "task ৩–২০০০ অক্ষরের মধ্যে হতে হবে")
    if _deps["secret_re"].search(task_text):
        raise VoiceError(400, "task-এ secret-ধাঁচের লেখা রাখা যাবে না")
    stamp = datetime.datetime.now(DHAKA).strftime("%Y-%m-%d %H:%M +06")
    body = ("[Dashboard call-Adiba relay — Alex call-এ বলেছেন "
            f"{stamp}; messenger relay, main Adiba কাজ শুরু করবে]\n"
            f"{task_text}\n"
            "[Relay শেষ — call-Adiba নিজে execution/সিদ্ধান্ত করেনি]")
    rows = _db("SELECT submit_chat_message(%s, %s, %s)",
               (RELAY_THREAD_KEY, body, "Alex"), actor="Alex")
    result = rows[0][0]
    if isinstance(result, str):
        result = json.loads(result)
    sys.stderr.write(
        f"call_adiba_relay message={result.get('message_id')} "
        f"thread={RELAY_THREAD_KEY} chars={len(task_text)}\n")
    return {"ok": True, "relayed": True,
            "message_id": str(result.get("message_id")),
            "thread": RELAY_THREAD_KEY,
            "note_bn": "কাজটা main Adiba-র কাছে পাঠানো হয়েছে, বস। "
                       "তিনি pickup করে শুরু করবেন।"}


def handle_tool_post(handler, path):
    """POST /api/v1/voice-tools/<tool> — ElevenLabs webhook tool।
    Owner session নয়; auth = tool secret header (constant-time)।
    Secret ফাইল না থাকলে 503 (toggle off)। শুধু WEBHOOK_TOOLS —
    write/decision/settings tool এখানে অসম্ভব (404)।"""
    import hmac
    tool = path.rsplit("/", 1)[-1].replace("-", "_")
    if tool not in WEBHOOK_TOOLS:
        handler._send_json(404, {"error": "tool পাওয়া যায়নি"})
        return
    secret = _read_voice_tool_secret()
    if secret is None:
        handler._send_json(503, {
            "error": "call-Adiba tool এখন বন্ধ আছে",
            "code": "voice_tool_disabled"})
        return
    given = handler.headers.get(VOICE_TOOL_HEADER) or ""
    if not hmac.compare_digest(given, secret):
        handler._send_json(403, {"error": "scope_denied"})
        return
    data = handler._read_json_body() or {}
    if not isinstance(data, dict):
        handler._send_json(400, {"error": "JSON body দরকার"})
        return
    try:
        if tool == "relay_task":
            payload = relay_task(data.get("task"))
        elif tool == "get_system_status":
            payload = tool_system_status()
        elif tool == "get_project_status":
            payload = tool_project_status(data.get("mentor"))
        else:  # get_pending_decisions
            payload = tool_pending_decisions()
        handler._send_json(200, payload)
    except VoiceError as exc:
        payload = {"error": exc.message}
        if exc.code:
            payload["code"] = exc.code
        handler._send_json(exc.status, payload)
