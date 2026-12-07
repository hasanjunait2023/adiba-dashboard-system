/* Number truth (Alex 2026-12-06 04:32): Needs Action/verification
   প্রায় ১০ এদিক-ওদিক। Root cause ছিল একই label-এ একাধিক সংজ্ঞা:
   queue Home/Kanban/NeedsAction=all-3 (86) vs Overview/Teams=
   actionable (66); overview totals canonical-only; mobile Mama
   chip payload; automation/flow/KPI verification-running আলাদা।
   Fix: headline_counts এক aggregate, queue=actionable সবখানে,
   awaiting আলাদা label। এই test অমিল ফিরলে fail করবে। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const now = Date.parse("2026-12-06T04:32:00+06:00");
const iso = ms => new Date(ms).toISOString();

/* Live-আকারের fixture: queue 66 + awaiting 20 = all-3 86,
   running 9 (payload-এ recurringসহ 10), verification 2। */
const data = {
  tenant_view: "adiba",
  headline_counts: [{tenant_id: "adiba", total_tasks: 1325,
    running_count: 9, verification_count: 2, queue_tasks: 86,
    actionable_queue_tasks: 66, awaiting_count: 20,
    justified_wait_tasks: 129, alarm_tasks: 0, ready_count: 8,
    blocked_count: 3, parked_count: 106, done_count: 1110,
    done_today: 658, incoming_today: 700, mama_open_count: 4,
    recurring_active_count: 1}],
  team_work_stats: [
    {tenant_id: "adiba", team_id: "frontend", canonical_team: "Frontend",
     total_tasks: 800, queue_tasks: 50, actionable_queue_tasks: 40,
     awaiting_count: 10, justified_wait_tasks: 70, alarm_tasks: 0,
     ready_count: 5, running_count: 6, verification_count: 2,
     blocked_count: 2, parked_count: 60, done_count: 700,
     delivered_today: 400, mama_open_count: 3,
     oldest_actionable_queue_created_at: iso(now - 7200e3)},
    {tenant_id: "adiba", team_id: "backend", canonical_team: "Backend",
     total_tasks: 525, queue_tasks: 36, actionable_queue_tasks: 26,
     awaiting_count: 10, justified_wait_tasks: 59, alarm_tasks: 0,
     ready_count: 3, running_count: 3, verification_count: 0,
     blocked_count: 1, parked_count: 46, done_count: 410,
     delivered_today: 258, mama_open_count: 1,
     oldest_actionable_queue_created_at: iso(now - 3600e3)}],
  teams: [
    {tenant_id: "adiba", team_key: "frontend", name: "Frontend",
     kind: "standing", is_standing: true},
    {tenant_id: "adiba", team_key: "backend", name: "Backend",
     kind: "standing", is_standing: true}],
  counts: [{decisions_pending: 2, open_blockers: 2}],
  mama_breakdown: [{tenant_id: "adiba", total_count: 30,
    waiting_count: 12, working_count: 1, delivered_count: 2,
    done_count: 15, awaiting_count: 9, open_count: 4,
    with_receipt_count: 10}],
  tasks: [
    {task_key: "q1", title: "Queued", status: "পাওয়া",
     tenant_id: "adiba", canonical_team: "Frontend", gate: "none",
     created_at: iso(now - 3600e3), updated_at: iso(now - 3600e3),
     receipts: 0, progress_pct: 0},
    {task_key: "a1", title: "Awaiting", status: "অনুমোদন-অপেক্ষা",
     tenant_id: "adiba", canonical_team: "Frontend", gate: "mama",
     created_at: iso(now - 3600e3), updated_at: iso(now - 3600e3),
     receipts: 1, progress_pct: 90},
    {task_key: "r1", title: "Recurring running", status: "চলছে",
     tenant_id: "adiba", canonical_team: "Backend", gate: "none",
     is_recurring: true, spawn_receipts: 0,
     created_at: iso(now - 86400e3), updated_at: iso(now - 86400e3),
     progress_changed_at: iso(now - 86400e3), receipts: 0,
     progress_pct: 50}],
  attention_tasks: [], decision_requests: [], decision_responses: [],
  blockers: [], receipts: [], attention_actions: [],
  mentor_gates: [], device_metrics: [
    {device_key: "new_vps", label: "New VPS", online: true,
     checked_at: iso(now)}],
  spaces: [], chat_threads: [], chain_events: [], subtasks: []};

