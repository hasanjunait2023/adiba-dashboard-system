/* Home resume: stage checker 2+3+4 + visual (photo/wire/glow)
   + drag reflow + Daily Analytics contract
   node backend/tests/test_dashboard_home_resume_drag_analytics.js
   Alex 2026-12-06 23:50 + checker PASS WITH CONDITIONS। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");
const deploy = fs.readFileSync(path.join(__dirname,
  "../deploy/deploy_dashboard.sh"), "utf8");
const dash = require("../api/dashboard.js");
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

/* ---- Stage: frontier glow only with live work ---- */
const proj = (key, extra) => Object.assign({key, name: key, total: 100,
  done: 40, running: 0, verification: 0, active: 0, queue: 5,
  blocked: 0, ready: 0, parked: false}, extra || {});
const D = {tenant_view: "adiba", spaces: [], tasks: [],
  strategies: [], engines: [], backtest_runs: [], mentor_gates: [],
  mentor_resource_ledger: [
    {tenant_id: "adiba", mentor_key: "mentor-02", total: 862,
     transcript_done: 124, blocked: 4, target_total: 100,
     target_done: 100, analysis_done: 83, analysis_total: 100,
     inventory_state: "complete",
     inventory_note: null, caption_accuracy: "NOT_VERIFIED",
     counted_at: new Date().toISOString(),
     updated_at: new Date().toISOString()},
    {tenant_id: "adiba", mentor_key: "mentor-trader-dale",
     total: 1102, transcript_done: 100, blocked: 1,
     target_total: 100, target_done: 100,
     analysis_done: 62, analysis_total: 100,
     inventory_state: "complete",
     inventory_note: "1102 enumerated",
     caption_accuracy: "NOT_VERIFIED",
     counted_at: new Date().toISOString(),
     updated_at: new Date().toISOString()}]};
// idle Dale: 3 active stages, none frontier/glow
const daleStages = dash.mentorStageStates(D, proj("mentor-trader-dale"));
ok(daleStages.filter(s => s.state === "active").length >= 2,
  "idle Dale has multiple active stages");
ok(dash.mentorStageFrontierKey(daleStages, 0, false) === null,
  "idle Dale: no frontier glow");
ok(dash.mentorStageFrontierKey(daleStages, 2, false) === "res-analysis",
  "live Dale: first active stage is frontier");
ok(dash.mentorStageFrontierKey(daleStages, 2, true) === null,
  "parked: no frontier glow");
// wire fraction: selected done only -> first open index1 -> 1/11
ok(Math.abs(dash.mentorStageWireFraction(daleStages) - 2 / 11) < 1e-9,
  "wire to first open stage");
const m02Stages = dash.mentorStageStates(D, proj("mentor-02"));
ok(Math.abs(dash.mentorStageWireFraction(m02Stages) - 2 / 11) < 1e-9,
  "M02 wire past collect to analysis");
ok(dash.mentorStageWireFraction(
  dash.MENTOR_STAGE_DEFS.map(d => ({key: d.key, state: "done"}))) === 1,
  "all done wire full");
// M02 % first in detail
const res = m02Stages.find(s => s.key === "res-analysis");
ok(res.detail.startsWith("83% · 83/100 analyzed"),
  "M02 analysis % visible first");
// READY one source: no gate row -> UNKNOWN both places
ok(dash.mentorStageReady(D, proj("mentor-01")) === null,
  "ready UNKNOWN without gate row");
const payload = Object.assign({}, D, {
  tenant_projects: ["mentor-01", "mentor-02", "mentor-03",
    "mentor-trader-dale", "mentor-bob-volman", "mentor-daviddtech",
    "mentor-brad-goh", "mentor-kevin-davey"].map(k => ({
    tenant_id: "adiba", space_key: k, name: k, tasks_total: 10,
    tasks_done: 4, tasks_running: 0, tasks_verification: 0,
    tasks_queue: 2, tasks_blocked: 0, tasks_ready: 0}))});
