# Adiba dashboard performance plan

Baseline commit `96f0ce4`. The first patch targets the flat JavaScript frontend. The deployed database, media assets, network and phone were outside this measurement.

## Findings and first patch

- Dashboard refreshes compare a signature but still replace the entire app when data changes. Previously the second 200 ms scroll timer painted unconditionally. The scheduler now checks the latest scroll time at each wake-up, uses the most recent state, and allows a foreground render to consume pending work. The existing 180 ms quiet window and 1.5 s freshness cap are preserved. Longer gestures can still overlap a full paint.
- The dashboard's nine preference consumers now share an in-flight GET and parsed response. POSTs, individual pending changes and retries retain their own logic.
- Unchanged dashboard snapshots skip task/decision/blocker diff construction. A batch of changed tasks indexes mounted task links in one traversal. Automatic decision-card rotation and minimization replace only that card.
- Timeline renders all supplied tasks. Audit renders all supplied audit records. On those routes scrolling to the bottom does not itself fetch another page. Other routes can issue their own requests through refreshPageLoader; profile the affected route before attributing a stall to PostgreSQL.

## Verification

Run `node tests/test_dashboard_live_scroll_scheduler.js` and the dashboard JS suite. The scheduler test exercises the load path, request count, continuous scroll, final state and maximum wait. In a local Chromium mobile viewport (390 × 844), 300 synthetic Timeline rows, one changed task, reduced motion and synthetic scroll events every 40 ms, the baseline replaced the app during the gesture and the patch updated after it. Both displayed the new title. The fixture does not measure real touchscreen FPS or network latency.

## Next work in order

1. Record cold and warm loads on the actual Android device for Home, Kanban and the reported slow route. Repeat the same 30-second scroll with live traffic enabled and paused. Record response bytes, API p50/p95, first usable content, frame intervals, main-thread tasks over 50 ms and time from event receipt to visible data. Compare the same account and volume.
2. Keep the route shell and scroll container mounted. Start with the slowest measured list. Patch rows by tenant plus record key. Reconcile insertions, deletions and reordering while preserving focused controls, drafts, sticky columns and scroll anchor. Test an event burst during a long gesture and a reconnect requiring a full snapshot. Keep full rendering for navigation until each route passes parity checks.
3. If row creation/layout still dominates, window that list or progressively mount rows with overscan. Validate variable row heights, keyboard navigation, search, row counts and focus. For routes that actually load more data, start the next request before the end and deduplicate in-flight requests. If history beyond the delivered sample is required, implement cursor paging with a unique tiebreaker and matching access-scoped index.
4. If cold start or API time dominates, profile fetch_dashboard, the response-cache hit/miss path and route-specific loaders separately. Review expensive SQL with representative plans on staging. Split noncritical route code or payload fields based on the waterfall. Preserve authorization boundaries, totals and reconnect recovery.
5. Proposed release checks on a representative 60 Hz device: first usable content within 2.5 s on the agreed mobile network, p95 frame interval within 20 ms during steady scrolling, and the newest state visible within 2 s after receipt under the agreed fixture. Report repeat runs and budget exceptions. These are targets, not production measurements.

Review on staging with deploy-time assets restored, run the four asset-dependent tests, and compare against the baseline before production rollout.
