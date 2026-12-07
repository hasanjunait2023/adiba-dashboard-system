/* Home redesign owner analytics contract
   node backend/tests/test_dashboard_home_redesign.js
   Alex 2026-12-06 22:23+22:25: detail minimize dropdown, owner
   analytics visual উপরে, hero attractive, Today Focus prominent,
   util compact, scroll jank fix, count-up jump নয়। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const dash = require("../api/dashboard.js");

// fold helper: empty body -> no fold; count in summary; closed default
assert.strictEqual(dash.homeFold("X", 3, ""), "");
assert.strictEqual(dash.homeFold("X", 3, "   "), "");
const fold = dash.homeFold("Running now", "5 tasks", "<p>body</p>");
assert(fold.includes('<details class="card home-fold">'), "details fold");
assert(!fold.includes(" open"), "default closed");
assert(fold.includes("(5 tasks)"), "summary count");
assert(fold.includes("<p>body</p>"), "body kept");

// pageHome composition: owner analytics before detail folds
const home = js.slice(js.indexOf("function pageHome(D){"),
  js.indexOf("/* Home analytics overview"));
for (const keep of ["home-hero", "home-today-focus", "todayStrip(D)",
                    "home-util-compact", "needsActionCard(D,6)",
                    "home-visuals", "homeAnalytics(D,k)"])
  assert(home.includes(keep), "visible: " + keep);
for (const folded of ["Running now", "Recent chain",
                      "New tasks by hour", "Flow Matrix",
                      "Running by team", "Scheduled work",
                      "Automation", "Roadmap", "Board truth",
                      "Quick dispatch"])
  assert(home.includes('homeFold(') && home.includes(folded),
    "folded: " + folded);
assert(home.indexOf("home-today-focus") < home.indexOf("homeFold("),
  "Today Focus above detail");
assert(home.indexOf("home-hero") < home.indexOf("home-today-focus"),
  "hero on top");
assert(!home.includes("Whole System at a Glance"),
  "old unattractive header gone");
assert(!home.includes("${opsFlowCard(D)}\n  ${quickDispatchHtml"),
  "flow/quick no longer bare on home");

// scroll jank CSS + listener
for (const rule of [".home-fold-body{", "content-visibility:auto",
                    ".home-below{content-visibility:auto",
                    ".home-hero{",
                    ".home-today-focus .today-strip",
                    ".home-util-compact .util-kpi{"])
  assert(css.includes(rule), "css: " + rule);
assert(js.includes('addEventListener("scroll"') &&
       js.includes("{passive:true}"), "passive scroll timestamp listener");
/* R32: the scroll-time html.is-scrolling toggle (full-document style
   recalc on every scroll start/stop) is gone for good. */
assert(!css.includes("html.is-scrolling") &&
       !js.includes('classList.add("is-scrolling")'), "no is-scrolling toggle");
assert(css.includes("@media (prefers-reduced-motion:reduce)"),
  "reduced motion kept");

// fold summary counts (checker শর্ত ১): সব ১০ fold-এ count, null নয়;
// সংখ্যা body-র একই helper থেকে, capped/fallback-এ partial label
assert(!home.includes(",null,"), "no fold with count=null");
const now = Date.now(), iso = t => new Date(t).toISOString();
const payload = {
  principal_kind: "owner", tenant_view: "adiba", spaces: [], lists: [],
  subtasks: [], chain_events: [{from_actor: "Adiba", to_actor: "Jamal",
    event_type: "dispatch", created_at: iso(now)}],
  receipts: [], blockers: [], decision_requests: [],
  decision_responses: [], device_metrics: [], mentors: [],
  mentor_gates: [], strategies: [], engines: [], backtest_runs: [],
  journal_agg: [{}],
  tasks: [
    {task_key: "a", title: "A", status: "চলছে",
     assignee_team: "Frontend Team", created_at: iso(now - 3600e3),
     updated_at: iso(now)},
    {task_key: "b", title: "B", status: "সম্পন্ন",
     assignee_team: "Frontend Team", created_at: iso(now - 7200e3),
     completed_at: iso(now - 1800e3), updated_at: iso(now),
     evidence_link: "x"},
    {task_key: "c", title: "C", status: "পাওয়া",
     assignee_team: "Backend Team", is_recurring: true,
     recurrence: "daily", created_at: iso(now - 86400e3),
     updated_at: iso(now)}],
  teams: [{team_key: "frontend", name: "Frontend Team", is_standing: true},
          {team_key: "backend", name: "Backend Team", is_standing: true},
          {team_key: "mama", name: "Mama", is_standing: false}],
  automation_settings: [{tenant_id: "adiba", paused: false}],
  automation_counts: [{auto_created_today: 4, alex_dispatched_today: 2,
    auto_open: 7, in_verification: 3, decisions_pending: 1}],
  automation_events: []};