const html = dash.mentorStageCardsHtml(payload);
ok(!html.includes("is-frontier"), "all idle: no glow anywhere");
ok(!html.includes("is-live-wire"), "all idle: wire not sliding");
ok((html.match(/READY_FOR_TEST UNKNOWN/g) || []).length >= 16,
  "demo detail + footer both UNKNOWN");
ok(!html.includes("READY_FOR_TEST 0 · Demo LOCKED"),
  "no hardcoded footer 0");
ok(html.includes("glowing stage + sliding wire = live work now"),
  "hint honest");
ok(!html.includes("blinking"), "no blinking claim");
// live payload: exactly one frontier per live mentor
const livePayload = JSON.parse(JSON.stringify(payload));
livePayload.tenant_projects[1].tasks_running = 3;
const liveHtml = dash.mentorStageCardsHtml(livePayload);
ok((liveHtml.match(/is-frontier/g) || []).length === 1,
  "one frontier glow for live mentor");
ok((liveHtml.match(/is-live-wire/g) || []).length === 1,
  "one sliding wire for live mentor");
// photos: all 10 real, files exist, app+deploy allowlist
for (const [key, photo] of Object.entries(dash.MENTOR_STAGE_PHOTOS)) {
  ok(html.includes(photo.src), "photo in html " + key);
  ok(fs.existsSync(path.join(__dirname, "../api", photo.src.slice(1))),
    "photo file exists " + photo.src);
  ok(app.includes('"' + photo.src + '"'), "app static " + photo.src);
  ok(deploy.includes(photo.src.slice(1)), "deploy list " + photo.src);
}
ok(Object.keys(dash.MENTOR_STAGE_PHOTOS).length === 10, "10 mentor photos");
ok(dash.MENTOR_STAGE_PHOTOS["mentor-bob-volman"].kind
  .includes("no public face photo"), "Volman honest label");
// CSS: wire, theme glow, wrap, ctl reserve, reduced motion
for (const rule of [".ms-steps-wrap::before", ".ms-steps-wrap::after",
    ".ms-wire-flow i", "@keyframes ms-wire-slide",
    ".ms-step.is-frontier{", "var(--sky)", "padding-right:104px",
    "overflow-wrap:anywhere"])
  ok(css.includes(rule), "css " + rule);
ok(!css.includes(".ms-step.is-running"), "stage blink removed");
ok(css.includes(".ms-steps-wrap.is-live-wire .ms-wire-flow i{animation:none"),
  "reduced motion wire");

/* ---- Drag reflow: reading-order insertion ---- */
const R = (left, top, width, height) =>
  ({left, top, width, height, right: left + width, bottom: top + height});
// single column: pointer upper half, right side -> before (old bug)
const col = [R(0, 0, 600, 100), R(0, 116, 600, 100), R(0, 232, 600, 100)];
ok(dash.layoutDragInsertionIndex(col, 550, 130) === 1,
  "block list upper-half right side inserts before");
ok(dash.layoutDragInsertionIndex(col, 550, 190) === 2,
  "block list lower-half inserts after");
ok(dash.layoutDragInsertionIndex(col, 300, -10) === 0, "above all");
ok(dash.layoutDragInsertionIndex(col, 300, 400) === 3, "below all");
// grid 3 col, drag up to row1 col3 right half -> end of row1
const grid = [R(0, 0, 200, 100), R(216, 0, 200, 100), R(432, 0, 200, 100),
  R(0, 116, 200, 100), R(216, 116, 200, 100), R(432, 116, 200, 100)];
ok(dash.layoutDragInsertionIndex(grid, 600, 50) === 3,
  "grid row1 end");
ok(dash.layoutDragInsertionIndex(grid, 250, 50) === 1,
  "grid row1 col2 left half");
ok(dash.layoutDragInsertionIndex(grid, 350, 50) === 2,
  "grid row1 col2 right half");
ok(dash.layoutDragInsertionIndex(grid, 50, 150) === 3,
  "grid row2 col1 left half");
// varying sizes: span2 + span1 row, then full width below
const varied = [R(0, 0, 416, 180), R(432, 0, 200, 180),
  R(0, 196, 632, 90)];
