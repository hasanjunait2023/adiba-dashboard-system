/* Decision slide corner test —
   node backend/tests/test_dashboard_decision_slide.js
   Alex 2026-12-05 ~16:09: pending decision right corner-এ slide,
   Adiba avatar prompt, Approve/Acknowledge, dismiss/snooze,
   critical আলাদা (no snooze)। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const now = Date.now();
const iso = ms => new Date(ms).toISOString();
const data = {
  tasks: [], receipts: [], blockers: [], decision_responses: [],
  device_metrics: [], mentor_gates: [], attention_actions: [],
  decision_requests: [
    {request_key:"dec-normal", title:"Normal decision", status:"pending",
     tier:"normal", created_at:iso(now-3600e3),
     recommendation:"Adiba recommends option A"},
    {request_key:"dec-tier", title:"Tier C decision", status:"pending",
     tier:"tier_c", created_at:iso(now-7200e3)},
    {request_key:"dec-given", title:"Already given", status:"decision_given",
     created_at:iso(now-3600e3)},
    {request_key:"dec-deferred", title:"Deferred future",
     status:"deferred", deferred_until:iso(now+86400e3),
     created_at:iso(now-3600e3)},
  ],
};

/* critical আগে, given/deferred-future বাদ */
const items = D.decisionSlideItems(data, now, {});
assert.strictEqual(items.length, 2, "only pending shown");
assert.strictEqual(items[0].r.request_key, "dec-tier", "critical first");
assert.strictEqual(items[0].severity, "critical", "tier_c critical");

/* card: avatar speech, title, Approve/Acknowledge, no snooze critical */
const html = D.decisionSlideHtml(data, {now, idx:0, dismissed:{}});
assert(html.includes("decision-slide sev-critical"), "critical card");
assert(html.includes("adiba-avatar.webp"), "Adiba avatar");
assert(html.includes("Boss, a decision is waiting."), "live prompt speech");
assert(html.includes("Tier C decision"), "title shown");
assert(html.includes('data-decide="approve"'), "approve button");
assert(html.includes('data-decide="approve"') &&
  html.includes('data-key="dec-tier"'), "approve wired to decision");
assert(html.includes('data-attention="acknowledge"'), "acknowledge button");
assert(html.includes('data-item="decision:dec-tier"'), "ack item id");
assert(!html.includes('data-decision-slide="snooze"'),
  "critical has no snooze");
assert(!html.includes("ds-open"), "compact: no open link");
assert(html.includes('href="#/decisions"'), "click goes to inbox");
assert(html.includes("1/2"), "counter");
assert(html.includes('data-decision-slide="next"'), "next button");

/* rotation: idx 1 = normal, snooze আছে, recommendation দেখায় */
const html2 = D.decisionSlideHtml(data, {now, idx:1, dismissed:{}});
assert(html2.includes("Normal decision"), "rotation second item");
assert(html2.includes('data-decision-slide="snooze"'), "snooze non-critical");
assert(html2.includes("option A"), "recommendation shown");
assert(html2.includes("2/2"), "counter second");

/* dismissed / acknowledged / snoozed slide-এ আসে না */
assert.strictEqual(D.decisionSlideItems(data, now,
  {"dec-tier":now+3600e3}).length, 1, "dismissed hidden");
const acked = {...data, attention_actions:[
  {item_id:"decision:dec-tier", acknowledged_at:iso(now-60e3),
   acknowledged_by:"Alex"}]};
assert.strictEqual(D.decisionSlideItems(acked, now, {}).length, 1,
  "acknowledged hidden");
const snoozed = {...data, attention_actions:[
  {item_id:"decision:dec-normal", snoozed_until:iso(now+3600e3)}]};
assert.strictEqual(D.decisionSlideItems(snoozed, now, {}).length, 1,
  "snoozed hidden");

/* খালি / hide হলে কিছুই নয় */
assert.strictEqual(D.decisionSlideHtml(
  {...data, decision_requests:[]}, {now, dismissed:{}}), "",
  "empty renders nothing");
assert.strictEqual(D.decisionSlideHtml(data,
  {now, dismissed:{}, hide:true}), "", "hide on decisions page");

console.log("decision slide: all assertions passed");

/* compact calm (Alex ~16:14): minimized pill + enter একবারই */
const pill = D.decisionSlideHtml(data, {now, idx:0, dismissed:{}, minimized:true});
assert(pill.includes("decision-pill"), "minimized pill");
assert(pill.includes("2 decisions waiting"), "pill count");
assert(pill.includes('data-decision-slide="expand"'), "pill expand");
assert(!pill.includes("ds-actions"), "pill has no actions");
const enterHtml = D.decisionSlideHtml(data, {now, idx:0, dismissed:{}, enter:true});
assert(enterHtml.includes("ds-enter"), "enter animation class");
const calmHtml = D.decisionSlideHtml(data, {now, idx:0, dismissed:{}, enter:false});
assert(!calmHtml.includes("ds-enter"), "no repeat animation on re-render");
