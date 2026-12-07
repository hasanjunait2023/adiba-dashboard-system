/* Needs Action lifecycle UI test — node backend/tests/test_dashboard_attention.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const now = Date.parse("2026-12-05T08:20:00Z");
const iso = ms => new Date(ms).toISOString();
const base = {
  tasks: [
    {task_key:"stale-1", title:"Stale task", status:"চলছে",
     assignee_team:"Planning", updated_at:iso(now-3*3600e3),
     created_at:iso(now-5*3600e3), gate:"none", receipts:0},
    {task_key:"blocked-1", title:"Blocked task", status:"blocked",
     assignee_team:"Backend", updated_at:iso(now-3600e3),
     created_at:iso(now-5*3600e3), gate:"none", receipts:0},
  ],
  decision_requests: [
    {request_key:"dec-tier", title:"Tier C decision", status:"pending",
     tier:"tier_c", created_at:iso(now-3600e3)},
  ],
  receipts: [], blockers: [], decision_responses: [],
  device_metrics: [{device_key:"new_vps", label:"New VPS", online:true,
                    checked_at:iso(now)}],
  mentor_gates: [], attention_actions: [],
};

// Baseline: 3 items, critical decision first
let q = D.attentionQueue(base, now);
assert.strictEqual(q.length, 3, "baseline 3 items");
assert.strictEqual(q[0].severity, "critical");

// Acknowledge (Alex 2026-12-05 18:15): leaves active count/queue,
// visible in Acknowledged section with Undo; work itself not resolved
let d2 = {...base, attention_actions:[
  {item_id:"task:stale-1", state:"acknowledged",
   acknowledged_at:iso(now), acknowledged_by:"Alex"}]};
q = D.attentionQueue(d2, now);
assert.strictEqual(q.length, 2, "ack leaves active count");
assert.ok(!q.some(i=>i.id==="task:stale-1"), "acked not in active queue");
const ackedList = D.acknowledgedAttention(d2, now);
assert.strictEqual(ackedList.length, 1, "acknowledged list has it");
const acked = ackedList[0];
assert.ok(acked.acknowledgedAt, "ack state merged");
assert.ok(D.attentionRow(acked).includes("Acknowledged"), "ack badge");
assert.ok(D.attentionRow(acked).includes("Undo ack"), "undo offered");
assert.ok(D.pageAlerts(d2, now).includes("Acknowledged"), "alerts ack section");
assert.ok(D.pageAlerts(d2, now).includes("Acknowledged <span class=\"hint\">(1)"),
          "alerts acknowledged section count");
// Undo ack (clear) returns it to active queue
let d2b = {...base, attention_actions:[]};
assert.strictEqual(D.attentionQueue(d2b, now).length, 3,
                   "clear/undo returns to active");

// Snooze future: hidden from active, present in snoozed list
let d3 = {...base, attention_actions:[
  {item_id:"task:blocked-1", state:"snoozed",
   snoozed_until:iso(now+4*3600e3), snoozed_by:"Alex"}]};
q = D.attentionQueue(d3, now);
assert.strictEqual(q.length, 2, "snoozed hidden from active");
assert.ok(!q.some(i=>i.id==="task:blocked-1"));
const sn = D.snoozedAttention(d3, now);
assert.strictEqual(sn.length, 1, "snoozed list has it");
assert.ok(D.attentionRow(sn[0]).includes("Unsnooze"), "unsnooze offered");
assert.ok(D.pageAlerts(d3, now).includes("Snoozed"), "alerts page snoozed section");

// Snooze expired: returns automatically
let d4 = {...base, attention_actions:[
  {item_id:"task:blocked-1", state:"snoozed",
   snoozed_until:iso(now-1000), snoozed_by:"Alex"}]};
q = D.attentionQueue(d4, now);
assert.strictEqual(q.length, 3, "expired snooze returns");
assert.strictEqual(D.snoozedAttention(d4, now).length, 0);

// Critical: no snooze buttons, ack still offered
const crit = D.attentionQueue(base, now)[0];
const critHtml = D.attentionRow(crit);
assert.ok(!critHtml.includes('data-attention="snooze"'),
          "critical cannot be snoozed");
assert.ok(critHtml.includes('data-attention="acknowledge"'),
          "critical can be acknowledged");

// Non-critical: snooze 4h/24h offered (blocked-1 is high; stale-1
// at 3h is STALE L3 critical, so it correctly has no snooze)
const staleHtml = D.attentionRow(
  D.attentionQueue(base, now).find(i=>i.id==="task:blocked-1"));
assert.ok(staleHtml.includes('data-hours="4"'));
assert.ok(staleHtml.includes('data-hours="24"'));

// Settings deploy-hash card renders hashes
const settings = D.pageSettings({...base, generated_at:iso(now),
  deploy:{files:{"app.py":{sha256:"a".repeat(64),bytes:41026},
                 "dashboard.js":{sha256:"b".repeat(64),bytes:161806},
                 "dashboard.css":{sha256:"c".repeat(64),bytes:62637},
                 "dashboard.html":{sha256:"d".repeat(64),bytes:817}}}});
assert.ok(settings.includes("Deploy version"), "deploy card present");
assert.ok(settings.includes("aaaaaaaaaaaa"), "short hash shown");
assert.ok(settings.includes("b".repeat(64)), "full hash in title");

console.log("dashboard attention lifecycle: ALL PASS");

// Regression (frontend audit 2026-12-05 18:23): parked != blocked.
// Mobile hero/chips must not label blocked+parked as plain "Blocked"
// (Boss saw "11 BLOCKED" while blocked=0, parked=11).
const src = require("fs").readFileSync(
  require("path").join(__dirname, "../api/dashboard.js"), "utf8");
assert.ok(!src.includes('[k.blocked+k.parked,"Blocked"]'),
          "parked must not be labelled Blocked");
assert.ok(src.includes('[k.blocked+k.parked,"Blocked/Parked"]'),
          "blocked+parked labelled honestly");
console.log("blocked/parked label regression: PASS");
