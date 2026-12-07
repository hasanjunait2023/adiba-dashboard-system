/* New tasks by hour (Home, above Needs Action) —
   node backend/tests/test_dashboard_hourly_new_tasks.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
// 2026-12-05T15:34Z = 21:34 Asia/Dhaka
const now = Date.parse("2026-12-05T15:34:00Z");
const task = (key, iso, extra) => Object.assign({
  task_key: key, title: "Task " + key, status: "চলছে",
  assignee_team: "Frontend Team", created_at: iso,
  updated_at: iso, gate: "none", receipts: 0,
}, extra || {});
const data = {
  hourly_new_tasks: [
    task("this-hour-1", "2026-12-05T15:10:00Z"),          // 21:10 Dhaka
    task("this-hour-2", "2026-12-05T15:00:00Z"),          // 21:00 boundary
    task("prev-hour", "2026-12-05T14:59:59Z"),            // 20:59 Dhaka
    task("three-ago", "2026-12-05T12:05:00Z"),            // 18:05 Dhaka
    task("outside-6h", "2026-12-05T09:00:00Z"),           // 15:00, in 24h
    task("future", "2026-12-05T16:00:00Z"),               // ignored
    task("xss", "2026-12-05T15:20:00Z",
         {title: "<script>alert(1)</script>"}),
  ],
  tasks: [], decision_requests: [], receipts: [], blockers: [],
  decision_responses: [], device_metrics: [], mentor_gates: [],
  attention_actions: [], chain_events: [], journal_agg: [],
  engines: [], mentors: [],
};

const r = D.hourlyNewTasks(data, now, 6);
assert.strictEqual(r.buckets.length, 6, "6 hour buckets");
assert.strictEqual(r.exact, true);
assert.strictEqual(r.buckets[0].tasks.length, 3, "this hour: 21:00-21:59");
assert.strictEqual(r.buckets[0].tasks[0].task_key, "xss",
                   "newest first inside hour");
assert.strictEqual(r.buckets[1].tasks.length, 1, "20:00 hour");
assert.strictEqual(r.buckets[2].tasks.length, 0, "19:00 empty");
assert.strictEqual(r.buckets[3].tasks.length, 1, "18:00 hour");
assert.strictEqual(r.total24, 6, "24h total excludes future");
assert.ok(!JSON.stringify(r.buckets).includes("outside-6h"),
          "older than 6h not in buckets");
assert.ok(D.hourlyLabel(r.buckets[0], now).startsWith("This hour · 9:00"),
          "current hour label Dhaka: " + D.hourlyLabel(r.buckets[0], now));
assert.ok(D.hourlyLabel(r.buckets[1], now).startsWith("8:00"),
          "prev hour label: " + D.hourlyLabel(r.buckets[1], now));

// Card render: English, honest empty state, XSS escaped, 24h total
const html = D.hourlyNewTasksCard(data, now);
assert.ok(html.includes("New tasks by hour"));
assert.ok(html.includes("6 created in the last 24 hours"));
assert.ok(html.includes("No new tasks created in this hour."));
assert.ok(html.includes("&lt;script&gt;"), "title escaped");
assert.ok(!html.includes("<script>alert"), "no raw script");
assert.ok(html.includes('data-task="this-hour-1"'), "click opens task");
assert.ok(html.includes("Running"), "status label in English");

// Fallback: old payload without hourly_new_tasks uses D.tasks,
// and must not claim an exact 24h total
const legacy = {...data, hourly_new_tasks: undefined,
                tasks: data.hourly_new_tasks};
const r2 = D.hourlyNewTasks(legacy, now, 6);
assert.strictEqual(r2.exact, false);
assert.strictEqual(r2.buckets[0].tasks.length, 3, "fallback grouping");
assert.ok(!D.hourlyNewTasksCard(legacy, now)
             .includes("created in the last 24 hours"),
          "fallback hides inexact 24h total");

// More than 5 in one hour: cap list, show remainder honestly
const many = {...data, hourly_new_tasks: Array.from({length: 8}, (_, i) =>
  task("bulk-" + i, "2026-12-05T15:0" + i + ":00Z"))};
const manyHtml = D.hourlyNewTasksCard(many, now);
assert.ok(manyHtml.includes("+3 more created in this hour"));
assert.ok(manyHtml.includes("8 new"), "count pill shows full count");

// Home order (Alex 2026-12-06 22:23): hourly minimized dropdown
// below Needs Action.
const home = D.pageHome(data);
const iHourly = home.indexOf("hourly-card");
const iNeeds = home.indexOf("needs-card");
assert.ok(iHourly > -1 && iNeeds > -1, "both sections on Home");
assert.ok(iNeeds < iHourly, "hourly minimized below Needs Action");

console.log("PASS test_dashboard_hourly_new_tasks");
