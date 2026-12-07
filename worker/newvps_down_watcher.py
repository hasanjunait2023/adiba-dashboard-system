#!/usr/bin/env python3
"""Old VPS থেকে new_vps down watcher (Alex অনুমোদন 2026-12-05 23:52 +06)।

new_vps নিজে down হলে alert_push dispatcher-ও down — নিজের মৃত্যুর
push নিজে পাঠাতে পারে না। এই watcher পুরনো VPS-এ প্রতি ২ মিনিটে
(systemd timer) public health endpoint probe করে:

  https://board.junno.qzz.io/api/v1/health  (200 + status ok = app+DB ঠিক)

নিয়ম:
  * পরপর ৩ probe ব্যর্থ (~৬ মিনিট) → down incident, critical push
    (quiet hours পেরোয় — server down রাতেও জানা দরকার)। ১–২ ব্যর্থ
    flap-এ push নয়।
  * Down থাকলে ২ ঘণ্টা পরপর reminder, incident-প্রতি সর্বোচ্চ ৬ push।
  * Recovery push একবার; quiet hours (23:00–07:00 Dhaka) হলে
    সকাল পর্যন্ত deferred।
  * Payload generic — শুধু ঘটনার ধরন, কোনো secret/বিস্তারিত নয়।
  * Push পাঠানোর উপকরণ (VAPID key কপি + subscription snapshot)
    new_vps থেকে restricted rrsync sync-এ আসে
    (/root/adiba-watcher-sync, root-only)। Old→new কোনো credential
    এই watcher-এর কাছে নেই। Endpoint/key log-এ কখনো নয়।
  * State + JSONL log: /var/lib/adiba-watcher/ (root-only)।

সীমা: Cloudflare/DNS সমস্যাও down দেখাবে (Alex-এর অভিজ্ঞতায় সেটাই
সত্যি)। Old VPS নিজে down হলে watcher-ও down।

চালানো (old VPS, root):
  python3 /opt/adiba-watcher/newvps_down_watcher.py [--dry-run]
  python3 /opt/adiba-watcher/newvps_down_watcher.py --test-push
Simulation (push ছাড়া, temp state):
  ADIBA_WATCHER_HEALTH_URL=https://127.0.0.1:9/health \
  ADIBA_WATCHER_STATE=/tmp/w-state.json \
  python3 newvps_down_watcher.py --no-push
"""

import argparse
import json
import os
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import webpush  # noqa: E402  (backend/api/webpush.py-র কপি পাশে থাকে)
except ImportError:  # unit test-এ cryptography লাগে না
    webpush = None

DHAKA = timezone(timedelta(hours=6))
HEALTH_URL = os.environ.get(
    "ADIBA_WATCHER_HEALTH_URL",
    "https://board.junno.qzz.io/api/v1/health")
SYNC_DIR = Path(os.environ.get(
    "ADIBA_WATCHER_SYNC_DIR", "/root/adiba-watcher-sync"))
STATE_PATH = Path(os.environ.get(
    "ADIBA_WATCHER_STATE", "/var/lib/adiba-watcher/state.json"))
LOG_PATH = Path(os.environ.get(
    "ADIBA_WATCHER_LOG", "/var/lib/adiba-watcher/watcher.jsonl"))

FAIL_THRESHOLD = 3          # পরপর ব্যর্থ probe → down
REMINDER_INTERVAL_S = 2 * 3600
MAX_DOWN_PUSHES = 6         # incident-প্রতি cap
PUSH_RETRY_COOLDOWN_S = 600  # ব্যর্থ push আবার চেষ্টা ১০ মিনিট পর
SYNC_STALE_WARN_S = 24 * 3600

PAYLOADS = {
    "down": ("বস, new VPS down",
             "Dashboard/health সাড়া দিচ্ছে না (বাইরের watcher থেকে "
             "ধরা)। এখনই দেখুন।", "high"),
    "reminder": ("বস, new VPS এখনো down",
                 "Dashboard/health এখনো সাড়া দিচ্ছে না।", "high"),
    "recovery": ("বস, new VPS আবার up",
                 "Dashboard/health আবার ঠিক সাড়া দিচ্ছে।", "normal"),
    "test": ("বস, down watcher test",
             "Old VPS watcher চালু হয়েছে — এটা একটাই test "
             "notification।", "normal"),
}


