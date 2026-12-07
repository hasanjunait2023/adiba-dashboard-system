# Adiba Dashboard — Performance Re-architecture Plan (v1)

> **এই ডকুমেন্ট কার জন্য:** development agent (Claude Code / Codex)।
> **লক্ষ্য:** dashboard-কে "superfast, never-lag" বানানো — কোটি (10M–100M+)
> row-এও প্রতিটা সাধারণ কাজ millisecond-এ — **কোনো feature বাদ না দিয়ে।**
> **নিয়ম:** `AGENTS.md`-এর সব hard rule ও safety limit এই plan-এর উপরে।
> কোনো trading / Demo / live order / risk-mandate পরিবর্তন এই plan-এর অংশ নয়।

---

## 0. Agent-এর কাজের নিয়ম (Operating Protocol)

1. **আগে যাচাই, পরে কাজ।** Section 2-এর প্রতিটা finding (F1–F14) নিজে code
   ও measurement দিয়ে যাচাই করো → `docs/perf/FINDINGS-RECONCILED.md`-এ প্রতিটার
   পাশে `CONFIRMED / REFUTED / PARTIAL` + প্রমাণ (file:line, trace, number)।
2. **নিজের analysis যোগ করো।** যা এই plan-এ নেই কিন্তু তুমি পেয়েছ, `F-A1, F-A2…`
   নামে একই ফাইলে যোগ করো।
3. **Cross-merge:** দুই analysis মিলিয়ে `docs/perf/DECISIONS.md` (ADR format:
   Context → Decision → Alternatives → Consequences)। মতভেদ হলে **measurement
   জেতে**, মতামত নয়। Safety/architecture-বড় সিদ্ধান্ত হলে Alex-এর approval।
4. **Feature parity আগে লক করো** (Section 3)। Parity matrix ছাড়া কোনো পুরোনো
   code মোছা নিষেধ।
5. **ছোট, reversible ধাপ।** প্রতিটা PR এক উদ্দেশ্য; feature flag / route-by-route
   switch; rollback পথ PR description-এ লেখা।
6. **প্রতিটা PR-এ before/after number** (Section 4-এর budget অনুযায়ী)। Number
   ছাড়া "faster" দাবি করা যাবে না।
7. **Migration append-only** (`AGENTS.md` rule 3): নতুন numbered up + `_down`
   pair; applied migration কখনো edit নয়। বড় table-এ `CREATE INDEX CONCURRENTLY`,
   lock-safe pattern (`backend-design:review-migration` checklist)।
8. **Coupling rule** (`AGENTS.md` rule 1) নতুন build output-এর জন্যও মানতে হবে:
   frontend file যোগ/নাম বদল = একই commit-এ `api/app.py` route table +
   `api/dashboard.html` meta + `api/sw.js` precache। নতুন stack এলে `AGENTS.md`
   update করার PR আলাদা, Alex approval সহ।

---

## 1. বর্তমান অবস্থা (Baseline snapshot, 2026-12-07)

| অংশ | এখন |
|---|---|
| Frontend | Vanilla JS SPA, build step নেই। `dashboard.js` 827KB raw / 239KB gz (15.6k লাইন, 514 function), `dashboard.css` 363KB / 82KB gz, `three.module.min.js` 654KB (office 3D), lazy chunk 3টা |
| Rendering | পুরো app string template → `#app.innerHTML` (`api/dashboard.js:11892`) |
| Data | একটাই `/api/v1/dashboard` payload ≈ 2MB raw / ~330KB gz, build p50 ~370ms, p95 ঐতিহাসিকভাবে 4.1s (`api/app.py:821-850` comment) |
| Realtime | Postgres `LISTEN board_events` → SSE; event payload `tenant:table:op:key`; client event পেলেই **পুরো payload refetch** |
| Backend | Python stdlib `ThreadingHTTPServer` (`api/app.py:8970`), `app.py` 9k লাইন/440KB, thread-per-connection, SSE max 20 client (`app.py:6519`), systemd `CPUQuota=100%`, `MemoryMax=1G` |
| DB | PostgreSQL, 217 migration file, ~80 table, RLS সব table-এ (`app.tenant_id`, `app.owner_view` setting), pgbouncer transaction mode pool 10, GIN tsvector search, partition **নেই**, rollup/summary table প্রায় নেই |
| Tests | 87 Python + 92 JS test; JS test-গুলোর বড় অংশ **source-text assertion** (`fs.readFileSync(dashboard.css)` + regex) |
| CI | `.github/workflows/ci.yml` সরানো আছে (last commit: "Remove CI workflow pending workflow scope") — AGENTS.md বলে CI আছে, বাস্তবে নেই |
| Features | ~35 page route + project sub-tabs + search + login, ~87 API endpoint, PWA (sw, manifest, web push), voice call, presence animation, 3D office, chat panel, overview panel, command palette, theme/density/mode sync, dev-mode comments, tenant view switch |

