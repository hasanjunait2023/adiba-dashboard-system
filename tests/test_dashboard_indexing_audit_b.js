/* Indexing audit Slice B (Alex 2026-12-06 02:49) —
   node backend/tests/test_dashboard_indexing_audit_b.js
   Dashboard সব surface-এ data ঠিক জায়গায়/ঠিক সময়ে:
   clone mentor A-to-Z (label/org/chat), count-truth (capped
   500 payload নয়, aggregate), Kanban/sidebar/Home/mobile
   একই সংখ্যা। Grouping/Project-Mgmt card pilot task-এর scope —
   এখানে duplicate নয়। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const appPy = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");
const now = Date.now(), iso = ms => new Date(ms).toISOString();
/* Backend hourly_task_counts: hour_start Dhaka wall time (naive),
   app.py date_trunc('hour', ... AT TIME ZONE 'Asia/Dhaka')। */
const dhakaHour = msAgo =>
  new Date(now - msAgo + 6 * 3600e3).toISOString().slice(0, 13)
  + ":00:00";

/* ---- 1. Clone mentor label: raw key নয়, নাম + Mentor clone ---- */
assert.strictEqual(D.mentorDisplayLabel("mentor-trader-dale"),
  "Trader Dale · Mentor clone", "clone space_key label");
assert.strictEqual(D.mentorDisplayLabel(
  {mentor_id: "MENTOR-BOB_VOLMAN", name: "Bob Volman"}),
  "Bob Volman · Mentor clone", "clone mentor_id label");
assert.strictEqual(D.displayTeamName("mentor-trader-dale-team"),
  "Trader Dale · Mentor clone team", "clone team label, not raw key");
assert.strictEqual(D.displayOwnerName("mentor-bob-volman-team"),
  "Bob Volman · Mentor clone team", "clone owner label");
assert.strictEqual(D.displayChatAgentName(
  {thread_key: "mentor-trader-dale", agent_name: "mentor-trader-dale"}),
  "Trader Dale · Mentor clone", "clone chat agent label");
assert.strictEqual(D.displayChatThreadName(
  {thread_key: "mentor-bob-volman", name: "mentor-bob-volman"}),
  "Bob Volman · Mentor clone — Branch", "clone chat thread label");
/* core mentor label অপরিবর্তিত */
assert.strictEqual(D.displayTeamName("Mentor 01 team"),
  "Inner Circle Trader (ICT) — ICT Concepts · Mentor 01 team");

const spaces = [
  {space_key: "mentor-01", name: "Mentor 01"},
  {space_key: "mentor-02", name: "Mentor 02"},
  {space_key: "mentor-03", name: "Mentor 03"},
  {space_key: "mentor-trader-dale", name: "Trader Dale · Mentor clone"},
  {space_key: "mentor-bob-volman", name: "Bob Volman · Mentor clone"},
  {space_key: "backend-infra", name: "Backend/Infra"}];
const tasks = [
  {task_key: "td1", title: "Trader Dale intake", status: "চলছে",
   space_key: "mentor-trader-dale", space: "Trader Dale · Mentor clone",
   assignee_team: "mentor-trader-dale-team", team_id: "mentor-trader-dale-team",
   assignee_agent: "TD-1", tenant_id: "adiba", gate: "mama", receipts: 1,
   progress_pct: 30, created_at: iso(now - 7200e3),
   started_at: iso(now - 3600e3), updated_at: iso(now - 60e3)},
  {task_key: "m1", title: "ICT task", status: "সম্পন্ন",
   space_key: "mentor-01", assignee_team: "Mentor 01 team",
   tenant_id: "adiba", gate: "none", receipts: 0, progress_pct: 100,
   evidence_link: "ev.md", created_at: iso(now - 7200e3),
   completed_at: iso(now - 600e3), updated_at: iso(now - 60e3)}];
