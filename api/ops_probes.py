#!/usr/bin/env python3
"""Real backup / cron / SSE / deploy probes (2026-12-05, Alex অনুমোদিত)।

ops_health.aggregate_health-এর জন্য {status, age_seconds, detail} probe।
নিয়ম: উৎস না পেলে/পড়া না গেলে সৎ "unknown" — কখনো অনুমানে "ok" নয়;
detail ছোট ও secret-মুক্ত (শুধু নাম/সংখ্যা, path-এর মান বা credential নয়)।

আসল উৎস (নতুন VPS-এ 2026-12-05 যাচাই করা):
- backup: adiba user timer adiba-pg-backup.timer (দৈনিক 03:30 Dhaka,
  logical dump) + adiba-pg-basebackup.timer (দৈনিক 03:45, base backup)।
  Script status লেখে ~/backups/postgres/basebackup-status.txt-এ
  ("OK <iso> base-... bytes=N offvps=ok" / "FAIL ...")। কিন্তু ওই
  directory 700 adiba-owned — app user adiba_api পড়তে পারে না। তাই
  probe আগে readable marker খোঁজে (নিচে env/default), তারপর আসল
  status path; কোনোটাই পড়া না গেলে unknown (ভুয়া ok নয়)।
  Marker বসানো: backup script দুটোকে একই status line
  /var/lib/adiba-monitoring/backup-status.txt-এও লিখতে হবে, অথবা
  ACL: setfacl -m u:adiba_api:--x ~/backups ~/backups/postgres এবং
  status file-এ r। (Report-এ exact নির্দেশ আছে।)
- cron: system timer-গুলো (stale guard/site monitor 5min, device
  self-report 2min, automation triggers 5min, brain-inbox-sync 1min,
  wal-cleanup daily)। adiba_api হিসেবে `systemctl show` চলে (যাচাই
  করা) — একটাই bounded call, 60s cache; ব্যর্থ হলে
  /var/lib/systemd/timers/stamp-*.timer mtime fallback (Persistent
  timer-এর last trigger)। দুটোই না পেলে unknown।
- sse: in-process অবস্থা শুধু app.py জানে (_listen_loop + heartbeat)।
  app.py sse_note() ডাকবে (listen loop সফল চক্রে / heartbeat পাঠালে),
  probe_sse() শেষ note-এর বয়স দেয়। Note কখনো না এলে unknown —
  integration wired না হলে সেটাই সৎ উত্তর। চাইলে parent সরাসরি
  probe_sse(last_heartbeat_epoch=..., clients=...) পাস করতে পারে।
- deploy: চলমান ফাইলগুলো আছে/পড়া যায়/hash হয় কিনা। age_seconds =
  probe-এর বয়স (0), শেষ deploy-এর বয়স নয় (ops_health-এর নিয়ম)।

Env override (test/ভিন্ন host-এর জন্য):
  ADIBA_OPS_BACKUP_STATUS   marker/status file path (একটাই, সবার আগে)
  ADIBA_OPS_CRON_TIMERS     "name:interval_s,name:interval_s" তালিকা
  ADIBA_OPS_STAMP_DIR       systemd stamp directory
  ADIBA_OPS_DEPLOY_DIR      deploy ফাইলের directory
  ADIBA_OPS_SYSTEMCTL       systemctl binary (খালি = shell-out বন্ধ)

Demo Gate LOCKED — এই module শুধু পড়ে, কিছু বদলায় না, trade নয়।
"""

import datetime
import hashlib
import os
import re
import subprocess
import threading
import time

# --- backup -------------------------------------------------------------
# ক্রম: env marker -> readable monitoring marker -> আসল script status।
BACKUP_STATUS_PATHS = (
    "/var/lib/adiba-monitoring/backup-status.txt",
    "/home/adiba/backups/postgres/basebackup-status.txt",
)
# "OK 2026-12-05T18:40:12+06:00 base-20261205-183953 bytes=6238977
#  keep=7 offvps=ok" অথবা "FAIL <iso> ..." (backup script format)।
# পুরনো script "FAILED" লিখত — সেটাও গ্রহণ (2026-12-05 fail-marker fix)।
_BACKUP_LINE_RE = re.compile(
    r"^(OK|FAIL(?:ED)?)\s+(\S+)(?:\s+(\S+))?(.*)$")
_BYTES_RE = re.compile(r"\bbytes=(\d+)")
_OFFVPS_RE = re.compile(r"\boffvps=(\w+)")


def _parse_iso_epoch(text):
    try:
        dt = datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))
    except (ValueError, AttributeError):
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=datetime.timezone.utc)
    return dt.timestamp()


def _unknown(detail):
    return {"status": "unknown", "age_seconds": None, "detail": detail[:160]}