---

## 2. Findings (agent অবশ্যই যাচাই করবে)

### Frontend
- **F1 — Full-DOM replace প্রতি render-এ.** `dashboard.js:11892` পুরো shell
  (sidebar/topbar/main/panels) নতুন করে বানায়। Trigger: প্রতি SSE-driven
  `loadData()`, decision slide 5s tick (`:14273`), `hashchange`, অনেক UI action।
  ফল: scroll jank, focus/input হারানো, image re-decode, animation restart, scroll
  restore hack (`:11903-11924`, scroll-defer logic)।
- **F2 — 2MB JSON main thread-এ parse + আবার `JSON.stringify`** (signature/
  localStorage cache, `loadDataInner`)। 2MB parse+stringify মাঝারি phone-এ
  50–200ms long task।
- **F3 — Monolithic bundle, build step নেই।** No minify/tree-shake; Bangla
  comment client-এ যায়; সব page-এর code প্রথম load-এ parse হয়।
- **F4 — CSS paint cost:** 41 `backdrop-filter`, 239 `box-shadow`, 17 `infinite`
  animation, 29 `position:fixed`। Scroll container-এর উপর blur = প্রতি frame
  re-composite।
- **F5 — Always-on timers:** 75ms trail timer (`:12138`), 1s stopwatch, 5s slide,
  30s watchdog — কিছু full `render()` ডাকে।
- **F6 — Long list virtualization নেই** (tasks 500, chain_events 1000, subtasks
  1000 একসাথে DOM-এ)।

### Data / API
- **F7 — Snapshot-refetch realtime model.** একটা row বদলালেও সব route-এর data
  আবার আসে; event বেশি হলে server build queue + client parse দুটোই চাপে।
- **F8 — One payload for all pages.** Home খুলতেও kpi/flow/evidence/hub সব
  data লাগে। Per-route data contract নেই।
- **F9 — JSON response-এ ETag/304 নেই** (static-এ আছে)।

### Backend
- **F10 — stdlib HTTP server** production-grade নয়: thread-per-conn, GIL,
  SSE প্রতি connection একটা thread ধরে রাখে, 20 client cap, heavy brotli
  compression একই process-এ, 1 core quota।
- **F11 — `app.py` monolith** (9k লাইন) — ownership/testing/perf profiling কঠিন।

### Database (কোটি data-তে যা ভাঙবে)
- **F12 — Request-time aggregation full scan:** `hourly_task_counts`,
  `daily_task_counts`, `hourly_new/completed_tasks` (LIMIT 5000), এবং
  `headline_counts`-এ **প্রতি task-এ correlated subquery**
  `(SELECT max(e.occurred_at) FROM task_status_events e WHERE e.task_id=t.id)`
  + `percentile_disc` — O(tasks × events)। 10M task-এ seconds→minutes।
- **F13 — `tasks` query:** `board_task_overview` view-এর উপর `ROW_NUMBER()`
  window + per-row `count(*) FROM chain_events` subquery। Top-500 পেতে পুরো
  set sort।
- **F14 — Scale structure নেই:** append-heavy table (`chain_events`,
  `task_status_events`, `audit_log`, `chat_messages`, `device_metrics`,
  `automation_events`, `voice_call_events`, `attention_action_events`,
  `push_notifications`) partition-ছাড়া; BRIN নেই; tenant-leading composite
  index কম (single-column `status`, `device`, `gate` index বেশি — RLS-এর
  `tenant_id` filter-এর সাথে মেলে না); pgbouncer pool 10; offset/LIMIT-
  ভিত্তিক তালিকা (keyset নয়)।

> Agent: প্রতিটা DB finding `EXPLAIN (ANALYZE, BUFFERS)` দিয়ে 10M-row synthetic
> data-তে যাচাই করবে (Phase 0.3)।

---

## 3. Feature Parity Lock (কিছুই বাদ যাবে না)