/* Capped payload (2 task) বনাম আসল aggregate (900) — count truth */
const data = {
  principal_kind: "owner", tenant_view: "adiba", spaces, tasks,
  lists: [], decision_requests: [], blockers: [], receipts: [],
  subtasks: [], chain_events: [], attention_actions: [],
  mentor_gates: [], strategies: [], engines: [
    {engine_id: "ENG-TD-1", mentor_id: "MENTOR-TRADER_DALE",
     strategy_version: "v1", execution_mode: "shadow",
     lifecycle_state: "draft", development_status: "building"}],
  backtest_runs: [{run_id: "BT-1", mentor_id: "MENTOR-BOB_VOLMAN",
    strategy_version: "v1", status: "done", started_at: iso(now - 3600e3)}],
  journal_by_mentor: [], journal_agg: [], journal_periods: [],
  journal_recent: [], journal_by_engine: [], counts: [],
  /* Cap-proof hourly aggregate: peak 42 (2h আগে), মোট 59 done/24h */
  hourly_task_counts: [
    {tenant_id: "adiba", hour_start: dhakaHour(2 * 3600e3),
     done_count: 42, new_count: 5},
    {tenant_id: "adiba", hour_start: dhakaHour(5 * 3600e3),
     done_count: 17, new_count: 3}],
  device_metrics: [], chat_threads: [],
  teams: [
    {team_key: "mentor-trader-dale-team", kind: "mentor",
     name: "Trader Dale · Mentor clone team"},
    {team_key: "mentor-bob-volman-team", kind: "mentor",
     name: "Bob Volman · Mentor clone team"}],
  mentors: [
    {mentor_id: "MENTOR-001", name: "Inner Circle Trader", status: "active"},
    {mentor_id: "MENTOR-TRADER_DALE", name: "Trader Dale", status: "active"},
    {mentor_id: "MENTOR-BOB_VOLMAN", name: "Bob Volman", status: "active"}],
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Frontend Team",
     total_tasks: 500, queue_tasks: 10, actionable_queue_tasks: 7,
     justified_wait_tasks: 3, alarm_tasks: 2, ready_count: 3,
     delivered_today: 200, running_count: 30, verification_count: 3,
     blocked_count: 1, parked_count: 20, done_count: 430,
     scheduled_count: 4, incoming_today: 120, mama_open_count: 2,
     workers_running: 5, active_with_agent: 5},
    {tenant_id: "adiba", canonical_team: "mentor-trader-dale-team",
     total_tasks: 400, queue_tasks: 5, actionable_queue_tasks: 5,
     justified_wait_tasks: 0, alarm_tasks: 1, ready_count: 0,
     delivered_today: 150, running_count: 28, verification_count: 2,
     blocked_count: 1, parked_count: 37, done_count: 326,
     scheduled_count: 2, incoming_today: 90, mama_open_count: 1,
     workers_running: 3, active_with_agent: 3,
     current_title: "Trader Dale intake",
     current_project: "Trader Dale · Mentor clone",
     current_status: "চলছে", current_started_at: iso(now - 3600e3)}],
  tenant_projects: spaces.map((s, i) => ({
    tenant_id: "adiba", space_key: s.space_key, name: s.name,
    tasks_total: 100 + i, tasks_done: 40, tasks_running: 7,
    tasks_blocked: 2, tasks_queue: 9, tasks_open: 55,
    tasks_verification: 3, tasks_parked: 5,
    workers_running: 2, teams_running: 1, delivered_today: 1,
    incoming_today: 2, last_instruction_at: iso(now - 600e3),
    oldest_running_started_at: iso(now - 3600e3)})),
  tenants: [{slug: "adiba", display_name: "Adiba", kind: "ceo",
             status: "active"}]};

/* ---- 2. Org Tree: clone team আছে, live, raw key নয় ---- */
const org = D.pageOrg(data);
assert(org.includes("Trader Dale · Mentor clone team"),
  "org clone team card");
assert(org.includes("Bob Volman · Mentor clone team"),
  "org second clone team card");
assert(!org.includes(">mentor-trader-dale-team<"),
  "org no raw clone team key");

/* ---- 3. Home count-truth: donut/mama/top-team/mentor aggregate ---- */
const home = D.pageHome(data);
assert(home.includes(">900<"), "home donut total = aggregate 900");
assert(home.includes("Running — <b>58</b>"),
  "home donut running = aggregate 58");
assert(home.includes('font-size:1.6rem">3</span>'),
  "home Mama queue = aggregate mamaOpen 3, not capped payload 1");
assert(home.includes("Frontend Team") && home.includes("500 tasks"),
  "home top teams from aggregate total_tasks");
assert(home.includes("Trader Dale · Mentor clone team"),
  "home clone team label, not raw key");
assert(!home.includes(">mentor-trader-dale-team<"),
  "home no raw clone team key");
/* Spacing+analytics (Alex 2026-12-06 05:33): mentor text-card বদলে
   bar analytics — মান tenant_projects aggregate থেকেই (capped
   payload-এ clone mentor-এর মাত্র 1 task, aggregate-এ 103)। */
assert(home.includes("Project / mentor activity"),
  "home bottom = project/mentor bar analytics");
assert(home.includes("project aggregate"),
  "home mentor analytics labelled project aggregate");
/* Homepage polish (Alex 2026-12-06 23:23): mentor sub সংক্ষেপ
   (text density ভারসাম্য) — সংখ্যা একই aggregate থেকেই। */
assert(home.includes(
  "40/103 done · run 7 · ver 3 · queue 9 · blk 2"),
  "home clone mentor done/total/running/queue = aggregate");
assert(home.includes("<b>39%</b>"),
  "home clone mentor bar = 40/103 done share");
assert(home.includes("Now: Trader Dale intake"),
  "home mentor activity shows running work title");
/* Team throughput: team_work_stats aggregate, delivered-today bar */
assert(home.includes("Team throughput · delivered today"),
  "home team throughput analytics");
assert(home.includes("team aggregate"),
  "home throughput labelled team aggregate");
assert(home.includes(
  "500 tasks · done 430 · running 30 · verification 3 · queue 7 · blocked 1"),
  "home Frontend throughput = team aggregate incl. actionable queue");
