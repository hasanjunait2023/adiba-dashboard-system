#!/usr/bin/env python3
"""0017 advanced backend static/unit test। DB ছাড়া চলে।"""

import importlib.util
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
API = ROOT / "backend" / "api" / "app.py"
MIG = ROOT / "backend" / "migrations" / "0017_advanced_backend.sql"
DOWN = ROOT / "backend" / "migrations" / "0017_advanced_backend_down.sql"
RUNNER = ROOT / "backend" / "migrations" / "apply_migrations.py"
WORKER = ROOT / "backend" / "worker" / "job_worker.py"
DEPLOY = ROOT / "backend" / "deploy"

passed = failed = 0


def check(name, condition):
    global passed, failed
    if condition:
        passed += 1
        print(f"PASS {name}")
    else:
        failed += 1
        print(f"FAIL {name}")


api = API.read_text(encoding="utf-8")
mig = MIG.read_text(encoding="utf-8")
down = DOWN.read_text(encoding="utf-8")
runner = RUNNER.read_text(encoding="utf-8")
worker = WORKER.read_text(encoding="utf-8")
pool_ini = (DEPLOY / "pgbouncer.ini").read_text(encoding="utf-8")
setup = (DEPLOY / "setup_advanced_backend.sh").read_text(encoding="utf-8")

check("migration runner-এ 0017", '"0017"' in runner)
check("pg_stat_statements extension",
      "CREATE EXTENSION IF NOT EXISTS pg_stat_statements" in mig)
check("summary FORCE RLS",
      "ALTER TABLE tenant_overview_summary FORCE ROW LEVEL SECURITY" in mig)
check("jobs FORCE RLS",
      "ALTER TABLE background_jobs FORCE ROW LEVEL SECURITY" in mig)
check("job allowlist তিনটি মাত্র",
      all(x in mig for x in ("overview.refresh", "evidence.maintain",
                             "diagnostic.noop"))
      and "trade.execute" not in mig)
check("claim SKIP LOCKED", "FOR UPDATE SKIP LOCKED" in mig)
check("lease token complete/fail",
      mig.count("lease_token = p_lease_token") >= 2)
check("FTS GIN index", mig.count("USING GIN (search_vector)") == 8)
check("FTS security invoker view", "security_invoker = true" in mig)
check("search SECURITY INVOKER",
      "CREATE OR REPLACE FUNCTION search_evidence" in mig
      and "SECURITY INVOKER" in mig)
check("owner pg-stat gate",
      "owner_pg_stat_snapshot" in mig
      and "current_setting('app.actor', true) IS DISTINCT FROM 'Alex'" in mig
      and "session_user NOT IN ('adiba', 'adiba_api')" in mig)
check("down migration", "DROP TABLE IF EXISTS background_jobs" in down
      and "DROP EXTENSION IF EXISTS pg_stat_statements" in down)

check("PgBouncer transaction pool", "pool_mode = transaction" in pool_ini)
check("PgBouncer TCP listener নেই", "\nlisten_addr" not in pool_ini)
check("PgBouncer peer HBA", "auth_type = hba" in pool_ini)
check("setup preload", "shared_preload_libraries = 'pg_stat_statements'"
      in setup)
check("setup slow query log", "log_min_duration_statement = '500ms'"
      in setup)
check("setup worker role", "CREATE ROLE adiba_worker" in setup)

check("API pool socket", 'DB_POOL_HOST = "/run/adiba-pgbouncer"' in api)
check("LISTEN direct", "db_connect(direct=True)" in api)
check("session SET timeout নেই", "SET statement_timeout" not in api)
check("SET LOCAL timeout", "SET LOCAL statement_timeout" in api)
check("evidence endpoint", '"/api/v1/evidence/search"' in api)
check("jobs endpoint", api.count('"/api/v1/background-jobs"') >= 2)
check("metrics endpoint owner",
      '"/api/v1/metrics/performance"' in api
      and "_require_owner()" in api)
check("summary freshness fallback",
      "materialized_summary" in api and "live_fallback" in api)
check("worker fixed handlers",
      all(x in worker for x in ("overview.refresh", "evidence.maintain",
                                "diagnostic.noop"))
      and "subprocess" not in worker and "os.system" not in worker)
check("worker overview dedupe", '"overview-refresh"' in worker)

sys.path.insert(0, str(API.parent))
spec = importlib.util.spec_from_file_location("adiba_api_advanced", API)
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)
for value in range(1, 101):
    module.record_request_metric("GET", "/api/v1/board", 200, value)
module.record_request_metric("GET", "/api/v1/board/events", 200, 99999)
snapshot = module.request_metrics_snapshot()
route = snapshot["routes"][0]
check("p50 metric", route["p50_ms"] == 50.0)
check("p95 metric", route["p95_ms"] == 95.0)
check("p99 metric", route["p99_ms"] == 99.0)
check("SSE metric বাদ", len(snapshot["routes"]) == 1)
check("pool counter আছে", "pool_connects" in snapshot["pool"])

print(f"\n{passed} passed, {failed} failed")
if __name__ == "__main__":
    raise SystemExit(1 if failed else 0)
elif failed:
    # unittest discover import-এ SystemExit দিলে পুরো suite ERROR
    # হতো (audit 2026-12-05) — import-এ ব্যর্থতা AssertionError।
    raise AssertionError(f"advanced backend: {failed} failed")
