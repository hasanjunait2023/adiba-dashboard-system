/* Hermes UI proposal + Alex stale rule (2026-12-06): queued 0%
   task with no pickup 10m+ gets a visible NO PICKUP flag.
   node backend/tests/test_dashboard_no_pickup.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const T0 = Date.parse("2026-12-06T04:00:00Z");
const iso = ms => new Date(ms).toISOString();
const task = extra => Object.assign({
  task_key: "x", title: "X", status: "পাওয়া", progress_pct: 0,
  canonical_team: "Frontend Team", assignee_team: "Frontend Team",
  created_at: iso(T0 - 11 * 60 * 1000)}, extra || {});
assert(D.isNoPickupTask(task(), T0), "11m queued 0% flagged");
assert(!D.isNoPickupTask(task({created_at: iso(T0 - 5 * 60 * 1000)}), T0),
  "5m not yet flagged");
assert(!D.isNoPickupTask(task({progress_pct: 10}), T0),
  "progress means picked up");
assert(!D.isNoPickupTask(task({status: "চলছে"}), T0),
  "running uses stale flag, not pickup");
assert(!D.isNoPickupTask(task({is_ready: true}), T0),
  "ready backlog exempt");
assert(!D.isNoPickupTask(task({task_key: "stale-escalation-a"}), T0),
  "alarm-class exempt");
assert(D.pickupFlag(task(), T0).includes("NO PICKUP"), "badge text");
assert.strictEqual(D.pickupFlag(task({progress_pct: 10}), T0), "");
console.log("test_dashboard_no_pickup: PASS");
