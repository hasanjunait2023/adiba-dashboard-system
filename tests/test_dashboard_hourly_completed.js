/* Completed by hour (Home, beside New tasks by hour) —
   node backend/tests/test_dashboard_hourly_completed.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
// 2026-12-05T17:34Z = 23:34 Asia/Dhaka
const now = Date.parse("2026-12-05T17:34:00Z");
const task = (key, completed, extra) => Object.assign({
  task_key: key, title: "Task " + key, status: "সম্পন্ন",
  assignee_team: "Frontend Team",
  created_at: "2026-12-05T10:00:00Z",
  started_at: "2026-12-05T16:04:00Z",   // 22:04 Dhaka
  completed_at: completed, updated_at: completed,
  gate: "none", receipts: 1,
}, extra || {});
const data = {
  hourly_new_tasks: [],
  hourly_completed_tasks: [
    task("this-hour-1", "2026-12-05T17:10:00Z"),       // 23:10 Dhaka
    task("this-hour-2", "2026-12-05T17:00:00Z"),       // 23:00 boundary
    task("prev-hour", "2026-12-05T16:59:59Z"),         // 22:59 Dhaka
    task("three-ago", "2026-12-05T14:05:00Z"),         // 20:05 Dhaka
    task("outside-6h", "2026-12-05T11:00:00Z"),        // 17:00, in 24h
    task("future", "2026-12-05T18:00:00Z"),            // ignored
    task("xss", "2026-12-05T17:20:00Z",
         {title: "<script>alert(1)</script>"}),
    task("no-started", "2026-12-05T17:05:00Z",
         {started_at: null,
          created_at: "2026-12-05T16:05:00Z"}),        // took 1h from created
  ],
  tasks: [], decision_requests: [], receipts: [], blockers: [],
  decision_responses: [], device_metrics: [], mentor_gates: [],
  attention_actions: [], chain_events: [], journal_agg: [],
  engines: [], mentors: [],
};

const r = D.hourlyCompletedTasks(data, now, 6);
assert.strictEqual(r.buckets.length, 6, "6 hour buckets");
assert.strictEqual(r.exact, true);
assert.strictEqual(r.buckets[0].tasks.length, 4, "this hour: 23:00-23:59");
assert.strictEqual(r.buckets[0].tasks[0].task_key, "xss",
                   "newest completed first inside hour");
assert.strictEqual(r.buckets[1].tasks.length, 1, "22:00 hour");
assert.strictEqual(r.buckets[2].tasks.length, 0, "21:00 empty");
assert.strictEqual(r.buckets[3].tasks.length, 1, "20:00 hour");
assert.strictEqual(r.total24, 7, "24h total excludes future");
assert.ok(!JSON.stringify(r.buckets).includes("outside-6h"),
          "older than 6h not in buckets");

// Card render: English, honest empty state, XSS escaped, 24h total,
// completed time + duration, click opens task modal
const html = D.hourlyCompletedCard(data, now);
assert.ok(html.includes("Completed by hour"));
assert.ok(html.includes("7 completed in the last 24 hours"));
assert.ok(html.includes("No tasks completed in this hour."));
assert.ok(html.includes("&lt;script&gt;"), "title escaped");
assert.ok(!html.includes("<script>alert"), "no raw script");
assert.ok(html.includes('data-task="this-hour-1"'), "click opens task");
assert.ok(html.includes("4 done"), "count pill");
assert.ok(html.includes("11:10 PM"), "completed time Dhaka: " + html);
assert.ok(/Took /.test(html), "duration shown");
assert.ok(html.includes("Frontend Team"), "team shown");

// Duration basis honesty: started_at preferred, created_at fallback
const durStarted = D.hourlyDurationHtml(
  task("d1", "2026-12-05T17:04:00Z"), now);   // 1h after started
assert.ok(/Took (01:00:00|1h 0m)/.test(durStarted),
          "duration from started_at: " + durStarted);
const durCreated = D.hourlyDurationHtml(
  task("d2", "2026-12-05T17:05:00Z",
       {started_at: null, created_at: "2026-12-05T16:05:00Z"}), now);
assert.ok(/Took (01:00:00|1h 0m)/.test(durCreated),
          "duration from created_at fallback: " + durCreated);
assert.strictEqual(D.hourlyDurationHtml(
  task("d3", "2026-12-05T15:00:00Z"), now), "",
  "completed before start: no invented duration");

// Fallback: old payload without hourly_completed_tasks uses done
// D.tasks only, and must not claim an exact 24h total
const legacy = {...data, hourly_completed_tasks: undefined,
  tasks: data.hourly_completed_tasks.concat([
    task("still-running", "2026-12-05T17:15:00Z", {status: "চলছে"}),
    task("done-no-ts", null)])};
const r2 = D.hourlyCompletedTasks(legacy, now, 6);
assert.strictEqual(r2.exact, false);
assert.strictEqual(r2.buckets[0].tasks.length, 4,
                   "fallback grouping, running/no-ts excluded");
assert.ok(!D.hourlyCompletedCard(legacy, now)
             .includes("completed in the last 24 hours"),
          "fallback hides inexact 24h total");

// More than 5 in one hour: cap list, show remainder honestly
const many = {...data, hourly_completed_tasks: Array.from(
  {length: 8}, (_, i) => task("bulk-" + i, "2026-12-05T17:0" + i + ":00Z"))};
const manyHtml = D.hourlyCompletedCard(many, now);
assert.ok(manyHtml.includes("+3 more completed in this hour"));
assert.ok(manyHtml.includes("8 done"), "count pill shows full count");

// Home (Alex 2026-12-06 22:23): hourly pair minimized in dropdown
// below Needs Action; pair still wraps New then Completed inside.
const home = D.pageHome(data);
const iPair = home.indexOf("hourly-pair");
const iNew = home.indexOf("New tasks by hour", iPair);
const iDone = home.indexOf("Completed by hour", iPair);
const iNeeds = home.indexOf("needs-card");
assert.ok(iPair > -1 && iNew > iPair && iDone > iNew,
          "pair wraps New then Completed");
assert.ok(home.includes("home-fold") && iNeeds < iPair,
  "hourly pair minimized below Needs Action");

console.log("PASS test_dashboard_hourly_completed");
