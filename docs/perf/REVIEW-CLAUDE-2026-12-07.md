# Cross-check review: dev agent's work vs the plan (2026-12-07)

Reviewed: `ece6292..42a9128` on main (Phase 0 docs, Phase 1 perf, Go gateway
scaffold, React Home scaffold). Reviewer: Claude (plan author). Method: read
the docs and diff, ran all JS tests, `py_compile`, `go test`, and
`tests/e2e/ui_audit.js` (35 routes × 3 viewports, mock payload).

## Fixed in this PR
| # | Finding | Fix |
|---|---|---|
| R1 | **The FE4 Brain crash was not fully fixed.** The `filter` crash is gone, but a new one appeared: `Cannot read properties of undefined (reading 'folder')` (`c.excluded.folder` in the footer). It happened at every viewport. | Normalize `counts.excluded` in `loadBrain` and add an assert to `test_perf_phase1.js`. ui_audit: 0 page errors. |
| R2 | `tests/test_perf_phase1.js` read files by path relative to cwd, so it **failed when run from the `tests/` folder**. The other tests use `__dirname`. | Resolve paths with `path.join(__dirname,"..")`. |
| R3 | **The parity matrix left out 13 hash routes and 22 endpoints**: trading, timeline, kpi, org, alignment, reports, audit, problems, next-moves, adiba-kanban, settings, access, evidence, plus next-moves/*, adiba-kanban/*, chat/messages, voice-calls, voice-tools, watcher-config, engines, jobs, mentors, push/test, and access/cross-pairs/*. | Appended to `FEATURE-PARITY.md`. The extractor should also read the `pages` map and every `"/api/v1/..."` literal. |

## Still open (dev agent's queue)
| # | Item | Evidence / target |
|---|---|---|
| O1 | **Navigating between routes still triggers a full render.** The region swap only works for data refresh. | ui_audit desktop: kanban 105ms, home 99ms, timeline 86ms, DOM 7–8.5k nodes. Target: <16ms per update and <1,500 nodes per route. Needs F6 virtualization (kanban, timeline, chain). |
| O2 | FE14: 4 JS tests fail because the binary assets are missing. | Make the asset checks depend on the manifest, plus a separate server-only test for "assets present". |
| O3 | **No CI** (no `.github/workflows`). AGENTS.md still says CI exists. | Alex has to grant the workflow scope; then restore gitleaks + py_compile + node --check + tests + ui_audit. |
| O4 | Web Vitals RUM is `NOT_CHECKED`. | Phase 0.4: add a web-vitals → `/api/v1/metrics/rum` endpoint. No before/after claim is valid until this exists. |
| O5 | The new React Home is marked `ported`, but its visual diff is pending. | Don't switch routes until the visual and data diffs pass. |
| O6 | Phase 2 (DB) hasn't started: change_log, rollups, partitioning, tenant-leading indexes. The baseline says the live API p95 is 50–100ms, so the current lag is on the client side. The DB work is preparation for crore-scale data. | Get 10M-row EXPLAIN plans first. |
| O7 | The gateway binds to `127.0.0.1:8105`, which is good. Auth parity and the pen-test suite haven't been run against the gateway yet. | Must pass before the gateway takes traffic (plan 3.2). |

## Verified OK
- Phase 0 docs exist. Findings verdicts: 11 CONFIRMED / 5 PARTIAL / 2 REFUTED, with evidence.
- `go test` for the gateway passes.
- `py_compile` passes for all of `api/*.py`.
- JS suite: 88/92 pass. The 4 failures are O2.
- No trading, Demo, order, or risk code touched. No secrets in the diff.

## Loop round 2 (main 9804371: phase2 change_log/slices/indexes, phase5 minify, web kanban)

### Fixed on PR #3
| # | Finding | Fix |
|---|---|---|
| R4 | `/web-v2` React bundle went out uncompressed (230,654B raw). | mtime-keyed in-memory br/gzip cache: gzip is 71,601B. Covered by a test. |
| R5 | `build_static.py` ran an unpinned `npx esbuild`, so each machine produced different min output (`@media (` vs `@media(`) and the committed manifest couldn't be reproduced. | Pinned `esbuild@0.28.2` (the ESBUILD env var still overrides). Two builds now give identical hashes. |
| R6 | Every `dashboard.js`/`.css` edit makes `dashboard.min.*` stale. When that happens the server silently drops back to unminified serving, which loses about 30% of the gain. `test_static_minify.py` catches it. | Regenerated for this branch. **Rule: any PR that edits dashboard.js/css must run `python3 deploy/build_static.py`.** Adiba's two-way sync script also needs this step. |

### Open, high priority (dev agent)
| # | Item | Why it matters |
|---|---|---|
| **O8** | **`change_log` has no retention.** The table isn't partitioned, and `trg_change_log_append_only` refuses DELETE. Every task write stores the full `to_jsonb(row)` forever. The comment says "retention partition drop", but no partition exists. | The system is live 24/7, so this table grows without limit. Plan §6.3 requires daily partitions with 7–14 days retention. Fix in a new numbered migration pair: a partitioned `change_log` (or a dedicated retention role/function allowed to delete `created_at < now()-14d`) plus a timer. Do it before the data volume grows. |
| O9 | 0111 indexes are created without `CONCURRENTLY`. This is documented and fine today (~1.1k tasks). | At crore scale this locks writes. Before tables grow, document the ops runbook for running these `CONCURRENTLY` outside a transaction. |
| O10 | `tests/test_api_v2_slice.py` only passes with `PYTHONPATH=api` (`import brain`). | Make it self-contained like the other tests (`sys.path.insert`). |
| O11 | HEAD `/web-v2/*` isn't routed: it returns 405 with a no-store header. | Add it to `_do_HEAD_impl` for cache validation and monitoring. |

### Measured this round
- ui_audit (35 routes × 3 viewports): **0 page errors, 0 horizontal overflow**.
- Route-change render: kanban 92ms, timeline 87ms, chain 87ms, home 82ms. O1 is still open: needs virtualization.
- JS 88/92 pass (the same 4 asset failures as O2), web parity tests PASS, migration tests PASS, `go test` PASS.

## Loop round 3 (main 605ef51: critical CSS split, chg-hub delta SSE, rollup writer)

### Fixed on PR #3
| # | Finding | Fix |
|---|---|---|
| R7 | **On main the minified bundle is stale again.** `dashboard.js` sha 51b4a639… ≠ manifest ec0714b5…, so `test_static_minify` fails on main. The server guard then serves the unminified source (about 30% bigger), and if the deploy gate requires a passing suite, deploys are blocked. | Regenerated with the pinned esbuild. test OK. |
| R8 | O10: `test_api_v2_slice.py` needed `PYTHONPATH=api`. | Added `sys.path` insert in the test itself. Now OK standalone. |
| R9 | O11: HEAD on `/web-v2/*` and `/?ui=v2` returned 405. | Routed in `_do_HEAD_impl`. HEAD returns 200 with `Content-Encoding: br` and immutable cache, no body. |

### Open (dev agent)
| # | Item |
|---|---|
| **O12** | **R6/R7 keep recurring because nothing automates the minify step.** Recommend that `deploy/verify_deploy.py` (or Adiba's push-sync script) runs `deploy/build_static.py` before the test gate, so a stale min can never land. Until then, any PR that edits dashboard.js/css must commit the regenerated min files. |
| O13 | `tests/test_chg_hub.py` also needs `PYTHONPATH=api` (`import brain`). Same fix as R8. |
| O14 | `dashboard.css` budget_pass is false against the 30KB br budget. Now that the CSS is split into critical + full, the budget should apply to `dashboard-critical.css` instead. Update `build_static.py` BUDGETS. |
| O8 | Still open: `change_log` retention (HIGH). |

### Measured
ui_audit: 0 errors, 0 overflow, 0 empty pages. Route-change render: kanban 112ms, home 76ms, timeline 63ms (O1 still open). JS 88/92 (O2), gateway and web tests PASS.

## Loop round 4 (main 03c9f26: gateway pgx/sqlc v2 slice, React Timeline+Chats, rollup writer)

### Fixed on PR #3
| # | Finding | Fix |
|---|---|---|
| R10 | `dashboard-critical.css` is **render-blocking** and was not minified: 133KB raw, with 104 comments parsed before first paint. | Added to the `build_static.py` targets and to the app.py manifest guard. Now 109KB raw, br 26.5KB→19.0KB (−28%). Verified locally: `/dashboard-critical.css` serves the min body. Test added. |
| R11 | O13: `test_chg_hub.py` needed `PYTHONPATH=api`. | Self-contained now (`sys.path` insert). |

### Reviewed OK
- Gateway v2 tenant scoping: `set_config(..., is_local=true)` runs inside the tx, so nothing leaks under pgbouncer transaction pooling. Simple protocol is correct for pgbouncer. `SET LOCAL statement_timeout=3s`. go vet/test PASS.
- React Timeline and Chats parity tests PASS.

### Open (dev agent)
| # | Item |
|---|---|
| O15 | **Every gateway v2 request makes an HTTP round-trip** to Python `/api/v1/session` for auth. That adds latency to each call, and the Python server stays in the hot path. Suggestion: a short TTL (≤5s) principal cache keyed by sha256(cookie or bearer), with revoke honored within the TTL, or verify the session/token in Go directly against the same DB tables. This is a security-sensitive change, so it needs a pen-test after. |
| O14 (revised) | The full `dashboard.css` is now async-loaded, so its 30KB budget breach no longer blocks paint. The render-blocking budget is now covered by `dashboard-critical.css` (19KB br, PASS). Consider shrinking critical CSS further: 109KB raw is still large for "critical". |
| O8 | Still open (HIGH): `change_log` retention. |
| O12 | Still open: automate `build_static.py` in deploy. |

## Loop round 5: O12 automated

| # | Finding | Fix |
|---|---|---|
| R12 | O12: a stale min bundle silently served unminified JS (856KB vs 610KB). | `verify_deploy.py` checks min freshness after sync and runs `build_static.py --root <target>` when the bundle is stale. The step is non-fatal: on failure the manifest guard keeps serving the correct source. |
| R13 | The app.py static cache key was only the source stat, so a min rebuild without a source change was never picked up. Static-only deploys don't restart the service. | The key now includes the `static-manifest.json` stat for guarded files. **Proof on a real server:** stale 856,396B, then deploy-step rebuild, then 610,311B served with no restart. |

### Open (dev agent / Alex)
| # | Item |
|---|---|
| **O16** | **AGENTS.md says the verify-deploy pipeline "re-runs the secret scan and tests". In reality `verify_deploy.py` runs only secret scan + `compileall` + `node --check`; the unit/E2E suite never gates a deploy.** Recommend adding a fast test gate (python unittest discover + node tests, with asset-dependent tests skipped via manifest, see O2) before sync, or correcting AGENTS.md. Restoring CI (O3) also helps. |

## Loop round 6 (main a6d909a: SSE refetch 3s min-gap, preferences TTL/ETag cache)

### Reviewed OK
- `refetchWaitMs` has no starvation: the gap is anchored to the last refetch, so a 100ms event storm produces 21 refetches per 60s (previously 60), and the trailing refetch always fires.
- Dashboard and preferences responses use `private, no-cache` with an ETag. `no-cache` forces revalidation, so after a user switch on the same browser the ETag changes and the request returns 200. The other JSON endpoints keep `no-store`.

### Fixed (PR #4)
| # | Finding | Fix |
|---|---|---|
| R14 | **Preferences cache race reverted a user's choice.** If a GET (old data) was in flight when the user's own POST succeeded and invalidated the cache, that stale response repopulated the cache for 20s. Because `pending` had already been cleared, the next sync applied the old server value, so the UI flipped back. `invalidate` also didn't drop the shared in-flight promise, so the next read received the stale body directly. | Generation counter: a response writes the cache only if no invalidation happened since its request started. `invalidate` also detaches the in-flight promise. A regression test fails on the old code (`'stale' !== 'fresh'`). |
| R15 | `test_sara_polling.js`: if the async block never settled, node exited 0 silently, which counted as a false PASS. | An exit hook fails the test unless PASS was reached. |

### Measured
JS 92/96 (the 4 asset failures are O2), with test_static_minify, verify_deploy_min, sara_polling and web_v2_serve all OK. The min bundle was rebuilt with the pinned esbuild.

## Loop round 7: kanban render profiling (scope per Alex: speed, frontend, bugs/errors)

CDP CPU profile of 10 kanban re-renders (500 tasks, desktop):

| # | Finding | Fix |
|---|---|---|
| R16 | `parkedReason` same-title fallback scanned the whole pool and lowercased every sibling for **each** parked card: O(parked × n). With 500 tasks that cost ~18ms of CPU per kanban render (`norm` plus `parkedReason` were the #2 hotspot after innerHTML). | A per-pool title index (`sameTitleGroup`) is built once per synchronous pass and cleared in a microtask, so it can never go stale after in-place delta patches. `norm` dropped out of the profile. `tests/test_parked_reason_index.js` checks 20 randomized pools for equivalence with the old algorithm and confirms an in-place patch rebuilds the index. |

### Profile after fix (remaining kanban cost)
- `render` self (shell innerHTML parse) is about 80ms/render. **O1 is still the main lever**: route change rebuilds the whole shell, sidebar and panels included. Only region swap or virtualization will bring this under 16ms.
- `replaceWith` (swapRegion) is about 13ms. No listener, DOM, or heap growth across 60 renders (no leak).
- `tickStopwatches` `getClientRects` is cheap unless layout is dirty. It runs on the 1 Hz interval only, so no change.

## Loop round 8: O1 partial, kanban column paging

| # | Finding | Fix |
|---|---|---|
| R17 | Kanban rendered every card of every column. With a 500-task payload that was Running 84 + Blocked 166 cards × 21 nodes, **8,566 DOM nodes**, and each route change cost 100–160ms (innerHTML parse dominated the profile). | Non-done columns reuse the Done column's existing paging pattern: the first 40 cards (payload is `updated_at DESC`, so latest first), then "Show 80 more", and "Show less" once everything is shown. The badge still shows the full total. Expansion is kept in `state.kcolVisible`, keyed by column and filter, so live SSE re-renders don't collapse an opened column. Existing `.kcol .done-more-btn` styles are reused, and focus returns to the button after each click. |

**Measured (same mock, desktop):** DOM 8,566 → **3,950** (−54%). Kanban re-render went from 85–160ms to **68–93ms**. Browser click test: 40 → 120 → (re-render keeps 120) → 166 → collapse to 40, focus kept, 0 page errors. `tests/test_kanban_column_paging.js` added.

Remaining cost is the shell innerHTML on route change (~45ms). The next step is to extend region swap to route changes (swap main + sub + nav `aria-current` only).

## Loop round 9: route-change region swap evaluated; avatar sprite bug fixed

| # | Finding | Fix |
|---|---|---|
| R18 | **Bug: blank avatars after a live update.** Same-route region swap kept the old avatar `<defs>` sprite outside `.shell`. An avatar first seen in an SSE update (new team or agent) referenced a def that did not exist. Chromium repro on main: inject a live task with a new team, then 2 dangling `<use href="#av-…">`. | The sprite is marked `data-avatar-sprite` and synced during region swap. Note that `:scope>` never matches on a DocumentFragment, so the lookup goes through `children`. After the fix: 0 dangling. Guard test: `tests/test_avatar_sprite_swap.js`. |

**Rejected experiment: region swap on route change.** A DOM diff shows the sidebar and topbar are route-independent except for nav `aria-current`, so this was feasible. Measured three times each over a 30-switch route sequence: p50 was **52–61ms with swap versus 46–51ms with full innerHTML**. On a route change main always differs, so the template parse plus `outerHTML` comparisons cost more than they save. (An earlier "faster" reading came from the sprite bug skipping avatar rendering.) Reverted. Route change stays on the full path. The remaining lever for O1 is per-page DOM size (paging/virtualization) plus the React v2 routes.

ui_audit (35 routes × 3 viewports): 0 page errors, 0 overflow, 0 empty. JS 95/99 (the 4 failures are O2).

## Loop round 10: Timeline paging + layout fixes

| # | Finding | Fix |
|---|---|---|
| R19 | Timeline rendered all 500 rows: **7,264 DOM nodes**, 90ms. The sort also parsed `new Date()` twice per comparison. | Render the latest 120 tasks, still in chronological order, with "Show 240 older" and "Show latest 120 only". Timestamps are parsed once before sorting. The bar scale uses the visible span. → **3,176 nodes, 34ms** desktop (mobile 16ms). `tests/test_timeline_paging.js`. |
| R20 | Clock skew bug: a `created_at` in the future gave `left>100` and a **negative bar width**. | `left` is clamped to 0–98.5%. |
| R21 | Design: the status column was 90px, so "Paused 09:55:00" and "Blocked 19:20:02" were clipped. | Fixed 160px column. `auto` was tried first, but it misaligned bar tracks per row. |
| R22 | Design: a pager inside the `.card` was covered by the layout drag handle (`.layout-ctl`), so the click didn't register. A browser test caught it. | The pager sits above the card, left-aligned. |

Browser: 120 → 360 rows (kept across a live re-render) → collapse to 120, focus kept, 0 errors. ui_audit: 0 errors, 0 overflow, timeline clipped 0. JS 96/100 (the 4 failures are O2).

## Loop round 11: Home render CPU

| # | Finding | Fix |
|---|---|---|
| R23 | `toLocaleTimeString/DateString(locale, opts)` and `Number.toLocaleString` build a **new Intl formatter on every call**. On Home, `fmtDay`, `dayFmt`, `hourFmt`, `hourlyLabel` and the hourly rows took about 15ms of CPU per render. | `intlFmt()` caches the formatter instances. `fmtWith()` keeps the old `"Invalid Date"` output (Intl.format would throw). Also applied to `fmtMoney`. `tests/test_intl_fmt_cache.js` compares 2,000 timestamps across 4 formats, plus money and NaN cases, and gets byte-identical output. |
| R24 | `kpis(D)` is called about 17 times per render (shell badges plus page sections), and each call scans the full task list. | Memoized per synchronous pass for the same `D`. The memo is cleared by microtask **and at `render()` start**, so a same-tick data patch is never stale. Calls with `nowMs` bypass the memo. Callers were audited: none mutate the result. `tests/test_kpis_memo.js`. |

**Route-switch benchmark** (30 switches across 10 routes, 3 runs each, the whole PR #5 vs origin/main): p50 **55–68 → 39–46ms**, p90 **94–107 → 65–77ms** (about −25% to −30%). JS 98/102 (the 4 failures are O2).

## Loop round 12: mobile tap targets and floating-layer overlap

| # | Finding | Fix |
|---|---|---|
| R25 | ui_audit mobile: Mentor Discovery links were 22px tall (×17), the decision-slide title link 19px, and Logout 31px. WCAG 2.5.8 requires at least 24px. | Under `(max-width:760px),(pointer:coarse)`: `.md-links a` gets min-height 44px, `.ds-title` gets 7px vertical padding, and Logout gets min-height 44px. Desktop pointer layout is unchanged. Re-measured: 0 small taps on home, kanban and mentor-discovery. |
| R26 | **Overlap bug (mobile 390px):** `.ov-edge` (Live overview tab, bottom 92px, right) sat under `.pa-root` (Adiba presence, bottom 84px, right, z 9990, `pointer-events:none`). The avatar was drawn over the tab, and a tap on the avatar opened Live overview. | While presence is visible on mobile, the edge tab moves to right-middle, as on desktop. Verified: no overlap with presence or the decision slide, and the tab still receives the tap. A dragged inline position still takes precedence. |

## Loop round 13: avatar sprite for repeated lists; audit false positives

| # | Finding | Fix |
|---|---|---|
| R27 | The Chain feed (and running-by-team, scheduled, project running rows) rendered a **full inline avatar SVG per row**: about 75 nodes (defs, gradients, clipPath) and about 4KB each. Repeating a name also repeated the same gradient IDs in the DOM, which is invalid HTML. Chain main was **4,766 nodes** for 60 events. | These lists now use `avatarUse` (a shared `<symbol>` sprite plus `<use>`, 3 nodes per row), the same path Kanban already uses. All callers render inside `render()`, so the sprite always contains their defs. Chain main is **746 nodes (−84%)** and the page total went from 6,312 to 2,362. Live-update check: a new actor in a chain event gives 0 dangling `<use>`. |
| R28 | ui_audit "clipped" counted `.sr-only` labels, which are visually hidden by design: 4–5 false positives on every page. | The harness skips `.sr-only`. Real clipped text across 35 routes × 3 viewports: **0**. |

ui_audit: 0 errors, 0 overflow, 0 empty, 0 clipped. 3 small taps remain on mobile (down from about 50 before R25). JS 98/102.

## Loop round 14: Home closed heavy folds lazy

| # | Finding | Fix |
|---|---|---|
| R29 | Home "Running now" (a table of every running task) sits in a `<details>` fold that is **closed by default**, yet its body was always in the DOM: 2,608 hidden nodes parsed and styled on every Home render. | Closed `running` and `chain` folds render an empty `data-fold-lazy` body. Opening the fold (the toggle handler) calls `render()`, and the body comes from `state.homeFoldOpen`. Small strip folds stay eager, because existing tests rely on their content. The summary count is unchanged. Home default DOM went from **6,363 to 3,666**. Browser: open → 84 rows, re-render keeps them open, close then re-render → lazy again, 0 errors. `tests/test_home_fold_lazy.js`. |

## Round 15 (R30–R31) — Alerts paging + last mobile tap targets

**R30 Needs Action (Alerts) page paging.** `pageAlerts` rendered every
queue row (500-task mock: 195 rows × 2–3 icon buttons → main 4,157 nodes).
New `attentionListHtml(items,key)`: first `ATT_PAGE_SIZE`=40 rows, then
"Show N more" (+80) / "Show less", per-list state `state.attVisible`
(queue / snoozed / acked). **Critical rows are never hidden**: the queue is
severity-first, so the visible count is at least the critical prefix.
Heading counts stay the full total. Focus stays on the pager after a click.

| Alerts (500-task mock, 90 critical) | before | after |
|---|---|---|
| main DOM nodes | 4,157 | 1,541 |
| same-route re-render (ms, x10) | 32–48 | 16–41 (median ~21) |
| ui_audit desktop DOM | — | 3,089 |

**R31 last 3 mobile small taps.** Task-flow canvas zoom −/+ (30×44) and
the Office "licence text" inline link (75×16) → 44px min on
`max-width:760px` / `pointer:coarse`. ui_audit is now 0 errors, 0
overflow, 0 clipped, 0 empty, **0 small taps** (from ~50 at loop start).

Tests: `tests/test_attention_paging.js` (page boundary, critical >
page size, step/collapse, page wiring, click handler). JS suite 100/104;
the 4 failures are the known missing-binary-asset tests (O2).

## Round 16 (R32): scroll smoothness, root causes of stop-start scrolling

Alex reported that scrolling still stutters. Measured in headless Chromium on the 500-task mock, with a realistic wheel pattern of 6 bursts × 8 notches and 220ms pauses. Three causes were found:

1. **`html.is-scrolling` toggle** (old F4 / animation pause). The class was added to `<html>` on scroll start and removed 150ms after scroll stop, so it flipped on every wheel pause. Each flip triggered a full-document style recalc through `html.is-scrolling *`, which costs about 8ms with 5k nodes. Each flip also switched backdrop-filter on and off for every card, forcing a layer re-raster. In practice the old fix *caused* the stop-start feel. **Removed.** All infinite animations are opacity/transform only, so they run on the compositor and need no pause. The scroll listener now only stores the `lastScrollAt` timestamp, which the background-render deferral still uses.
2. **Five document-level `wheel` listeners with `{passive:false}`** (brain/org/kanban zoom plus two task-flow listeners). These make the compositor wait for the main thread on every wheel event across the whole page. They are now **element-scoped** through the `wheelZoom(sel, handler)` helper. Elements are bound on registration, in a microtask after every `render()`, and on `pointerover`; binding is idempotent per element and selector. The task-flow chunk receives the helper via `routeChunkDeps`. The gesture-block hash was updated with a documented reason.
3. **GPU work on every scroll frame:**
   - `background-attachment:fixed` on body in six theme rules. In Chrome this forces main-thread scrolling, which is worst on mobile where the document scrolls. The same gradient now lives on a fixed `body::before` layer (`background:inherit`), rasterized once.
   - `backdrop-filter` blur on `.card`, `.kcard`, `.kcol`, sticky kanban heads, org nodes, `.md-rank` and `.learn-band-icon`. These scroll over an already-smooth gradient, so the blur was invisible but recomputed every frame. Removed.
   - Fixed/sticky chrome over scrolling content: `.topbar`, `.bottom-nav`, `.decision-slide`, `.decision-pill` and `.pa-pill`. The `.pa-pill` also had an infinite opacity glow, so its blur recomputed even when idle. Their backgrounds were already 82–94% opaque. Blur was removed and opacity raised to 95–97%.

| 500-task mock, same wheel script | before | after |
|---|---|---|
| main-thread task time during scroll (home / alerts / timeline / chain) | 711 / 671 / 854 / 692 ms | 390 / 386 / 494 / 141 ms |
| style recalc during scroll | 130–258 ms | 23–76 ms |
| compositor DROPPED frames (alerts / timeline / chain) | 5–6 / 5–10 / 2–4 | 0–1 / 0 / 0 |
| wheel → scroll wall time for the same script (home) | ~3.8 s (blocked on JS) | ~3.3 s |
| visual diff, 6 configs (desktop/mobile, dark/light/black) | n/a | mean \|Δ\| < 0.5/255, 0 px Δ>24 |

Functional checks:
- Org and brain wheel zoom still work, including after a same-route re-render.
- An ordinary wheel over the page scrolls `main`.
- No page errors.

Tests:
- New `tests/test_scroll_smoothness.js`. It guards against document-level non-passive wheel or touch listeners, any `is-scrolling` toggle, and missing fixed-bg/blur overrides in both stylesheets. It also checks wheel binding behaviour.
- `test_dashboard_home_redesign`, `test_perf_phase1` and `test_dashboard_code_split` were updated to pin the new guarantees.
- JS suite 101/105; the 4 failures are the known missing-binary-asset tests (O2).
- ui_audit: 105 runs, all clean.

## Round 17 (R33): persistent avatar sprite (Org was the slowest route)

On the Org page the avatar `<defs>` sprite held **3,238 nodes**: 42 character avatars × ~77 SVG nodes each, three times the size of `main` (1,054). It was rebuilt as an HTML string on every render (`AVATAR_SPRITE.clear()` and then `sprite+html`). Every SSE render then re-parsed it, compared it with `outerHTML` and replaced it. Avatars are deterministic from the name, so the sprite is now **persistent**:
- It lives once in `<body>`, outside `#app`.
- It is append-only: `flushAvatarSprite()` runs synchronously before the DOM swap, plus in a microtask for any other render path.
- It is bounded by the number of distinct agent/team names.

The old region-swap sprite sync code is removed.

| 500-task mock | before | after |
|---|---|---|
| Org same-route re-render (steady) | 43–93 ms | 34–43 ms |
| route-switch p50 / p90 | 39–46 / 65–77 ms | 38 / 54 ms |
| dangling `<use>` refs (all routes; live new-team repro) | 0 | 0 |

Tests:
- `test_avatar_sprite_swap.js` was rewritten for the persistent sprite. It checks behaviour: dedupe, one batched append, only new symbols, and that the appended id matches the `<use>`.
- `superfast`, `kanban_flip` and `number_motion` now use the new render-line literal. The ordering they guard is unchanged.
- JS suite 101/105; the 4 failures are the known missing-asset tests.
- ui_audit: 0 issues.

## Round 18: "dashboard got slower?" Measured; sync regression restored

Alex reported that the dashboard felt slower after these edits. All four versions were benchmarked with one harness (500-task mock, min bundles served the way app.py serves them):

| | before PR #4 (a6d909a) | live main (9190037) | PR #6 head |
|---|---|---|---|
| route switch p50 / p90 | 48 / 77–87 ms | 33 / 50–53 ms | 29–32 / 46–61 ms |
| kanban / home re-render | 69–76 / 50–64 ms | 25–28 / 36–38 ms | 28–35 / 31–36 ms |
| timeline scroll main-thread task | 1.5–1.7 s | 0.63 s | 0.32–0.46 s |
| cold load median (8 runs) | — | 317–368 ms | 327–351 ms (noise) |
| FCP | — | 48 ms | 56–60 ms (+~10 ms, fixed bg layer) |

On this harness, the frontend on main is faster than before the review loop. If the live site feels slower, the cause is outside this harness. Candidates:
- Backend/payload latency, which is not mocked here.
- The sync commit below.

**Regression found:** `ebb1be0` (server→repo push-sync, "dashboard lag delta-render coalesce") kept the JS, but silently dropped several merged frontend fixes and tests:
- `.tl-more` pager CSS.
- The timeline status column, back to 90px (clipping).
- Mobile tap targets.
- The `.ov-edge` overlap fix.
- The ui_audit `.sr-only` skip.
- Seven tests: `home_fold_lazy`, `intl_fmt_cache`, `kanban_column_paging`, `kpis_memo`, `parked_reason_index`, `timeline_paging`, `verify_deploy_min`.

All of these are restored in PR #6 by merging main and resolving the conflicts. The delta-render coalesce itself is kept.

**For the dev agent:** the push-sync appears to commit a server copy that lags behind main for some files. This is the AGENTS.md "two-way sync" path. Please make it rebase-only, so it never deletes files that only main has.

## Round 19 (R34): live update no longer rebuilds an unchanged page + bell badge bug

**Rejected idea first.** I tried an icon `<use>` sprite for the learning page's 341 inline icons. Chrome clones a `<use>` shadow tree anyway, so 25-sample medians showed no gain (alerts was slightly worse). I reverted it and did not ship it.

**Root cause found by phase timing inside `render()`.** After a same-route render, the scroll-restore step cost 15–34 ms. Writing `scrollTop` forced a full layout because the whole `<main>` had just been replaced.

The region-swap compared the new HTML with the **live** region's `outerHTML`. Post-render code always mutates the live DOM:
- `layoutApply` sets `data-layout-*` and inserts control bars.
- `labelTableCells` sets `data-label`.
- Number motion and update fx also change it.

So the compare never matched. On every route, every SSE update replaced `<main>` even when the data was identical. That meant a full style recalc plus layout of 1–3k nodes.

**Fix:**
- Each inserted region remembers its *pristine* serialization (as rendered, before mutation), and the comparison uses that.
- A `MutationObserver` marks a region dirty on any change made outside render: a handler disabling a button, lazy fill, tween, details toggle. A dirty region is always replaced, exactly as before. Stopwatch ticks are ignored because they rebuild themselves from their attributes.
- `layoutApply` is not idempotent. For a kept `<main>` it is skipped only when its inputs (route prefs, desktop, dev mode) are unchanged. Office always gets a fresh `<main>`.
- Timeline bar `left`/`width` came from `Date.now()` at full float precision, so the HTML changed every millisecond. They are now rounded to 0.01% (sub-pixel).

**Bug fixed on the way:** the bell badge was read from the fragment after `<main>` had already moved out of it. As a result, every live update **removed the "99+" alert badge**. The screenshot diff against main shows exactly that badge as the only pixel difference.

Re-render (render() + layout, 25-sample median, 500-task mock):

| route | main 313b586 | R34 |
|---|---|---|
| learning | 33–39 ms | 13 ms |
| home | 40–41 ms | 15–16 ms |
| kanban | 29–32 ms | 16–21 ms |
| alerts | 15–18 ms | 10–15 ms |
| timeline | 17–26 ms | 14 ms |

Checks:
- A real data change (task title) shows up on kanban, timeline, home and alerts.
- Layout minimize/restore toggles without duplicate controls.
- A handler-mutated button is reset on the next render.
- Page errors: 0.
- ui_audit: 0 issues.
- JS suite 102/106; the 4 failures are the known missing-asset tests.
- New test: `tests/test_region_keep.js`.
