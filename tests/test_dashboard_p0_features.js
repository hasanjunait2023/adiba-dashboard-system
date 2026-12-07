/* Dashboard P0 features test — node backend/tests/test_dashboard_p0_features.js
   Today/Focus strip, Ctrl+K palette index, task detail drawer. */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const now = Date.parse("2026-12-05T08:30:00Z");
const iso = ms => new Date(ms).toISOString();
const data = {tasks:[
  {task_key:"a", title:"Alpha running", status:"চলছে", assignee_team:"Frontend",
   updated_at:iso(now-600e3), created_at:iso(now-3600e3), gate:"mama",
   receipts:1, progress_pct:40, evidence_link:"report.md"},
  {task_key:"b", title:"Beta done", status:"সম্পন্ন", assignee_team:"Backend",
   updated_at:iso(now), created_at:iso(now-7200e3),
   completed_at:iso(now-600e3), gate:"none", receipts:0,
   progress_pct:100, evidence_link:"ev.md"}],
 decision_requests:[{request_key:"d1", title:"Tier C thing", status:"pending",
   tier:"tier_c", created_at:iso(now-3600e3)}],
 spaces:[{space_key:"mentor-01", name:"Mentor 01"}],
 chat_threads:[{thread_key:"mama", title:"Mama"}],
 receipts:[], blockers:[], subtasks:[],
 chain_events:[{task_key:"a", from_actor:"Adiba", to_actor:"Frontend",
   event_type:"dispatch", occurred_at:iso(now)}],
 attention_actions:[], mentor_gates:[], device_metrics:[]};

const strip = D.todayStrip(data, now);
assert(strip.includes("Today / Focus"), "strip head");
assert(strip.includes("Decisions for Alex"), "decision chip");
assert(strip.includes("Mama gate"), "mama chip");
assert(strip.includes("Done today"), "done chip");

let items = D.paletteItems(data, "alpha");
assert.strictEqual(items.length, 1, "palette filters to task");
assert.strictEqual(items[0].act.type, "task");
assert.strictEqual(items[0].act.key, "a");
items = D.paletteItems(data, "mentor");
assert(items.some(i => i.kind === "Mentor project"), "palette finds mentor project");
items = D.paletteItems(data, "");
assert(items.length > 5 && items.length <= 12, "palette default capped");

const drawer = D.taskModal(data, "a");
assert(drawer.includes("task-drawer"), "drawer markup");
assert(drawer.includes("Next action"), "drawer next action");
assert(drawer.includes("report.md"), "drawer evidence");
assert(drawer.includes("Chain"), "drawer chain");

console.log("P0_FEATURES_TEST_OK");