ok(dash.layoutDragInsertionIndex(varied, 100, 90) === 0,
  "span2 left half");
ok(dash.layoutDragInsertionIndex(varied, 600, 90) === 2,
  "span1 right half -> after row");
ok(dash.layoutDragInsertionIndex(varied, 600, 210) === 2,
  "full-width upper half right side -> before it");
ok(dash.layoutDragInsertionIndex(varied, 600, 270) === 3,
  "full-width lower half -> after it");
// grid span derivation
ok(dash.layoutGridSpan(200, [200, 200, 200], 16) === 1, "span1");
ok(dash.layoutGridSpan(416, [200, 200, 200], 16) === 2, "span2");
ok(dash.layoutGridSpan(632, [200, 200, 200], 16) === 3, "span3");
ok(dash.layoutGridSpan(456, [140, 300, 140], 16) === 2,
  "non-uniform tracks span");
ok(js.includes("ph.style.gridColumn"), "placeholder grid span copy");
ok(js.includes("ph.style.marginTop=cs.marginTop"),
  "placeholder margin copy");
ok(js.includes("layoutFlipSiblings"), "live reflow FLIP");
ok(js.includes("layoutSaveFromDom()"), "drop persist local");

/* ---- Daily Analytics ---- */
ok(app.includes('"daily_task_counts"'), "backend daily aggregate");
ok(app.includes("interval '31 days'"), "31 day window");
ok(app.includes("Asia/Dhaka"), "Dhaka dates backend");
const now = Date.parse("2026-12-06T12:00:00Z"); // Dhaka 18:00 Dec 6
const daily = [];
for (let i = 30; i >= 0; i--) {
  const d = new Date(Date.UTC(2026, 11, 6 - i));
  daily.push({tenant_id: "adiba", day: d.toISOString().slice(0, 10),
    new_count: i === 0 ? 7 : 2, done_count: i === 0 ? 9 : 3});
}
const DD = {tenant_view: "adiba", daily_task_counts: daily};
const k = {doneToday: 9, incomingToday: 7, hasAggregate: true};
const data = dash.dailyAnalyticsData(DD, now, k);
ok(data.exact && data.buckets.length === 31, "31 buckets");
ok(data.buckets[30].day === "2026-12-06" && data.buckets[30].isToday,
  "today bucket Dhaka");
ok(data.done31 === 9 + 30 * 3 && data.new31 === 7 + 30 * 2,
  "31 day totals");
ok(data.doneToday === 9 && data.incomingToday === 7, "today totals");
const dhtml = dash.dailyAnalyticsHtml(DD, k, now);
ok(dhtml.includes("Daily analytics"), "card title");
ok(dhtml.includes("Done today") && dhtml.includes("New today"),
  "today stats");
ok(dhtml.includes("daily-line is-done")
  && dhtml.includes("daily-line is-new"), "work curve two lines");
ok(dhtml.includes("Last 31") || dhtml.includes("last 31 days"),
  "month curve label");
// other tenant rows excluded
const other = dash.dailyAnalyticsData({tenant_view: "adiba",
  daily_task_counts: [{tenant_id: "zara", day: "2026-12-06",
    new_count: 99, done_count: 99}]}, now, k);
ok(other.done31 === 0, "tenant isolation");
// missing aggregate: honest unavailable, no invented curve
const missing = dash.dailyAnalyticsHtml({tenant_view: "adiba"}, k, now);
ok(missing.includes("Month curve unavailable"), "honest unavailable");
ok(!missing.includes("daily-line"), "no invented curve");
ok(missing.includes("Done today"), "today still shown");
// placement + CSS
ok(js.includes("${dailyAnalyticsHtml(D,k)}"), "home analytics placement");
for (const rule of [".daily-analytics{", ".daily-stats{",
    ".daily-chart{height:210px", ".daily-line.is-done",
    ".daily-line.is-new"])
  ok(css.includes(rule), "css " + rule);

console.log("test_dashboard_home_resume_drag_analytics: " + n
  + " assertions PASS");
