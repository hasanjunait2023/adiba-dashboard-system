#!/usr/bin/env python3
"""new_vps down watcher unit test (Alex 2026-12-05 23:52 +06)।

Pure state machine: flap, down threshold, reminder cap/cooldown,
recovery + quiet defer। Network/DB ছোঁয় না।
চালানো: python3 backend/tests/test_newvps_down_watcher.py
"""

import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "worker"))
import newvps_down_watcher as w  # noqa: E402

DAY = datetime(2026, 12, 6, 10, 0, tzinfo=w.DHAKA)
NIGHT = datetime(2026, 12, 6, 23, 30, tzinfo=w.DHAKA)
T0 = 1765000000.0


def down_state(pushes=1, last_push=T0, started=T0):
    s = w.fresh_state()
    s.update({"consecutive_failures": 5, "incident_started_at": started,
              "down_pushes_sent": pushes, "last_down_push_at": last_push,
              "last_push_attempt_at": last_push})
    return s


def test_flap_no_push_then_down_at_threshold():
    s = w.fresh_state()
    s, a = w.step(s, False, T0, DAY)
    assert a == [] and s["incident_started_at"] is None
    s, a = w.step(s, False, T0 + 120, DAY)
    assert a == []
    # মাঝে ok হলে flap reset
    s, a = w.step(s, True, T0 + 240, DAY)
    assert a == [] and s["consecutive_failures"] == 0
    s, _ = w.step(s, False, T0 + 360, DAY)
    s, _ = w.step(s, False, T0 + 480, DAY)
    s, a = w.step(s, False, T0 + 600, DAY)
    assert a == ["down"] and s["incident_started_at"] == T0 + 600


def test_down_push_at_night_not_quiet_deferred():
    s = w.fresh_state()
    for i in range(2):
        s, _ = w.step(s, False, T0 + i * 120, NIGHT)
    s, a = w.step(s, False, T0 + 240, NIGHT)
    assert a == ["down"]  # server down রাতেও বাজে


def test_failed_push_retries_after_cooldown_not_cap():
    s = down_state(pushes=0, last_push=None)
    s["last_push_attempt_at"] = T0
    # cooldown-এর ভেতরে আবার চেষ্টা নয়
    s2, a = w.step(s, False, T0 + 120, DAY)
    assert a == []
    # cooldown পেরোলে retry (cap খরচ হয়নি)
    s2, a = w.step(s, False, T0 + w.PUSH_RETRY_COOLDOWN_S, DAY)
    assert a == ["down"]
    s3 = w.record_push_result(s2, "down", 0, T0 + 600)
    assert s3["down_pushes_sent"] == 0
    s4 = w.record_push_result(s2, "down", 1, T0 + 600)
    assert s4["down_pushes_sent"] == 1
    assert s4["last_down_push_at"] == T0 + 600


def test_reminder_interval_and_cap():
    s = down_state(pushes=1, last_push=T0)
    _, a = w.step(s, False, T0 + 3600, DAY)  # ১ ঘণ্টা — এখনো নয়
    assert a == []
    _, a = w.step(s, False, T0 + w.REMINDER_INTERVAL_S, DAY)
    assert a == ["reminder"]
    capped = down_state(pushes=w.MAX_DOWN_PUSHES, last_push=T0)
    _, a = w.step(capped, False, T0 + 10 * 3600, DAY)
    assert a == []  # incident cap পূর্ণ — spam নয়


def test_recovery_day_and_quiet_defer():
    s = down_state()
    s, a = w.step(s, True, T0 + 3600, DAY)
    assert a == ["recovery"] and s["incident_started_at"] is None
    s = w.record_push_result(s, "recovery", 1, T0 + 3600)
    assert s["recovery_pending"] is False
    _, a = w.step(s, True, T0 + 3720, DAY)
    assert a == []  # recovery একবারই
    # রাতে recovery deferred, সকালে যাবে
    s = down_state()
    s, a = w.step(s, True, T0 + 3600, NIGHT)
    assert a == [] and s["recovery_pending"] is True
    morning = datetime(2026, 12, 6, 7, 0, tzinfo=w.DHAKA)
    _, a = w.step(s, True, T0 + 8 * 3600, morning)
    assert a == ["recovery"]
    # Deferred থাকা অবস্থায় আবার down হলে recovery বাতিল
    s2, _ = w.step(s, False, T0 + 3700, NIGHT)
    s2, _ = w.step(s2, False, T0 + 3820, NIGHT)
    s2, a = w.step(s2, False, T0 + 3940, NIGHT)
    assert a == ["down"] and s2["recovery_pending"] is False


def test_payload_generic():
    for action, (title, body, urgency) in w.PAYLOADS.items():
        assert not re.search(r"password|api[_-]?key|secret|private|sk-",
                             title + body, re.I)
        assert len(title) <= 150 and len(body) <= 800


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_"):
            fn()
            print(f"ok {name}")
    print("সব test পাশ")