Phase 0-তেই `docs/perf/FEATURE-PARITY.md` বানাও — **code থেকে স্বয়ংক্রিয়ভাবে**
extract করে, হাতে মনে রেখে নয়:

| উৎস | কী extract |
|---|---|
| `render()`-এর `pages` map + `pageProject` tabs + `pageSearch` + `renderLogin` | প্রতিটা route |
| `dashboard.js`-এর সব `data-*` click/keyboard handler, `addEventListener` | প্রতিটা user action |
| `app.py`-র সব `path ==` / `startswith` route (GET/POST/HEAD) | প্রতিটা endpoint + auth kind (owner/agent/tenant) |
| `office.js`, `voice-call.js`, `presence-anim.js`, lazy chunks, `sw.js`, `webpush.py` | special feature |
| `ui_preferences` sync (theme, mode, density, kanban mode, overview, chat panel, rest mode, panel width) | cross-device sync |
| `worker/*`, `agent-daemon/*`, systemd timers | background behavior যেটা UI-তে দেখা যায় |

Matrix column: `Feature | Route/Endpoint | Old impl (file:line) | New impl | E2E test id | Status (todo/ported/verified)`।
**Rule:** একটা route পুরোনো থেকে নতুনে switch হবে শুধু তখন, যখন সেই route-এর
সব row `verified` (Playwright E2E পাস + visual diff + data diff)।

---

## 4. Performance Budget (acceptance criteria — CI-তে enforce)

| Metric | Target | কীভাবে মাপবে |
|---|---|---|
| LCP (warm, cached) | < 1.0s | web-vitals RUM + Lighthouse CI |
| LCP (cold, Fast 4G mid phone) | < 2.0s | Lighthouse CI throttled |
| INP p75 | < 100ms | web-vitals RUM `/api/v1/metrics/rum` |
| CLS | < 0.05 | RUM |
| Scroll | 60fps, কোনো long task > 50ms scroll চলাকালে | Playwright + Performance trace |
| Initial JS (br) | ≤ 150KB route shell, প্রতি route chunk ≤ 60KB | bundle-size check (size-limit) |
| Initial CSS (br) | ≤ 30KB critical | build check |
| API read (cache hit) | p95 < 10ms | server histogram (Prometheus আছে) |
| API read (cache miss, 10M rows) | p95 < 50ms | k6 load test |
| Write → অন্য client-এর UI-তে দেখা | p95 < 300ms end-to-end | synthetic E2E |
| DB indexed query (10M–100M rows) | p95 < 20ms | pg_stat_statements |
| Concurrent SSE clients | ≥ 5,000 / instance | k6/xk6-sse |

> সততা: "প্রতিটা কাজ millisecond-এ" — indexed read, paginated list, rollup-ভিত্তিক
> dashboard, write — হ্যাঁ। কিন্তু পুরো ইতিহাসের ad-hoc analytics (যেমন ১০ কোটি
> row-এ নতুন ধরনের percentile) কখনো ms হয় না; সেগুলো **আগে থেকে rollup / async job**
> হিসেবে design করতে হবে (Section 6.4)।

---

## 5. Target Architecture & Technology Decision

### 5.1 সিদ্ধান্ত (default; Phase 0 benchmark দিয়ে agent চূড়ান্ত করবে)

