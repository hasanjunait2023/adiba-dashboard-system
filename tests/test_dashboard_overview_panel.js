/* Right live overview panel test — node backend/tests/test_dashboard_overview_panel.js
   Alex 2026-12-06 01:29: right-side panel (chat panel-এর মতো
   minimize/open, সব page), উপরে project card, নিচে ছোট ২-column
   team card, realtime running/idle/scheduled/blocked/queue/worker,
   click-এ panel-এর ভিতরেই expand detail (কাজ/project/worker/
   কতক্ষণ, আজকের history, work/delivered/incoming/delivery time),
   project progress/agent/worker/duration/last instruction। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const appPy = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");

const T0 = Date.parse("2026-12-06T01:30:00+06:00");
const iso = ms => new Date(ms).toISOString();
const task = (key, team, status, extra) => Object.assign({
  task_key: key, title: "Task " + key, status, tenant_id: "adiba",
  canonical_team: team, assignee_team: team, space: "Mentor 01",
  space_key: "mentor-01",
  started_at: iso(T0 - 3600e3), created_at: iso(T0 - 7200e3),
  updated_at: iso(T0 - 60e3)}, extra || {});

const payload = {
  tenant_view: "adiba",
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Frontend Team",
     total_tasks: 98, queue_tasks: 4, actionable_queue_tasks: 2,
     justified_wait_tasks: 3, delivered_today: 12,
     running_count: 3, verification_count: 1, blocked_count: 1,
     verification_oldest_age_seconds: 3723,
     scheduled_count: 2, incoming_today: 20, workers_running: 3,
     active_with_agent: 2,
     work_seconds_today: 5 * 3600, avg_delivery_seconds_today: 1500,
     current_title: "Kanban compact header",
     current_project: "System", current_status: "চলছে",
     current_started_at: iso(T0 - 3723e3)},
    {tenant_id: "adiba", canonical_team: "Finance",
     total_tasks: 10, queue_tasks: 0, delivered_today: 0,
     running_count: 0, verification_count: 0, blocked_count: 0,
     scheduled_count: 1, incoming_today: 0, workers_running: 0,
     active_with_agent: 0,
     work_seconds_today: null, avg_delivery_seconds_today: null,
     current_title: null},
    {tenant_id: "hermes", canonical_team: "Hermes Team",
     total_tasks: 5, queue_tasks: 1, delivered_today: 1,
     running_count: 9, verification_count: 0, blocked_count: 0,
     scheduled_count: 0, incoming_today: 1, workers_running: 9}],
  tenant_projects: [
    {tenant_id: "adiba", space_key: "mentor-01", name: "Mentor 01",
     tasks_total: 40, tasks_done: 10, tasks_running: 3,
     tasks_blocked: 1, tasks_queue: 4, workers_running: 3,
     teams_running: 2, delivered_today: 4, incoming_today: 6,
     last_instruction_at: iso(T0 - 1800e3),
     oldest_running_started_at: iso(T0 - 7200e3)},
    {tenant_id: "adiba", space_key: "system", name: "System",
     tasks_total: 100, tasks_done: 80, tasks_running: 5,
     tasks_blocked: 0, tasks_queue: 9, workers_running: 5,
     teams_running: 4, delivered_today: 9, incoming_today: 11,
     last_instruction_at: iso(T0 - 600e3),
     oldest_running_started_at: iso(T0 - 3600e3)},
    {tenant_id: "hermes", space_key: "mentor-01", name: "Mentor 01",
     tasks_total: 999, tasks_done: 999, tasks_running: 99}],
  tasks: [
    task("f1", "Frontend Team", "চলছে", {assignee_agent: "FE-1"}),
    task("f2", "Frontend Team", "verification", {assignee_agent: "FE-2"}),
    task("f3", "Frontend Team", "সম্পন্ন",
      {completed_at: iso(T0 - 900e3)}),
    task("f4", "Frontend Team", "পাওয়া", {is_ready: true}),
    task("h1", "Hermes Team", "চলছে",
      {tenant_id: "hermes", assignee_agent: "H-1"})]};

// team হিসাব: aggregate সত্য, অন্য tenant বাদ, idle team-ও থাকে
const t = D.overviewTeams(payload, T0);
assert.strictEqual(t.totalTeams, 2, "tenant filter: hermes team বাদ");
assert.strictEqual(t.runningTeams, 1);
/* Alex 2026-12-06 02:10: total/working-এর পাশাপাশি idle team
   হিসাবও totals-এ চাই (44 total, 24 working → idle কত?)। */