const k = D.kpis(data);
assert.strictEqual(k.running, 9, "running = চলছে non-recurring");
assert.strictEqual(k.verify, 2, "verification non-recurring");
assert.strictEqual(k.waiting, 66, "queue = actionable only");
assert.strictEqual(k.awaiting, 20, "awaiting separate label");
assert.strictEqual(k.blocked, 3);
assert.strictEqual(k.doneToday, 658);
assert.strictEqual(k.decisionsPending, 2);

/* Definition predicates */
assert(D.isQueueTask({status: "পাওয়া"}));
assert(D.isQueueTask({status: "planning"}));
assert(!D.isQueueTask({status: "অনুমোদন-অপেক্ষা"}),
  "awaiting is NOT queue");
assert(D.isAwaitingTask({status: "অনুমোদন-অপেক্ষা"}));
assert(!D.isQueueTask({status: "পাওয়া", is_ready: true}),
  "ready is NOT queue");
assert(!D.isStaleTask(data.tasks[2], now),
  "recurring active is not stale headline work");

/* Donut slices sum to total (no hidden bucket) */
const parts = D.donutParts(data, k);
assert.strictEqual(parts.reduce((a, p) => a + p.value, 0), k.total,
  "donut sum = total");

/* Live Overview totals = same aggregate numbers */
const ov = D.overviewPanelHtml(data, now, {open: true});
assert(ov.includes("9 running tasks · 2 verification"),
  "overview running/verification = headline");
assert(/queue<\/span><b>66<\/b>|<b>66<\/b>/.test(ov),
  "overview queue = 66 actionable");
assert(ov.includes("20"), "overview awaiting shown separately");
assert(!ov.includes(">86<") && !ov.includes("queue 86"),
  "overview never shows all-3 queue 86 as a count");

/* Kanban badges = headline; awaiting own column */
const kb = D.pageKanban(data);
assert(kb.includes("Awaiting Approval"), "kanban awaiting column");
assert(kb.includes(">66<") || kb.includes("66 tasks"),
  "kanban queue badge 66");
assert(kb.includes(">20<") || kb.includes("20 tasks"),
  "kanban awaiting badge 20");
assert(!kb.includes(">86<"), "kanban never badges all-3 86");

/* Teams page: queue per team actionable, header definition */
const tp = D.pageTeam(data);
assert(tp.includes("queue 40"), "team queue actionable 40");
assert(tp.includes("queue 26"), "team queue actionable 26");
assert(tp.includes("queue = Waiting/Planning only"),
  "teams definition label");

/* Needs Action queue alarm: actionable >3 only. Frontend 40 and
   Backend 26 both alarm with actionable numbers in title. */
const q = D.attentionQueue(data, now);
const queueItems = q.filter(i => i.kind === "queue");
assert.strictEqual(queueItems.length, 2, "two queue alarms");
assert(queueItems.some(i => i.title.includes("queue 40")),
  "alarm title actionable 40, not 50");
assert(queueItems.some(i => i.title.includes("queue 26")),
  "alarm title actionable 26, not 36");
/* A team with awaiting-only load must NOT queue-alarm */
const calm = JSON.parse(JSON.stringify(data));
calm.team_work_stats = [{tenant_id: "adiba", team_id: "frontend",
  canonical_team: "Frontend", queue_tasks: 12,
  actionable_queue_tasks: 2, awaiting_count: 10}];
calm.tasks = []; calm.attention_tasks = [];
assert.strictEqual(
  D.attentionQueue(calm, now).filter(i => i.kind === "queue").length,
  0, "awaiting-only team does not queue-alarm");

/* Home Today strip decisions = aggregate, not payload list */
const strip = D.todayStrip(data, now);
assert(strip.includes(">2<"), "today decisions aggregate 2");
assert(strip.includes(">9<"), "today running 9");

/* Mobile chips = desktop badges (kanban + mama aggregate) */
const badges = {decisions: 2, mama: 4, alerts: q.length, chats: 0};
const mobK = D.mobileAppHead({page: "kanban"}, data, k, badges,
  {key: "adiba", name: "Adiba"});
