#!/usr/bin/env python3
"""Operations Health aggregation (2026-12-05, Alex অনুমোদিত parallel কাজ)।

Pure logic মাত্র: DB/network/file কিছুই ছোঁয় না। Caller (app.py) প্রতিটা
subsystem-এর probe চালিয়ে ছোট dict দেয়, এখানে শুধু হিসাব হয়:

    aggregate_health({
        "db":        {"status": "ok", "age_seconds": 3},
        "api":       {"status": "ok", "age_seconds": 0},
        "sse":       {"status": "degraded", "age_seconds": 40},
        "collector": {"status": "ok", "age_seconds": 120},
        "backup":    {"status": "ok", "age_seconds": 7200},
        "deploy":    {"status": "ok", "age_seconds": 600},
        "devices":   {"status": "ok", "age_seconds": 60},
        # অথবা devices: [{"key": "vm", "status": ..., "age_seconds": ...}, ...]
        "cron":      {"status": "ok", "age_seconds": 900},
    })

নিয়ম (সৎ unknown-ই মূল কথা):
- কোনো check না এলে / status চেনা না গেলে / age না থাকলে সেটা "unknown" —
  কখনোই অনুমান করে "ok" ধরা হয় না, আর unknown থাকলে overall "ok" নয়।
- status "ok" হলেও age stale threshold পেরোলে degraded, down threshold
  পেরোলে down — পুরনো প্রমাণ দিয়ে "চলছে" দাবি করা যায় না।
- Critical check (db, api) down হলে overall "down"; বাকি যেকোনো
  degraded/down/unknown/stale থাকলে overall "degraded"; সব ok ও fresh
  হলেই কেবল overall "ok"।
- Input-এর বাড়তি field output-এ যায় না (secret echo-র পথ বন্ধ);
  "detail" গেলেও secret-ধাঁচের মান redact করে, ছোট করে।

Trading সিদ্ধান্ত এখানে নেই। Demo Gate LOCKED — এই module শুধু পড়ে/হিসাব করে।
"""

import math
import re

# নির্দিষ্ট ক্রম — dashboard pill এই ক্রমেই সাজাবে।
CHECK_KEYS = ("db", "api", "sse", "collector", "backup", "deploy",
              "devices", "cron")

LABELS_BN = {
    "db": "ডাটাবেস", "api": "API", "sse": "রিয়েল-টাইম (SSE)",
    "collector": "Collector", "backup": "Backup", "deploy": "Deploy",
    "devices": "Device", "cron": "Cron / Timer",
}

# age = শেষ সফল probe/heartbeat-এর বয়স (সেকেন্ড)। deploy-এর ক্ষেত্রে
# শেষ deploy-এর বয়স নয়, blue/green probe-এর বয়স দিতে হবে।
# backup দৈনিক ০৩:৩০ Asia/Dhaka (adiba-pg-backup.timer) — তাই ২৬ঘ/৫০ঘ।
DEFAULT_THRESHOLDS = {
    "db":        {"stale_after": 120,    "down_after": 600},
    "api":       {"stale_after": 120,    "down_after": 600},
    "sse":       {"stale_after": 180,    "down_after": 900},
    "collector": {"stale_after": 600,    "down_after": 3600},
    "backup":    {"stale_after": 93600,  "down_after": 180000},
    "deploy":    {"stale_after": 3600,   "down_after": 86400},
    "devices":   {"stale_after": 300,    "down_after": 1800},
    "cron":      {"stale_after": 2700,   "down_after": 7200},
}

CRITICAL_KEYS = frozenset({"db", "api"})

PILLS = {"ok": "green", "degraded": "amber", "down": "red",
         "unknown": "grey"}
STATUS_LABELS_BN = {"ok": "ঠিক আছে", "degraded": "অবনত",
                    "down": "বন্ধ", "unknown": "অজানা"}

_STATUS_ALIASES = {
    "ok": "ok", "healthy": "ok", "up": "ok", "pass": "ok",
    "passed": "ok", "active": "ok", "running": "ok", "success": "ok",
    "succeeded": "ok", "available": "ok",
    "degraded": "degraded", "warn": "degraded", "warning": "degraded",
    "stale": "degraded", "partial": "degraded", "slow": "degraded",
    "down": "down", "fail": "down", "failed": "down", "failure": "down",
    "error": "down", "unavailable": "down", "offline": "down",
    "critical": "down", "dead": "down",
    "unknown": "unknown", "missing": "unknown", "none": "unknown",
    "": "unknown",
}

_SECRET_RE = re.compile(
    r"(?i)\b(password|passwd|secret|token|api[_-]?key|authorization|"
    r"credential|private[_-]?key)\b\s*[:=]\s*\S+")