assert.strictEqual(t.idleTeams, 1, "idle = queued + empty (idle_scan)");
assert.strictEqual(t.waitingNotIdleTeams, 0);
/* Single three-state definition (2026-12-06): working /
   queued-not-working / idle-empty; idle = queued + empty =
   idle_scan's idle. Finance: queue 0, nothing active. */
assert.strictEqual(t.queuedNotWorkingTeams, 0);
assert.strictEqual(t.idleEmptyTeams, 1);
assert.strictEqual(t.runningTeams + t.queuedNotWorkingTeams +
  t.waitingNotIdleTeams + t.idleEmptyTeams, t.totalTeams,
  "চার অবস্থার যোগ = total");
assert.strictEqual(D.teamWorkState(1, 5), "working");
assert.strictEqual(D.teamWorkState(0, 2), "queued-not-working");
assert.strictEqual(D.teamWorkState(0, 0), "idle-empty");
assert.strictEqual(D.teamWorkState(0, 0, 2), "waiting-not-idle",
  "justified wait = waiting-not-idle, idle নয়");
assert.strictEqual(D.teamWorkState(0, 1, 2), "queued-not-working");
const t3 = D.overviewTeams({tenant_view: "adiba", tasks: [],
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Working Team",
     running_count: 1, verification_count: 0,
     actionable_queue_tasks: 3},
    {tenant_id: "adiba", canonical_team: "Queued Team",
     running_count: 0, verification_count: 0,
     actionable_queue_tasks: 2},
    {tenant_id: "adiba", canonical_team: "Empty Team",
     running_count: 0, verification_count: 0,
     actionable_queue_tasks: 0}]}, T0);
assert.strictEqual(t3.runningTeams, 1);
assert.strictEqual(t3.queuedNotWorkingTeams, 1,
  "queue-only team = queued-not-working, idle-empty নয়");
assert.strictEqual(t3.idleEmptyTeams, 1);
assert.strictEqual(t3.idleTeams, 2, "idle = queued + empty");
assert.strictEqual(t3.teams.find(e=>e.team==="Queued Team").state,
  "queued-not-working");
const html3 = D.overviewPanelHtml({tenant_view: "adiba", tasks: [],
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Queued Team",
     running_count: 0, verification_count: 0,
     actionable_queue_tasks: 2}]}, T0, {open: true, expand: null});
assert(html3.includes("Queued · not working — Q 2"),
  "card-এ queued-not-working অবস্থার নাম");
assert(html3.includes("queued, not working") &&
  html3.includes("idle-empty teams"), "totals-এ তিন-অবস্থা ভাগ");
assert.strictEqual(t.runningTasks, 4, "3 running + 1 verification");
assert.strictEqual(t.workers, 3);
/* "2 workers" বিভ্রান্তি (Alex 02:10): workers = running কাজে
   নাম-লেখা distinct assignee_agent মাত্র; live-এ 55 active
   কাজের মাত্র 5টায় নাম ছিল (distinct 2)। Coverage জানাতে হবে। */
assert.strictEqual(t.workersNamedTasks, 2,
  "কয়টা active কাজে agent নাম আছে");
const fe0 = t.teams.find(e=>e.team==="Frontend Team");
assert.strictEqual(t.queue, 2, "actionable queue only");
assert.strictEqual(fe0.justifiedWait, 3, "justified wait split");
assert.strictEqual(t.blocked, 1);
const fe = t.teams[0];
assert.strictEqual(fe.team, "Frontend Team", "active team আগে");
assert.strictEqual(fe.idle, false);
assert.strictEqual(fe.ready, 1, "Ready payload থেকে, queue নয়");
assert.strictEqual(fe.deliveredList.length, 1, "আজকের delivered তালিকা");
assert.strictEqual(t.teams[1].idle, true, "Finance idle");
assert.strictEqual(t.teams[1].scheduled, 1, "idle কিন্তু scheduled");

