# Findings Reconciled (Phase 0, 2026-12-07)

Plan: `docs/PERFORMANCE-REARCHITECTURE-PLAN.md` (ece6292). Alex direction
2026-12-07 15:37: all phases parallel, no Mama gate for this program,
checker team verification only. Trading/Demo untouched, Demo LOCKED.

Measured at main b0dea4b: dashboard.js 848,208 B raw / 245,786 gz;
dashboard.css 372,581 / 84,975 gz; app.py 445,900 B; backdrop-filter 41;
box-shadow 239; infinite animations 17; content-visibility 8;
data-* attributes 198 distinct; addEventListener 71; innerHTML 25;
setInterval 6; z-index distinct 29; !important 39; hex colors 269
distinct; inline style= 186; button without type ~123; migrations 212
sql, PARTITION BY 0; endpoints path== 63 + 4 startswith prefixes;
hash routes 22.

Live server baseline (2026-12-07 ~15:09, Prometheus): API p50 10-25ms,
p95 50-100ms, avg 27.6ms, wire ~0.65MB brotli per dashboard payload.
Lag is client-side, not server.

## F1-F14

| ID | Verdict | Evidence |
|---|---|---|
| F1 full-DOM replace | CONFIRMED | #app.innerHTML whole shell; slide/stopwatch trigger REFUTED (element-only) |
| F2 parse+stringify | PARTIAL | payloadSignature stringifies whole payload, twice if changed; wire 0.65MB br measured, raw exact UNKNOWN, phone cost UNKNOWN |
| F3 monolith no build | CONFIRMED | sizes above, no minify/tree-shake |
| F4 CSS paint | CONFIRMED | 41/239/17 counts above |
| F5 timers | PARTIAL | 6 setInterval; slide/stopwatch full-render REFUTED |
| F6 virtualization | PARTIAL | content-visibility 8 places, no true virtualization |
| F7 snapshot-refetch | CONFIRMED | SSE tenant:table:op:key, no version, debounced full fetch |
| F8 one payload | CONFIRMED | single /api/v1/dashboard |
| F9 no ETag JSON | CONFIRMED | static only |
| F10 stdlib server | PARTIAL | true, but live API fast; not current bottleneck |
| F11 app.py monolith | CONFIRMED | 445,900 B |
| F12 request aggregation | CONFIRMED code | hourly/headline counts in app.py; 10M EXPLAIN pending Phase 2 |
| F13 board_task_overview | CONFIRMED code | window + per-row subquery; plan check pending |
| F14 partition/rollup | CONFIRMED | PARTITION BY 0 in migrations |

## FE1-FE14

CONFIRMED: FE4 Brain crash guard absent, FE5 z-index 29 distinct +
39 !important, FE6 undefined tokens with divergent fallbacks, FE14
4 JS tests fail on missing binary assets (88/92).
PARTIAL (mock-data Chromium audit, re-verify on staging/auth):
FE1 floating collision, FE2 overview clip, FE3 kanban clip, FE7
breakpoints, FE8 typography, FE9 image fallback (live assets exist),
FE10 tap targets, FE11 count mismatch, FE12 render 59-124ms mock,
FE13 inline style 186 / button type ~123 counted here.

## Decisions (checker-verified, no Mama gate per Alex 15:37)

Phase 1 now: main-only render, SSE version/ETag kill stringify,
backdrop-filter out of scroll areas, content-visibility widen,
FE1/FE4/FE9/FE11/FE14 fixes, Codex perf/live-scroll staging batch.
Phase 2 parallel: change_log delta + Last-Event-ID, per-route slices
+ keyset, denormalize + rollups, tenant-leading indexes, partitioning
per table (audit_log separate design, chain must not break).
Phase 3/4 parallel scaffold: Go gateway + React route-by-route behind
parity matrix; switch only verified routes. Budgets: INP p75 <100ms,
LCP warm <1.0s as targets, measured before/after every PR.
