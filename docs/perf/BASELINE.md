# Baseline (Phase 0, 2026-12-07)

| Metric | Baseline | Source |
|---|---|---|
| dashboard.js | 848,208 B raw / 245,786 gz | main b0dea4b |
| dashboard.css | 372,581 B raw / 84,975 gz | main b0dea4b |
| app.py | 445,900 B | main b0dea4b |
| API p50 / p95 / avg | 10-25ms / 50-100ms / 27.6ms | live Prometheus ~15:09 |
| Dashboard payload wire | ~0.65MB brotli avg | 710.8MB / 1087 req |
| Render (mock payload) | home 96ms, kanban 86-124ms, org 74ms, timeline 59ms | plan FE12, re-measure pending |
| JS tests | 88/92 (4 missing binary assets) | perf/live-scroll analysis |
| Routes / endpoints | 22 hash routes / 63+4 endpoints | FEATURE-PARITY.md extract |
| Web Vitals LCP/INP/CLS | NOT_CHECKED yet | harness work in flight, no invented numbers |

Targets (plan section 4): LCP warm <1.0s, cold <2.0s, INP p75 <100ms,
CLS <0.05, scroll 60fps no long task >50ms, initial JS <=150KB br,
API cache-hit p95 <10ms, write-to-visible p95 <300ms.
Every phase PR reports before/after against this file.