def is_quiet(now_dhaka):
    return now_dhaka.hour >= 23 or now_dhaka.hour < 7


def fresh_state():
    return {"consecutive_failures": 0, "incident_started_at": None,
            "down_pushes_sent": 0, "last_down_push_at": None,
            "last_push_attempt_at": None, "recovery_pending": False,
            "last_probe_ok_at": None, "test_push_date": None}


def step(state, probe_ok, now_epoch, now_dhaka):
    """Pure state machine: (new_state, actions)।

    actions: 'down' | 'reminder' | 'recovery' push চেষ্টা করতে হবে।
    Push সফল/ব্যর্থ main() record_push_result দিয়ে জানায় — ব্যর্থ
    হলে cap খরচ হয় না, cooldown পর retry।"""
    s = dict(state)
    actions = []
    if probe_ok:
        s["consecutive_failures"] = 0
        s["last_probe_ok_at"] = now_epoch
        if s["incident_started_at"] is not None:
            s["incident_started_at"] = None
            s["down_pushes_sent"] = 0
            s["last_down_push_at"] = None
            s["recovery_pending"] = True
        if s["recovery_pending"] and not is_quiet(now_dhaka):
            actions.append("recovery")
    else:
        s["consecutive_failures"] += 1
        if s["incident_started_at"] is None \
                and s["consecutive_failures"] >= FAIL_THRESHOLD:
            s["incident_started_at"] = now_epoch
            s["down_pushes_sent"] = 0
            s["last_down_push_at"] = None
            s["recovery_pending"] = False
        if s["incident_started_at"] is not None \
                and s["down_pushes_sent"] < MAX_DOWN_PUSHES:
            due = s["last_down_push_at"] is None or (
                now_epoch - s["last_down_push_at"]
                >= REMINDER_INTERVAL_S)
            cooled = s["last_push_attempt_at"] is None or (
                now_epoch - s["last_push_attempt_at"]
                >= PUSH_RETRY_COOLDOWN_S)
            if due and cooled:
                actions.append(
                    "down" if s["down_pushes_sent"] == 0
                    else "reminder")
    return s, actions


def record_push_result(state, action, sent, now_epoch):
    s = dict(state)
    s["last_push_attempt_at"] = now_epoch
    if sent > 0:
        if action in ("down", "reminder"):
            s["down_pushes_sent"] += 1
            s["last_down_push_at"] = now_epoch
        elif action == "recovery":
            s["recovery_pending"] = False
    return s


