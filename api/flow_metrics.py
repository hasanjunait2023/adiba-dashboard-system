#!/usr/bin/env python3
"""Flow metrics (2026-12-05, Alex অনুমোদন — Mama order) — pure logic।

Board task list (dict) থেকে flow হিসাব: lead/cycle time median+p90,
gate wait, blocker age, queue age by status, throughput 24h/7d,
stale (>30m) count। DB/network নয় — app.py task list দেয়, এখানে হিসাব।

ধাপ ৪ বিস্তার (dashboard automation planning, Alex 2026-12-05 23:31):
period selector-এর জন্য today (Asia/Dhaka calendar day) / last 7d /
last 30d — প্রতি period-এ created/done throughput (per day/hour,
elapsed denominatorসহ), lead/cycle median+p90 (nসহ), created→started
latency, auto-vs-owner-vs-manual অনুপাত, trigger-wise count। Snapshot:
WIP, queue age, stale, gate wait, Mama receipt-wait। Mama verdict
latency (migration 0044): receipts.verdict_at − submitted_at, শুধু
verdict_at থাকা row দিয়ে; পুরনো receipt-এ verdict_at NULL বলে
সেগুলো unknown — invented নয়, data না থাকলে কারণসহ None।
Pack size/class + record lag (migration 0048): class অনুযায়ী একক
SLA রায় (medium 12h / large 24h), size bucket অনুযায়ী latency,
verdict_recorded_at − verdict_at ≤1h কিনা (Alex 1h-record নিয়ম),
আর gate-wait ছেড়ে এগিয়েছে অথচ verdict record নেই এমন সংখ্যা।

সৎ নিয়ম: data না থাকলে None (invented number নয়); ভাঙা/ভবিষ্যৎ/
negative timestamp stat থেকে বাদ + data_quality-তে গণনা।
Trading সিদ্ধান্ত এখানে নয়; Demo Gate LOCKED অপরিবর্তিত।
"""

import datetime

DONE = "সম্পন্ন"
RUNNING = "চলছে"
VERIFICATION = "verification"
BLOCKED = "blocked"
PARKED = "parked"
GATE_WAIT = "অনুমোদন-অপেক্ষা"
QUEUED = "পাওয়া"
PLANNING = "planning"

# Board-এর canonical status (app.py _TASK_STAGE-এর সঙ্গে মিলিয়ে)।
KNOWN_STATUSES = (QUEUED, PLANNING, GATE_WAIT, RUNNING, VERIFICATION,
                  BLOCKED, PARKED, DONE)
OPEN_STATUSES = tuple(s for s in KNOWN_STATUSES if s != DONE)
# Stale guard (HEARTBEAT check 11): চলছে/verification 30m update না পেলে stale।
STALE_STATUSES = (RUNNING, VERIFICATION)

STALE_MINUTES_DEFAULT = 30
_MAX_STALE_KEYS = 50


def parse_time(value):
    """datetime / ISO string / epoch → aware UTC datetime; না পারলে None।

    Naive datetime/string UTC ধরা হয় (DB timestamptz aware আসে;
    JSON ISO-তে offset থাকে — naive শুধু হাতে-বানানো input-এ)।
    """
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        dt = value
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        try:
            dt = datetime.datetime.fromtimestamp(
                value, tz=datetime.timezone.utc)
        except (OverflowError, OSError, ValueError):
            return None
    elif isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        if text.endswith(("Z", "z")):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.datetime.fromisoformat(text)
        except ValueError:
            return None
    else:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return dt.astimezone(datetime.timezone.utc)


def percentile(values, q):
    """Linear-interpolation percentile (q 0..1); খালি হলে None।"""
    vals = sorted(values)
    if not vals:
        return None
    if len(vals) == 1:
        return float(vals[0])
    pos = q * (len(vals) - 1)
    lo = int(pos)
    hi = min(lo + 1, len(vals) - 1)
    frac = pos - lo
    return float(vals[lo] + (vals[hi] - vals[lo]) * frac)