assert(mobK.includes("Queue") && mobK.includes("Awaiting"),
  "mobile kanban chips queue+awaiting");
assert(mobK.includes('title="66"'), "mobile queue chip 66");
assert(mobK.includes('title="20"'), "mobile awaiting chip 20");
const mobM = D.mobileAppHead({page: "mama"}, data, k, badges,
  {key: "adiba", name: "Adiba"});
assert(mobM.includes('title="12"'),
  "mobile mama In Queue = aggregate 12, not payload");
assert(mobM.includes('title="2"'),
  "mobile mama Delivered = aggregate 2");

/* FEBE2205 aria audit: device collector না এলে online% অজানা —
   ring aria-label-এ মিথ্যা "0% online" নয়, ring-ই থাকবে না;
   metrics থাকলে আসল % ring aria-তে থাকবে। */
const noDev = JSON.parse(JSON.stringify(data));
noDev.device_metrics = [];
const mobDevNone = D.mobileAppHead({page: "devices"}, noDev, k,
  badges, {key: "adiba", name: "Adiba"});
assert(mobDevNone.includes("collector has not reported yet"),
  "devices unknown note থাকে");
assert(!mobDevNone.includes('aria-label="0% online"'),
  "collector না এলে aria-তে মিথ্যা 0% online নয়");
assert(!mobDevNone.includes("app-hero-ring"),
  "collector না এলে ring বাদ (unknown, 0 নয়)");
const withDev = JSON.parse(JSON.stringify(data));
withDev.device_metrics = [{online: true}, {online: true},
  {online: false}, {online: false}];
const mobDev = D.mobileAppHead({page: "devices"}, withDev, k,
  badges, {key: "adiba", name: "Adiba"});
assert(mobDev.includes('aria-label="50% online"'),
  "metrics থাকলে ring aria-তে আসল 50% online");

/* FEBE2305 null honesty: collector না এলে devices hero big
   "0/4" মিথ্যা শূন্য নয় — "—/4" সৎ unknown; metrics থাকলে
   আসল "2/4"। Score ring: score null/missing হলে "Score 0"
   নয় — "—" + aria "Score unknown"; আসল score অপরিবর্তিত।
   Mentor dims সব না থাকলে total unknown (আংশিক যোগফল নয়)। */
assert(mobDevNone.includes('app-hero-big">—/4<'),
  "collector না এলে hero big —/4, মিথ্যা 0/4 নয়");
assert(mobDev.includes('app-hero-big">2/4<'),
  "metrics থাকলে hero big আসল 2/4");
D.applyRouteChunkData("mentor-discovery",
  require("../api/chunk-mentor-discovery-data.js"));
const nullStrat = D.strategyDiscoveryCardHtml(
  {id:"s-null",name:"Unscored Strategy",score:null,
   score_breakdown:null,status:"shortlisted"},1,false);
assert(!nullStrat.includes('aria-label="Score 0 of 100"'),
  "strategy score null হলে aria-তে মিথ্যা Score 0 নয়");
assert(nullStrat.includes('aria-label="Score unknown"') &&
  nullStrat.includes("<b>—</b>"),
  "strategy score null হলে — + Score unknown");
const realStrat = D.strategyDiscoveryCardHtml(
  {id:"s-real",name:"Scored Strategy",score:72,
   score_breakdown:null,status:"shortlisted"},1,false);
assert(realStrat.includes('aria-label="Score 72 of 100"'),
  "strategy আসল score 72 অপরিবর্তিত");
const nullRepo = D.repoDiscoveryCardHtml(
  {id:"r-null",name:"Unscored Repo",score:null,
   score_breakdown:{},status:"shortlisted"},1,false);
assert(!nullRepo.includes('aria-label="Score 0 of 100"') &&
  nullRepo.includes('aria-label="Score unknown"'),
  "repo score null হলে Score unknown, মিথ্যা 0 নয়");
assert.strictEqual(
  D.mentorDiscoveryTotal({scores:{clarity:16}}), null,
  "mentor dims আংশিক হলে total null (unknown)");
assert.strictEqual(D.mentorDiscoveryTotal({scores:
  {clarity:16,reputation:15,fit:18,resources:18,alignment:17}}), 84,
  "mentor সব dims থাকলে আসল total 84");

console.log("NUMBER_TRUTH_TEST_OK");
