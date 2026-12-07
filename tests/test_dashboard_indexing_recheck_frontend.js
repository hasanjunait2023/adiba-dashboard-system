/* Indexing QA recheck বাকি mismatch — Frontend অংশ (2026-12-06)
   node backend/tests/test_dashboard_indexing_recheck_frontend.js
   R3 Handoffs aggregate, R1 Needs Action/Board Truth capped নয়,
   R7 Project Mgmt summary aggregate, R5 parked breakdown,
   R6 overview Ready/workers, R9 donut যোগ, R10 fallback partial।
   Fixture: capped payload-এ অল্প task, aggregate-এ সত্য বড় সংখ্যা। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const appPy = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");
const now = Date.now(), iso = ms => new Date(ms).toISOString();
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

/* payload window: Frontend queue মাত্র 3 (সত্য 5), done মাত্র 2 */
const tasks = [
  ...[1, 2, 3].map(i => ({task_key: "fe-q" + i, title: "FE queue " + i,
    status: "পাওয়া", assignee_team: "Frontend Team", team_id: "frontend",
    tenant_id: "adiba", gate: "none", receipts: 0, progress_pct: 0,
    created_at: iso(now - 3600e3), updated_at: iso(now - 60e3)})),
  {task_key: "done1", title: "Done one", status: "সম্পন্ন",
   assignee_team: "Frontend Team", team_id: "frontend", tenant_id: "adiba",
   gate: "none", receipts: 0, progress_pct: 100, evidence_link: "ev.md",
   space_key: "mentor-01", created_at: iso(now - 86400e3),
   completed_at: iso(now - 3600e3), updated_at: iso(now - 3600e3)},
  {task_key: "m01-run", title: "M01 running", status: "চলছে",
   assignee_team: "Mentor 01 team", team_id: "mentor-01",
   tenant_id: "adiba", gate: "none", receipts: 0, progress_pct: 40,
   space_key: "mentor-01", created_at: iso(now - 7200e3),
   started_at: iso(now - 3600e3), updated_at: iso(now - 60e3),
   progress_changed_at: iso(now - 60e3)}];