| স্তর | বেছে নেওয়া | কেন | বাদ দেওয়া বিকল্প |
|---|---|---|---|
| **Frontend** | **TypeScript + React 19 (+ React Compiler) + Vite** | Fine-grained re-render (শুধু বদলানো component), সবচেয়ে বড় ecosystem, agent-রা সবচেয়ে নির্ভরযোগ্যভাবে লেখে, Facebook/Claude.ai একই মডেল | SolidJS (আরও দ্রুত কিন্তু ecosystem ছোট), Next.js (SSR/SEO লাগে না — login-protected dashboard) |
| Routing/Data | **TanStack Router + TanStack Query + TanStack Virtual**, normalized store (**Zustand**) | Route-level code-split + prefetch, cache/dedupe/stale-while-revalidate, লাখ row-এর virtual list | Redux (ভারী) |
| Heavy compute | **Web Worker** (JSON parse, flow/kpi aggregation, search index) | Main thread কখনো আটকাবে না | — |
| Offline/instant load | **IndexedDB persisted query cache** + existing Service Worker | Reload-এ 0ms-এ শেষ data দেখায়, পরে sync | localStorage (sync, ছোট, main thread block) |
| Styling | বিদ্যমান design token + **CSS Modules**, **Lightning CSS** minify, route-level CSS split | Visual হুবহু রাখা যায়, unused CSS বাদ | Tailwind rewrite (visual drift ঝুঁকি) |
| **Backend hot path** | **Go** (`net/http` + `chi`, `pgx/v5` pool, `sqlc` type-safe SQL) | Compiled, goroutine-এ হাজার হাজার SSE সস্তায়, ~10–20MB memory, p99 স্থির, single static binary deploy সহজ | Rust/axum (আরও দ্রুত, কিন্তু dev velocity কম); Node (GC/single-thread CPU) |
| Backend বাকি অংশ | বিদ্যমান Python — ধাপে ধাপে Go-তে port; ততদিন Go gateway পিছনে reverse-proxy | Big-bang rewrite ঝুঁকি এড়ানো | একবারে সব rewrite |
| Workers | Python worker আপাতত থাকবে (timer-চালিত, latency-critical নয়) | — | — |
| DB | **PostgreSQL 17/18** রাখা + partitioning (**pg_partman**), BRIN, rollup table, `pg_stat_statements`, `auto_explain` | কোটি row Postgres সহজে সামলায় যদি schema/index ঠিক থাকে; RLS + audit hash-chain বজায় থাকে | NoSQL migration (RLS/transaction হারাবে) |
| Cache/fan-out | প্রথমে in-process (Go) + LISTEN/NOTIFY; multi-instance হলে **Valkey/Redis pub/sub** | সরল থেকে শুরু | Kafka (এই scale-এ overkill) |
| Edge | **Caddy বা nginx** static + brotli (pre-compressed), HTTP/2/3; Cloudflare আগের মতো | Compression app process থেকে সরানো | — |

> **Language নিয়ে মূল কথা:** speed আসে architecture থেকে (incremental DOM,
> delta sync, virtualization, rollup, index) — Go/React সেই architecture সহজ ও
> নির্ভরযোগ্য করে। শুধু language বদলালে, monolithic-snapshot model রেখে দিলে,
> সমস্যা থেকে যাবে।

### 5.2 Data flow (নতুন)

```
Write (API) ──► Postgres txn ──► trigger: INSERT change_log(seq, tenant, entity, op, key, row_json)
                                   + pg_notify('chg', seq)
Go realtime hub ◄── LISTEN chg ── reads change_log WHERE seq > last (batch)
      │  RLS/tenant filter, coalesce 16–50ms
      ▼
SSE  id:<seq>  data:{entity, op, key, row}   (per tenant channel)
      ▼
Browser: normalized store.apply(delta) → শুধু affected component re-render
Reconnect: Last-Event-ID → hub replays seq gap; gap > retention → slice snapshot refetch
```

### 5.3 API contract (নতুন)
- **Per-route slice endpoint:** `/api/v2/home`, `/api/v2/tasks?cursor=…`,
  `/api/v2/kpi`, `/api/v2/chat/threads/:id/messages?before=…` ইত্যাদি — প্রতিটা
  ≤ 50KB br লক্ষ্য।
- **Keyset pagination** সব list-এ (`cursor = (updated_at, id)` base64), offset নিষেধ।
- প্রতিটা slice response-এ `ETag` (= max change seq of slice) → `304`।
- Response-এ `x-snapshot-seq` → client জানে কোন seq থেকে delta apply করবে।
- `/api/v1/*` পুরোনো endpoint parity শেষ না হওয়া পর্যন্ত চালু থাকবে।

---

## 6. Database Design for Crore-scale (agent-এর বিস্তারিত কাজ)

### 6.1 Index নীতি
- RLS সব query-তে `tenant_id = current_setting('app.tenant_id')` বসায় →
  **প্রতিটা hot query-এর index `tenant_id` দিয়ে শুরু** এবং query-এর ORDER BY
  মিলিয়ে: যেমন `tasks (tenant_id, updated_at DESC, id)`,
  `tasks (tenant_id, status, updated_at DESC)`,
  `chain_events (tenant_id, occurred_at DESC)`,
  `chat_messages (tenant_id, thread_id, created_at DESC)` (এটা আছে — মডেল হিসেবে)।
- Open/active row-এর জন্য **partial index**: `WHERE status <> 'DONE'`,
  `blockers WHERE status='OPEN'`।