const fc = dash.homeFoldCounts(payload, null, now);
assert.strictEqual(fc.hourly, "2 new · 1 done · last 6h · partial");
assert.strictEqual(fc.flow, "1 WIP · partial");
assert.strictEqual(fc.runningByTeam,
  "1 team · 1 running · 0 verification · partial");
assert.strictEqual(fc.scheduled, "1 scheduled · 1 team");
assert.strictEqual(fc.automation, "7 auto open · 4 created today");
assert.strictEqual(fc.roadmap,
  "0 mentor projects · 0 at a gate/condition");
assert.strictEqual(fc.boardTruth,
  "0 stale · 0 receipt-less · 0 no spawn receipt · partial");
assert.strictEqual(fc.quickDispatch, "2 standing teams · auto-route");
// exact/aggregate উৎসে partial label নয়
const exact = Object.assign({}, payload, {
  hourly_new_tasks: payload.tasks, hourly_completed_tasks: [payload.tasks[1]],
  team_work_stats: [{tenant_id: "adiba",
    canonical_team: "Frontend Team", running_count: 1,
    verification_count: 0, actionable_queue_tasks: 0,
    justified_wait_tasks: 0, alarm_tasks: 0}],
  board_truth: [{tenant_id: "adiba", stale_count: 2,
    receipt_less_count: 1, spawn_less_count: 3, done_total: 5,
    done_evidence: 5}],
  ops_health: {pill: "green", summary_bn: "ok",
    checks: [{label_bn: "a", status_label_bn: "ok"},
             {label_bn: "b", status_label_bn: "ok"}]}});
const fc2 = dash.homeFoldCounts(exact, null, now);
assert.strictEqual(fc2.hourly, "2 new · 1 done · last 6h");
assert.strictEqual(fc2.runningByTeam,
  "1 team · 1 running · 0 verification");
assert.strictEqual(fc2.boardTruth,
  "2 stale · 1 receipt-less · 3 no spawn receipt");
assert(fc2.flow.includes("2 health checks"), "flow checks count");
// hardening: অন্য tenant-এর stats row view-এর partial মোছে না —
// runningByTeam সেগুলো filter করে capped tasks-এ fallback করে,
// summary-তেও একই tenant filter-এ partial থাকতে হবে
const otherTenant = Object.assign({}, payload, {
  team_work_stats: [{tenant_id: "other",
    canonical_team: "Frontend Team", running_count: 9,
    verification_count: 9, actionable_queue_tasks: 0,
    justified_wait_tasks: 0, alarm_tasks: 0}]});
assert.strictEqual(
  dash.homeFoldCounts(otherTenant, null, now).runningByTeam,
  "1 team · 1 running · 0 verification · partial");
// "all" view-এ যেকোনো tenant-এর stats row-ই aggregate উৎস
const allView = Object.assign({}, otherTenant, {tenant_view: "all"});
assert(!dash.homeFoldCounts(allView, null, now).runningByTeam
  .includes("partial"), "all view stats row = no partial");
// automation counts row না থাকলে বানানো সংখ্যা নয়
const noCounts = Object.assign({}, payload, {automation_counts: []});
assert.strictEqual(dash.homeFoldCounts(noCounts, null, now).automation,
  "counts unavailable");
// rendered home ১০/১০ fold (hardening): Flow/Roadmap body-সহ
// fixture — ops_health থাকলে Flow body, mentor space থাকলে
// Roadmap body render হয়; খালি body fold আগের মতোই বাদ
const full = Object.assign({}, payload, {
  spaces: [{space_key: "mentor-01", name: "Mentor 01",
    tenant_id: "adiba"}],
  ops_health: exact.ops_health});
const fcFull = dash.homeFoldCounts(full, null, now);
assert.strictEqual(fcFull.flow, "1 WIP · 2 health checks · partial");
assert.strictEqual(fcFull.roadmap,
  "1 mentor project · 1 at a gate/condition");
const rendered = dash.pageHome(full);
// open-state (2026-12-06): প্রতিটা fold-এ stable data-home-fold key
const foldCount = (rendered.match(
  /<details class="card home-fold" data-home-fold="[a-z-]+"( open)?>/g)
  || []).length;