const data = {
  principal_kind: "owner", tenant_view: "adiba",
  spaces: [{space_key: "mentor-01", name: "Mentor 01", tenant_id: "adiba"}],
  lists: [], tasks, decision_requests: [], decision_responses: [],
  blockers: [], receipts: [], subtasks: [],
  chain_events: [{event_key: "e1"}, {event_key: "e2"}],
  counts: [{chain_events_total: 3509, decisions_pending: 4,
            decisions_unack: 1, open_blockers: 5,
            workers_running_total: 8}],
  mentors: [], mentor_gates: [], strategies: [], engines: [],
  backtest_runs: [], device_metrics: [], attention_actions: [],
  team_work_stats: [
    {tenant_id: "adiba", team_id: "frontend",
     canonical_team: "Frontend Team", total_tasks: 152, queue_tasks: 5,
     actionable_queue_tasks: 5, justified_wait_tasks: 0, alarm_tasks: 0,
     running_count: 1, verification_count: 0, blocked_count: 0,
     parked_count: 3, done_count: 140, delivered_today: 9,
     ready_count: 2, mama_open_count: 0, scheduled_count: 0,
     incoming_today: 3, workers_running: 5, active_with_agent: 5,
     recurring_active_count: 1,
     oldest_actionable_queue_created_at: iso(now - 5 * 3600e3)},
    {tenant_id: "adiba", team_id: "data-eng",
     canonical_team: "Data Engineering", total_tasks: 140, queue_tasks: 1,
     actionable_queue_tasks: 1, justified_wait_tasks: 0, alarm_tasks: 0,
     running_count: 1, verification_count: 0, blocked_count: 0,
     parked_count: 102, done_count: 30, delivered_today: 2,
     ready_count: 6, mama_open_count: 0, scheduled_count: 0,
     incoming_today: 1, workers_running: 5, active_with_agent: 5,
     recurring_active_count: 0,
     oldest_actionable_queue_created_at: iso(now - 3600e3)},
    /* অন্য tenant slug view-তে যোগ হবে না */
    {tenant_id: "hermes", team_id: "frontend",
     canonical_team: "Frontend Team", total_tasks: 999, queue_tasks: 99,
     running_count: 9, verification_count: 0, blocked_count: 0,
     parked_count: 0, done_count: 900, delivered_today: 0,
     ready_count: 99, mama_open_count: 0, workers_running: 9,
     active_with_agent: 9, recurring_active_count: 0}],
  board_truth: [{tenant_id: "adiba", stale_count: 7,
                 receipt_less_count: 3, done_total: 978,
                 done_evidence: 970},
                {tenant_id: "hermes", stale_count: 99,
                 receipt_less_count: 99, done_total: 9999,
                 done_evidence: 0}],
  /* attention detail: window-এর বাইরের stale + blocked task */
  attention_tasks: [
    {task_key: "stale-outside", title: "Stale outside window",
     status: "চলছে", assignee_team: "Backend Team", team_id: "backend",
     canonical_team: "Backend Team", tenant_id: "adiba", gate: "none",
     receipts: 0, progress_pct: 10, created_at: iso(now - 86400e3),
     updated_at: iso(now - 3 * 3600e3),
     progress_changed_at: iso(now - 3 * 3600e3)},
    {task_key: "blocked-outside", title: "Blocked outside window",
     status: "blocked", assignee_team: "Backend Team", team_id: "backend",
     canonical_team: "Backend Team", tenant_id: "adiba", gate: "none",
     receipts: 0, progress_pct: 10, created_at: iso(now - 86400e3),
     updated_at: iso(now - 3600e3)}],
  /* parked সত্য 105: payload-এ একটাও নেই, parked query-তে সব */
  parked_tasks: [
    ...Array.from({length: 60}, (_, i) => ({task_key: "pk-g" + i,
      title: "Gate parked " + i, status: "parked", tenant_id: "adiba",
      gate: "mama", origin: "manual"})),
    ...Array.from({length: 45}, (_, i) => ({task_key: "pk-o" + i,
      title: "Other parked " + i, status: "parked", tenant_id: "adiba",
      gate: "none", origin: "manual",
      same_title_total: 1, same_title_open: 0}))],
  tenant_projects: [
    {tenant_id: "adiba", space_key: "mentor-01", name: "Mentor 01",
     tasks_total: 87, tasks_done: 60, tasks_running: 2,
     tasks_verification: 1, tasks_blocked: 4, tasks_queue: 5,
     tasks_open: 20, tasks_parked: 7, tasks_ready: 3, tasks_alarm: 0,
     tasks_stale: 6, tasks_receipt_less: 2, tasks_mama_waiting: 1,
     workers_running: 2, teams_running: 2, delivered_today: 4,
     incoming_today: 2}]};

/* R3: Handoffs aggregate 3509, payload length 2 নয় */
const analytics = D.homeAnalytics(data, D.kpis(data));
ok(/Handoffs recorded<\/span><b>3509<\/b>/.test(analytics),
   "R3 handoffs aggregate");

/* R1: Frontend queue সত্য 5 → urgent alarm, window 3 নয় */
const q = D.attentionQueue(data, now);
const queueItem = q.find(it => it.kind === "queue" &&
  /Frontend/.test(it.title));
ok(queueItem, "R1 queue alarm exists");
ok(/queue 5/.test(queueItem.title), "R1 queue count 5: " + queueItem.title);
ok(queueItem.severity === "critical", "R1 queue >4 urgent");
ok(queueItem.ageMs >= 5 * 3600e3 - 1000, "R1 oldest queue age aggregate");
ok(q.some(it => it.taskKey === "stale-outside"), "R1 stale detail outside window");
ok(q.some(it => it.taskKey === "blocked-outside"),
   "R1 blocked detail outside window");