- অব্যবহৃত single-column index (`idx_tasks_status`, `idx_tasks_device`,
  `idx_tasks_gate` …) `pg_stat_user_indexes.idx_scan` দেখে সরাও (write cost কমে)।
- সব নতুন index `CREATE INDEX CONCURRENTLY` (আলাদা non-transactional migration)।

### 6.2 RLS performance
- Policy-তে `current_setting(...)` কে `(SELECT current_setting('app.tenant_id', true))`
  আকারে wrap করো → InitPlan, প্রতি row-এ আবার evaluate হয় না।
- Policy-তে ব্যবহৃত function `STABLE`/`LEAKPROOF` যেখানে নিরাপদ; `app.owner_view`
  (144 জায়গায়) — owner "All" view-এর policy plan `EXPLAIN` দিয়ে যাচাই।
- Tenant isolation pen-test (`tests/*pentest*`) প্রতিটা DB PR-এ চালাতে হবে।

### 6.3 Partitioning (append-heavy table)
- `pg_partman`, **monthly range partition** time column-এ (`occurred_at` /
  `created_at` / `acted_at` / `checked_at`):
  `chain_events, task_status_events, chat_messages, device_metrics,
  automation_events, voice_call_events, attention_action_events,
  push_notifications, change_log (daily, 7–14 দিন retention)`।
- প্রতিটা partition-এ time column-এ **BRIN** + hot query-এর B-tree।
- **`audit_log` সাবধান:** hash-chain unique index (`seq`, `row_hash`,
  `prev_hash`) partition key ছাড়া unique রাখা যায় না → partition করলে chain
  integrity design আলাদা ADR + Alex approval; নইলে unpartitioned রেখে BRIN +
  archive table। **Audit chain ভাঙা যাবে না।**
- Migration কৌশল: নতুন partitioned table → dual-write trigger → batched
  backfill (10k row/batch, throttled) → verify count+checksum → atomic rename
  → পুরোনো table কিছুদিন রেখে drop (আলাদা migration)।
- Retention: device_metrics কাঁচা 30 দিন + rollup চিরকাল (Alex-এর approval
  লাগবে কোনো data মোছার আগে)।

### 6.4 Request-time aggregation বাদ → Rollup / denormalize (F12, F13 fix)
- `tasks`-এ denormalized column: `last_status_at timestamptz`,
  `chain_event_count int` — trigger দিয়ে হালনাগাদ (task_status_events /
  chain_events insert-এ)। Correlated subquery বিদায়।
- Rollup table: `task_counts_hourly(tenant_id, hour, new_count, done_count)`,
  `task_counts_daily(...)` — trigger-এ `INSERT … ON CONFLICT DO UPDATE`
  (বা change_log থেকে worker incremental)। Dashboard শুধু এখান থেকে পড়বে।
- `tenant_headline_stats(tenant_id, open, blocked, decisions_pending, …,
  updated_at)` — trigger/worker-maintained; percentile-এর জন্য
  approximate structure (hourly histogram bucket) বা প্রতি 1 মিনিটে worker।
- `board_task_overview` view-এর top-500: window function বাদ → index-ordered
  `LIMIT` with keyset।
- প্রতিটা rollup-এর জন্য **reconciliation job** (nightly: rollup বনাম raw
  count মিলিয়ে mismatch alert)।

### 6.5 Server/DB tuning
- Role-level: API role `statement_timeout=2s`, `idle_in_transaction_session_timeout=5s`,
  `lock_timeout=1s` (migration role আলাদা)।
- `shared_buffers ≈ 25% RAM`, `effective_cache_size ≈ 70%`, `random_page_cost=1.1`
  (SSD), `work_mem` query অনুযায়ী, hot table-এ autovacuum
  `scale_factor=0.02/analyze 0.01`।
- `pg_stat_statements` + `auto_explain.log_min_duration=100ms` চালু;
  Grafana-তে top-20 slow query panel (Prometheus/Grafana আগেই আছে)।
- pgbouncer: pool size CPU core × 2–4 হিসেবে মাপো; transaction mode-এ
  prepared statement (`max_prepared_statements`, pgbouncer ≥1.21) চালু;
  LISTEN আগের মতো direct connection।
- Search: বিদ্যমান GIN tsvector + `pg_trgm` (fuzzy/prefix)। 10 কোটির বেশি
  document-এ দরকার হলে পরে Meilisearch/Typesense — এখন নয়।
