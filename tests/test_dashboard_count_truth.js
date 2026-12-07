/* Count truth test — Alex 2026-12-06 02:29 +06: Done Today
   350→221 হুট করে কমে গেছে, Running Now-ও কমেছে।
   Root cause: tasks payload per-tenant 500 cap (updated_at DESC);
   todayStrip/kpis ওই capped payload গুনত, তাই নতুন update এলে
   আজকের সম্পন্ন/চলমান কাজ window-এর বাইরে পড়ে সংখ্যা কমত।
   Fix: সংখ্যা backend team_work_stats aggregate থেকে (cap-proof),
   payload শুধু detail তালিকার জন্য। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const now = Date.parse("2026-12-06T02:29:00+06:00");
const iso = ms => new Date(ms).toISOString();

/* Capped payload: মাত্র 2 task দেখা যাচ্ছে (1 running, 1 done
   today), কিন্তু আসল DB aggregate অনেক বড়। */
const data = {
  tenant_view: "adiba",
  tasks: [
    {task_key:"r1", title:"Running one", status:"চলছে",
     assignee_team:"Frontend", tenant_id:"adiba",
     updated_at:iso(now-60e3), created_at:iso(now-3600e3),
     gate:"none", receipts:0, progress_pct:40},
    {task_key:"d1", title:"Done one", status:"সম্পন্ন",
     assignee_team:"Backend", tenant_id:"adiba",
     updated_at:iso(now), created_at:iso(now-7200e3),
     completed_at:iso(now-600e3), gate:"none", receipts:0,
     progress_pct:100, evidence_link:"ev.md"}],
  team_work_stats: [
    {tenant_id:"adiba", canonical_team:"Frontend Team",
     total_tasks:500, queue_tasks:10, actionable_queue_tasks:7,
     awaiting_count:3, alarm_tasks:2,
     delivered_today:200, running_count:30, verification_count:3,
     blocked_count:1, scheduled_count:4, incoming_today:120,
     done_count:450, parked_count:20, ready_count:3,
     justified_wait_tasks:6, recurring_active_count:2,
     mama_open_count:2},
    {tenant_id:"adiba", canonical_team:"Backend Team",
     total_tasks:400, queue_tasks:5, actionable_queue_tasks:4,
     awaiting_count:1, alarm_tasks:1,
     delivered_today:150, running_count:28, verification_count:2,
     blocked_count:1, scheduled_count:2, incoming_today:90,
     done_count:370, parked_count:37, ready_count:0,
     justified_wait_tasks:5, recurring_active_count:1,
     mama_open_count:1},
    /* অন্য tenant-এর row adiba view-তে মিশবে না */
    {tenant_id:"zara", canonical_team:"Zara Team",
     total_tasks:999, queue_tasks:99, alarm_tasks:9,
     delivered_today:999, running_count:99, verification_count:9,
     blocked_count:9, scheduled_count:9, incoming_today:999,
     done_count:999, parked_count:99, ready_count:9,
     mama_open_count:9}],
  decision_requests:[], spaces:[], chat_threads:[],
  receipts:[], blockers:[], subtasks:[], chain_events:[],
  attention_actions:[], mentor_gates:[], device_metrics:[]};

const k = D.kpis(data, now);
assert.strictEqual(k.total, 900, "total from aggregate, not capped payload");
assert.strictEqual(k.running, 58, "running from aggregate");
assert.strictEqual(k.verify, 5, "verification from aggregate");
assert.strictEqual(k.done, 820, "done total from aggregate");
assert.strictEqual(k.blocked, 2, "blocked from aggregate");
assert.strictEqual(k.parked, 57, "parked from aggregate");
assert.strictEqual(k.ready, 3, "ready from aggregate");
assert.strictEqual(k.waiting, 11, "actionable queue from aggregate (04:32)");
assert.strictEqual(k.awaiting, 4, "awaiting approval separate, not queue");
assert.strictEqual(k.doneToday, 350, "done today from aggregate (Dhaka date)");
assert.strictEqual(k.mamaOpen, 3, "mama gate open from aggregate");
/* QG শর্ত ২ (2026-12-06): fixture owner-এর নতুন aggregate
   field-এর সঙ্গে হালনাগাদ — justified wait ও recurring। */
assert.strictEqual(k.justifiedWait, 11,
  "justified wait from aggregate fixture field");
assert.strictEqual(k.recurringActive, 3,
  "recurring active from aggregate fixture field");

const strip = D.todayStrip(data, now);
assert(strip.includes(">58<"), "strip Running tasks = aggregate 58");
assert(strip.includes(">350<"), "strip Done today = aggregate 350, not 221/1");
assert(strip.includes(">3<"), "strip Mama gate = aggregate 3");

/* Aggregate না থাকলে (পুরনো payload/fixture) payload হিসাবেই
   fallback — সংখ্যা বানানো নয়। */
const bare = {tasks:data.tasks, decision_requests:[], blockers:[]};
const kb = D.kpis(bare, now);
assert.strictEqual(kb.total, 2, "fallback total from payload");
assert.strictEqual(kb.running, 1, "fallback running from payload");
assert.strictEqual(kb.doneToday, 1, "fallback done today from payload");

console.log("COUNT_TRUTH_TEST_OK");