/* R1 Board Truth aggregate counts */
const bt = D.boardTruth(data, now);
ok(bt.staleCount === 7, "R1 staleCount aggregate " + bt.staleCount);
ok(bt.receiptLessCount === 3, "R1 receiptLess aggregate");
ok(bt.doneTotal === 978 && bt.doneEvidence === 970,
   "R1 done evidence aggregate");
ok(bt.compliancePct === Math.round(970 / 978 * 100), "R1 compliance %");

/* R7 mentor summary aggregate: total 87 (window 2), done 60, remaining 27 */
const sum = D.mentorProjectSummary(data, data.spaces[0], now);
ok(sum.totalCount === 87, "R7 totalCount " + sum.totalCount);
ok(sum.doneCount === 60, "R7 doneCount");
ok(sum.remainingCount === 27, "R7 remainingCount");
ok(sum.taskPct === Math.round(60 / 87 * 100), "R7 taskPct aggregate");
ok(sum.blockedCount === 4 && sum.staleCount === 6 &&
   sum.receiptLessCount === 2, "R7 blocked/stale/receipt aggregate");
const pm = D.pageProjects(data);
ok(/\(60\/87\)/.test(pm), "R7 PM card 60/87");
ok(/Remaining:<\/b>\s*27 tasks/.test(pm), "R7 PM remaining 27");

/* R5 parked breakdown সত্য 105 */
const pb = D.parkedBreakdownFor(data);
ok(pb.total === 105, "R5 parked total " + pb.total);
ok(pb.rows.find(r => r.key === "gate").count === 60, "R5 gate 60");
ok(/Parked 105 =/.test(D.parkedBreakdownHtml(pb, "in-kpi")),
   "R5 breakdown html 105");
ok(/Parked breakdown \(105\)/.test(D.pageBlockers(data)),
   "R5 blockers page 105");

/* R6 overview Ready aggregate + workers distinct total */
const ov = D.overviewTeams(data, now);
const fe = ov.teams.find(t => t.team === "Frontend Team");
const de = ov.teams.find(t => t.team === "Data Engineering");
ok(fe.ready === 2 && de.ready === 6, "R6 ready aggregate per team");
ok(ov.teams.reduce((a, t) => a + t.ready, 0) === 8, "R6 ready sum 8");
ok(ov.workers === 8, "R6 workers distinct total 8, got " + ov.workers);

/* R9 donut যোগ = মোট (recurring active sliceসহ) */
const home = D.pageHome(data);
const k = D.kpis(data);
ok(home.includes("total tasks"), "home renders");
const parts = D.donutParts(data, k);
ok(parts.reduce((a, p) => a + p.value, 0) === k.total,
   "R9 donut sum = total " + parts.reduce((a, p) => a + p.value, 0) +
   " vs " + k.total);
ok(parts.some(p => /recurring/i.test(p.label) && p.value === 1),
   "R9 recurring slice 1");

/* R10: kpis decisions/blockers aggregate; fallback partial label */
ok(k.decisionsPending === 4, "R10 decisions aggregate");
ok(k.openBlockers === 5, "R10 blockers aggregate");
const bare = {...data, team_work_stats: [], counts: [],
              board_truth: [], attention_tasks: [], parked_tasks: [],
              tenant_projects: []};
ok(/partial/i.test(D.pageHome(bare)), "R10 partial label on fallback");
/* fallback-এও পুরনো পথ ভাঙে না */
ok(D.attentionQueue(bare, now).every(it => it.kind !== "queue"),
   "fallback queue window 3 no alarm (honest partial)");
ok(D.boardTruth(bare, now).doneTotal === 1, "fallback boardTruth payload");

/* Backend contract: নতুন aggregate query/field app.py-তে আছে */
for (const marker of ['"board_truth"', '"attention_tasks"',
    '"parked_tasks"', "oldest_queue_created_at",
    "recurring_active_count", "tasks_stale", "tasks_receipt_less",
    "open_blockers", "workers_running_total"])
  ok(appPy.includes(marker), "backend marker " + marker);

console.log("PASS test_dashboard_indexing_recheck_frontend (" + n + " checks)");