assert.strictEqual(foldCount, 10, "10/10 folds rendered: " + foldCount);
for (const title of ["Running now", "Recent chain — who handed work to whom",
                     "New tasks by hour · Completed by hour",
                     "Flow Matrix — ops flow detail", "Running by team",
                     "Scheduled work", "Automation", "Roadmap",
                     "Board truth — detail", "Quick dispatch"])
  assert(rendered.includes(title), "fold rendered: " + title);
// Flow/Roadmap body সত্যিই fold-এর ভিতরে (শুধু summary নয়)
const foldBody = title => {
  const i = rendered.indexOf(title);
  assert(i >= 0, "fold title: " + title);
  const j = rendered.indexOf("</details>", i);
  return rendered.slice(i, j);
};
assert(foldBody("Flow Matrix — ops flow detail").includes("a: ok"),
  "flow body health check pill");
assert(foldBody("Roadmap").includes("Mentor roadmap — one truth everywhere"),
  "roadmap body strip");
assert(foldBody("Roadmap").includes("READY_FOR_TEST"),
  "roadmap body ready line");
// icon-ছাড়া ৮ fold-এর summary count হুবহু; icon-ওয়ালা Running/
// chain-এর count আলাদা assert — মোট ১০টাতেই count hint
const summaries = [...rendered.matchAll(
  /home-fold-title">([^<]+)<\/span> <span class="hint">\(([^)]*)\)/g)];
assert.strictEqual(summaries.length, 8,
  "plain-title fold summaries: " + summaries.length);
for (const [, title, count] of summaries)
  assert(count.trim().length > 0, "count for " + title);
assert(rendered.includes("(1 tasks)"), "running fold count kept");
assert(rendered.includes("(1 shown)"), "chain fold count kept");

// open-state preserve (2026-12-06): stable key ক্রম হুবহু, default
// সব closed; state-এ open থাকলে re-render (pageHome আবার) সেই
// fold-ই open restore করে, বাকিগুলো closed — live re-render-এ
// খোলা dropdown বন্ধ হবে না
const foldKeys = [...rendered.matchAll(/data-home-fold="([a-z-]+)"/g)]
  .map(m => m[1]);
assert.deepStrictEqual(foldKeys,
  ["running", "chain", "hourly", "flow", "running-by-team",
   "scheduled", "automation", "roadmap", "board-truth",
   "quick-dispatch"], "stable fold keys in order");
assert(!rendered.includes(" open>"), "all folds default closed");
dash.homeFoldStateForTest({running: true, flow: true});
const reopened = dash.pageHome(full);
assert(reopened.includes(
  '<details class="card home-fold" data-home-fold="running" open>'),
  "running fold open restored on re-render");
assert(reopened.includes(
  '<details class="card home-fold" data-home-fold="flow" open>'),
  "flow fold open restored on re-render");
assert.strictEqual((reopened.match(/ open>/g) || []).length, 2,
  "only the two open folds restore open");
// user বন্ধ করলে (toggle state থেকে key মুছে) পরের render closed
dash.homeFoldStateForTest({flow: true});
const reclosed = dash.pageHome(full);
assert(reclosed.includes(
  '<details class="card home-fold" data-home-fold="running">'),
  "closed fold stays closed on re-render");
assert.strictEqual((reclosed.match(/ open>/g) || []).length, 1);
// route বদলের reset-এর পর সব default closed
dash.homeFoldStateForTest({});
assert(!dash.pageHome(full).includes(" open>"),
  "reset -> all folds closed");
// key-ছাড়া homeFold আগের মতোই (backward compatible, open নয়)
dash.homeFoldStateForTest({running: true});
assert(!dash.homeFold("Running now", "5 tasks", "<p>b</p>")
  .includes("data-home-fold"), "keyless fold unchanged");
assert(dash.homeFold("Running now", "5 tasks", "<p>b</p>", "running")
  .includes('data-home-fold="running" open>'), "keyed fold restores");
dash.homeFoldStateForTest({});
// wiring: native toggle capture-এ state লেখা (render নয়), route
// বদলালে render()-এ reset, localStorage-এ persist নয়
assert(js.includes('addEventListener("toggle"') &&
       js.includes("el.dataset.homeFold") &&
       js.includes("state.homeFoldOpen[el.dataset.homeFold]=true") &&
       js.includes("[data-home-fold]>summary"),
  "summary click + toggle capture write open-state");
assert(js.includes("state.homeFoldOpen={};"),
  "route change resets open-state");
assert(!js.includes("adiba-home-fold"),
  "open-state not persisted to localStorage");

console.log("HOME_REDESIGN_TEST_OK");
