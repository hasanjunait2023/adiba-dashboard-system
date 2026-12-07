#!/usr/bin/env python3
"""Alertmanager webhook receiver — dashboard Needs Action route.

Alex approval 2026-12-05 18:34 +06 (task 2/3). Runs on new VPS as
`adiba` (systemd adiba-alert-receiver.service), binds 127.0.0.1:9095.
Code of conduct: We never give up — failure এখানে log + HTTP 500,
Alertmanager retry করবে; নীরব drop নয়।

Route:
  firing   -> JSONL log + board task (status blocked, তাই dashboard
              Needs Action-এ high item; deterministic key, duplicate নয়)
              critical হলে dashboard Alerts thread-এ to_alex message।
  resolved -> JSONL log + task chain event; critical হলে Alerts
              thread-এ resolved note। Task auto-close নয় — মানুষ
              evidenceসহ বন্ধ করবে (incident review হারানো যাবে না)।
  severity=test -> task + log শুধু, chat নয় (test spam রোধ)।

সৎ সীমা: Muse 'অ্যালার্ট' side chat-এ VPS থেকে সরাসরি API নেই;
critical relay Adiba/heartbeat করবে (main chat-এ নয় — standing
decision)। Push (VAPID key root:adiba_api) এই adiba-user service
থেকে পাঠানো যায় না — আলাদা narrow bridge লাগবে।
Secret: payload-এর secret-ধাঁচের লেখা scrub করে log/task-এ যায়।
DB: psql peer auth (adiba), credential নেই — site_monitor.py-র পথ।
"""
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DHAKA = timezone(timedelta(hours=6))
LOG_PATH = os.environ.get(
    "ALERT_LOG", "/var/lib/adiba-monitoring/alertmanager-log.jsonl")
SECRET_RE = re.compile(
    r"(password|passwd|api[_-]?key|secret|private[_-]?key|"
    r"BEGIN [A-Z ]*PRIVATE|sk-[A-Za-z0-9]{16,})", re.IGNORECASE)
TEAM_KEY = "devops-infrastructure"
SOURCE = "backend/deploy/docker/alertmanager.yml (Alex 2026-12-05 18:34)"


def scrub(text, limit=300):
    text = str(text or "")[:limit]
    return SECRET_RE.sub("[scrubbed]", text)


def psql(sql):
    r = subprocess.run(
        ["psql", "-h", "/var/run/postgresql", "-U", "adiba", "-d",
         "adiba_system", "-v", "ON_ERROR_STOP=1", "-qAt", "-F", "|"],
        input=sql, capture_output=True, text=True, timeout=30)
    if r.returncode != 0:
        raise RuntimeError((r.stdout + r.stderr).strip()[:400])
    return [ln for ln in r.stdout.splitlines() if ln.strip()]


def q(v):
    return "NULL" if v is None else "'" + str(v).replace("'", "''") + "'"


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60]


def task_key(alertname):
    day = datetime.now(DHAKA).strftime("%Y%m%d")
    return f"alertmanager-{slug(alertname)}-{day}"