// project হিসাব: mentor আগে, progress, অন্য tenant মেশে না
const projects = D.overviewProjects(payload, T0);
/* Alex 2026-12-06 01:38: Projects শুধু mentor project —
   System/Backend/Owner inside কাজ, project নয়। Always-show
   তালিকা পরে বেড়েছে Alex-এর সিদ্ধান্তে: JadeCap add
   2026-12-07 02:29, Secret Mindset পুরো mentor add 02:32
   (DECISIONS.md); homepage stage card-এ নতুন mentor একে একে
   যোগ হবে (2026-12-06 23:39)। তাই data-ছাড়া payload-এও
   পাঁচটা সৎ শূন্য card, ক্রম 01→02→03→JadeCap→Secret Mindset।
   Dale/DaviddTech/Brad Goh data/task থাকলে আসে; parked
   Kevin Davey/Bob Volman (archive 2026-12-07 02:23) data
   ছাড়া জোর করে নয়। */
assert.strictEqual(projects.length, 5);
assert.deepStrictEqual(projects.map(p=>p.key),
  ["mentor-01","mentor-02","mentor-03","mentor-jadecap",
   "mentor-secret-mindset"], "always-show পাঁচ mentor, ক্রমে");
assert.strictEqual(projects[1].total, 0, "data ছাড়া mentor সৎ শূন্য");
assert.strictEqual(projects[1].pct, null, "শূন্যে বানানো % নয়");
for(const k of ["mentor-jadecap","mentor-secret-mindset"]){
  const e = projects.find(p=>p.key===k);
  assert.strictEqual(e.total, 0, k+" data ছাড়া সৎ শূন্য");
  assert.strictEqual(e.pct, null, k+" শূন্যে বানানো % নয়");
  assert.strictEqual(e.aggregateMissing, true,
    k+" aggregate payload-এ নেই — সৎ flag");
  assert.strictEqual(e.parked, false, k+" core group, parked নয়");}
assert(!projects.some(p=>p.key==="mentor-kevin-davey"||
  p.key==="mentor-bob-volman"),
  "parked/archived mentor data ছাড়া জোর করে card নয়");
assert.strictEqual(projects[0].pct, 25);
assert.strictEqual(projects[0].total, 40, "hermes 999 মেশেনি");
assert.strictEqual(projects[0].workers, 3);
assert.strictEqual(projects[0].teams, 2);

// panel html: totals, project আগে team পরে, ২-column grid class
const html = D.overviewPanelHtml(payload, T0, {open: true, expand: null});
assert(html.includes("Live overview"), "panel title");
/* Alex 2026-12-06 04:24: header "running" = চলছে only (3),
   verification আলাদা (1) — Today/Focus-এর একই সংজ্ঞা। আগে
   3+1=4-কে "4 running" বলত, Today 11 vs Live 68 mismatch। */
assert(html.includes("3 running tasks · 1 verification"),
  "header running=চলছে only, verification আলাদা");
assert(html.includes("3 running tasks · 1 verification · oldest 1h 2m"),
  "header live count পুরো: running + verification + oldest সব word");
assert(html.includes("verification oldest age"),
  "totals label পুরো word, কাটা নয়");
assert(html.includes("awaiting approval"), "awaiting approval label পুরো");
assert(!html.includes(">4 running<") && !html.includes(" 4 running tasks"), "active-কে running label নয়");
assert.strictEqual(t.runningOnly, 3);
assert.strictEqual(t.verificationTasks, 1);
assert(html.includes("teams idle"), "totals-এ idle team হিসাব");
assert(html.includes("named workers"),
  "workers label সৎ: নাম-লেখা agent-ই গোনা হয়");
assert(html.includes("2 of 4 active tasks (running + verification) have an agent name"),
  "coverage note: বাকি কাজে নাম নেই বলে worker দেখায় না");
assert(html.indexOf("Projects") < html.indexOf("Teams"),
  "project section উপরে, team নিচে");
assert(html.includes('data-overview-project="mentor-01"'));
assert(html.includes('data-overview-team="Frontend Team"'));
/* Alex 2026-12-06 22:13 uniform mentor card (20:05 compact
   superseded): সব card একই কাঠামো — নাম/stage/progress/status;
   destination/next works কার্ডে নয়, click-detail-এ। */