_BEARER_RE = re.compile(r"(?i)\bbearer\s+\S+")


def normalize_status(raw):
    """যেকোনো caller status -> ok/degraded/down/unknown। অচেনা = unknown।"""
    if raw is True:
        return "ok"
    if raw is False:
        return "down"
    if not isinstance(raw, str):
        return "unknown"
    return _STATUS_ALIASES.get(raw.strip().lower(), "unknown")


def _clean_age(raw):
    """age_seconds -> float|None। bool/NaN/inf/negative/অসংখ্যা = None।"""
    if isinstance(raw, bool) or raw is None:
        return None
    try:
        age = float(raw)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(age) or age < 0:
        return None
    return age


def _clean_detail(raw):
    if not isinstance(raw, str):
        return ""
    text = _BEARER_RE.sub("Bearer [redacted]", raw.strip())
    text = _SECRET_RE.sub(r"\1=[redacted]", text)
    return text[:160]


def _thresholds_for(key, overrides):
    base = dict(DEFAULT_THRESHOLDS[key])
    if isinstance(overrides, dict):
        over = overrides.get(key)
        if isinstance(over, dict):
            for field in ("stale_after", "down_after"):
                value = _clean_age(over.get(field))
                if value is not None and value > 0:
                    base[field] = value
    # উল্টো/সমান threshold দিলে down-কে stale-এর উপরে রাখো, crash নয়।
    if base["down_after"] <= base["stale_after"]:
        base["down_after"] = base["stale_after"] + 1
    return base


def _evaluate_one(key, probe, thresholds):
    """একটা check-এর pill। probe dict না হলে সৎ unknown।"""
    label = LABELS_BN[key]
    if not isinstance(probe, dict):
        return {"key": key, "label_bn": label, "status": "unknown",
                "pill": PILLS["unknown"],
                "status_label_bn": STATUS_LABELS_BN["unknown"],
                "age_seconds": None, "stale": False,
                "reason": "probe_missing",
                "reason_bn": "তথ্য পাওয়া যায়নি — অবস্থা অজানা",
                "detail": "", "thresholds": thresholds,
                "critical": key in CRITICAL_KEYS}

    reported = normalize_status(probe.get("status"))
    age = _clean_age(probe.get("age_seconds"))
    detail = _clean_detail(probe.get("detail"))

    if reported == "down":
        status, reason = "down", "reported_down"
        reason_bn = "probe নিজেই বন্ধ/ব্যর্থ জানিয়েছে"
    elif reported == "unknown":
        status, reason = "unknown", "status_unknown"
        reason_bn = "probe অবস্থা জানাতে পারেনি — অজানা"
    elif age is None:
        # status ok/degraded দাবি আছে, কিন্তু কত পুরনো প্রমাণ জানা নেই।
        status, reason = "unknown", "age_missing"
        reason_bn = "শেষ যাচাইয়ের বয়স জানা নেই — freshness অজানা"
    elif age > thresholds["down_after"]:
        status, reason = "down", "age_beyond_down_threshold"
        reason_bn = "শেষ সফল যাচাই অনেক পুরনো — বন্ধ ধরা হচ্ছে"
    elif age > thresholds["stale_after"]:
        status, reason = "degraded", "stale"
        reason_bn = "তথ্য পুরনো (stale) — নতুন যাচাই দরকার"
    elif reported == "degraded":
        status, reason = "degraded", "reported_degraded"
        reason_bn = "probe অবনত অবস্থা জানিয়েছে"
    else:
        status, reason = "ok", "ok"
        reason_bn = "সাম্প্রতিক যাচাইয়ে ঠিক আছে"

    return {"key": key, "label_bn": label, "status": status,
            "pill": PILLS[status],
            "status_label_bn": STATUS_LABELS_BN[status],
            "age_seconds": None if age is None else round(age, 1),
            "stale": bool(age is not None
                          and age > thresholds["stale_after"]),
            "reason": reason, "reason_bn": reason_bn, "detail": detail,
            "thresholds": thresholds, "critical": key in CRITICAL_KEYS}


