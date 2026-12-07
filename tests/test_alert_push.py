#!/usr/bin/env python3
"""Alert push dispatcher unit test (Alex 2026-12-05 23:40 +06)।

Pure logic: quiet hours, dedupe, cap, payload generic কিনা,
event building। DB/network ছোঁয় না।
চালানো: python3 -m pytest backend/tests/test_alert_push.py
অথবা সরাসরি: python3 backend/tests/test_alert_push.py
"""

import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "worker"))
import alert_push as ap  # noqa: E402

DAY = datetime(2026, 12, 6, 10, 0, tzinfo=ap.DHAKA)
NIGHT = datetime(2026, 12, 6, 23, 30, tzinfo=ap.DHAKA)
EARLY = datetime(2026, 12, 6, 6, 59, tzinfo=ap.DHAKA)
MORNING = datetime(2026, 12, 6, 7, 0, tzinfo=ap.DHAKA)


def test_quiet_hours():
    assert ap.is_quiet(NIGHT) and ap.is_quiet(EARLY)
    assert not ap.is_quiet(MORNING) and not ap.is_quiet(DAY)
    assert ap.is_quiet(datetime(2026, 12, 6, 23, 0, tzinfo=ap.DHAKA))
    assert not ap.is_quiet(datetime(2026, 12, 6, 22, 59, tzinfo=ap.DHAKA))


def test_tag_pattern_and_length():
    for kind in ap.KINDS:
        tag = ap.make_tag(kind, "some:key/with spaces and-very-long-"
                          "task-key-name-that-keeps-going-1234567890")
        assert re.fullmatch(r"[A-Za-z0-9._-]{1,64}", tag), tag
    assert ap.make_tag("blocker-open", "B-001") == "ap-blocker-open-B-001"


def test_payload_generic_no_sensitive_detail():
    # Payload-এ শুধু ধরন+সংখ্যা; secret-ধাঁচের কিছু নয়, url ভেতরের।
    for kind in ap.KINDS:
        ev = ap.build_event(kind, "x", 3)
        assert re.fullmatch(r"/#[A-Za-z0-9/_-]*", ev["url"])
        assert not re.search(
            r"password|api[_-]?key|secret|private|sk-",
            ev["title"] + ev["body"], re.I)
        assert len(ev["title"]) <= 150 and len(ev["body"]) <= 800


def test_dedupe_and_failed_cap():
    ev = ap.build_event("decision-pending", "req-1")
    send, deferred = ap.select_events([ev], {ev["tag"]}, {}, DAY, 0)
    assert send == [] and deferred[0][1] == "dedupe"
    send, deferred = ap.select_events(
        [ev], set(), {ev["tag"]: 3}, DAY, 0)
    assert send == [] and deferred[0][1] == "failed-cap"
    # 2 বার ব্যর্থ হলে retry চলবে
    send, _ = ap.select_events([ev], set(), {ev["tag"]: 2}, DAY, 0)
    assert send == [ev]


def test_quiet_defers_noncritical_critical_passes():
    high = ap.build_event("decision-pending", "req-1")
    crit = ap.build_event("decision-tier-c", "req-2")
    send, deferred = ap.select_events([high, crit], set(), {}, NIGHT, 0)
    assert send == [crit]
    assert deferred == [(high, "quiet-hours")]
    # Aggregate critical রাতে বাজে না, সকালে যাবে
    agg = ap.build_event("queue-critical", "2026-12-06:n5", 5)
    send, deferred = ap.select_events([agg], set(), {}, NIGHT, 0)
    assert send == [] and deferred == [(agg, "quiet-hours")]


def test_daily_and_per_run_caps():
    evs = [ap.build_event("stale-l2", f"2026-12-06:n{i}")
           for i in range(6)]
    send, deferred = ap.select_events(evs, set(), {}, DAY, 0)
    assert len(send) == ap.PER_RUN_CAP
    assert all(r == "per-run-cap" for _, r in deferred)
    # Daily cap পূর্ণ হলে non-critical deferred, critical যায়
    crit = ap.build_event("blocker-critical", "B-9:2026-12-06")
    send, deferred = ap.select_events(
        [evs[0], crit], set(), {}, DAY, ap.DAILY_NONCRITICAL_CAP)
    assert send == [crit] and deferred[0][1] == "daily-cap"


def test_events_from_rows():
    rows = {
        "mama_verdict": [("MENTOR-001:spec-freeze:APPROVED:123",)],
        "mama_gate_done": [("task-a",)],
        "blocker_open": [("B-010",)],
        "blocker_overdue": [],
        "blocker_critical": [("B-001",)],
        "blocked_2h": [("some-task:1765000000",)],
        "decision_pending": [("req-1", "owner", 2.0),
                             ("req-2", "tier_c", 1.0),
                             ("req-3", "owner", 80.0)],
        "stale": [(2, 3)],
        "mama_sla": [(1, 4)],
        "queue": [(5,)],
        "device": [(0,)],
    }
    evs = ap.events_from_rows(rows, "2026-12-06")
    kinds = [e["kind"] for e in evs]
    assert kinds == ["mama-verdict", "mama-gate-done", "blocker-open",
                     "blocker-critical", "task-blocked-2h",
                     "decision-pending",
                     "decision-tier-c", "decision-critical",
                     "stale-l3", "stale-l2", "mama-sla-critical",
                     "mama-sla-high", "queue-critical"]
    # Aggregate body-তে count বসেছে, key-তে তারিখ+count
    stale_l3 = evs[kinds.index("stale-l3")]
    assert "2" in stale_l3["body"] or "২" in stale_l3["body"]
    assert stale_l3["tag"].endswith("2026-12-06-n2")
    # খালি অবস্থায় কোনো ঘটনা নয়
    empty = {k: [] for k in rows}
    empty.update({"stale": [(0, 0)], "mama_sla": [(0, 0)],
                  "queue": [(0,)], "device": [(0,)]})
    assert ap.events_from_rows(empty, "2026-12-06") == []


def test_blocked_2h_episode_dedupe_quiet_and_cap():
    # একই blocked episode (task+blocked_at epoch) একবারই;
    # re-block = নতুন epoch = নতুন ঘটনা।
    ev1 = ap.build_event("task-blocked-2h", "task-a:1765000000")
    ev2 = ap.build_event("task-blocked-2h", "task-a:1765010000")
    assert ev1["tag"] != ev2["tag"]
    assert ev1["severity"] == "high" and ev1["url"] == "/#/alerts"
    send, deferred = ap.select_events([ev1], {ev1["tag"]}, {}, DAY, 0)
    assert send == [] and deferred[0][1] == "dedupe"
    send, _ = ap.select_events([ev2], {ev1["tag"]}, {}, DAY, 0)
    assert send == [ev2]
    # রাতে quiet-hours deferred (critical নয়), সকালে যাবে
    send, deferred = ap.select_events([ev1], set(), {}, NIGHT, 0)
    assert send == [] and deferred == [(ev1, "quiet-hours")]
    # Daily cap পূর্ণ হলেও discrete বলে যায় (dedupe-ই সীমা)
    send, _ = ap.select_events(
        [ev1], set(), {}, DAY, ap.DAILY_NONCRITICAL_CAP)
    assert send == [ev1]
    # Payload generic: task key/title body-তে নেই
    assert "task-a" not in ev1["title"] + ev1["body"]


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok {name}")
    print("সব test পাশ")