assert(html.includes("ov-proj-card"), "mentor card class");
assert(html.includes("ov-mentor-card"), "uniform mentor card class");
assert(html.includes("25% · 10/40 done"), "uniform card-এ progress done/total");
assert(!html.includes("ov-ring"), "compact card-এ progress ring নয়");
assert(!html.includes("Destination:"), "compact card-এ destination নয়");
assert(!html.includes("data-rmv-next="), "compact card-এ next works নয়");
assert(html.includes("3 running · 0 verification"),
  "compact card-এ running/verification আলাদা সংখ্যা");
assert(html.includes("ov-segbar"), "team segment bar");
assert(html.includes("ov-wdots"), "worker dots");
assert(html.includes("Mentor projects"), "section label mentor");
assert(html.includes("Mentor 02") && html.includes("Mentor 03"),
  "core mentor card-গুলো আছে");
assert(!html.includes('data-overview-project="system"'),
  "System project card নয়");
assert(html.includes("3 running · 1 verif."), "team running card");
assert(html.includes("Idle · empty · scheduled"),
  "idle-empty+scheduled সৎ label (তিন-অবস্থা সংজ্ঞা)");
assert(!html.includes("Hermes Team"), "অন্য tenant panel-এ নয়");
assert(html.includes("ov-dot is-live"), "live dot");
assert(html.includes('data-overview-toggle="1"'), "minimize button");

// expand team: panel-এর ভিতরেই detail — কাজ/project/worker/আজ
const teamOpen = D.overviewPanelHtml(payload, T0,
  {open: true, expand: {type: "team", key: "Frontend Team"}});
assert(teamOpen.includes("ov-detail"), "expand detail ভিতরে");
assert(teamOpen.includes("Kanban compact header"), "current work");
assert(teamOpen.includes("Project: System"), "current project");
assert(teamOpen.includes("stopwatch"), "কতক্ষণ ধরে — live clock");
assert(teamOpen.includes("FE-1"), "worker নাম");
assert(teamOpen.includes("5h 0m"), "আজ work time");
assert(teamOpen.includes("25m"), "avg delivery time");
assert(teamOpen.includes("Task f3"), "আজ delivered history");
assert(teamOpen.includes('data-task="f1"'), "running task click modal");

// expand project: progress/worker/teams/last instruction
const projOpen = D.overviewPanelHtml(payload, T0,
  {open: true, expand: {type: "project", key: "mentor-01"}});
assert(projOpen.includes("10/40 done · 25%"), "project progress detail");
assert(projOpen.includes("Last instruction"), "last instruction label");
assert(projOpen.includes("30m ago"), "last instruction কখন");
assert(projOpen.includes("longest running"), "কতক্ষণ ধরে চলছে");

// minimized: edge tab, running সংখ্যা দেখা যায়
const min = D.overviewPanelHtml(payload, T0, {open: false});
assert(min.includes("ov-edge"), "minimized edge tab");
assert(min.includes("Live · 3 running"), "edge-এ running count");
assert(!min.includes("ov-grid"), "minimized-এ card নয়");

// empty payload: honest empty, বানানো সংখ্যা নয়
const empty = D.overviewPanelHtml({}, T0, {open: true, expand: null});
assert(empty.includes("Mentor 01") && empty.includes("Mentor 03"),
  "empty payload-এও always-show mentor সৎ শূন্য card");
assert(empty.includes("No team data yet."));
assert.strictEqual(D.ovDur(null), "—");
assert.strictEqual(D.ovDur(90), "1m");

// shell/topbar/handler বসানো + scroll preserve
assert(js.includes("overviewPanelHtml(D)"), "render-এ panel");
assert(js.includes("with-overview"), "shell grid class");
assert(js.includes("data-overview-toggle"), "topbar/edge toggle");
assert(js.includes("adiba-overview-panel"), "পছন্দ localStorage");
assert(js.includes('".overview-panel"'), "SSE scroll preserve");
assert(js.includes("[data-overview-team]"), "team expand handler");
assert(js.includes("[data-overview-project]"), "project expand handler");

// CSS: ২-column, grid areas, mobile sheet, reduced motion
assert(css.includes(".ov-grid{display:grid;grid-template-columns:1fr 1fr"),
  "ছোট card ২ column");
