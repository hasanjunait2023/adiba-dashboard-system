# Gateway (Phase 3)

Go gateway in front of the Python dashboard backend. First slice is
stdlib-only (no module downloads): reverse proxy with immediate flush,
pre-compressed static serve (`.br`/`.gz` siblings, immutable cache),
SSE hub at `/api/v2/events` with Last-Event-ID replay ring (1024),
slow-client drop + resync, heartbeat, per-IP rate limit, security
headers, bind `127.0.0.1` only.

Auth parity: SSE checks the backend session (`/api/v1/session`
with the caller's Cookie/Authorization) before streaming; everything
else proxies unchanged, so cookie/bearer/tenant semantics stay the
backend's. Publish is internal only: `POST /internal/publish` needs
`X-Publish-Key` matching `GATEWAY_PUBLISH_KEY` (env, never committed).

Env: `GATEWAY_ADDR` (default 127.0.0.1:8105), `GATEWAY_BACKEND`
(default http://127.0.0.1:8094), `GATEWAY_STATIC_DIR`,
`GATEWAY_MAX_SSE` (5000), `GATEWAY_RATE_PER_MIN` (600).

Next slices: chi router + pgx/sqlc `/api/v2/*` read slices (Phase 2
contract), change_log LISTEN fan-out replacing internal publish,
blue-green switch only after checker + health proof. Rollback is a
proxy switch back to the Python port; prod traffic is untouched by
staging on 8105.


## /api/v2 read slice (chi + pgx + sqlc)

- `GET /api/v2/tasks` — Python `fetch_tasks_v2` contract হুবহু
  (keyset cursor, ETag/X-Snapshot-Seq, tenant view owner-kind gate,
  owner= guard)। Auth backend `/api/v1/session` principal দিয়ে —
  gateway নিজে auth বানায় না।
- চালু হয় শুধু `GATEWAY_DATABASE_URL` set থাকলে; না থাকলে আগের
  মতো Python-এ proxy fallback। Staging DSN (secret নয়, peer-auth):
  `postgres://adiba_api@/adiba_system?host=/run/adiba-pgbouncer&port=6432`
  — service user `adiba_api` লাগবে (unit-এ বসানো)।
- Query source `db/queries.sql`, schema snapshot `db/schema.sql`,
  generated আকার `internal/db/`; regen: `sqlc generate`।
- Prod switch checker + health proof ছাড়া নয়; rollback =
  env থেকে DSN সরানো (proxy fallback) বা unit stop।