def probe_backup(now=None, paths=None):
    """শেষ backup run-এর status file থেকে সৎ probe।

    OK line -> ok + line-এর timestamp-এর বয়স (না পেলে file mtime)।
    FAIL line -> down। File নেই/পড়া যায় না/format অচেনা -> unknown।
    """
    now = time.time() if now is None else now
    candidates = []
    env_path = os.environ.get("ADIBA_OPS_BACKUP_STATUS", "").strip()
    if env_path:
        candidates.append(env_path)
    candidates.extend(paths if paths is not None else BACKUP_STATUS_PATHS)
    saw_unreadable = False
    for path in candidates:
        try:
            with open(path, "r", encoding="utf-8", errors="replace") as fh:
                lines = [ln.strip() for ln in fh if ln.strip()]
            mtime = os.stat(path).st_mtime
        except PermissionError:
            saw_unreadable = True
            continue
        except OSError:
            continue
        if not lines:
            continue
        m = _BACKUP_LINE_RE.match(lines[-1])
        if not m:
            return _unknown("backup status format অচেনা")
        verdict, stamp, name, rest = m.groups()
        epoch = _parse_iso_epoch(stamp)
        age = max(0.0, now - (epoch if epoch is not None else mtime))
        bits = []
        if name and re.fullmatch(r"[\w.\-]{1,60}", name):
            bits.append(name)
        b = _BYTES_RE.search(rest or "")
        if b:
            bits.append(f"{int(b.group(1)) // 1024}KiB")
        o = _OFFVPS_RE.search(rest or "")
        if o:
            bits.append(f"offvps={o.group(1)}")
        detail = " ".join(bits) or "backup status"
        if verdict.startswith("FAIL"):
            return {"status": "down", "age_seconds": round(age, 1),
                    "detail": f"শেষ backup FAIL ({detail})"[:160]}
        return {"status": "ok", "age_seconds": round(age, 1),
                "detail": detail[:160]}
    if saw_unreadable:
        return _unknown("backup status আছে কিন্তু app user পড়তে পারে না "
                        "(marker/ACL দরকার)")
    return _unknown("backup status file পাওয়া যায়নি")


# --- cron / systemd timer ------------------------------------------------
# (timer unit, প্রত্যাশিত interval সেকেন্ড)। দৈনিক timer age-হিসাবে নয়,
# শুধু overdue/failed যাচাইয়ে আসে — নইলে cron pill সবসময় stale হতো।
DEFAULT_CRON_TIMERS = (
    ("brain-inbox-sync.timer", 60),
    ("adiba-device-self-report.timer", 120),
    ("adiba-stale-task-guard.timer", 300),
    ("adiba-site-monitor.timer", 300),
    ("adiba-automation-triggers.timer", 300),
    ("adiba-wal-cleanup.timer", 86400),
)
_FREQUENT_MAX_INTERVAL = 3600
_SYSTEMCTL_CACHE = {"at": 0.0, "value": None}
_SYSTEMCTL_LOCK = threading.Lock()
_SYSTEMCTL_TTL = 60.0


def _cron_timers():
    raw = os.environ.get("ADIBA_OPS_CRON_TIMERS", "").strip()
    if not raw:
        return list(DEFAULT_CRON_TIMERS)
    timers = []
    for part in raw.split(","):
        name, _, interval = part.strip().partition(":")
        if name.endswith(".timer") and re.fullmatch(r"[\w@.\-]+", name):
            try:
                timers.append((name, max(30, int(interval or 300))))
            except ValueError:
                timers.append((name, 300))
    return timers or list(DEFAULT_CRON_TIMERS)


def _systemctl_show(units, runner=None):
    """একটাই bounded `systemctl show` (সব unit), 60s cache।

    ফেরত: {unit: {property: value}} অথবা None (binary নেই/ব্যর্থ/timeout)।
    runner injectable (test-এর জন্য): runner(argv) -> stdout str|None।
    """
    if runner is None:
        now = time.monotonic()
        with _SYSTEMCTL_LOCK:
            if _SYSTEMCTL_CACHE["value"] is not None and \
                    now - _SYSTEMCTL_CACHE["at"] < _SYSTEMCTL_TTL:
                return _SYSTEMCTL_CACHE["value"]
    binary = os.environ.get("ADIBA_OPS_SYSTEMCTL", "systemctl").strip()
    if not binary and runner is None:
        return None
    argv = [binary or "systemctl", "show", "--no-pager",
            "-p", "Id,LastTriggerUSec,Result,ExecMainExitTimestamp",
            *units]
    try:
        if runner is not None:
            out = runner(argv)
        else:
            proc = subprocess.run(argv, capture_output=True, text=True,
                                  timeout=3)
            out = proc.stdout if proc.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        out = None
    if not out:
        return None
    parsed, current = {}, {}
    for line in out.splitlines():
        if not line.strip():
            if current.get("Id"):
                parsed[current["Id"]] = current
            current = {}
        elif "=" in line:
            key, _, value = line.partition("=")
            current[key.strip()] = value.strip()
    if current.get("Id"):
        parsed[current["Id"]] = current
    if runner is None:
        with _SYSTEMCTL_LOCK:
            _SYSTEMCTL_CACHE.update(at=time.monotonic(), value=parsed)
    return parsed or None


