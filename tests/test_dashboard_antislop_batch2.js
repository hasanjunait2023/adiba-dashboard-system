/* Anti-slop batch 2 — Alex approved 2026-12-06.
   Home duplicate analytics, Kanban controls overlay, Access labels,
   Chats typing timeout, Goal monthly bar, NextSteps false-empty,
   taskTable data-label. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

/* Home: duplicate cards gone, unique cards stay */
for (const gone of ['card("kanban",""+icon("clipboard")+" Work pipeline"',
    'card("mama",""+icon("teacher")+" Mama queue"',
    'card("blockers",""+icon("ban")+" Blockers"',
    'card("goal",""+icon("target")+" Goal & trading"',
    'card("alerts",""+icon("bell")+" Needs Action"'])
  assert(!js.includes(gone), "duplicate analytics card removed: " + gone);
/* Spacing+analytics (Alex 2026-12-06 05:33): Home bottom text-card
   সারি (team/reports লাইন) বদলে bar analytics — project/mentor
   activity, hourly peak, team throughput; chain/devices/risk
   unique card থাকে, reports লাইন risk card-এই। */
for (const goneCard of ['card("team"', 'card("reports"'])
  assert(!js.includes(goneCard),
    "text-heavy analytics card replaced by bars: " + goneCard);
/* Homepage polish (Alex 2026-12-06 23:23): sparse chain/
   devices/risk card এক system strip-এ — unique তথ্য একই,
   half-empty card নয়। */
for (const kept of ['class="card home-system"',
    "Live chain", "Devices", "Risk / Kill-Switch",
    "Total overview — analytics",
    "mentorProgressHtml(D,true)", "hourlyPeakHtml(D)",
    "teamThroughputHtml(D,6)"])
  assert(js.includes(kept), "unique analytics kept: " + kept);
/* KPI board: text নয়, board analytics section pageKpi-তে বসে */
for (const kept of ["${kpiAnalyticsHtml(D)}", "statusFunnelHtml(D,k)",
    "flowHealthHtml(D,k)", "mentorProgressHtml(D,false)",
    "Board analytics · live now"])
  assert(js.includes(kept), "KPI analytics kept: " + kept);
/* Spacing compact + Live Overview full-text (Alex 2026-12-06
   05:54, আগের nowrap+ellipsis guard superseded): সব word wrap,
   header দুই line, compact token, minmax(0,1fr) */
for (const kept of [":root{--pad-card:14px 16px;--gap-grid:12px",
    ".overview-panel{overflow-x:hidden",
    ".ov-head{display:flex;flex-wrap:wrap",
    ".ov-head-live{order:3;display:block;flex:1 1 100%",
    ".ov-card{min-width:0;overflow:visible",
    ".grid.kpis{grid-template-columns:repeat(4,minmax(0,1fr))",
    "main .card{padding:var(--pad-card);min-width:0"])
  assert(css.includes(kept), "spacing/overflow guard kept: " + kept);

/* Kanban controls: bottom-right, never over column headers */
assert(css.includes(".kanban-controls{position:absolute;right:14px;bottom:12px"),
  "kanban controls bottom-right");
assert(!css.includes(".kanban-controls{position:absolute;left:14px;top:14px"),
  "kanban controls no longer top-left overlay");

/* Access: every field has its own <label for> */
for (const id of ["access-agent", "access-label", "access-days",
    "access-rate", "grant-from", "grant-to", "grant-table",
    "grant-level", "grant-days", "grant-reason"])
  assert(js.includes(`for="${id}"`), "label for " + id);

/* Chats typing: 3-minute timeout, honest waiting after */
assert(js.includes("ageMs<180000"), "typing timeout 180s");
assert(js.includes("Waiting for ${esc(displayChatAgentName(t))}'s reply"),
  "honest waiting line after timeout");

/* Goal monthly: no meaningless bar(0), honest month state */
assert(!js.includes("Monthly target</div>${bar(0)}"), "goal bar(0) gone");
assert(js.includes("goal-month-current"), "current month marked");
assert(js.includes("Upcoming"), "upcoming months labelled");

/* NextSteps: loading/error is not false-empty */
assert(js.includes("not empty, just unavailable"), "nextsteps error honest");
assert(js.includes("Loading next steps…"), "nextsteps loading honest");

/* taskTable data-labels for mobile */
for (const l of ["Task", "Status", "Team / Device", "Progress", "Updated"])
  assert(js.includes(`data-label="${l}"`), "data-label " + l);

console.log("PASS anti-slop batch2");
