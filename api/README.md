# Adiba Backend API — read-only skeleton

P12 go-ahead (Alex, 2026-12-05 ~05:08 +06): PostgreSQL System DB + Backend API
নতুন VPS-এ, **localhost-only**। Hardening 2026-12-05 (review-এর ৬ MAJOR বন্ধ):
API আলাদা system user `adiba_api` + read-only DB role-এ চলে।

## ফাইল

| ফাইল | কাজ |
|---|---|
| `app.py` | এক ফাইলের API service (stdlib `http.server` + psycopg2 থাকলে তা) |
| `adiba-backend-api.service` | systemd unit (VPS-এ `/etc/systemd/system/`-এ বসবে) |
| `README.md` | এই ফাইল |

## চালানো

VPS-এ deploy (idempotent script):

```bash
# পূর্বশর্ত: PostgreSQL চলছে, DB adiba_system, migration প্রয়োগ করা,
# apt প্যাকেজ python3-psycopg2 বসানো। workspace থেকে sync: ~/adiba-backend/
bash ~/adiba-backend/deploy/setup_api_user.sh ~/adiba-backend
# migration: python3 ~/adiba-backend/migrations/apply_migrations.py
curl -s http://127.0.0.1:8090/api/v1/health
```

Dashboard ফাইল deploy (2026-12-05 থেকে বাধ্যতামূলক পথ — হাতে scp + restart নয়):

```bash
bash backend/deploy/deploy_dashboard.sh              # সব পরিচিত ফাইল
bash backend/deploy/deploy_dashboard.sh dashboard.js # নির্দিষ্ট ফাইল
bash backend/deploy/deploy_dashboard.sh --dry-run
```

Static-only (html/js/css/avatar) বদলে **service restart হয় না** — restart-এ
SSE drop হয়ে Alex-এর dashboard-এ "Disconnected" দেখাত। Restart শুধু
code (app.py/brain.py) বদলালে। HTML serve-এর সময় asset URL-এ
`?v=<content-hash>` বসে (versioned URL), তাই Cloudflare browser-cache
override-এও নতুন deploy সঙ্গে সঙ্গে পৌঁছায়।

Local-এ পরীক্ষা (DB ছাড়াও চলবে, health-এ `db: unavailable` দেখাবে):

```bash
python3 -m py_compile app.py
python3 app.py            # 127.0.0.1:8090
curl -s http://127.0.0.1:8090/api/v1/health
```

## Endpoint (সব GET, read-only)

| Endpoint | উত্তর |
|---|---|
| `GET /api/v1/health` | `{"status":"ok","db":"ok"\|"unavailable"}` (DB না থাকলেও 200) |
| `GET /api/v1/mentors?limit=20` | `{"items":[...],"total":N}` |
| `GET /api/v1/engines?limit=20` | `{"items":[...],"total":N}` |
| `GET /api/v1/jobs?limit=20` | `{"items":[...],"total":N}` |
| `GET /api/v1/board` | Live Task Board payload `{generated_at,spaces,lists,tasks,subtasks,chain_events,receipts,blockers}` (ধাপ ৩; fixed query, user input নেই; DB না পেলে 503) |
| `GET /board` | `dashboard.html` (app.py-র পাশের fixed ফাইল; deploy: `teams/planning/live-task-board/dashboard.html` → `~/adiba-backend/api/` → `/opt/adiba-backend/api/`) |

- `limit`: default 20, সর্বোচ্চ 100 (বেশি দিলে 100-এ clamp; ভুল মান হলে default)।
- অন্য path → `404 {"error":"not found",...}`।
- GET ছাড়া অন্য method (POST/PUT/PATCH/DELETE/HEAD/OPTIONS) → `405`।
- DB unavailable হলে list endpoint → `503 {"error":"db unavailable"}`।

## Config (env)

| Env | Default | নোট |
|---|---|---|
| `API_PORT` | `8090` | bind host বদলানো যায় না — সবসময় `127.0.0.1` |