- Read replica: প্রয়োজন দেখা দিলে (read load > primary-র 60%) — streaming
  replica-তে read slice; WAL shipping/PITR আগে থেকেই আছে।

### 6.6 Scale test data
- বিদ্যমান `migrations/generate_data_0002.py` বাড়িয়ে **10M tasks, 100M events,
  10M chat messages, 50 tenants** synthetic dataset (staging DB-তে, prod-এ নয়)।
- প্রতিটা hot query-এর `EXPLAIN (ANALYZE, BUFFERS)` before/after
  `docs/perf/QUERY-PLANS.md`-এ।

---

## 7. Phased Roadmap

প্রতিটা phase শেষে: budget table আপডেট, parity matrix আপডেট, rollback test।

### Phase 0 — Measure & Reconcile (৩–৫ দিন)
- 0.1 Findings যাচাই + নিজের analysis → `FINDINGS-RECONCILED.md`, `DECISIONS.md`।
- 0.2 Feature parity matrix (Section 3)।
- 0.3 Staging-এ 10M synthetic data; সব dashboard query-এর plan ও timing।
- 0.4 RUM: `web-vitals` (LCP/INP/CLS) → নতুন `POST /api/v1/metrics/rum`
  (owner-auth, rate-limited, শুধু number) → Prometheus।
- 0.5 Baseline Playwright trace (home, kanban, chats, task-flow scroll) — CPU 4×
  throttle।
- 0.6 CI ফিরিয়ে আনা (`.github/workflows/ci.yml`: gitleaks + py_compile +
  `node --check` + test suite) — workflow scope permission Alex দেবে।
- **Exit:** baseline number রেকর্ড, decisions signed off।

### Phase 1 — Current code-এ quick wins (১–২ সপ্তাহ, নতুন stack-এর আগেই lag ~60–70% কমবে বলে প্রত্যাশা — মেপে যাচাই)
- 1.1 `render()` বিভাজন: shell (sidebar/topbar) একবার; route change বা data
  change-এ শুধু `<main>` / বদলানো panel। Decision slide, stopwatch, badges →
  targeted `textContent`/class update, full render নয়।
- 1.2 `loadDataInner`-এর 2MB `JSON.stringify` সরাও → server `x-snapshot-seq`
  / ETag দিয়ে "unchanged" নির্ধারণ; JSON response-এ ETag/304 (F9)।
- 1.3 JSON parse Web Worker-এ (`fetch` → worker `response.json()` → structured
  clone ছোট view-model)।
- 1.4 Scroll container থেকে `backdrop-filter` বাদ/opaque fallback; offscreen
  infinite animation `animation-play-state: paused` (IntersectionObserver);
  লম্বা list-এ `content-visibility:auto` + `contain-intrinsic-size`।
- 1.5 75ms trail timer → `requestAnimationFrame` + শুধু visible হলে।
- 1.6 Static asset build-time minify (esbuild, comment strip) — নাম/route rule
  মেনে; `office.js`/three শুধু office route-এ।
- 1.7 পুরোনো source-text JS test-গুলো যেগুলো ভাঙবে, সেগুলো behavior test-এ
  রূপান্তর (assertion-এর উদ্দেশ্য বজায় রেখে)।
- **Exit:** INP p75 < 200ms, scroll long task নেই, before/after report।

### Phase 2 — Data layer & DB (২–৩ সপ্তাহ)
- 2.1 `change_log` outbox + seq + trigger (append-only migration pair)।
- 2.2 SSE event-এ `id:seq` + row delta; Last-Event-ID replay।
- 2.3 Per-route `/api/v2/*` slice endpoint + keyset pagination।
- 2.4 Section 6.1–6.5 (index, RLS wrap, denormalize, rollup, tuning)।
- 2.5 Partitioning (6.3) — table প্রতি আলাদা PR, backfill + verify।
- **Exit:** 10M-row staging-এ API p95 < 50ms miss / < 10ms hit; DB p95 < 20ms।

### Phase 3 — Go gateway & realtime hub (২–৩ সপ্তাহ)
- 3.1 `gateway/` (Go): static serve (pre-compressed br/gz, immutable hash URL),
  `/api/v2/*` read slice, SSE hub (≥5k client), বাকি সব path → Python-এ
  reverse proxy (behavior হুবহু)।