def probe(url=HEALTH_URL, timeout=10):
    """(ok, detail) — detail log-এর জন্য, secret নয়।"""
    req = urllib.request.Request(
        url, headers={"User-Agent": "adiba-newvps-watcher/1"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read(4096)
            if resp.status != 200:
                return False, f"http-{resp.status}"
            data = json.loads(body.decode("utf-8", "replace"))
            if data.get("status") == "ok" and data.get("db") == "ok":
                return True, "ok"
            return False, "health-not-ok"
    except Exception as exc:  # network/TLS/JSON — সবই down-এর লক্ষণ
        return False, type(exc).__name__


def load_subs():
    """Sync snapshot থেকে subscription তালিকা (মান log নয়)।"""
    path = SYNC_DIR / "subs.json"
    subs = json.loads(path.read_text(encoding="utf-8"))
    return [s for s in subs
            if s.get("endpoint") and s.get("p256dh") and s.get("auth")]


def sync_age_s(now_epoch):
    try:
        meta = json.loads(
            (SYNC_DIR / "sync-meta.json").read_text(encoding="utf-8"))
        return now_epoch - float(meta["synced_at_epoch"])
    except Exception:
        return None


def send_push(action, incident_started_at=None):
    """(sent, failed)। VAPID key sync dir থেকে (env দিয়ে webpush-কে)।"""
    if webpush is None:
        raise RuntimeError("webpush module পাওয়া যায়নি")
    os.environ["ADIBA_VAPID_PRIVATE_FILE"] = str(
        SYNC_DIR / "vapid-private.pem")
    webpush.VAPID_PRIVATE_FILE = os.environ["ADIBA_VAPID_PRIVATE_FILE"]
    webpush._vapid_cache.update({"mtime": None, "key": None,
                                 "public_b64": None})
    title, body, urgency = PAYLOADS[action]
    tag = f"watcher-{action}"
    if incident_started_at:
        tag += f"-{int(incident_started_at)}"
    payload = {"title": title, "body": body,
               "url": "/#/devices", "tag": tag}
    sent = failed = 0
    for sub in load_subs():
        try:
            status, _ = webpush.send_push(
                sub["endpoint"], sub["p256dh"], sub["auth"], payload,
                urgency=urgency, topic=tag[:32])
        except Exception:
            status = 0
        if 200 <= status < 300:
            sent += 1
        else:
            failed += 1
    return sent, failed


def load_state():
    try:
        data = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        state = fresh_state()
        state.update({k: data[k] for k in state if k in data})
        return state
    except Exception:
        return fresh_state()


def save_state(state):
    STATE_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(state), encoding="utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(STATE_PATH)


def log_event(event):
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with open(LOG_PATH, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(event) + "\n")
    except Exception:
        pass  # log ব্যর্থ হলেও watcher থামবে না; stdout-এও যায়


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true",
                    help="probe+state দেখাও, push/state-write নয়")
    ap.add_argument("--no-push", action="store_true",
                    help="state এগোবে, push-এর বদলে would-push log")
    ap.add_argument("--test-push", action="store_true",
                    help="একটা স্পষ্ট test push (দিনে সর্বোচ্চ একবার)")
    args = ap.parse_args()

    now_epoch = time.time()
    now_dhaka = datetime.now(DHAKA)
    state = load_state()
    age = sync_age_s(now_epoch)
    sync_warn = age is None or age > SYNC_STALE_WARN_S

    if args.test_push:
        today = now_dhaka.date().isoformat()
        if state.get("test_push_date") == today:
            print("watcher test push আজ ইতিমধ্যে গেছে — dedupe")
            return 0
        sent, failed = send_push("test")
        state["test_push_date"] = today
        save_state(state)
        print(f"watcher test push sent={sent} failed={failed}")
        log_event({"ts": now_dhaka.isoformat(), "event": "test-push",
                   "sent": sent, "failed": failed})
        return 0 if sent > 0 else 1

    ok, detail = probe()
    new_state, actions = step(state, ok, now_epoch, now_dhaka)
    print(f"watcher {now_dhaka.isoformat()} probe_ok={ok} "
          f"detail={detail} failures="
          f"{new_state['consecutive_failures']} "
          f"incident={new_state['incident_started_at']} "
          f"actions={actions} sync_age_s="
          f"{int(age) if age is not None else 'unknown'}"
          f"{' SYNC-STALE-WARN' if sync_warn else ''}")
    if args.dry_run:
        return 0

    for action in actions:
        if args.no_push:
            print(f"  would-push {action} (no-push simulation)")
            log_event({"ts": now_dhaka.isoformat(),
                       "event": "would-push", "action": action,
                       "probe_ok": ok, "detail": detail})
            # Simulation-এ push সফল ধরে state এগোয়, যাতে পরের
            # ধাপ (reminder/recovery) যাচাই করা যায়।
            new_state = record_push_result(
                new_state, action, 1, now_epoch)
            continue
        try:
            sent, failed = send_push(
                action, new_state["incident_started_at"])
        except Exception as exc:
            sent, failed = 0, -1
            print(f"  push {action} ব্যর্থ: {type(exc).__name__}",
                  file=sys.stderr)
        print(f"  push {action} sent={sent} failed={failed}")
        log_event({"ts": now_dhaka.isoformat(), "event": "push",
                   "action": action, "sent": sent, "failed": failed,
                   "probe_ok": ok, "detail": detail,
                   "sync_stale_warn": sync_warn})
        new_state = record_push_result(
            new_state, action, sent, now_epoch)

    if not actions:
        log_event({"ts": now_dhaka.isoformat(), "event": "probe",
                   "probe_ok": ok, "detail": detail,
                   "failures": new_state["consecutive_failures"],
                   "incident": new_state["incident_started_at"],
                   "sync_stale_warn": sync_warn})
    save_state(new_state)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
