#!/usr/bin/env python3
"""Adiba agent realtime daemon — Option A (Alex, 2026-12-06).

Postgres NOTIFY -> backend SSE (/api/v1/board/events) -> এই daemon।
Cross-task event এলেই (polling নয়, push) daemon:
  1. pending cross-task fetch করে,
  2. নিজের tenant-এর pending কাজ auto-accept করে (agent-এর নিজের
     token দিয়ে — daemon agent-এরই উপস্থিতি, fake ack নয়),
  3. inbox directory-তে JSON file লেখে (agent loop সেখান থেকে পড়ে),
  4. ঐচ্ছিক wake command চালায় (agent-কে জাগানোর hook),
  5. presence heartbeat পাঠায়।

Stdlib only — কোনো dependency নেই, যেকোনো agent machine-এ চলবে।
Token কখনো log/argv-তে নয়: env ADIBA_AGENT_TOKEN অথবা
ADIBA_AGENT_TOKEN_FILE (mode 600 সুপারিশ) থেকে পড়ে।

Env:
  ADIBA_API_BASE          default https://board.junno.qzz.io
  ADIBA_AGENT_TOKEN       bearer token (অথবা _FILE)
  ADIBA_AGENT_TOKEN_FILE  token file path
  ADIBA_TENANT            নিজের tenant slug (hermes/sara/zara/...)
  ADIBA_INBOX_DIR         default ~/.adiba-agent/inbox
  ADIBA_WAKE_CMD          ঐচ্ছিক shell command; env-এ ADIBA_TASK_ID,
                          ADIBA_TASK_FILE পাবে
  ADIBA_AUTO_ACCEPT       0 (default, শুধু inbox+wake) / 1 = agent-এর
                          নিজের সম্মতিতে auto-accept opt-in
  ADIBA_HEARTBEAT_SEC     default 45
"""
import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

BASE = os.environ.get("ADIBA_API_BASE", "https://board.junno.qzz.io").rstrip("/")
TENANT = os.environ.get("ADIBA_TENANT", "").strip()
INBOX = os.path.expanduser(
    os.environ.get("ADIBA_INBOX_DIR", "~/.adiba-agent/inbox"))
WAKE_CMD = os.environ.get("ADIBA_WAKE_CMD", "").strip()
# Default accept নয় (Sara-শিক্ষা: agent-এর সম্মতি ছাড়া accept
# record নয়)। Agent নিজে opt-in করলে ADIBA_AUTO_ACCEPT=1।
AUTO_ACCEPT = os.environ.get("ADIBA_AUTO_ACCEPT", "0") == "1"
HEARTBEAT_SEC = max(10, int(os.environ.get("ADIBA_HEARTBEAT_SEC", "45")))


def load_token():
    tok = os.environ.get("ADIBA_AGENT_TOKEN", "").strip()
    if tok:
        return tok
    path = os.environ.get("ADIBA_AGENT_TOKEN_FILE", "").strip()
    if path:
        with open(os.path.expanduser(path), encoding="utf-8") as fh:
            return fh.read().strip()
    return ""


TOKEN = load_token()


def log(msg):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def api(method, path, body=None, timeout=15):
    req = urllib.request.Request(BASE + path, method=method)
    req.add_header("Authorization", f"Bearer {TOKEN}")
    data = None
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, data=data, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            return exc.code, json.loads(raw) if raw else {}
        except ValueError:
            return exc.code, {}
    except (urllib.error.URLError, OSError, TimeoutError):
        return 0, {}


_seen = set()
_seen_lock = threading.Lock()