assert(css.includes('.shell.with-overview{'), "overview grid");
assert(css.includes("grid-area:overview"), "grid area");
assert(css.includes("@media(max-width:760px)"), "mobile");
assert(css.includes(".ov-dot.is-live{animation:none}"),
  "reduced-motion-এ pulse বন্ধ");
// Alex 01:38: topbar sync + draggable tab + motion একবার
assert(css.includes(".shell.with-overview .topbar{flex-wrap:nowrap}"),
  "panel খুললে topbar এক সারি, wrap/shift নয়");
assert(css.includes(".ov-edge{touch-action:none"), "edge tab drag");
assert(css.includes("@keyframes ov-slide-in"), "panel motion");
assert(css.includes(".overview-panel.ov-enter .ov-card"),
  "card stagger শুধু enter-এ");
assert(js.includes("data-overview-edge"), "draggable edge tab");
assert(js.includes("adiba-overview-edge-pos"), "drag অবস্থান মনে থাকে");
assert(js.includes("overviewEdgeDraggedAt"),
  "drag শেষের click panel খোলে না");
assert(js.includes("ov-enter"), "motion শুধু toggle মুহূর্তে");

// backend aggregate column contract
for (const col of ["blocked_count", "scheduled_count", "incoming_today",
    "workers_running", "active_with_agent", "work_seconds_today",
    "avg_delivery_seconds_today", "tasks_blocked", "tasks_queue",
    "teams_running", "last_instruction_at",
    "oldest_running_started_at"])
  assert(appPy.includes(col), "backend column " + col);
assert(appPy.includes("count(DISTINCT assignee_agent)"),
  "worker = distinct assignee_agent");
assert(appPy.includes("max(k.created_at)"),
  "last instruction = সবশেষ তৈরি task");

/* Alex 2026-12-06 05:54 full-text: Live Overview panel-এ
   ellipsis দিয়ে word কাটা নয় — layout বদলে সব word wrap।
   কোনো .ov-* rule-এ text-overflow:ellipsis/nowrap থাকবে না। */
const ovRules = css.match(/[^}]*\.ov-[^{]*\{[^}]*\}/g) || [];
assert(ovRules.length > 20, "ov rule পাওয়া গেছে");
for (const rule of ovRules) {
  assert(!rule.includes("text-overflow:ellipsis"),
    "ov rule-এ ellipsis নয়: " + rule.slice(0, 80));
  assert(!rule.includes("white-space:nowrap"),
    "ov rule-এ nowrap নয়: " + rule.slice(0, 80));
}
assert(css.includes(".ov-head{display:flex;flex-wrap:wrap"),
  "header wrap: title এক line, live count নিচের line-এ");
assert(css.includes(".ov-head-live{order:3;display:block;flex:1 1 100%"),
  "live count পুরো width-এর নিজের line, সব word");
assert(css.includes(".ov-min{order:2;margin-left:auto}"),
  "minimize title-র line-এ ডানে");
assert(css.includes(".ov-card-line,.ov-card-current{display:block"),
  "card line/current title wrap");
assert(css.includes(".overview-panel{overflow-x:hidden"),
  "panel-এ horizontal overflow নয়");

/* Alex 2026-12-06 06:04 compact: full text রেখেই card ছোট —
   ছোট font/spacing, ২-column, বুদ্ধিমান wrap, লম্বা নয়। */
assert(css.includes(".ov-grid{gap:6px;align-items:start}"),
  "compact grid: ছোট card লম্বা card-এর সমান টানা নয়");
assert(css.includes(".ov-card{display:block;padding:7px 8px"),
  "compact card padding");
assert(css.includes(".ov-card-head .avatar.char.ov-avatar{float:left;width:20px"),
  "নাম avatar-র পাশ দিয়ে ঘুরে পুরো width ব্যবহার করে");
assert(css.includes(".ov-card-head b{display:block;font-size:.73rem"),
  "card নাম ছোট font, পুরো wrap");
assert(css.includes(".ov-card>.ov-card-line.muted{display:inline"),
  "Q/running line-এর পাশেই worker dots, আলাদা row নয়");
assert(css.includes(".rmv-toggle{"),
  "home roadmap toggle style");
assert(css.includes(".rmv-strip.is-min{"),
  "minimized home roadmap style");
