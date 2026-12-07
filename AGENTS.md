# AGENTS.md — instructions for Claude Code / Codex / any coding agent

## Architecture

- `api/` — dashboard frontend (flat files: `dashboard.html`, `dashboard.js`,
  `dashboard.css`, lazy chunks, `sw.js`, `manifest.webmanifest`) **and**
  backend API (`app.py` and helpers) in one flat folder. This is deliberate:
  `app.py` serves each frontend file from a hardcoded root route.
- `web/` — Phase 4 React+TS+Vite stack behind the `?ui=v2` flag
  (default UI stays `api/dashboard.js`). `web/dist` is committed built
  output, synced by verify_deploy and served by `api/app.py` under
  `/web-v2/`; rebuild + commit dist with any `web/src` change.
- `migrations/` — PostgreSQL migrations, numbered, with `_down` pairs.
- `deploy/` — Docker Compose, Dockerfile, systemd units, monitoring config.
- `tests/` — backend/dashboard tests. `worker/` — job worker.
  `agent-daemon/` — agent push daemon.
- Binary assets are NOT in this repo; see `ASSETS-MANIFEST.json` (path +
  SHA-256). Deploys preserve the server's existing asset files.

## Hard coupling rules — do not break

1. **Never rename or move a frontend file** in `api/` without updating the
   static route table in `api/app.py`, the asset `<meta>` tags in
   `api/dashboard.html`, and the precache list in `api/sw.js` in the same
   commit.
2. Vendor files (`three.module.min.js`, `gltf-loader.js`,
   `buffer-geometry-utils.js`, Geist fonts, `*-LICENSE.txt`) — do not edit.
3. Migrations are append-only: never edit an applied migration; add a new
   numbered pair (up + down).
4. No secrets in code, config or commits. Configuration comes from
   environment variables only (see `.env.example` for names).

## Test & deploy

- CI (`.github/workflows/ci.yml`) runs gitleaks secret scan + Python syntax
  checks on every push/PR.
- After a push to `main`, the server verify-deploy pipeline re-runs the
  secret scan and tests; only a passing commit is deployed, followed by a
  healthcheck (`/api/v1/health?deep=1`). Failure = no deploy / rollback.

## Safety limits (non-negotiable)

- This repo is dashboard infrastructure only. **No trading, Demo, live
  order, account connection, money movement, or risk/mandate change** may be
  implemented or enabled from here. Demo Gate stays LOCKED; any such change
  requires Alex's explicit, specific approval outside this repo.
- Do not make this repository or any file public.
- Do not commit credentials, tokens, keys, `.env` files, DB dumps or logs.

## Two-way sync (Alex 2026-12-07 15:23–15:24 +06)
- External agents: edit via branch/PR, merge to main. Adiba's watcher
  (5 min) pulls main, secret-scans, tests, backs up, deploys with
  healthcheck/rollback. Test/scan fail = no deploy, previous version stays.
- Adiba's team: every dashboard edit is committed + pushed to main right
  after deploy (`teams/devops-infrastructure/scripts/dashboard_push_sync.sh`
  in the trading system), pull/rebase first, scan+tests must pass, never
  force push; conflict goes to a branch with a report.
- This repo is the source of truth. Binaries stay in ASSETS-MANIFEST.json;
  deploy/docker/compose.yaml stays sanitized to env references.
