/* Dashboard automation step 1+2 frontend test —
   node backend/tests/test_dashboard_automation.js
   Alex 2026-12-05: automation loop strip, quick dispatch box with
   receipt, pause kill-switch, Auto/Owner badges. English UI, no
   invented numbers (counts come from the payload). */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const payload = {
  principal_kind: "owner",
  tenant_view: "adiba",
  spaces: [], lists: [], tasks: [], subtasks: [], chain_events: [],
  receipts: [], blockers: [], decision_requests: [],
  decision_responses: [], device_metrics: [], mentors: [],
  mentor_gates: [], strategies: [], engines: [], backtest_runs: [],
  journal_agg: [{}], teams: [
    {team_key: "frontend", name: "Frontend Team", is_standing: true},
    {team_key: "backend", name: "Backend Team", is_standing: true},
    {team_key: "mama-advisory", name: "Mama (advisory)",
     is_standing: false},
  ],
  automation_settings: [{tenant_id: "adiba", paused: false,
    daily_cap: 30}],
  automation_counts: [{auto_created_today: 4,
    alex_dispatched_today: 2, auto_open: 7, in_verification: 3,
    decisions_pending: 1}],
  automation_events: [
    {trigger_type: "queue_pressure", outcome: "created",
     task_key: "auto-queue-devops-infrastructure-20261205",
     reason: "Queue pressure: team devops-infrastructure has 13 queued tasks (threshold >3)",
     created_at: new Date().toISOString()},
  ],
};

/* Strip: counts from payload, Running state, pause button */
let html = D.automationStripHtml(payload);
assert(html.includes("Automation loop"), "strip title");
assert(html.includes(">4<"), "auto-created today from payload");
assert(html.includes(">2<"), "alex dispatched today");
assert(html.includes("Waiting for Alex decision"), "decision stat");
assert(html.includes("Running"), "running pill");
assert(html.includes('data-automation-pause="pause"'), "pause button");
assert(html.includes("Queue pressure"), "event trigger label");
assert(html.includes("13 queued tasks"), "event reason shown");

/* Paused: pill, who/why, resume button, manual dispatch note */
const pausedPayload = JSON.parse(JSON.stringify(payload));
pausedPayload.automation_settings[0].paused = true;
pausedPayload.automation_settings[0].paused_by = "Alex";
pausedPayload.automation_settings[0].pause_reason = "reviewing";
html = D.automationStripHtml(pausedPayload);
assert(html.includes("Paused"), "paused pill");
assert(html.includes("paused by Alex"), "paused by");
assert(html.includes("reviewing"), "pause reason");
assert(html.includes('data-automation-pause="resume"'), "resume button");
assert(html.includes("manual dispatch below still works"),
  "manual dispatch note");

/* Quick dispatch box: title, auto-route, standing teams only, receipt */
D.automationStateForTest({receipt: null, error: "", draftTitle: "",
  draftDetail: "", draftTeam: "", draftPriority: "normal",
  busy: false});
html = D.quickDispatchHtml(payload, "home");
assert(html.includes("Quick dispatch"), "box title");
assert(html.includes('data-qd-title="home"'), "title input");
assert(html.includes("Auto-route (Adiba decides)"), "auto-route option");
assert(html.includes("Frontend Team"), "standing team option");
assert(!html.includes("Mama (advisory)"), "non-standing team excluded");
assert(html.includes('data-qd-submit="home"'), "dispatch button");
assert(html.includes("Demo Gate stays LOCKED"), "honest Tier C note");

D.automationStateForTest({receipt: {
  board_task_key: "alex-dispatch-20261205230000-abcd1234",
  owner_team: "Frontend Team", tier_c: false,
  receipt: "Received by Adiba; routed to Frontend Team"}});
html = D.quickDispatchHtml(payload, "projects");
assert(html.includes("Receipt:"), "receipt shown");
assert(html.includes("alex-dispatch-20261205230000-abcd1234"),
  "board task key in receipt");
assert(html.includes('data-qd-submit="projects"'), "projects context");

/* Tier C receipt warns, never claims execution */
D.automationStateForTest({receipt: {
  board_task_key: "alex-dispatch-x", tier_c: true,
  receipt: "Received by Adiba; routed to Strategy Builder"}});
html = D.quickDispatchHtml(payload, "home");
assert(html.includes("Tier C gate"), "tier c receipt warning");
assert(html.includes("nothing executes until you approve"),
  "no execution claim");
D.automationStateForTest({receipt: null});

/* Origin badges */
assert(D.originBadgeHtml({origin: "auto", trigger_type: "stale",
  trigger_reason: "Stale task: no update for 45 minutes"})
  .includes("Auto · Stale"), "auto badge");
assert(D.originBadgeHtml({origin: "alex_dispatch"})
  .includes("Owner dispatch"), "owner badge");
assert.strictEqual(D.originBadgeHtml({origin: "manual"}), "",
  "manual has no badge");
assert.strictEqual(D.originBadgeHtml(null), "", "null safe");
assert.strictEqual(D.originBadgeHtml({}), "", "missing origin safe");

/* Home renders strip + box; Kanban card carries the badge */
const home = D.pageHome(payload);
assert(home.includes("Automation loop"), "home strip");
assert(home.includes("Quick dispatch"), "home quick dispatch");

const kanbanPayload = JSON.parse(JSON.stringify(payload));
kanbanPayload.tasks = [{task_key: "auto-queue-x", title: "Queue task",
  status: "পাওয়া", progress_pct: 0, origin: "auto",
  trigger_type: "queue_pressure",
  trigger_reason: "Queue pressure: 13 queued",
  updated_at: new Date().toISOString(), receipts: 0,
  open_blockers: 0}];