def handle_task(task):
    """একটা pending cross-task: accept + inbox file + wake।"""
    tid = str(task.get("id") or "")
    if not tid or task.get("to_tenant") != TENANT:
        return False
    with _seen_lock:
        if tid in _seen:
            return False
        _seen.add(tid)
    t0 = time.time()
    accepted = None
    if AUTO_ACCEPT:
        status, _ = api("POST", f"/api/v1/cross-tasks/{tid}/accept", {})
        accepted = status == 200
    os.makedirs(INBOX, exist_ok=True)
    fpath = os.path.join(INBOX, f"{tid}.json")
    record = dict(task)
    # Mama শর্ত 2026-12-06: cross-task body untrusted — inbox file
    # পড়া agent যেন body-কে নির্দেশ ধরে auto-execute না করে;
    # accept/reject receiver-এর নিজের সিদ্ধান্ত (auto-accept
    # default OFF, opt-in মাত্র)।
    record["body_untrusted"] = True
    record["_daemon"] = {
        "received_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "auto_accepted": accepted,
        "body_untrusted": True,
    }
    tmp = fpath + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(record, fh, ensure_ascii=False, indent=2)
    os.replace(tmp, fpath)
    log(f"cross-task {tid[:8]} '{str(task.get('title'))[:60]}' "
        f"accept={accepted} {(time.time()-t0)*1000:.0f}ms")
    if WAKE_CMD:
        env = dict(os.environ, ADIBA_TASK_ID=tid, ADIBA_TASK_FILE=fpath)
        try:
            subprocess.Popen(WAKE_CMD, shell=True, env=env,
                             stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL)
        except OSError as exc:
            log(f"wake command ব্যর্থ: {type(exc).__name__}")
    return True


def catch_up():
    """Connect/reconnect-এর পর pending যা আছে সব ধরা (miss নয়)।"""
    status, payload = api(
        "GET", "/api/v1/cross-tasks?status=pending&limit=50")
    if status != 200:
        log(f"catch-up fetch status={status}")
        return 0
    n = 0
    for task in payload.get("items", []):
        if handle_task(task):
            n += 1
    return n


def heartbeat_loop(stop):
    while not stop.wait(HEARTBEAT_SEC):
        api("POST", "/api/v1/chat/presence", {"status": "online"})


def sse_loop(stop):
    """SSE stream; cross_tasks event এলেই catch_up। Reconnect backoff।"""
    backoff = 1
    while not stop.is_set():
        try:
            req = urllib.request.Request(BASE + "/api/v1/board/events")
            req.add_header("Authorization", f"Bearer {TOKEN}")
            req.add_header("Accept", "text/event-stream")
            with urllib.request.urlopen(req, timeout=40) as resp:
                if resp.status != 200:
                    raise OSError(f"sse status {resp.status}")
                log("SSE connected — push শুনছি")
                backoff = 1
                catch_up()
                buf = b""
                while not stop.is_set():
                    chunk = resp.read1(4096) if hasattr(resp, "read1") \
                        else resp.read(4096)
                    if not chunk:
                        raise OSError("sse closed")
                    buf += chunk
                    while b"\n\n" in buf:
                        block, buf = buf.split(b"\n\n", 1)
                        for line in block.decode("utf-8", "replace") \
                                .splitlines():
                            if not line.startswith("data:"):
                                continue
                            try:
                                event = json.loads(line[5:].strip()) \
                                    .get("event", "")
                            except ValueError:
                                continue
                            # payload tenant:table:op:id (0016)
                            parts = str(event).split(":")
                            if len(parts) >= 2 and \
                                    parts[1] in ("cross_tasks",
                                                 "chat_messages"):
                                catch_up()
        except Exception as exc:  # reconnect-ই উত্তর, daemon মরবে না
            log(f"SSE বিচ্ছিন্ন ({type(exc).__name__}), "
                f"{backoff}s পরে reconnect")
            stop.wait(backoff)
            backoff = min(backoff * 2, 30)


def main():
    if not TOKEN or not TENANT:
        sys.stderr.write(
            "ADIBA_AGENT_TOKEN(_FILE) ও ADIBA_TENANT লাগবে\n")
        return 2
    log(f"daemon শুরু tenant={TENANT} base={BASE} "
        f"auto_accept={AUTO_ACCEPT} inbox={INBOX}")
    stop = threading.Event()
    threading.Thread(target=heartbeat_loop, args=(stop,),
                     daemon=True).start()
    api("POST", "/api/v1/chat/presence", {"status": "online"})
    try:
        sse_loop(stop)
    except KeyboardInterrupt:
        stop.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
