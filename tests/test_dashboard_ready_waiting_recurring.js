/* Ready column + Waiting age colour + Recurring badge test —
   node backend/tests/test_dashboard_ready_waiting_recurring.js
   Alex 2026-12-05 23:45 (audit LONG-RUNNING-WAITING55):
   Ready backlog separate from Waiting queue; waiting age
   <1h normal / 1-3h amber / >3h red + owner visible;
   recurring weekly badge instead of stopwatch, next-run date
   only when board data carries one (never invented). */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const T0 = Date.parse("2026-12-05T17:00:00Z");
const iso = ms => new Date(ms).toISOString();
const base = {assignee_team: "Strategy Builder", device: "new_vps",
  gate: "none", priority: "normal", progress_pct: 0,
  created_at: iso(T0), updated_at: iso(T0), receipts: 0, open_blockers: 0};

/* Ready detection (0050): explicit backend is_ready ONLY.
   Convention key without the flag is Waiting queue (fallback
   removed); any key with is_ready=true is Ready; running/done
   is not Ready; auto-backlog refill is NOT ready work itself. */
assert.strictEqual(D.isReadyTask({...base, task_key: "m01-ready-holdout",
  title: "Mentor 01 holdout", status: "পাওয়া", is_ready: true}), true);
assert.strictEqual(D.isReadyTask({...base, task_key: "m03-ready-batchc",
  title: "x", status: "planning"}), false,
  "convention key without is_ready flag is NOT Ready (0050)");
assert.strictEqual(D.isReadyTask({...base, task_key: "anything",
  title: "x", status: "পাওয়া", is_ready: true}), true,
  "explicit is_ready honoured for any key");
assert.strictEqual(D.isReadyTask({...base, task_key: "anything",
  title: "x", status: "পাওয়া", stage: "ready"}), false,
  "stage field alone no longer marks Ready");
assert.strictEqual(D.isReadyTask({...base, task_key: "m02-ready-x",
  title: "x", status: "চলছে", is_ready: true}), false,
  "running is not Ready column even if flag stale");
assert.strictEqual(D.isReadyTask({...base,
  task_key: "auto-backlog-mentor-02-20261205",
  title: "Refill Ready backlog: Mentor 02 (1/3 Ready)",
  status: "পাওয়া"}), false, "refill trigger is queue, not ready work");
assert.strictEqual(D.isReadyTask({...base, task_key: "site-monitor-warn",
  title: "WARN", status: "পাওয়া"}), false);

/* Waiting age bands + mandatory owner, from created_at. */
const wait = (ageMs, extra) => D.waitingAgeHtml({...base,
  task_key: "queue-1", title: "Queue task", status: "পাওয়া",
  created_at: iso(T0), ...(extra || {})}, T0 + ageMs);
assert(wait(30 * 60e3).includes("age-fresh"), "<1h normal");
assert(wait(30 * 60e3).includes("Waiting 30m"), "age text shown");
assert(wait(2 * 3600e3).includes("age-amber"), "1-3h amber");
assert(wait(3 * 3600e3).includes("age-red"), ">=3h red boundary");
assert(wait(5 * 3600e3).includes("age-red"), ">3h red");
assert(wait(5 * 3600e3).includes("Owner: <b>Strategy Builder</b>"),
  "owner name always visible");
assert(wait(5 * 3600e3, {assignee_agent: "Frontend Team"})
  .includes("Owner: <b>Frontend Team</b>"), "agent owner wins");
assert(wait(5 * 3600e3, {assignee_team: "", canonical_team: ""})
  .includes("Owner: <b>Unassigned team</b>"), "unassigned said honestly");
assert.strictEqual(D.waitingAgeHtml({...base, task_key: "m01-ready-x",
  title: "x", status: "পাওয়া", is_ready: true}, T0 + 9 * 3600e3), "",
  "Ready card is preparation — no queue age alarm");
assert.strictEqual(D.waitingAgeHtml({...base, task_key: "r",
  title: "x", status: "চলছে"}, T0), "", "running has stopwatch, not age");
assert(D.waitingAgeHtml({...base, task_key: "q", title: "x",
  status: "পাওয়া", created_at: null}, T0).includes("age-unknown"),
  "missing created_at honest, owner still shown");

/* Recurring: weekly key/title or explicit field; badge replaces
   stopwatch; next-run date only from data. */
const weekly = {...base, task_key: "thinker-weekly-premortem",
  title: "Thinker weekly premortem", status: "চলছে",
  started_at: iso(T0 - 10 * 3600e3)};
