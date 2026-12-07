/* Notification dropdown test — node backend/tests/test_dashboard_notif_dropdown.js
   Alex 2026-12-05 ~15:46: bell click-এ page নয়, ছোট card dropdown;
   full Needs Action page footer link-এ থাকে। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const now = Date.now();
const iso = ms => new Date(ms).toISOString();
const data = {
  tasks: [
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

/* বন্ধ অবস্থা: শুধু bell toggle + badge, page nav নয়, panel নেই */
const closed = D.notifBellHtml(data, 2, false);
assert(closed.includes('data-notif-toggle="1"'), "bell is a toggle");
assert(!closed.includes('data-nav="alerts"'), "bell does not navigate");
assert(!closed.includes("notif-panel"), "no panel when closed");
assert(closed.includes('aria-expanded="false"'), "collapsed state");
assert(closed.includes('class="n-badge" title="2">2<'), "badge count");

/* খোলা অবস্থা: card panel, item, severity, footer-এ full page link */
const open = D.notifBellHtml(data, 2, true);
assert(open.includes("notif-panel"), "dropdown card renders");
assert(open.includes('aria-expanded="true"'), "expanded state");
assert(open.includes("Tier C decision"), "critical item shown");
assert(open.includes("Blocked task"), "blocked item shown");
assert(open.includes("1 critical"), "severity counts");
assert(open.includes('data-nav="alerts"'), "full page link in footer");
assert(open.includes("See all 2 notifications"), "footer label");
assert(open.includes('data-attention="acknowledge"'),
  "ack action works inside panel");

/* খালি queue: সৎ empty state, footer তবু থাকে */
const empty = D.notifBellHtml({...data, tasks:[], decision_requests:[]}, 0, true);
assert(empty.includes("Nothing needs"), "honest empty state");
assert(empty.includes("See all 0 notifications"), "footer stays");
assert(!empty.includes("n-badge"), "no badge at zero");

console.log("notif dropdown: all assertions passed");