assert(css.includes(".ov-stat b{font-size:.92rem"),
  "totals compact");
assert(css.includes(".ov-head-live{font-size:.72rem"),
  "header live count ছোট font-এ সব word");
assert(css.includes(".ov-card-current{margin-top:3px;font-size:.68rem"),
  "current title ছোট font-এ পুরো wrap");

/* Waiting-not-idle follow-up: justified-wait-only team আলাদা
   label/count, headline idle-তে নয় (idle_scan idle_total মিল)। */
const t4 = D.overviewTeams({tenant_view: "adiba", tasks: [],
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Waiting Team",
     running_count: 0, verification_count: 0,
     actionable_queue_tasks: 0, justified_wait_tasks: 3},
    {tenant_id: "adiba", canonical_team: "Empty Team",
     running_count: 0, verification_count: 0,
     actionable_queue_tasks: 0, justified_wait_tasks: 0}]}, T0);
assert.strictEqual(t4.waitingNotIdleTeams, 1);
assert.strictEqual(t4.idleEmptyTeams, 1);
assert.strictEqual(t4.idleTeams, 1,
  "waiting headline idle-তে নয় — idle_scan idle_total");
assert.strictEqual(t4.teams.find(e=>e.team==="Waiting Team").state,
  "waiting-not-idle");
assert.strictEqual(t4.teams.find(e=>e.team==="Waiting Team").idle,
  false, "waiting team idle flag false");
const html4 = D.overviewPanelHtml({tenant_view: "adiba", tasks: [],
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Waiting Team",
     running_count: 0, verification_count: 0,
     actionable_queue_tasks: 0, justified_wait_tasks: 3}]},
  T0, {open: true, expand: null});
assert(html4.includes("waiting, not idle") &&
  html4.includes("Waiting · not idle"),
  "totals + card-এ waiting-not-idle label");
/* Alex 2026-12-06 17:47: mentor project Live Overview-তে live
   কাজ দেখা যাচ্ছিল না — (১) verification live ধরা হতো না,
   (২) clone mentor (Dale/Volman/DaviddTech) কাজ strategy-main
   list-এ থাকায় নিজ project-এ গোনা হতো না। */
const clonePayload = {tenant_view: "adiba",
  tenant_projects: [
    {tenant_id: "adiba", space_key: "mentor-01", name: "Mentor 01",
     tasks_total: 10, tasks_done: 5, tasks_running: 0,
     tasks_verification: 2, tasks_ready: 1, tasks_blocked: 0,
     tasks_queue: 0, workers_running: 1, teams_running: 1},
    {tenant_id: "adiba", space_key: "mentor-bob-volman",
     name: "Bob Volman · Mentor clone", tasks_total: 129,
     tasks_done: 126, tasks_running: 1, tasks_verification: 1,
     tasks_ready: 1, tasks_blocked: 0, tasks_queue: 0,
     workers_running: 2, teams_running: 1}],
  tasks: [
    task("v1", "Mentor 01 team", "verification",
      {team_id: "mentor-01-team"}),
    /* clone কাজ payload-এ strategy space নিয়েই আসে — team_id
       classification-এ নিজ project detail-এ ঢুকবে */
    task("c1", "Bob Volman team", "চলছে",
      {team_id: "mentor-bob-volman-team", space_key: "strategy",
       space: "Strategy", assignee_agent: "Volman Worker"}),
    task("c2", "Bob Volman team", "verification",
      {team_id: "mentor-bob-volman-team", space_key: "strategy",
       space: "Strategy"})]};
const cp = D.overviewProjects(clonePayload, T0);
const m01 = cp.find(e=>e.key==="mentor-01");
assert.strictEqual(m01.running, 0);
assert.strictEqual(m01.verification, 2,
  "verification সংখ্যা overview-তে থাকে, ফেলে দেওয়া নয়");
assert.strictEqual(m01.active, 2, "active = running + verification");
assert.strictEqual(m01.ready, 1, "ready আলাদা সংখ্যা");
const vol = cp.find(e=>e.key==="mentor-bob-volman");
assert.strictEqual(vol.active, 2, "clone running+verification");
assert.deepStrictEqual(vol.runningTasks.map(x=>x.task_key),
  ["c1","c2"],
  "strategy-main-এর clone কাজ নিজ project detail-এ");