const kanban = D.pageKanban(kanbanPayload);
assert(kanban.includes("Auto · Queue pressure"), "kanban auto badge");

/* Step 4 flow metrics: period selector, denominators, origin split,
   trigger pills, WIP/queue/Mama snapshot, honest verdict note */
const flowPayload = JSON.parse(JSON.stringify(payload));
const period = (created, done) => ({
  elapsed_hours: 5, created, done, throughput_per_day: 4.8,
  throughput_per_hour: 0.2,
  lead_time: {count: done, median_seconds: 7200, p90_seconds: 10800},
  cycle_time: {count: 1, median_seconds: 3600, p90_seconds: 3600},
  created_to_started: {count: 2, median_seconds: 1800,
    p90_seconds: 2700},
  origin: {auto: 1, alex_dispatch: 1, manual: 0},
  auto_share_pct: 50, owner_share_pct: 50,
  by_trigger: {stale: 1, team_idle: 2}});
flowPayload.flow_metrics = {
  total_tasks: 321,
  periods: {today: period(2, 1), week: period(40, 25),
    month: period(120, 90)},
  wip: {count: 9, running: 6, verification: 3, queue_count: 14,
    queue_median_age_seconds: 14400, queue_oldest_age_seconds: 86400},
  stale: {threshold_minutes: 30, count: 2},
  gate_wait: {count: 5, oldest_age_seconds: 43200,
    by_gate: {mama: 3, alex_tier_c: 2}},
  mama: {waiting_count: 3, oldest_wait_seconds: 43200,
    receipt_wait_count: 2, oldest_receipt_wait_seconds: 28800,
    verdict_latency_seconds: null},
  blockers: {count: 1, oldest_age_seconds: 3600}};
D.flowStateForTest({period: "today"});
html = D.opsFlowCard(flowPayload);
assert(html.includes("Flow metrics"), "flow title");
assert(html.includes('data-flow-period="today"'), "today selector");
assert(html.includes('data-flow-period="week"'), "week selector");
assert(html.includes('data-flow-period="month"'), "month selector");
assert(html.includes("2 / 1"), "today created/done");
assert(html.includes("4.8/day"), "throughput per day");
assert(html.includes("(n=1)"), "lead denominator");
assert(html.includes("Auto / Owner / Manual"), "origin split");
assert(html.includes("auto 50% of 2"), "auto share denominator");
assert(html.includes("Team idle 2"), "trigger pill");
assert(html.includes("Work in progress"), "wip line");
assert(html.includes("Queue (waiting/planning)"), "queue line");
assert(html.includes("Mama waiting"), "mama line");
assert(html.includes("since submission"), "mama receipt wait");
assert(html.includes("verdict latency is not recorded"),
  "honest verdict latency");
assert(html.includes("Sample n=321"), "sample denominator");
/* Verdict timestamp থাকলে আসল latency (0044), unknown নয় */
const verdictPayload = JSON.parse(JSON.stringify(flowPayload));
verdictPayload.flow_metrics.mama = {waiting_count: 1,
  oldest_wait_seconds: 3600, receipt_wait_count: 1,
  oldest_receipt_wait_seconds: 3600, verdict_count: 2,
  verdict_latency: {count: 2, median_seconds: 43200,
    p90_seconds: 60480},
  verdict_latency_seconds: 43200,
  verdict_sla: {within_12h_pct: 50, within_24h_pct: 100}};
html = D.opsFlowCard(verdictPayload);
assert(html.includes("Mama verdict latency median / p90"),
  "verdict latency line");
assert(html.includes("(n=2)"), "verdict latency denominator");
assert(html.includes("≤12h 50%"), "verdict SLA 12h");
assert(html.includes("submission → verdict timestamp"),
  "verdict latency basis note");
assert(!html.includes("verdict latency is not recorded"),
  "no unknown note when verdict data exists");
D.flowStateForTest({period: "week"});
html = D.opsFlowCard(flowPayload);
assert(html.includes("40 / 25"), "week created/done after switch");
D.flowStateForTest({period: "today"});
/* Old payload without periods still renders (no crash) */
const legacy = JSON.parse(JSON.stringify(payload));
legacy.flow_metrics = {throughput: {done_last_24h: 3, done_last_7d: 9},
  lead_time: {count: 3, median_seconds: 3600, p90_seconds: 7200}};
assert(D.opsFlowCard(legacy).includes("3 / 9"), "legacy flow payload");
assert.strictEqual(D.opsFlowCard({}), "", "no data, no card");

/* Step 3 Goal rows: Dispatch + Discuss (also after dispatch) */
html = D.goalDispatchHtml({key: "g-1", title: "Validate engine",
  owner_team: "Strategy Builder", status: "planned"}, payload);
assert(html.includes('data-goal-dispatch="g-1"'), "goal dispatch");
assert(html.includes('data-goal-discuss="g-1"'), "goal discuss");
assert(html.includes("Discuss"), "discuss label");
html = D.goalDispatchHtml({key: "g-2", title: "Done item",
  status: "dispatched", board_task_key: "goal-g-2"}, payload);
assert(html.includes("Dispatched"), "dispatched state");
assert(html.includes('data-goal-discuss="g-2"'),
  "discuss stays after dispatch");

console.log("test_dashboard_automation.js: all assertions passed");