DB সংযোগ hard-coded (env override নেই): socket `/var/run/postgresql`,
DB `adiba_system`, user `adiba_api` (শুধু SELECT, peer auth, password নেই)।

## সীমা (hard rules)

- **Bind শুধু `127.0.0.1`** — `0.0.0.0` কখনো নয়, env দিয়েও নয়। বাইরে থেকে
  পৌঁছানো যাবে না; দরকার হলে SSH tunnel / ভবিষ্যতে আলাদা সিদ্ধান্ত।
- **কোনো write endpoint নেই।** Order/trade পাঠানোর কোনো endpoint নেই —
  trade path এই API দিয়ে কখনো নয়।
- psycopg2 import ব্যর্থ হলে বা DB না পৌঁছালে service crash করে না;
  health-এ `db:"unavailable"`, list-এ 503।
- Table নাম শুধু code-এর allowlist (`mentors`, `engines`, `jobs`) থেকে;
  board query-ও code-এ fixed (`BOARD_QUERIES`), `adiba_api`-র grant শুধু
  board table/view-এ SELECT (`0004_board_api_grant.sql`) — write permission denied যাচাইকৃত।
  `limit` parameterized — user input SQL-এ ঢোকে না।
- systemd unit-এ সীমা: `User=adiba_api` (sudo নেই), code `/opt/adiba-backend/`
  (root-owned), `MemoryMax=512M`, `CPUQuota=50%`, `NoNewPrivileges=true`,
  `ProtectSystem=strict`, `ProtectHome=yes`, `PrivateTmp=true`,
  `PrivateDevices=true`, `CapabilityBoundingSet=` খালি, `Restart=on-failure`।
- Credential DB-তে নয়, code-এ নয় — peer auth-ই ভরসা।

## Dashboard App (2026-12-05, Option ক — Alex approval ~13:17 +06)

Planning: `teams/planning/live-task-board/DASHBOARD-APP-FULL-PLANNING-2026-12-05.md`

- SPA: `dashboard.html` + `dashboard.css` + `dashboard.js` (framework/CDN ছাড়া),
  `GET /` ও `/board`-এ serve হয়; shell-এ data নেই।
- Auth: `POST /api/v1/login` token → HttpOnly+Secure+SameSite=Strict cookie;
  token hash ফাইল `/etc/adiba-dashboard/token.sha256` (root:adiba_api 640),
  plaintext শুধু VPS root-only ফাইলে (Alex-কে secure পথে দেওয়ার জন্য)।
  Auth ছাড়া data endpoint 401; login rate-limit IP ১০/১০মি + global ৩০/১০মি।
- `GET /api/v1/dashboard` (auth): board + decision + mentor/strategy/rules/
  backtest/journal/finance/risk/audit/device host metric এক payload-এ।
- `/api/v1/dashboard` বনাম `/api/v1/board` (Hermes UI proposal
  2026-12-06): দুটো identical নয়। `board` = শুধু Live Task Board
  payload (`fetch_board`, BOARD_QUERIES: spaces/lists/tasks/subtasks/
  chain_events/receipts/blockers + tenant meta)। `dashboard` =
  superset (`fetch_dashboard`, DASH_QUERIES + owner hub cross_tasks/
  tenant_overview + host metric + deploy hash + flow/evidence/ops
  aggregate)। Agent-এর শুধু board দরকার হলে `board` ব্যবহার করবে;
  পূর্ণ অবস্থা দরকার হলে `dashboard`।
- `POST /api/v1/decisions` (auth): একমাত্র write — DB-র সরু
  `submit_decision()` SECURITY DEFINER function (migration 0006);
  pending → decision-given + chain_event + audit_log এক transaction-এ।
- বাইরের পথ: Caddy `board.junno.qzz.io` (Cloudflare proxied, Full SSL)
  → `127.0.0.1:8090`। API bind আগের মতোই localhost-only; trade পথ নেই।
- Adiba notification/record: board SSE + `board_dispatch.py decision-list`
  (pending/unacknowledged) + `decision-ack`; নতুন সিদ্ধান্ত তুলতে
  `decision-create`।