assert.strictEqual(D.taskProjectSpaceKey(
  {team_id: "mentor-trader-dale-team", space_key: "strategy"}),
  "mentor-trader-dale", "Dale classification");
assert.strictEqual(D.taskProjectSpaceKey(
  {team_id: "backend-team", space_key: "backend-infra"}),
  "backend-infra", "non-mentor team list-space-ই");
assert.strictEqual(D.mentorSpaceKeyForTeamId("mentor-02-team"),
  "mentor-02");
const cloneHtml = D.overviewPanelHtml(clonePayload, T0,
  {open: true, expand: {type: "project", key: "mentor-01"}});
assert(cloneHtml.includes("0 running · 2 verification"),
  "card-এ running/verification আলাদা সংখ্যা");
assert(cloneHtml.includes("Live · in verification"),
  "verification-only project Idle নয়, সৎ live label");
assert(cloneHtml.includes("Active now — running + verification"),
  "detail তালিকা active (running+verification)");
const volHtml = D.overviewPanelHtml(clonePayload, T0,
  {open: true, expand: {type: "project", key: "mentor-bob-volman"}});
assert(volHtml.includes("1 running · 1 verification"),
  "clone card আলাদা সংখ্যা");
assert(volHtml.includes('data-task="c1"') &&
  volHtml.includes('data-task="c2"'),
  "clone active কাজ detail-এ clickযোগ্য");
/* backend classification contract: একই নিয়ম SQL-এ */
assert(appPy.includes("regexp_replace(k.team_id, '-team$', '')"),
  "backend mentor-team classification");
assert(appPy.includes("coalesce(ms.id, l2.space_id)"),
  "backend effective space, এক bucket");
/* FE-BE 1805 hardening: clone mentor task থাকলেও project
   payload-এ ওই mentor space না থাকলে (নতুন clone/আংশিক data)
   task নীরবে হারাবে না — zero-entry card তৈরি হয়ে active task
   দেখা যাবে, active সংখ্যা task থেকেই সঠিক হবে। Non-mentor
   অজানা key-র আচরণ অপরিবর্তিত (card তৈরি নয়)। */
const missingSpacePayload = {tenant_view: "adiba",
  tenant_projects: [
    {tenant_id: "adiba", space_key: "mentor-01", name: "Mentor 01",
     tasks_total: 10, tasks_done: 5, tasks_running: 0,
     tasks_verification: 0, tasks_ready: 0, tasks_blocked: 0,
     tasks_queue: 0, workers_running: 0, teams_running: 0}],
  tasks: [
    task("d1", "Trader Dale team", "চলছে",
      {team_id: "mentor-trader-dale-team", space_key: "strategy",
       space: "Strategy", assignee_agent: "Dale Worker"}),
    task("d2", "Trader Dale team", "verification",
      {team_id: "mentor-trader-dale-team", space_key: "strategy",
       space: "Strategy"}),
    task("x1", "Backend Team", "চলছে",
      {team_id: "backend-team", space_key: "backend-infra",
       space: "Backend"}),
    task("x2", "Trader Dale team", "চলছে",
      {team_id: "mentor-other-clone-team", space_key: "strategy",
       space: "Strategy", tenant_id: "hermes"})]};
const mp = D.overviewProjects(missingSpacePayload, T0);
const dale = mp.find(e=>e.key==="mentor-trader-dale");
assert(dale, "payload-এ space না থাকলেও clone card আছে");
assert.deepStrictEqual(dale.runningTasks.map(x=>x.task_key),
  ["d1", "d2"], "space-ছাড়া clone active task detail-এ");
assert.strictEqual(dale.running, 1, "derived running সঠিক");
assert.strictEqual(dale.verification, 1,
  "derived verification সঠিক");
assert.strictEqual(dale.active, 2,
  "active = running + verification, task সংখ্যার সঙ্গে মেলে");
assert.strictEqual(dale.total, 0,
  "aggregate না থাকলে total বানানো নয়, সৎ শূন্য");
assert.strictEqual(dale.pct, null, "total অজানা হলে % বানানো নয়");
assert(!mp.some(e=>e.key==="backend-infra"),
  "non-mentor অজানা key-তে card তৈরি নয়, আচরণ অপরিবর্তিত");