def _stats(values):
    """count/median/p90/min/max; খালি হলে count 0 + বাকি None।"""
    vals = [float(v) for v in values]
    if not vals:
        return {"count": 0, "median_seconds": None, "p90_seconds": None,
                "min_seconds": None, "max_seconds": None}
    return {
        "count": len(vals),
        "median_seconds": round(percentile(vals, 0.5), 3),
        "p90_seconds": round(percentile(vals, 0.9), 3),
        "min_seconds": round(min(vals), 3),
        "max_seconds": round(max(vals), 3),
    }


def _team_of(task):
    team = task.get("team") or task.get("assignee_team") \
        or task.get("canonical_team") or task.get("team_id")
    return str(team) if team else None


def _dhaka_day_start(now_dt):
    """Asia/Dhaka আজকের দিনের শুরু (UTC datetime হিসেবে)।"""
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("Asia/Dhaka")
    except Exception:  # tzdata না থাকলে fixed +06 (BD-তে DST নেই)
        tz = datetime.timezone(datetime.timedelta(hours=6))
    local = now_dt.astimezone(tz)
    start = local.replace(hour=0, minute=0, second=0, microsecond=0)
    return start.astimezone(datetime.timezone.utc)


def _period_metrics(parsed, start, now_dt):
    """এক period window-এর flow হিসাব; সব duration-এ denominator n।

    - created/done: window-এর ভেতরে created_at / finished
    - throughput per day/hour: done ÷ elapsed (window-এর অতিবাহিত
      অংশ; denominator ঘণ্টায় দেখানো হয়, ভবিষ্যৎ অংশ গোনা নয়)
    - lead/cycle: period-এ done হওয়া task-এর duration
    - created→started: period-এ started হওয়া task-এর latency
      (dispatch-এর proxy created_at; chain event এখানে আসে না)
    - origin split: period-এ created task — auto / alex_dispatch /
      manual (origin নেই/অন্য); auto share-এর denominator created
    - trigger-wise: period-এ created auto task, trigger_type অনুযায়ী
    """
    elapsed_h = max((now_dt - start).total_seconds() / 3600.0, 0.0)
    created_rows = [r for r in parsed
                    if r["created"] and start <= r["created"] <= now_dt]
    done_rows = [r for r in parsed if r["status"] == DONE
                 and r["finished"] and start <= r["finished"] <= now_dt]
    lead, cycle, start_lat = [], [], []
    for r in done_rows:
        if r["created"]:
            dur = (r["finished"] - r["created"]).total_seconds()
            if dur >= 0:
                lead.append(dur)
        if r["started"]:
            dur = (r["finished"] - r["started"]).total_seconds()
            if dur >= 0:
                cycle.append(dur)
    for r in parsed:
        if r["started"] and r["created"] \
                and start <= r["started"] <= now_dt:
            dur = (r["started"] - r["created"]).total_seconds()
            if dur >= 0:
                start_lat.append(dur)
    origin = {"auto": 0, "alex_dispatch": 0, "manual": 0}
    triggers = {}
    for r in created_rows:
        key = r["origin"] if r["origin"] in origin else "manual"
        origin[key] += 1
        if key == "auto":
            trig = str(r["trigger_type"] or "unknown")
            triggers[trig] = triggers.get(trig, 0) + 1
    created_n = len(created_rows)
    done_n = len(done_rows)
    return {
        "window_start": start.isoformat(),
        "elapsed_hours": round(elapsed_h, 3),
        "created": created_n,
        "done": done_n,
        "throughput_per_day": round(done_n / (elapsed_h / 24.0), 3)
        if elapsed_h > 0 else None,
        "throughput_per_hour": round(done_n / elapsed_h, 3)
        if elapsed_h > 0 else None,
        "lead_time": _stats(lead),
        "cycle_time": _stats(cycle),
        "created_to_started": _stats(start_lat),
        "origin": origin,
        "auto_share_pct": round(100.0 * origin["auto"] / created_n, 1)
        if created_n else None,
        "owner_share_pct": round(
            100.0 * origin["alex_dispatch"] / created_n, 1)
        if created_n else None,
        "by_trigger": triggers,
    }