def _evaluate_devices(probes, thresholds):
    """devices list হলে প্রতি device আলাদা বিচার, তারপর roll-up।

    সব ok+fresh -> ok; সব down -> down; মিশ্র/unknown -> degraded
    (একটা device অজানা থাকলে পুরোটা ok বলা যাবে না); খালি -> unknown।
    """
    if not isinstance(probes, (list, tuple)) or not probes:
        return _evaluate_one("devices", None, thresholds)
    subs = []
    for item in probes:
        sub = _evaluate_one("devices", item, thresholds)
        name = item.get("key") or item.get("name") \
            if isinstance(item, dict) else None
        sub = {"key": str(name)[:40] if name else "device",
               "status": sub["status"], "pill": sub["pill"],
               "age_seconds": sub["age_seconds"], "reason": sub["reason"]}
        subs.append(sub)
    statuses = [s["status"] for s in subs]
    ages = [s["age_seconds"] for s in subs if s["age_seconds"] is not None]
    if all(s == "ok" for s in statuses):
        status, reason = "ok", "ok"
        reason_bn = "সব device সাম্প্রতিক যাচাইয়ে ঠিক আছে"
    elif all(s == "down" for s in statuses):
        status, reason = "down", "all_devices_down"
        reason_bn = "সব device বন্ধ/অনেক পুরনো"
    elif all(s == "unknown" for s in statuses):
        status, reason = "unknown", "status_unknown"
        reason_bn = "কোনো device-এর অবস্থাই জানা নেই"
    else:
        status, reason = "degraded", "some_devices_unhealthy"
        reason_bn = "কিছু device অবনত/বন্ধ/অজানা"
    return {"key": "devices", "label_bn": LABELS_BN["devices"],
            "status": status, "pill": PILLS[status],
            "status_label_bn": STATUS_LABELS_BN[status],
            "age_seconds": max(ages) if ages else None,
            "stale": bool(ages and max(ages) > thresholds["stale_after"]),
            "reason": reason, "reason_bn": reason_bn, "detail": "",
            "thresholds": thresholds,
            "critical": "devices" in CRITICAL_KEYS, "devices": subs}


def aggregate_health(inputs, thresholds=None):
    """সব check মিলিয়ে overall ok/degraded/down + per-check pill।

    inputs: {check_key: {"status": ..., "age_seconds": ..., "detail"?}}
    devices-এ dict-এর বদলে device dict-এর list-ও চলবে।
    thresholds: ঐচ্ছিক {check_key: {"stale_after": s, "down_after": s}}।
    অচেনা key উপেক্ষা করা হয় (ignored_keys-এ নাম থাকে, মান নয়)।
    """
    if not isinstance(inputs, dict):
        inputs = {}
    checks = []
    for key in CHECK_KEYS:
        th = _thresholds_for(key, thresholds)
        probe = inputs.get(key)
        if key == "devices" and isinstance(probe, (list, tuple)):
            checks.append(_evaluate_devices(probe, th))
        else:
            checks.append(_evaluate_one(key, probe, th))

    counts = {"ok": 0, "degraded": 0, "down": 0, "unknown": 0}
    for check in checks:
        counts[check["status"]] += 1
    counts["total"] = len(checks)

    critical_down = [c["key"] for c in checks
                     if c["critical"] and c["status"] == "down"]
    if critical_down:
        overall = "down"
    elif counts["ok"] == counts["total"]:
        overall = "ok"
    else:
        # degraded/down(non-critical)/unknown/stale — যাই থাকুক, ok নয়।
        # সব unknown হলেও "down" দাবি করা হয় না: প্রমাণ নেই, তাই
        # degraded + unknown তালিকাই সৎ উত্তর।
        overall = "degraded"

    by_status = {s: [c["key"] for c in checks if c["status"] == s]
                 for s in ("degraded", "down", "unknown")}
    stale = [c["key"] for c in checks if c["stale"]]
    if overall == "ok":
        summary_bn = "সব subsystem সাম্প্রতিক যাচাইয়ে ঠিক আছে"
    elif overall == "down":
        summary_bn = ("Critical subsystem বন্ধ: "
                      + ", ".join(LABELS_BN[k] for k in critical_down))
    else:
        parts = []
        if by_status["down"]:
            parts.append("বন্ধ: " + ", ".join(
                LABELS_BN[k] for k in by_status["down"]))
        if by_status["degraded"]:
            parts.append("অবনত: " + ", ".join(
                LABELS_BN[k] for k in by_status["degraded"]))
        if by_status["unknown"]:
            parts.append("অজানা: " + ", ".join(
                LABELS_BN[k] for k in by_status["unknown"]))
        summary_bn = "; ".join(parts)

    return {
        "overall": overall,
        "pill": PILLS[overall],
        "label_bn": STATUS_LABELS_BN[overall],
        "summary_bn": summary_bn,
        "checks": checks,
        "counts": counts,
        "critical_down": critical_down,
        "degraded": by_status["degraded"],
        "down": by_status["down"],
        "unknown": by_status["unknown"],
        "stale": stale,
        "ignored_keys": sorted(str(k) for k in inputs
                               if k not in CHECK_KEYS)[:20],
    }


# Caller-এর সুবিধার জন্য ছোট alias।
operations_health = aggregate_health