assert(!mp.some(e=>e.key==="mentor-other-clone"),
  "অন্য tenant-এর clone task-এ card নয়");
const missingHtml = D.overviewPanelHtml(missingSpacePayload, T0,
  {open: true, expand: {type: "project",
    key: "mentor-trader-dale"}});
assert(missingHtml.includes(
  'data-overview-project="mentor-trader-dale"'),
  "clone card panel HTML-এ");
assert(missingHtml.includes('data-task="d1"') &&
  missingHtml.includes('data-task="d2"'),
  "space-ছাড়া clone task detail HTML-এ clickযোগ্য");
/* FE-BE 1905 derived badge: aggregate payload-এ না এলে card/detail
   বানানো "0/0 done" বা aggregate শূন্য দেখাবে না — সৎ লাইন
   "Live tasks only · totals not in payload", aggregate stat "—";
   running/verification (task থেকে গোনা সত্য) থাকবে। Payload
   card-এর আচরণ হুবহু আগের। */
assert.strictEqual(dale.aggregateMissing, true,
  "derived entry-তে aggregateMissing flag");
assert(!mp.find(e=>e.key==="mentor-01").aggregateMissing,
  "payload entry-তে aggregateMissing নয়");
assert(missingHtml.includes(
  "Live tasks only · totals not in payload"),
  "derived card/detail-এ সৎ লাইন");
assert(!missingHtml.includes("0/0 done"),
  "aggregate ছাড়া বানানো 0/0 done নয়");
assert(missingHtml.includes("50% · 5/10 done"),
  "uniform payload card-এ progress done/total (Alex 22:13)");
const m01DetailHtml = D.overviewPanelHtml(missingSpacePayload, T0,
  {open: true, expand: {type: "project", key: "mentor-01"}});
assert(m01DetailHtml.includes("5/10 done"),
  "click-detail-এ payload progress আগের মতোই");
const daleDetail = missingHtml.slice(
  missingHtml.indexOf('class="ov-detail"'));
assert(daleDetail.includes("<b>1</b><small>running</small>") &&
  daleDetail.includes("<b>1</b><small>verification</small>"),
  "detail-এ running/verification সত্য সংখ্যা থাকে");
for (const label of ["named workers", "teams", "queue", "ready",
    "blocked", "incoming", "delivered"])
  assert(daleDetail.includes(
    `<b>—</b><small>${label}</small>`),
    `detail aggregate stat ${label} বানানো শূন্য নয়, —`);
assert(missingHtml.includes("Q — · ready —"),
  "derived card-এ Q/ready সৎ —");
assert(missingHtml.includes("1 running · 1 verification"),
  "derived compact card-এ running/verification সত্য সংখ্যা");
assert(!missingHtml.includes("— teams"),
  "compact card-এ teams সংখ্যা নয়, detail stat-এ —");
/* FEBE2105 progressbar aria সৎ: pct null হলে indeterminate —
   aria-valuenow বাদ + label "Project progress unavailable"
   (screen reader মিথ্যা 0% বলবে না); pct থাকলে আগের মতোই
   valuenow/min/max + "Project progress"। */
const barOf = html => {
  const i = html.indexOf('class="ov-progress"');
  assert(i >= 0, "detail-এ progressbar আছে");
  return html.slice(i, html.indexOf("</div>", i));
};
const daleBar = barOf(daleDetail);
assert(daleBar.includes('role="progressbar"'),
  "pct null হলেও progressbar role থাকে");
assert(!daleBar.includes("aria-valuenow"),
  "pct null হলে aria-valuenow বাদ (indeterminate, মিথ্যা 0 নয়)");
assert(daleBar.includes(
  'aria-label="Project progress unavailable"'),
  "pct null হলে label-এ unavailable");
const m01Bar = barOf(m01DetailHtml.slice(
  m01DetailHtml.indexOf('class="ov-detail"')));
assert(m01Bar.includes('aria-valuenow="50"') &&
  m01Bar.includes('aria-valuemin="0"') &&
  m01Bar.includes('aria-valuemax="100"'),
  "pct থাকলে valuenow/min/max আগের মতোই");
assert(m01Bar.includes('aria-label="Project progress"'),
  "pct থাকলে label আগের মতোই");
console.log("overview panel: all assertions passed");