def handle_alert(alert):
    labels = alert.get("labels") or {}
    ann = alert.get("annotations") or {}
    name = scrub(labels.get("alertname", "unknown"), 80)
    severity = scrub(labels.get("severity", "warning"), 20)
    status = alert.get("status", "firing")
    summary = scrub(ann.get("summary", ""), 300)
    detail = scrub(
        f"job={labels.get('job', '-')} "
        f"instance={labels.get('instance', '-')} "
        f"startsAt={alert.get('startsAt', '-')} "
        f"endsAt={alert.get('endsAt', '-')}", 300)
    key = task_key(name)
    now = datetime.now(DHAKA).isoformat()
    result = {"alertname": name, "severity": severity, "status": status,
              "task_key": key, "action": None}

    if status == "firing":
        priority = "urgent" if severity == "critical" else "high"
        title = scrub(f"[Alertmanager] {name} ({severity}) — {summary}",
                      200)
        note = (f"Alertmanager firing {now}: {summary}. {detail}. "
                f"Dashboard Needs Action item (blocked task)। Fix করে "
                f"evidenceসহ সম্পন্ন করুন; resolved হলেও task নিজে "
                f"বন্ধ হয় না। Critical হলে Adiba 'অ্যালার্ট' chat-এ "
                f"relay করবেন, main chat-এ নয়।")
        rows = psql(f"""
BEGIN;
INSERT INTO tasks(tenant_id,task_key,list_id,title,description,status,assignee_team,
  device,gate,priority,progress_pct,source_ref,created_by,team_id)
SELECT 'adiba', {q(key)}, l.id, {q(title)}, {q(note)}, 'blocked',
  (SELECT name FROM teams WHERE team_key={q(TEAM_KEY)}),
  'new_vps','none',{q(priority)},0,{q(SOURCE)},'Alertmanager',
  {q(TEAM_KEY)}
FROM lists l WHERE l.list_key='operations-main'
ON CONFLICT (tenant_id, task_key) DO NOTHING
RETURNING task_key;
INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,to_actor,event_type,
  note,created_by)
SELECT 'adiba', {q(key + ':dispatch:alertmanager')}, t.id, 'Alertmanager',
  {q(TEAM_KEY)}, 'dispatch', {q(note)}, 'Alertmanager'
FROM tasks t WHERE t.tenant_id='adiba' AND t.task_key={q(key)}
ON CONFLICT (tenant_id, event_key) DO NOTHING
RETURNING event_key;
COMMIT;
""")
        created = any(r == key for r in rows)
        result["action"] = "task-created" if created else "task-exists"
        if created and severity == "critical":
            body = scrub(
                f"🔴 Critical alert: {name} — {summary} ({detail}). "
                f"Needs Action task: {key}। Adiba relay: 'অ্যালার্ট' "
                f"chat (main নয়)।", 1000)
            psql(f"""
INSERT INTO chat_messages(tenant_id,thread_id,direction,body,status)
SELECT 'adiba', id, 'to_alex', {q(body)}, 'sent'
FROM chat_threads WHERE tenant_id='adiba' AND thread_key='alerts';
""")
            result["action"] += "+alerts-thread"
    else:  # resolved
        fp = hashlib.sha256(
            f"{key}|{alert.get('endsAt', now)}".encode()).hexdigest()[:12]
        note = (f"Alertmanager resolved {now}: {summary}. {detail}. "
                f"Task review করে evidenceসহ বন্ধ করুন।")
        rows = psql(f"""
INSERT INTO chain_events(tenant_id,event_key,task_id,from_actor,to_actor,event_type,
  note,created_by)
SELECT 'adiba', {q(key + ':resolved:' + fp)}, t.id, 'Alertmanager',
  {q(TEAM_KEY)}, 'report', {q(note)}, 'Alertmanager'
FROM tasks t WHERE t.tenant_id='adiba' AND t.task_key={q(key)}
ON CONFLICT (tenant_id, event_key) DO NOTHING
RETURNING event_key;
""")
        result["action"] = "resolved-event" if rows else "resolved-no-task"
        if severity == "critical":
            body = scrub(
                f"🟢 Resolved: {name} — {summary}. Task {key} review "
                f"বাকি (auto-close নয়)।", 1000)
            psql(f"""
INSERT INTO chat_messages(tenant_id,thread_id,direction,body,status)
SELECT 'adiba', id, 'to_alex', {q(body)}, 'sent'
FROM chat_threads WHERE tenant_id='adiba' AND thread_key='alerts';
""")
            result["action"] += "+alerts-thread"
    return result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # journal-এ শুধু সংক্ষেপ
        sys.stderr.write("alert-receiver %s\n" % (fmt % args))

    def _send(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/healthz":
            self._send(200, {"ok": True})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path != "/alert":
            self._send(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 262144:
                self._send(413, {"error": "bad length"})
                return
            payload = json.loads(self.rfile.read(length))
            alerts = payload.get("alerts") or []
            results = [handle_alert(a) for a in alerts]
            record = {"ts": datetime.now(DHAKA).isoformat(),
                      "receiver": payload.get("receiver"),
                      "group_status": payload.get("status"),
                      "results": results}
            os.makedirs(os.path.dirname(LOG_PATH), exist_ok=True)
            with open(LOG_PATH, "a") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
            self._send(200, {"ok": True, "results": results})
        except Exception as exc:  # Alertmanager retry করবে, drop নয়
            sys.stderr.write(
                f"alert-receiver FAILED {type(exc).__name__}: {exc}\n")
            self._send(500, {"error": type(exc).__name__})


if __name__ == "__main__":
    port = int(os.environ.get("ALERT_RECEIVER_PORT", "9095"))
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
