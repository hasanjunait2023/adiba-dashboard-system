#!/usr/bin/env python3
"""PostgreSQL background job worker (0017, 2026-12-05)।

শুধু allowlist handler চলে; payload থেকে shell/SQL/trade কখনো নয়।
Claim/complete/fail সব SECURITY DEFINER দরজা দিয়ে, lease token বাঁধা।
প্রতি ৩০ সেকেন্ডে overview.refresh dedupe job enqueue করে, যাতে
tenant_overview_summary materialized summary fresh থাকে।
"""

import json
import os
import signal
import socket
import sys
import time

try:
    import psycopg2 as pg
except ImportError:  # pragma: no cover - VPS-এ psycopg2 আছে
    import psycopg as pg

DB_HOST = "/var/run/postgresql"
DB_NAME = "adiba_system"
DB_USER = "adiba_worker"
WORKER_ID = os.environ.get(
    "ADIBA_WORKER_ID", f"worker-{socket.gethostname()}")[:80]
POLL_SECONDS = 2
OVERVIEW_INTERVAL_SECONDS = 30
_stop = False


def _handle_signal(signum, frame):  # noqa: ARG001
    global _stop
    _stop = True


def connect():
    return pg.connect(host=DB_HOST, dbname=DB_NAME, user=DB_USER,
                      connect_timeout=3,
                      application_name="adiba-job-worker")


def _json_value(value):
    if isinstance(value, str):
        return json.loads(value)
    return value


def enqueue_overview(conn):
    cur = conn.cursor()
    cur.execute("SET LOCAL statement_timeout = '5s'")
    cur.execute(
        "SELECT set_config('app.tenant_id', 'adiba', true), "
        "set_config('app.owner_view', 'off', true), "
        "set_config('app.actor', 'adiba-worker', true)")
    cur.execute(
        "SELECT enqueue_background_job(%s, %s::jsonb, %s, %s, %s, %s, %s)",
        ("overview.refresh", "{}", "overview-refresh", 80, 0, 3,
         "adiba-worker"))
    cur.fetchone()
    conn.commit()
    cur.close()


def claim(conn):
    cur = conn.cursor()
    cur.execute("SET LOCAL statement_timeout = '5s'")
    cur.execute("SELECT claim_background_job(%s, %s)", (WORKER_ID, 120))
    row = cur.fetchone()
    conn.commit()
    cur.close()
    return _json_value(row[0]) if row else None


def complete(conn, job, result):
    cur = conn.cursor()
    cur.execute("SET LOCAL statement_timeout = '5s'")
    cur.execute(
        "SELECT complete_background_job(%s, %s, %s, %s::jsonb)",
        (job["id"], WORKER_ID, job["lease_token"],
         json.dumps(result, ensure_ascii=False)))
    cur.fetchone()
    conn.commit()
    cur.close()


def fail(conn, job, error):
    cur = conn.cursor()
    cur.execute("SET LOCAL statement_timeout = '5s'")
    cur.execute(
        "SELECT fail_background_job(%s, %s, %s, %s)",
        (job["id"], WORKER_ID, job["lease_token"], str(error)[:1000]))
    row = cur.fetchone()
    conn.commit()
    cur.close()
    return _json_value(row[0]) if row else None


def run_handler(conn, job):
    job_type = job["job_type"]
    cur = conn.cursor()
    cur.execute("SET LOCAL statement_timeout = '30s'")
    if job_type == "overview.refresh":
        cur.execute("SELECT refresh_tenant_overview_summary()")
        refreshed_at = cur.fetchone()[0]
        result = {"refreshed_at": str(refreshed_at)}
    elif job_type == "evidence.maintain":
        cur.execute("SELECT maintain_evidence_indexes()")
        result = _json_value(cur.fetchone()[0])
    elif job_type == "diagnostic.noop":
        payload = job.get("payload") or {}
        result = {"ok": True,
                  "message": str(payload.get("message", ""))[:200]}
    else:  # DB allowlist পেরিয়ে এলেও worker refuse করে
        raise ValueError(f"unknown job_type: {job_type}")
    conn.commit()
    cur.close()
    return result


def main():
    signal.signal(signal.SIGTERM, _handle_signal)
    signal.signal(signal.SIGINT, _handle_signal)
    print(f"adiba job worker started id={WORKER_ID}", flush=True)
    next_overview = 0.0
    while not _stop:
        conn = None
        try:
            conn = connect()
            now = time.monotonic()
            if now >= next_overview:
                enqueue_overview(conn)
                next_overview = now + OVERVIEW_INTERVAL_SECONDS
            job = claim(conn)
            if not job:
                conn.close()
                conn = None
                time.sleep(POLL_SECONDS)
                continue
            try:
                result = run_handler(conn, job)
            except Exception as exc:  # handler ব্যর্থ: retry/dead DB ঠিক করে
                try:
                    conn.rollback()
                except Exception:
                    pass
                outcome = fail(conn, job, f"{type(exc).__name__}: {exc}")
                print(
                    f"job failed id={job['id']} type={job['job_type']} "
                    f"outcome={outcome}", flush=True)
            else:
                complete(conn, job, result)
                print(
                    f"job succeeded id={job['id']} type={job['job_type']} "
                    f"attempt={job['attempts']}", flush=True)
        except Exception as exc:
            sys.stderr.write(
                f"worker loop error: {type(exc).__name__}: {exc}\n")
            time.sleep(5)
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
    print("adiba job worker stopped", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
