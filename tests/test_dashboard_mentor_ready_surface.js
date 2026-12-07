/* Mentor-ready surface beside Ready label (2026-12-06):
   node backend/tests/test_dashboard_mentor_ready_surface.js
   Ready = all prepared backlog (is_ready); Mentor-ready =
   Mentor 01/02/03 chain auto-permitted only (backend
   mentor_ready_count, idle1054 equivalence). Difference must
   be visible with reason on one surface; aggregate absent =
   UNKNOWN, never invented from capped payload. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const src = fs.readFileSync(
  path.join(__dirname, "../api/dashboard.js"), "utf8");

/* boardTotals carries mentor_ready_count from headline, with
   team_work_stats fallback (same pick rule as ready_count). */
let agg = D.boardTotals({tenant_view: "adiba", tasks: [],
  headline_counts: [{tenant_id: "adiba", total_tasks: 100,
    ready_count: 4, mentor_ready_count: 3}],
  team_work_stats: []});
assert.strictEqual(agg.ready, 4, "ready from headline");
assert.strictEqual(agg.mentorReady, 3, "mentorReady from headline");

agg = D.boardTotals({tenant_view: "adiba", tasks: [],
  headline_counts: [],
  team_work_stats: [{tenant_id: "adiba", canonical_team: "Backend Team",
    total_tasks: 100, ready_count: 4, mentor_ready_count: 3}]});
assert.strictEqual(agg.mentorReady, 3, "mentorReady team fallback");

/* kpis: aggregate value flows through; no aggregate = null. */
let k = D.kpis({tenant_view: "adiba", tasks: [],
  headline_counts: [{tenant_id: "adiba", total_tasks: 100,
    ready_count: 4, mentor_ready_count: 3}],
  team_work_stats: []});
assert.strictEqual(k.ready, 4);
assert.strictEqual(k.mentorReady, 3);
k = D.kpis({tasks: []});
assert.strictEqual(k.mentorReady, null,
  "no aggregate -> UNKNOWN, not invented");

/* Compact English note with the difference reason. */
assert.strictEqual(D.mentorReadyNote({ready: 4, mentorReady: 3}),
  "Mentor-ready 3 of 4 Ready \u00b7 1 non-mentor/held");
assert.strictEqual(D.mentorReadyNote({ready: 3, mentorReady: 3}),
  "Mentor-ready 3 (all Ready)");
assert.strictEqual(D.mentorReadyNote({ready: 2, mentorReady: 3}),
  "Mentor-ready 3 \u00b7 Ready 2 (chain-only 1)");
assert.strictEqual(D.mentorReadyNote({ready: 4, mentorReady: null}),
  "Mentor-ready UNKNOWN");
assert(D.mentorReadySpan({ready: 4, mentorReady: 3})
  .includes("Difference = non-mentor Ready or held mentor work"),
  "tooltip explains the difference");

/* Surfaces beside the Ready label: Home KPI delta, Status
   funnel Ready row, flow-health footer. */
/* Homepage polish (Alex 2026-12-06 23:23): duplicate KPI card
   বাদে compact totals strip — Ready cell-এ mentor-ready একই। */
assert(src.includes("<b>${k.ready}</b><small>is_ready, all waiting statuses · ${mentorReadySpan(k)}</small>"),
  "Home totals Ready cell shows mentor-ready beside Ready");
assert(src.includes('["Ready backlog (is_ready, all waiting statuses)",k.ready,"",mentorReadyNote(k)]'),
  "Status funnel Ready row carries mentor-ready note");
assert(src.includes("Ready ${k.ready} (${mentorReadySpan(k)})"),
  "flow-health footer shows mentor-ready beside Ready");

console.log("mentor-ready surface: all assertions PASS");