assert(home.includes(
  "400 tasks · done 326 · running 28 · verification 2 · queue 5 · blocked 1"),
  "home clone-team throughput = team aggregate");
/* Hourly peak: hourly_task_counts aggregate, capped payload নয় */
assert(home.includes("Hourly completion peak"),
  "home hourly peak analytics");
assert(home.includes("hourly aggregate"),
  "home hourly labelled hourly aggregate, not partial");
assert(home.includes("peak · 42 done in that hour"),
  "home hourly peak = aggregate 42");
assert(home.includes("59 done / 24h · 8 new"),
  "home hourly 24h total = aggregate 59 done / 8 new");
/* KPI board analytics: একই aggregate, funnel/flow/mentor bar */
const kpi = D.kpiAnalyticsHtml(data);
assert(kpi.includes("Board analytics · live now"),
  "KPI board analytics section");
assert(kpi.includes("Status funnel") &&
       kpi.includes("headline aggregate"),
  "KPI funnel from headline aggregate");
assert(kpi.includes("84% of 900 total"),
  "KPI funnel done 756 = 84% of aggregate 900");
assert(kpi.includes("6% of 900 total"),
  "KPI funnel running 58 = 6% of aggregate 900");
assert.strictEqual(D.kpis(data).waiting, 12,
  "KPI queue = actionable aggregate 7+5, not queue_tasks 15");
assert.strictEqual(D.kpis(data).awaiting, 3,
  "KPI awaiting = queue_tasks 15 - actionable 12");
assert(kpi.includes("WIP (running + verification) 63"),
  "KPI flow WIP = aggregate running 58 + verification 5");
assert(kpi.includes("Mentor progress") &&
       kpi.includes("40/103 done"),
  "KPI mentor progress = project aggregate");

/* ---- 4. Sidebar project count aggregate (tasks_open) ---- */
assert.strictEqual(typeof D.sidebarProjectCounts, "function",
  "sidebarProjectCounts helper exported");
const counts = D.sidebarProjectCounts(data);
assert.strictEqual(counts["mentor-trader-dale"], 55,
  "sidebar clone open count = aggregate tasks_open");
assert.strictEqual(counts["mentor-01"], 55,
  "sidebar mentor open count = aggregate, not capped payload");

/* ---- 5. Kanban unfiltered badge aggregate, filtered payload ---- */
D.state.kanbanFilter = {project: "", team: "", device: "", gate: "",
                        queue: ""};
const kanban = D.pageKanban(data);
assert(kanban.includes('data-state="running"') &&
       kanban.includes(">58</span>"),
  "kanban running badge = aggregate 58");
assert(kanban.includes(">756</span>"),
  "kanban done badge = aggregate 756");
assert(kanban.includes("900 tasks"),
  "kanban total = aggregate 900");
D.state.kanbanFilter = {project: "mentor-trader-dale", team: "",
                        device: "", gate: "", queue: ""};
const kanbanF = D.pageKanban(data);
assert(kanbanF.includes("1 tasks"),
  "kanban filtered total = shown payload count");
D.state.kanbanFilter = {project: "", team: "", device: "", gate: "",
                        queue: ""};

/* ---- 6. Trading engine/backtest mentor label ---- */
const trading = D.pageTrading(data);
assert(trading.includes("Trader Dale · Mentor clone"),
  "trading clone mentor label");
assert(!trading.includes("MENTOR-TRADER_DALE ·"),
  "trading engine card no raw mentor_id label");
assert(!trading.includes(">MENTOR-BOB_VOLMAN<"),
  "trading backtest no raw mentor_id label");

/* ---- 7. Palette task sub clone team label ---- */
const pal = D.paletteItems(data, "trader dale intake");
assert(pal.some(i => i.kind === "Task" &&
  i.sub.includes("Trader Dale · Mentor clone team")),
  "palette task sub clone team label");

/* ---- 8. Backend aggregate contract: tasks_open/verification/parked ---- */
for (const col of ["tasks_open", "tasks_verification", "tasks_parked"])
  assert(appPy.includes("AS " + col), "backend column " + col);
/* mama_open_count: mama_then_alex-ও Mama gate-এই আটকে */
assert(appPy.includes("gate IN ('mama', 'mama_then_alex')"),
  "mama_open_count includes mama_then_alex");

/* ---- 9. Mobile hero + sidebar badge একই aggregate (source guard) ---- */
assert(js.includes("const mamaOpen=k.mamaOpen"),
  "mobile hero Mama = k.mamaOpen aggregate");
assert(js.includes("mama:k.mamaOpen"),
  "sidebar Mama badge = k.mamaOpen aggregate");

/* ---- 10. Timing: stale loadData response নতুন tenant view
   overwrite করবে না (sequence guard) ---- */
assert(js.includes("loadSeq"), "loadData sequence guard");
assert(js.includes("seq!==loadSeq"), "stale response dropped");

console.log("INDEXING_AUDIT_B_TEST_OK");