def _systemd_timestamp_epoch(text):
    """'Sat 2026-12-05 23:30:30 +06' -> epoch; খালি/অচেনা -> None।"""
    if not text:
        return None
    # systemd format: "Sat 2026-12-05 23:30:30 +06" (tz মিনিট ছাড়াও হয়)।
    m = re.search(r"(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})"
                  r"(?:\s*([+-]\d{2})(?::?(\d{2}))?)?", text)
    if not m:
        return None
    iso = f"{m.group(1)}T{m.group(2)}"
    if m.group(3):
        iso += f"{m.group(3)}:{m.group(4) or '00'}"
    return _parse_iso_epoch(iso)


def probe_cron(now=None, runner=None, stamp_dir=None):
    """Timer-গুলোর শেষ trigger + service Result থেকে roll-up।

    - কোনো তথ্যই না পেলে unknown।
    - Service Result != success (আগে চলেছে) -> degraded (সব fail -> down)।
    - Frequent timer interval-এর 2x+300s পেরোলে degraded, 6x+1800s
      পেরোলে down-যোগ্য; age_seconds = frequent timer-দের সবচেয়ে
      পুরনো বয়স (ops_health threshold-এর সঙ্গে মেলে)।
    - কখনো trigger হয়নি কিন্তু তথ্য আছে (নতুন timer, next run ভবিষ্যতে)
      -> fail ধরা হয় না, detail-এ নাম থাকে।
    """
    now = time.time() if now is None else now
    timers = _cron_timers()
    units = []
    for name, _ in timers:
        units += [name, name[:-len(".timer")] + ".service"]
    shown = _systemctl_show(units, runner=runner)
    stamp_dir = stamp_dir or os.environ.get(
        "ADIBA_OPS_STAMP_DIR", "/var/lib/systemd/timers")

    seen, failed, overdue, never, frequent_ages = 0, [], [], [], []
    for name, interval in timers:
        last = None
        if shown and name in shown:
            last = _systemd_timestamp_epoch(
                shown[name].get("LastTriggerUSec", ""))
            seen += 1
        if last is None:
            try:
                last = os.stat(os.path.join(
                    stamp_dir, f"stamp-{name}")).st_mtime
                seen += 1
            except OSError:
                pass
        service = (shown or {}).get(name[:-len(".timer")] + ".service", {})
        result = service.get("Result", "")
        exited = _systemd_timestamp_epoch(
            service.get("ExecMainExitTimestamp", ""))
        if result and result != "success" and exited is not None:
            failed.append(name)
        if last is None:
            if shown and name in shown:
                never.append(name)
            continue
        age = max(0.0, now - last)
        if interval <= _FREQUENT_MAX_INTERVAL:
            frequent_ages.append(age)
        if age > 2 * interval + 300:
            overdue.append((name, age, interval))

    if seen == 0:
        return _unknown("timer অবস্থা পড়া যায়নি (systemctl/stamp নেই)")
    age_seconds = round(max(frequent_ages), 1) if frequent_ages else None
    short = lambda n: n.replace("adiba-", "").replace(".timer", "")  # noqa: E731
    problems = []
    if failed:
        problems.append("fail: " + ",".join(short(n) for n in failed[:4]))
    if overdue:
        problems.append("overdue: " + ",".join(
            short(n) for n, _, _ in overdue[:4]))
    if never:
        problems.append("এখনো চলেনি: " + ",".join(
            short(n) for n in never[:3]))
    if failed and len(failed) == len(timers):
        status = "down"
    elif failed or overdue:
        status = "degraded"
    elif age_seconds is None:
        # শুধু দৈনিক timer-এর তথ্য — freshness দাবি করা যায় না।
        return _unknown("frequent timer-এর বয়স জানা নেই")
    else:
        status = "ok"
    detail = "; ".join(problems) if problems else \
        f"{len(timers)} timer ঠিকমতো চলছে"
    return {"status": status, "age_seconds": age_seconds,
            "detail": detail[:160]}