assert.strictEqual(D.isRecurringTask(weekly), true);
assert.strictEqual(D.isRecurringTask({...base,
  task_key: "cleanup-ready-column-age-color-20261205",
  title: "Frontend: Ready column + recurring badge", status: "চলছে"}),
  false, "a task about recurring badge is not itself recurring");
assert.strictEqual(D.isRecurringTask({...base, task_key: "x",
  title: "x", status: "চলছে", is_recurring: true}), true,
  "explicit recurring field honoured");
const badge = D.stopwatchHtml(weekly, T0);
assert(badge.includes("pill recurring") && badge.includes("Recurring"),
  "recurring badge instead of stopwatch");
assert(!badge.includes("data-stopwatch-start"), "no ticking clock");
assert(badge.includes("not recorded in board data"),
  "no next-run data — honest, no invented date");
const withNext = D.stopwatchHtml({...weekly,
  next_run_at: "2026-12-12T04:00:00Z"}, T0);
assert(withNext.includes("Recurring · next"), "next run shown when data exists");
assert(D.stopwatchHtml({...base, task_key: "auto-schedule-weekly-x",
  title: "Weekly calibration", status: "পাওয়া"}, T0)
  .includes("pill recurring"), "waiting weekly also badged");
assert(D.stopwatchHtml({...weekly, status: "blocked",
  blocked_at: iso(T0)}, T0).includes("is-blocked"),
  "blocked clock keeps priority over recurring badge");

/* Kanban: Ready is its own column, Waiting excludes ready tasks,
   both notes explain queue vs preparation, 6-column grid. */
const data = {tasks: [
  {...base, task_key: "m01-ready-holdout", title: "Ready holdout prep",
   status: "পাওয়া", is_ready: true},
  {...base, task_key: "queue-old", title: "Old queue task",
   status: "পাওয়া", created_at: iso(Date.now() - 5 * 3600e3)},
  {...base, task_key: "thinker-weekly-premortem",
   title: "Thinker weekly premortem", status: "চলছে",
   started_at: iso(Date.now() - 3600e3)},
], spaces: [], teams: [], tenants: []};
const html = D.pageKanban(data);
assert(html.includes('data-state="ready"'), "Ready column exists");
assert(html.includes("Ready (প্রস্তুত)"), "Ready (প্রস্তুত) label");
assert(html.includes("prepared backlog — not queue"), "ready note");
assert(html.includes("age: under 1h normal"), "waiting age legend");
assert((html.match(/class="kcol"/g) || []).length === 8,
  "8 columns: + Awaiting Approval column (04:32, queue থেকে আলাদা)");
assert(html.includes('data-state="alarm"'), "Alarm column exists");
assert(!html.includes("repeat(6,minmax(210px,1fr))"),
  "no inline 6-column squeeze");
const waitingCol = html.split('data-state="waiting"')[1]
  .split('data-state="awaiting"')[0];
assert(waitingCol.includes("Old queue task"), "queue task in Waiting");
assert(!waitingCol.includes("Ready holdout prep"),
  "ready task NOT in Waiting column");
assert(waitingCol.includes("age-red") &&
  waitingCol.includes("Owner: <b>Strategy Builder</b>"),
  "old queue card red + owner in Waiting column");
const readyCol = html.split('data-state="ready"')[1]
  .split('data-state="running"')[0];
assert(readyCol.includes("Ready holdout prep"), "ready task in Ready column");
assert(readyCol.includes("pill ready"), "Ready badge on card");
assert(html.includes("pill recurring"), "weekly badge on Kanban card");

/* Home pipeline: Ready is its own line/count; Waiting excludes
   Ready (kpis split, 0050). */
const k = D.kpis(data);
assert.strictEqual(k.ready, 1, "kpis ready count");
assert.strictEqual(k.waiting, 1, "kpis waiting excludes ready");
/* Anti-slop batch2 (2026-12-06): duplicate Work-pipeline analytics
   card removed; Ready/Waiting counts live once, in Home KPI. */
const home = D.homeAnalytics(data, k);
assert(!home.includes("Work pipeline"),
  "duplicate Work pipeline analytics card gone");
assert.strictEqual(k.ready + k.waiting, 2,
  "Ready + Waiting still counted separately in kpis");

/* CSS: theme tokens, age colours, ready/recurring pills, 6 cols. */
for (const needle of [".wait-age.age-amber{color:var(--orange)",
  ".wait-age.age-red{color:var(--red)", ".pill.ready{",
  ".pill.recurring{", '.kcol[data-state="ready"]::before',
  "repeat(6,minmax(0,1fr))!important"])
  assert(css.includes(needle), "css: " + needle);

console.log("PASS ready column + waiting age colour + recurring badge");