def compute_flow_metrics(tasks, now=None,
                         stale_minutes=STALE_MINUTES_DEFAULT,
                         receipts=None):
    """Board task list → flow metrics dict (JSON-serializable)।

    tasks: dict list — status (বাংলা board status), created_at,
    updated_at, gate, team/assignee_team; থাকলে started_at,
    completed_at, task_key ব্যবহার হয়। Timestamp datetime/ISO/epoch।
    now: হিসাবের মুহূর্ত (default এখন UTC) — test-এ inject করা যায়।

    সংজ্ঞা:
    - lead time (done): created_at → completed_at (না থাকলে updated_at)
    - cycle time (done): started_at → completed_at/updated_at;
      started_at না থাকলে ওই task cycle-এ ঢোকে না (lead দিয়ে ভরাট নয়)
    - gate wait: status অনুমোদন-অপেক্ষা; age = now − created_at,
      gate অনুযায়ী ভাগ (mama/alex_tier_c/…)
    - blocker age: status blocked; age = now − updated_at
      (blocked_since field নেই — updated_at-ই status বদলের proxy)
    - queue age: open status অনুযায়ী now − created_at
    - throughput: completed_at/updated_at window-এর ভেতরে থাকা done
    - stale: চলছে/verification + updated_at stale_minutes-এর বেশি পুরনো
      (ঠিক সীমায় stale নয়); stale_open_all = সব open status-এ একই নিয়ম
    """
    now_dt = parse_time(now) or datetime.datetime.now(datetime.timezone.utc)
    rows = [t for t in (tasks or []) if isinstance(t, dict)]
    quality = {"invalid_created_at": 0, "invalid_updated_at": 0,
               "unknown_status": 0, "negative_duration_excluded": 0,
               "future_dated_excluded": 0, "done_without_started_at": 0,
               "invalid_verdict_latency_excluded": 0,
               "invalid_record_lag_excluded": 0}

    counts = {s: 0 for s in KNOWN_STATUSES}
    lead, cycle = [], []
    gate_ages, gate_by_gate = [], {}
    blocker_ages = []
    queue_ages = {s: [] for s in OPEN_STATUSES}
    done_24h = done_7d = 0
    stale_keys, stale_ages = [], []
    stale_open_all = 0
    by_team = {}
    stale_after = stale_minutes * 60
    parsed = []  # period হিসাবের জন্য parse করা row (ধাপ ৪)

    for task in rows:
        status = task.get("status")
        if status not in counts:
            quality["unknown_status"] += 1
            continue
        counts[status] += 1
        created = parse_time(task.get("created_at"))
        updated = parse_time(task.get("updated_at"))
        if created is None:
            quality["invalid_created_at"] += 1
        if updated is None:
            quality["invalid_updated_at"] += 1

        parsed.append({
            "status": status, "created": created, "updated": updated,
            "started": parse_time(task.get("started_at")),
            "finished": (parse_time(task.get("completed_at")) or updated)
            if status == DONE else None,
            "origin": task.get("origin"),
            "trigger_type": task.get("trigger_type"),
            "gate": task.get("gate"),
            "task_key": task.get("task_key") or task.get("key"),
        })
        team = _team_of(task)
        if team:
            slot = by_team.setdefault(
                team, {"open": 0, "done": 0, "blocked": 0, "stale": 0})
            slot["done" if status == DONE else "open"] += 1
            if status == BLOCKED:
                slot["blocked"] += 1

        age_created = (now_dt - created).total_seconds() if created else None
        age_updated = (now_dt - updated).total_seconds() if updated else None
        if (age_created is not None and age_created < 0) or \
                (age_updated is not None and age_updated < 0):
            quality["future_dated_excluded"] += 1

        if status == DONE:
            finished = parse_time(task.get("completed_at")) or updated
            if created and finished:
                dur = (finished - created).total_seconds()
                if dur < 0:
                    quality["negative_duration_excluded"] += 1
                else:
                    lead.append(dur)
            started = parse_time(task.get("started_at"))
            if started and finished:
                dur = (finished - started).total_seconds()
                if dur < 0:
                    quality["negative_duration_excluded"] += 1
                else:
                    cycle.append(dur)
            elif not started:
                quality["done_without_started_at"] += 1
            if finished:
                ago = (now_dt - finished).total_seconds()
                if 0 <= ago <= 24 * 3600:
                    done_24h += 1
                if 0 <= ago <= 7 * 24 * 3600:
                    done_7d += 1
            continue

        # Open task।
        if status == GATE_WAIT:
            gate = str(task.get("gate") or "none")
            gate_by_gate[gate] = gate_by_gate.get(gate, 0) + 1
        if age_created is not None and age_created >= 0:
            queue_ages[status].append(age_created)
            if status == GATE_WAIT:
                gate_ages.append(age_created)
        if status == BLOCKED and age_updated is not None and age_updated >= 0:
            blocker_ages.append(age_updated)
        if age_updated is not None and age_updated > stale_after:
            stale_open_all += 1
            if status in STALE_STATUSES:
                stale_ages.append(age_updated)
                if team:
                    by_team[team]["stale"] += 1
                key = task.get("task_key") or task.get("key")
                if key and len(stale_keys) < _MAX_STALE_KEYS:
                    stale_keys.append(str(key))

    # ধাপ ৪: period + snapshot (WIP/queue/Mama)।
    periods = {
        "today": _period_metrics(parsed, _dhaka_day_start(now_dt), now_dt),
        "week": _period_metrics(
            parsed, now_dt - datetime.timedelta(days=7), now_dt),
        "month": _period_metrics(
            parsed, now_dt - datetime.timedelta(days=30), now_dt),
    }
    wip_count = counts[RUNNING] + counts[VERIFICATION]
    queue_count = counts[QUEUED] + counts[PLANNING]
    queue_ages_all = queue_ages[QUEUED] + queue_ages[PLANNING]
    # Mama: এখনো অনুমোদন-অপেক্ষা + gate=mama task; receipt থাকলে
    # submission থেকে অপেক্ষা (verdict timestamp নেই বলে latency নয়)।
    mama_waiting = [r for r in parsed
                    if r["status"] == GATE_WAIT and r["gate"] == "mama"]
    mama_keys = {r["task_key"] for r in mama_waiting if r["task_key"]}
    mama_receipt_ages = []
    verdict_latencies = []
    # 0048: pack class/size ভাগ + record lag + unrecorded signal।
    lat_by_class = {"medium": [], "large": [], "unknown": []}
    lat_by_size = {"size_1": [], "size_2_5": [], "size_6_plus": [],
                   "unknown": []}
    class_sla_within = {"medium": 0, "large": 0}
    record_lags = []
    unrecorded_moved_ages = []
    overdue_waiting = 0
    task_status_by_key = {r["task_key"]: r["status"]
                          for r in parsed if r["task_key"]}
    seen_receipts = set()
    for rec in receipts or []:
        if not isinstance(rec, dict):
            continue
        if str(rec.get("recipient") or "").lower() != "mama":
            continue
        # একই receipt দুবার এলে (payload join/dup) latency দুবার নয়।
        dedupe_key = (rec.get("receipt_key") or rec.get("submission_id")
                      or rec.get("task_key"))
        if dedupe_key in seen_receipts:
            continue
        seen_receipts.add(dedupe_key)
        submitted = parse_time(rec.get("submitted_at"))
        verdict_at = parse_time(rec.get("verdict_at"))
        pack_class = rec.get("pack_class") \
            if rec.get("pack_class") in ("medium", "large") else "unknown"
        pack_size = rec.get("pack_size")
        if isinstance(pack_size, bool) \
                or not isinstance(pack_size, (int, float)) \
                or pack_size < 1:
            size_bucket = "unknown"
        elif pack_size == 1:
            size_bucket = "size_1"
        elif pack_size <= 5:
            size_bucket = "size_2_5"
        else:
            size_bucket = "size_6_plus"
        if verdict_at is not None:
            # আসল latency: verdict_at − submitted_at। ভাঙা/ভবিষ্যৎ/
            # negative হলে stat-এ নয়, data_quality-তে গণনা।
            if submitted is None or verdict_at > now_dt \
                    or verdict_at < submitted:
                quality["invalid_verdict_latency_excluded"] += 1
            else:
                lat = (verdict_at - submitted).total_seconds()
                verdict_latencies.append(lat)
                lat_by_class[pack_class].append(lat)
                lat_by_size[size_bucket].append(lat)
                if pack_class in class_sla_within and lat <= (
                        12 * 3600 if pack_class == "medium"
                        else 24 * 3600):
                    class_sla_within[pack_class] += 1
            # Record lag (0048): verdict পাওয়ার পর record করতে
            # কতক্ষণ — Alex নিয়ম একই ঘণ্টায় (≤1h)।
            recorded_at = parse_time(rec.get("verdict_recorded_at"))
            if recorded_at is not None:
                lag = (recorded_at - verdict_at).total_seconds()
                if lag < 0 or recorded_at > now_dt:
                    quality["invalid_record_lag_excluded"] += 1
                else:
                    record_lags.append(lag)
        else:
            # Verdict record নেই: task gate-wait ছেড়ে এগিয়ে গেলে
            # moved-unrecorded (alarm signal, 0048); gate-wait-এ
            # থাকলে pack SLA পেরিয়েছে কিনা।
            status = task_status_by_key.get(rec.get("task_key"))
            if status is not None and status != GATE_WAIT:
                if submitted and submitted <= now_dt:
                    unrecorded_moved_ages.append(
                        (now_dt - submitted).total_seconds())
            elif rec.get("task_key") in mama_keys:
                if submitted and submitted <= now_dt:
                    mama_receipt_ages.append(
                        (now_dt - submitted).total_seconds())
                    sla_h = 12 if pack_class == "medium" else 24
                    if (now_dt - submitted).total_seconds() \
                            > sla_h * 3600:
                        overdue_waiting += 1
    verdict_stats = _stats(verdict_latencies)
    verdict_n = verdict_stats["count"]
    within_12h = sum(1 for v in verdict_latencies if v <= 12 * 3600)
    within_24h = sum(1 for v in verdict_latencies if v <= 24 * 3600)
    mama_ages = [(now_dt - r["created"]).total_seconds()
                 for r in mama_waiting
                 if r["created"] and r["created"] <= now_dt]

    return {
        "generated_at": now_dt.isoformat(),
        "periods": periods,
        "wip": {
            "count": wip_count,
            "running": counts[RUNNING],
            "verification": counts[VERIFICATION],
            "queue_count": queue_count,
            "queue_median_age_seconds": round(
                percentile(queue_ages_all, 0.5), 3)
            if queue_ages_all else None,
            "queue_oldest_age_seconds": round(max(queue_ages_all), 3)
            if queue_ages_all else None,
        },
        "mama": {
            "waiting_count": len(mama_waiting),
            "oldest_wait_seconds": round(max(mama_ages), 3)
            if mama_ages else None,
            "median_wait_seconds": round(percentile(mama_ages, 0.5), 3)
            if mama_ages else None,
            "receipt_wait_count": len(mama_receipt_ages),
            "oldest_receipt_wait_seconds": round(
                max(mama_receipt_ages), 3) if mama_receipt_ages else None,
            "verdict_count": verdict_n,
            "verdict_latency": verdict_stats,
            # Backward compat: median (data না থাকলে None)।
            "verdict_latency_seconds": verdict_stats["median_seconds"],
            "verdict_latency_note": None if verdict_n else
            "no verdict timestamp recorded",
            # দুটো threshold-ই compat হিসেবে থাকে; class জানা থাকলে
            # নিচে একক SLA রায় (0048)।
            "verdict_sla": {
                "within_12h_count": within_12h,
                "within_12h_pct": round(100.0 * within_12h / verdict_n, 1)
                if verdict_n else None,
                "within_24h_count": within_24h,
                "within_24h_pct": round(100.0 * within_24h / verdict_n, 1)
                if verdict_n else None,
                "basis": "submitted_at_to_verdict_at",
            },
            # 0048 pack class: medium SLA 12h / large 24h একক রায়;
            # unknown class আলাদা (রায় নয়)।
            "verdict_by_pack_class": {
                cls: {
                    "latency": _stats(lat_by_class[cls]),
                    "sla_hours": {"medium": 12, "large": 24}.get(cls),
                    "within_sla_count": class_sla_within.get(cls),
                    "within_sla_pct": round(
                        100.0 * class_sla_within[cls]
                        / len(lat_by_class[cls]), 1)
                    if cls in class_sla_within
                    and lat_by_class[cls] else None,
                } for cls in ("medium", "large", "unknown")
            },
            # Size bucket আমাদের descriptive ভাগ (1 / 2-5 / 6+),
            # Mama নিয়ম বলে দাবি নয়।
            "verdict_by_pack_size": {
                bucket: _stats(lat_by_size[bucket])
                for bucket in ("size_1", "size_2_5", "size_6_plus",
                               "unknown")
            },
            # Record lag: verdict_at -> verdict_recorded_at, নিয়ম ≤1h।
            "verdict_record_lag": {
                **_stats(record_lags),
                "within_1h_count": sum(
                    1 for v in record_lags if v <= 3600),
                "within_1h_pct": round(
                    100.0 * sum(1 for v in record_lags if v <= 3600)
                    / len(record_lags), 1) if record_lags else None,
                "basis": "verdict_at_to_verdict_recorded_at",
            },
            # Gate-wait ছেড়ে এগিয়েছে অথচ verdict record নেই
            # (payload status-ভিত্তিক; DB alarm event-ভিত্তিক, 0048)।
            "unrecorded_moved_count": len(unrecorded_moved_ages),
            "unrecorded_moved_oldest_seconds": round(
                max(unrecorded_moved_ages), 3)
            if unrecorded_moved_ages else None,
            "overdue_waiting_count": overdue_waiting,
        },
        "total_tasks": len(rows),
        "counts_by_status": counts,
        "open_tasks": sum(counts[s] for s in OPEN_STATUSES),
        "lead_time": _stats(lead),
        "cycle_time": _stats(cycle),
        "gate_wait": {
            "count": counts[GATE_WAIT],
            "by_gate": gate_by_gate,
            "oldest_age_seconds": round(max(gate_ages), 3)
            if gate_ages else None,
            "median_age_seconds": round(percentile(gate_ages, 0.5), 3)
            if gate_ages else None,
        },
        "blockers": {
            "count": counts[BLOCKED],
            "oldest_age_seconds": round(max(blocker_ages), 3)
            if blocker_ages else None,
            "median_age_seconds": round(percentile(blocker_ages, 0.5), 3)
            if blocker_ages else None,
            "age_basis": "updated_at",
        },
        "queue_age_by_status": {
            s: {"count": counts[s],
                "median_age_seconds": round(percentile(queue_ages[s], 0.5), 3)
                if queue_ages[s] else None,
                "oldest_age_seconds": round(max(queue_ages[s]), 3)
                if queue_ages[s] else None}
            for s in OPEN_STATUSES
        },
        "throughput": {
            "done_last_24h": done_24h,
            "done_last_7d": done_7d,
            "done_per_day_7d": round(done_7d / 7, 3),
        },
        "stale": {
            "threshold_minutes": stale_minutes,
            "count": len(stale_ages),
            "oldest_age_seconds": round(max(stale_ages), 3)
            if stale_ages else None,
            "task_keys": stale_keys,
            "stale_open_all_count": stale_open_all,
        },
        "by_team": by_team,
        "data_quality": quality,
    }