# --- SSE ------------------------------------------------------------------
_SSE_STATE = {"last_note": None, "clients": None, "events": 0}
_SSE_LOCK = threading.Lock()


def sse_note(clients=None, event=False, now=None):
    """app.py ডাকবে: listen loop সফল চক্রে / heartbeat পাঠালে।

    clients দিলে সংযুক্ত client সংখ্যা; event=True হলে broadcast ঘটেছে।
    """
    with _SSE_LOCK:
        _SSE_STATE["last_note"] = time.time() if now is None else now
        if clients is not None:
            _SSE_STATE["clients"] = max(0, int(clients))
        if event:
            _SSE_STATE["events"] += 1


def probe_sse(now=None, last_heartbeat_epoch=None, clients=None):
    """শেষ SSE heartbeat/listen note-এর বয়স। Note না থাকলে unknown।"""
    now = time.time() if now is None else now
    with _SSE_LOCK:
        last = last_heartbeat_epoch if last_heartbeat_epoch is not None \
            else _SSE_STATE["last_note"]
        count = clients if clients is not None else _SSE_STATE["clients"]
    if last is None:
        return _unknown("SSE heartbeat note আসেনি (integration বাকি?)")
    age = max(0.0, now - float(last))
    detail = "listen loop জীবিত"
    if count is not None:
        detail += f", client {int(count)}"
    # বয়স বেশি হলে ops_health নিজেই degraded/down করবে; এখানে শুধু
    # প্রমাণের বয়স সৎভাবে দেওয়া হয়, status আগ বাড়িয়ে ok নয় —
    # 180s (stale threshold) পেরোলেই degraded বলে দেওয়া হয়।
    status = "ok" if age <= 180 else "degraded"
    return {"status": status, "age_seconds": round(age, 1),
            "detail": detail[:160]}


# --- deploy ---------------------------------------------------------------
DEPLOY_FILES = ("app.py", "dashboard.html", "dashboard.js",
                "dashboard.css", "ops_health.py", "ops_probes.py")
_DEPLOY_CACHE = {"key": None, "value": None}


def probe_deploy(now=None, directory=None, files=DEPLOY_FILES):
    """চলমান deploy ফাইল আছে/পড়া যায়/hash মেলে কিনা (mtime cache)।

    Directory-ই না থাকলে unknown; প্রত্যাশিত ফাইল missing/খালি হলে
    down (ভাঙা deploy); সব ঠিক থাকলে ok, age 0 (probe-এর বয়স)।
    Detail-এ app.py hash-এর প্রথম 12 অক্ষর — কোন version live বোঝা যায়।
    """
    directory = directory or os.environ.get("ADIBA_OPS_DEPLOY_DIR") \
        or os.path.dirname(os.path.abspath(__file__))
    if not os.path.isdir(directory):
        return _unknown("deploy directory পাওয়া যায়নি")
    try:
        key = tuple((n, os.stat(os.path.join(directory, n)).st_mtime_ns,
                     os.stat(os.path.join(directory, n)).st_size)
                    for n in files)
    except OSError:
        missing = [n for n in files
                   if not os.path.isfile(os.path.join(directory, n))]
        return {"status": "down", "age_seconds": 0,
                "detail": ("deploy ফাইল missing: "
                           + ",".join(missing[:4]))[:160]}
    if _DEPLOY_CACHE["key"] == key:
        return dict(_DEPLOY_CACHE["value"])
    empty, hashes = [], {}
    for name in files:
        try:
            with open(os.path.join(directory, name), "rb") as fh:
                data = fh.read()
        except OSError:
            return _unknown(f"deploy ফাইল পড়া যায়নি: {name}")
        if not data:
            empty.append(name)
        hashes[name] = hashlib.sha256(data).hexdigest()[:12]
    if empty:
        result = {"status": "down", "age_seconds": 0,
                  "detail": ("deploy ফাইল খালি: "
                             + ",".join(empty[:4]))[:160]}
    else:
        result = {"status": "ok", "age_seconds": 0,
                  "detail": f"app.py sha256:{hashes.get('app.py', '?')}"
                            f" · {len(files)} ফাইল"[:160]}
    _DEPLOY_CACHE.update(key=key, value=result)
    return dict(result)


def collect_probes(now=None):
    """backup+cron+sse+deploy একসঙ্গে; একটা ভাঙলেও বাকিগুলো আসবে।"""
    probes = {}
    for key, fn in (("backup", probe_backup), ("cron", probe_cron),
                    ("sse", probe_sse), ("deploy", probe_deploy)):
        try:
            probes[key] = fn(now=now)
        except Exception:  # probe ব্যর্থ = সৎ unknown, dashboard অক্ষত
            probes[key] = _unknown("probe চালাতে ব্যর্থ")
    return probes
