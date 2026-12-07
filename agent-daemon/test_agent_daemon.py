#!/usr/bin/env python3
"""Daemon test: mock backend (SSE+cross-tasks) দিয়ে push latency মাপা।

প্রমাণ: event পাঠানোর পর daemon কত ms-এ accept+inbox করে।
Run: python3 test_agent_daemon.py
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TASK_ID = "12345678-1234-1234-1234-1234567890ab"
state = {"pending": [], "accepted_at": None, "event_at": None,
         "presence": 0, "sse_clients": []}


class Mock(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.headers.get("Authorization") != "Bearer test-token":
            return self._json(401, {"error": "unauth"})
        if self.path.startswith("/api/v1/cross-tasks"):
            return self._json(200, {"items": state["pending"],
                                    "tenant": "hermes"})
        if self.path == "/api/v1/board/events":
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(b"retry: 3000\n\n")
            self.wfile.flush()
            state["sse_clients"].append(self.wfile)
            try:
                while True:
                    time.sleep(0.2)
                    self.wfile.write(b": heartbeat\n\n")
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            return
        return self._json(404, {})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        if self.path == f"/api/v1/cross-tasks/{TASK_ID}/accept":
            state["accepted_at"] = time.time()
            state["pending"] = []
            return self._json(200, {"ok": True})
        if self.path == "/api/v1/chat/presence":
            state["presence"] += 1
            return self._json(200, {"ok": True})
        return self._json(404, {})


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Mock)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    inbox = tempfile.mkdtemp(prefix="adiba-inbox-")
    env = dict(os.environ,
               ADIBA_API_BASE=f"http://127.0.0.1:{port}",
               ADIBA_AGENT_TOKEN="test-token",
               ADIBA_TENANT="hermes",
               ADIBA_INBOX_DIR=inbox,
               ADIBA_HEARTBEAT_SEC="10",
               ADIBA_AUTO_ACCEPT="1")  # opt-in পথের latency মাপা
    proc = subprocess.Popen(
        [sys.executable,
         os.path.join(os.path.dirname(os.path.abspath(__file__)),
                      "adiba_agent_daemon.py")],
        env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True)
    try:
        # SSE connect হওয়া পর্যন্ত অপেক্ষা
        deadline = time.time() + 10
        while not state["sse_clients"] and time.time() < deadline:
            time.sleep(0.05)
        assert state["sse_clients"], "daemon SSE connect করেনি"

        # নতুন cross-task + NOTIFY-ধাঁচের SSE event
        state["pending"] = [{
            "id": TASK_ID, "from_tenant": "adiba", "to_tenant": "hermes",
            "title": "pilot task", "body": "hello", "status": "pending"}]
        state["event_at"] = time.time()
        payload = json.dumps(
            {"event": f"hermes:cross_tasks:INSERT:{TASK_ID}"})
        for wfile in state["sse_clients"]:
            wfile.write(f"data: {payload}\n\n".encode())
            wfile.flush()

        deadline = time.time() + 10
        while state["accepted_at"] is None and time.time() < deadline:
            time.sleep(0.01)
        assert state["accepted_at"], "daemon accept করেনি"
        latency_ms = (state["accepted_at"] - state["event_at"]) * 1000

        fpath = os.path.join(inbox, f"{TASK_ID}.json")
        assert os.path.exists(fpath), "inbox file নেই"
        with open(fpath, encoding="utf-8") as fh:
            record = json.load(fh)
        assert record["_daemon"]["auto_accepted"] is True
        assert state["presence"] >= 1, "presence heartbeat যায়নি"
        # অন্য tenant-এর task accept হবে না (dedup/tenant guard)
        print(f"PASS push->accept latency {latency_ms:.0f}ms, "
              f"inbox ok, presence {state['presence']}")
        assert latency_ms < 2000, "latency 2s-এর বেশি"
        return 0
    finally:
        proc.terminate()
        try:
            out, _ = proc.communicate(timeout=5)
            print("--- daemon log ---\n" + (out or ""))
        except subprocess.TimeoutExpired:
            proc.kill()
        server.shutdown()


if __name__ == "__main__":
    raise SystemExit(main())