- 3.2 Auth parity: একই HttpOnly cookie / bearer token verify, tenant/owner_view
  semantics, rate limit, CSP/security header হুবহু — security pen-test suite
  gateway-র বিরুদ্ধে চালাও।
- 3.3 Blue-green deploy (বিদ্যমান `bluegreen_deploy.sh`) + healthcheck
  `/api/v1/health?deep=1` gateway-তেও।
- 3.4 systemd unit hardening (বিদ্যমান unit-এর মতো: no-new-privs, ProtectSystem…),
  bind শুধু `127.0.0.1`।
- **Exit:** load test pass, পুরোনো Python সরাসরি traffic পায় না, rollback = proxy
  switch।

### Phase 4 — নতুন Frontend, route-by-route (৪–৮ সপ্তাহ)
- 4.1 `web/` (React+TS+Vite) scaffold; design token হুবহু port; app shell।
- 4.2 Route port ক্রম (ব্যবহার ও lag অনুযায়ী): home → kanban → chats →
  task-flow → decisions → projects/project tabs → agents/team/org → kpi/goal/
  next-moves → বাকি; office (3D) ও voice-call শেষে (বিদ্যমান module wrap করে)।
- 4.3 প্রতিটা route: parity matrix row → E2E (Playwright) + visual diff
  (screenshot, dark/light, mobile/desktop) + data diff (পুরোনো বনাম নতুন একই
  data) → feature flag `?ui=v2` / per-route toggle → default switch।
- 4.4 PWA: service worker নতুন hashed asset-এ, web push, offline shell হুবহু।
- 4.5 Accessibility parity (aria-live, focus order, reduced-motion)।
- **Exit:** সব parity row `verified`, পুরোনো `dashboard.js` route গুলো disable
  (মোছা নয়) — এক release পরে মোছা।

### Phase 5 — Python API port & hardening (চলমান)
- বাকি endpoint usage/latency অনুযায়ী Go-তে port; প্রতিটা endpoint-এর
  contract test (পুরোনো বনাম নতুন response diff)।
- Load test regression CI-তে (nightly k6), Lighthouse CI per PR, bundle budget
  per PR।

---

## 8. Testing & Verification Strategy
- **Contract tests:** পুরোনো `/api/v1` বনাম নতুন — same input → same output।
- **E2E:** Playwright, প্রতিটা parity row-এর জন্য; `--trace off` default।
- **Visual regression:** Playwright screenshot diff (threshold ছোট)।
- **Perf tests:** Lighthouse CI, k6 (HTTP + SSE), DB benchmark script on 10M data।
- **Security:** বিদ্যমান pentest suite (tenant RLS, agent token, cross-task,
  owner view) প্রতিটা backend PR-এ; gitleaks।
- **Data integrity:** rollup reconciliation, partition backfill checksum,
  audit hash-chain verify।

## 9. Risk Register
| ঝুঁকি | প্রতিরোধ |
|---|---|
| Feature হারানো | Parity matrix gate, route-by-route switch, পুরোনো code এক release রেখে দেওয়া |
| Tenant data leak (নতুন gateway/endpoint) | RLS DB-তেই থাকে; gateway pen-test; owner/agent principal unit test |
| Audit chain ভাঙা | audit_log partition আলাদা ADR + approval; verify job |
| Migration lock / downtime | CONCURRENTLY, batched backfill, `lock_timeout`, off-peak |
| Rollup ভুল সংখ্যা | Nightly reconciliation + alert |
| Two-stack complexity দীর্ঘস্থায়ী | Phase exit criteria + port tracker; প্রতি phase-এ পুরোনো অংশ বন্ধ |
| Safety boundary | কোনো trading/Demo/order/risk code স্পর্শ নয়; এমন কিছু দরকার হলে থেমে Alex-কে জিজ্ঞাসা |

## 10. Deliverables Checklist (agent প্রতিটা tick করবে)
- [ ] `docs/perf/FINDINGS-RECONCILED.md`
- [ ] `docs/perf/DECISIONS.md` (ADR)
- [ ] `docs/perf/FEATURE-PARITY.md`
- [ ] `docs/perf/BASELINE.md` + প্রতি phase-এর `RESULTS-PHASE-N.md`
- [ ] `docs/perf/QUERY-PLANS.md`
- [ ] CI restored + perf budgets enforced
- [ ] Phase 1–5 exit criteria met
- [ ] `AGENTS.md` updated (নতুন stack, coupling rule) — Alex approval সহ
