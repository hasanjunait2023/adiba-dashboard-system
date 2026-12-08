/* Running now by team test — node backend/tests/test_dashboard_running_by_team.js
   Alex 2026-12-05 23:41: Home strip per team (avatar+name, running
   count, verification separate, longest live stopwatch via central
   helper, stale amber >5m (Alex 03:57), click filters Kanban, honest empty).
   Alex 23:48: queue depth per tile (Waiting/Planning/Awaiting
   Approval, Ready backlog excluded and shown separately), queue
   >3 amber ALARM, >4 red URGENT, queue-alarm team tiled even with
   nothing running, queue chip click = Kanban team+queue filter. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const T0 = Date.parse("2026-12-05T17:41:00Z");
const iso = ms => new Date(ms).toISOString();
const task = (key, team, status, startedAgoS, updatedAgoS) => ({
  task_key: key, title: "Task " + key, status,
  canonical_team: team, assignee_team: team,
  started_at: iso(T0 - startedAgoS * 1000),
  created_at: iso(T0 - (startedAgoS + 900) * 1000),
  updated_at: iso(T0 - (updatedAgoS ?? 20) * 1000)});

const payload = {tasks: [
  task("a1", "Frontend Team", "চলছে", 3723),          // longest overall
  task("a2", "Frontend Team", "চলছে", 65),
  task("a3", "Frontend Team", "verification", 600),
  task("b1", "Backend Team", "verification", 125),
  task("c1", "Research Team", "চলছে", 7200, 31 * 60), // stale >5m
  task("d1", "Frontend Team", "blocked", 9999),        // never counts
  task("d2", "Backend Team", "পাওয়া", 9999),
  task("d3", "Research Team", "সম্পন্ন", 9999),
  task("d4", "Research Team", "parked", 9999)]};

// grouping: counts, verification separate, longest, stale
const r = D.runningByTeam(payload, T0);
assert.strictEqual(r.running, 3, "running total excludes blocked/done");
assert.strictEqual(r.verification, 2, "verification counted separately");
assert.strictEqual(r.stale, 1, "one stale");
assert.strictEqual(r.teams.length, 3, "three working teams");
const fe = r.teams.find(e => e.team === "Frontend Team");
assert.strictEqual(fe.running, 2); assert.strictEqual(fe.verification, 1);
assert.strictEqual(fe.longest.task_key, "a1", "longest = earliest start");
const be = r.teams.find(e => e.team === "Backend Team");
assert.strictEqual(be.running, 0); assert.strictEqual(be.verification, 1);
assert.strictEqual(r.teams[0].team, "Research Team", "stale team first");

// strip html: avatar+name, counts, live stopwatch (central helper), stale amber
const html = D.runningByTeamHtml(payload, T0);
assert(html.includes("Running now by team"), "strip title");
assert(html.includes("3 running · 2 verification · 3 teams"), "totals hint");
assert((html.match(/data-run-team=/g) || []).length === 3, "one tile per team");
assert(html.includes('data-run-team="Frontend Team"'), "click target team");
assert(html.includes("rbt-avatar"), "team avatar");
assert(html.includes("2 running · 1 verification"), "per-team counts");
assert(html.includes("0 running · 1 verification"), "verification-only team honest");
assert(html.includes("stopwatch is-live"), "longest uses live stopwatch");
assert(html.includes(`data-stopwatch-start="${T0 - 3723_000}"`),
  "longest clock absolute start for shared ticker");
assert(html.includes("data-stopwatch-time>01:02:03<"), "longest elapsed");
assert(html.includes("is-stale") && html.includes("STALE 1 · no progress 5m+"),
  "stale amber label, not colour alone");
assert(!html.includes("Task d1"), "blocked task not in strip detail");

// honest empty state
const empty = D.runningByTeamHtml({tasks: [task("x", "Frontend Team", "blocked", 10)]}, T0);
assert(empty.includes("No running work"), "empty state");
assert(empty.includes("No team is running or verifying"), "empty note");
assert(!empty.includes("data-run-team"), "no tiles when idle");
assert(D.runningByTeamHtml({}, T0).includes("No running work"), "no payload tasks");

// no recorded start -> honest label, no invented clock
const noStart = D.runningByTeamHtml({tasks: [
  {task_key: "n1", title: "N", status: "চলছে",
   canonical_team: "Frontend Team", updated_at: iso(T0)}]}, T0);
assert(noStart.includes("start not recorded"), "honest no-start label");
assert(!noStart.includes("data-stopwatch-start"), "no invented clock");

// queue depth + alarm (23:48): thresholds, Ready excluded, alarm-only tile
assert.strictEqual(D.queueLevelOf(3), 0, "queue 3 is calm");
assert.strictEqual(D.queueLevelOf(4), 1, "queue >3 is alarm");
assert.strictEqual(D.queueLevelOf(5), 2, "queue >4 is urgent");
const qTask = (key, team, status, extra) => Object.assign(
  task(key, team, status, 300), extra || {});
const qPayload = {tasks: [
  qTask("fe-run", "Frontend Team", "চলছে"),
  qTask("fe-q1", "Frontend Team", "পাওয়া"),
  qTask("fe-q2", "Frontend Team", "planning"),
  qTask("fe-q3", "Frontend Team", "অনুমোদন-অপেক্ষা"),
  qTask("fe-q4", "Frontend Team", "পাওয়া"),
  qTask("fe-q5", "Frontend Team", "planning"),
  qTask("m01-ready-fe", "Frontend Team", "planning", {is_ready: true}), // Ready (0050 explicit), not queue
  qTask("fe-ready2", "Frontend Team", "পাওয়া", {is_ready: true}),
  qTask("fe-blocked", "Frontend Team", "blocked"),          // never queue
  ...[1, 2, 3, 4, 5].map(i =>
    qTask("be-q" + i, "Backend Team", "planning")),         // urgent, not running
  ...[1, 2, 3].map(i =>
    qTask("re-q" + i, "Research Team", "পাওয়া")),          // calm queue-only: no tile
  qTask("mo-run", "Monitoring", "চলছে"),
  ...[1, 2, 3].map(i => qTask("mo-q" + i, "Monitoring", "planning")),
  qTask("qa-run", "QA Team", "চলছে")]};                     // queue 0
const qr = D.runningByTeam(qPayload, T0);
const qFe = qr.teams.find(e => e.team === "Frontend Team");
assert.strictEqual(qFe.queue, 4, "actionable queue = waiting/planning only");
assert.strictEqual(qFe.justifiedWait, 2, "justified wait = awaiting approval + blocked");
assert.strictEqual(qFe.ready, 2, "Ready counted separately");
assert.strictEqual(qFe.queueLevel, 1, "queue 4 = alarm level");
const qBe = qr.teams.find(e => e.team === "Backend Team");
assert(qBe && qBe.queue === 5 && qBe.queueLevel === 2 && qBe.running === 0,
  "urgent queue-only team still gets a tile");
assert(!qr.teams.find(e => e.team === "Research Team"),
  "calm queue-only team stays off the strip (no clutter)");
assert.strictEqual(qr.teams[0].team, "Backend Team", "urgent first");
assert.strictEqual(qr.teams[1].team, "Frontend Team", "alarm second");
assert.strictEqual(qr.queueUrgent, 1); assert.strictEqual(qr.queueAlarm, 1);
const qHtml = D.runningByTeamHtml(qPayload, T0);
assert(qHtml.includes("QUEUE 5 · URGENT (&gt;4)"), "urgent label, not colour alone");
assert(qHtml.includes("QUEUE 4 · ALARM (&gt;3)"), "alarm label");
assert(qHtml.includes("is-queue-urgent") && qHtml.includes("is-queue-alarm"),
  "alarm border classes");
assert(qHtml.includes("Queue 3 · justified wait 0"), "calm queue split shown");
assert(qHtml.includes("Queue 0 · justified wait 0"), "zero queue split shown honestly");
assert(qHtml.includes("Ready 2 · not queue"), "Ready separate from queue");
assert(qHtml.includes("justified wait = Awaiting Approval"), "split definition on Home");
assert(qHtml.includes("Queue 4 · justified wait 2"), "stats split on tile");
assert(qHtml.includes("QUEUE URGENT: 1 team (>4)"), "header urgent count");
assert(qHtml.includes("QUEUE ALARM: 1 team (>3)"), "header alarm count");
assert(qHtml.includes('data-run-queue-team="Backend Team"'),
  "queue chip click target");
assert(!qHtml.includes('data-run-queue-team="QA Team"'),
  "queue 0 chip is static, no empty-Kanban click");
assert(qHtml.includes("not running"), "alarm-only tile honest clock area");
// no running work but queue alarm: alarm must not hide behind empty state
const alarmOnly = D.runningByTeamHtml({tasks: qPayload.tasks.filter(
  t => t.canonical_team === "Backend Team")}, T0);
assert(alarmOnly.includes("QUEUE 5 · URGENT") &&
       !alarmOnly.includes("No running work"),
  "queue alarm visible even when nothing runs");
// Kanban team+queue filter: only that team's queue, Ready excluded
D.state.kanbanFilter = {project: "", team: "Frontend Team",
  device: "", gate: "", queue: "waiting"};
const kHtml = D.pageKanban(Object.assign({}, qPayload,
  {spaces: [], teams: [{name: "Frontend Team"}],
   tenants: [{slug: "adiba", display_name: "Adiba"}], tenant_view: "adiba"}));
const kCards = [...kHtml.matchAll(/data-task="([^"]+)"/g)].map(m => m[1]);
assert.deepStrictEqual(kCards.sort(),
  ["fe-q1", "fe-q2", "fe-q4", "fe-q5"],
  "Kanban queue filter = actionable queue only, awaiting/Ready/running/blocked out");
assert(kHtml.includes("Queue only (Waiting/Planning)"),
  "queue filter visible in Kanban dropdown");
D.state.kanbanFilter = {project: "", team: "", device: "", gate: "", queue: ""};

// wiring: Home placement, click -> Kanban team filter, no duplicate ticker
// open-state key যোগ (2026-12-06): placement একই home fold-এ,
// শুধু stable fold key arg বেড়েছে
assert(js.includes('runningByTeamHtml(D),\n    "running-by-team")}'),
  "strip on Home (minimized fold, Alex 2026-12-06)");
assert(js.includes('team:runTeam.dataset.runTeam'),
  "click filters Kanban by team");
assert(js.includes('state.kanbanFilter={project:""'),
  "click clears stale filters that would hide the team");
assert(js.includes('location.hash="#/kanban"'), "click opens Kanban");
assert(js.includes('queue:"waiting"'),
  "queue chip click sets Kanban queue filter");
assert(js.includes('runQueueTeam.dataset.runQueueTeam'),
  "queue chip click filters Kanban by team + queue");
assert.strictEqual((js.match(/tickStopwatches\(\); \},1000\)/g) || []).length, 1,
  "single shared 1s ticker, no duplicate");

// css: tokens only, glow no lift, mobile stack no overflow
assert(css.includes(".rbt-grid{") && css.includes("minmax(min(270px,100%),1fr)"),
  "responsive grid cannot overflow");
assert(css.includes("@media (max-width:760px)") &&
       css.includes(".rbt-grid{gap:12px;margin-top:14px;grid-template-columns:1fr}") /* FEBE1505: mobile rule-এ gap/margin যোগ */, "mobile stack");
assert(css.includes(".rbt-team.is-stale{border-color:") &&
       css.includes("var(--orange)"), "stale amber token");
assert(!/\.rbt-team:hover\{[^}]*transform/.test(css), "hover glow only, no lift");
assert(css.includes(".rbt-open:focus-visible") &&
       css.includes(".rbt-queue:focus-visible"), "keyboard focus visible");
assert(css.includes(".rbt-team.is-queue-alarm{border-color:") &&
       css.includes("var(--orange)"), "queue alarm amber token");
assert(css.includes(".rbt-team.is-queue-urgent{border-color:") &&
       css.includes("var(--red)"), "queue urgent red token");
assert(!/\.rbt-queue[^{]*\{[^}]*transform/.test(css),
  "queue chip hover glow only, no lift");


// equal cards + ellipsis (Alex screenshot 2026-12-06 00:05): long
// names never letter-break; full name in title; click opens Kanban.
assert(css.includes(".rbt-grid{grid-auto-rows:1fr"), "equal-height rows");
assert(css.includes("min-height:208px"), "uniform tile height");
assert(css.includes("min-height:200px"), "uniform mobile tile height");
assert(css.includes(".rbt-name,.rbt-counts{display:block") &&
       css.includes("text-overflow:ellipsis"), "name/counts ellipsis");
assert(!/\.rbt-name\{[^}]*overflow-wrap:anywhere/.test(
  css.slice(css.indexOf("equal cards + ellipsis"))),
  "no letter-breaking in equal-card block");
assert(html.includes('class="rbt-name" title="Frontend Team"'),
  "full team name in title tooltip");
assert(html.includes("rbt-queue-label"), "queue chip label truncates");

// work stats (Alex 2026-12-06 00:11): D.team_work_stats merged by
// canonical_team; current title/project, queue/total/delivered;
// honest fallback without stats (queue from tasks, — unknown,
// current = longest task title); ellipsis + title/aria; click same.
const sPayload = {tenant_view: "adiba", tasks: [
  task("s1", "Frontend Team", "চলছে", 900),
  task("s2", "Backend Team", "চলছে", 300),
  ...[1, 2].map(i => task("sq" + i, "Backend Team", "planning", 300))],
  team_work_stats: [
    {tenant_id: "adiba", team_id: "t-fe", canonical_team: "Frontend Team",
     total_tasks: 128, queue_tasks: 6, actionable_queue_tasks: 4,
     awaiting_count: 2, delivered_today: 3,
     current_task_key: "s1", current_title: "Home Running card stats",
     current_project: "Dashboard", current_status: "চলছে"},
    {tenant_id: "other", team_id: "t-x", canonical_team: "Backend Team",
     total_tasks: 999, queue_tasks: 99, delivered_today: 99,
     current_title: "Wrong tenant row", current_project: "Nope",
     current_status: "চলছে"}]};
const sr = D.runningByTeam(sPayload, T0);
const sFe = sr.teams.find(e => e.team === "Frontend Team");
assert.strictEqual(sFe.queue, 4, "queue from stats when present");
assert.strictEqual(sFe.queueLevel, 1, "stats queue drives alarm level");
assert.strictEqual(sFe.totalTasks, 128, "total from stats");
assert.strictEqual(sFe.deliveredToday, 3, "delivered today from stats");
assert.strictEqual(sFe.currentTitle, "Home Running card stats",
  "current title from stats");
assert.strictEqual(sFe.currentProject, "Dashboard", "project from stats");
const sBe = sr.teams.find(e => e.team === "Backend Team");
assert.strictEqual(sBe.totalTasks, null,
  "other-tenant stats row never merged");
assert.strictEqual(sBe.queue, 2, "fallback queue = existing task count");
assert.strictEqual(sBe.currentTitle, "Task s2",
  "fallback current = longest task title");
const sHtml = D.runningByTeamHtml(sPayload, T0);
assert(sHtml.includes(
  'class="rbt-current" title="Project: Dashboard · Home Running card stats"'),
  "current line: Project: … · title, full text in tooltip");
assert(sHtml.includes("Queue 4 · justified wait 0 · Total 128 · Delivered today 3"),
  "stats line from backend contract");
assert(sHtml.includes("Queue 2 · justified wait 0 · Total — · Delivered today —"),
  "no stats = honest —, never invented");
assert(!sHtml.includes("Wrong tenant row"), "tenant wall in stats merge");
assert(sHtml.includes("current work Project: Dashboard"),
  "current work in aria-label");
assert(sHtml.includes('data-run-team="Frontend Team"'),
  "click still opens team Kanban");
assert(sHtml.includes("QUEUE 4 · ALARM"), "queue chip/alarm unchanged");
// no current work (queue-alarm only): honest line, stats still shown
const idleStats = D.runningByTeamHtml({tasks: qPayload.tasks.filter(
  t => t.canonical_team === "Backend Team"),
  team_work_stats: [{canonical_team: "Backend Team", total_tasks: 40,
    queue_tasks: 5, delivered_today: 1, current_title: null,
    current_project: null}]}, T0);
assert(idleStats.includes("No current task"), "honest no-current line");
assert(idleStats.includes("Queue 5 · justified wait 0 · Total 40 · Delivered today 1"),
  "stats on alarm-only tile");
// css: one-line ellipsis for both new lines, tokens only
assert(css.includes(".rbt-current,.rbt-stats{display:block") &&
       css.includes("text-overflow:ellipsis"),
  "current/stats ellipsis one line");
assert(!/\.rbt-current[^{]*\{[^}]*#[0-9a-f]{3,6}/i.test(
  css.slice(css.indexOf("Work stats lines"))),
  "stats lines theme tokens only, black premium kept");

// Quality Gate condition 1+2 (2026-12-06): real payload field is
// tenant_view (slug or "all", no top-level tenant_id). Slug = only
// that tenant's stats; "all" = same canonical_team summed across
// tenants, current = oldest current_started_at. New aggregate
// running_count/verification_count/current_started_at drive tile
// counts, header totals and the longest clock beyond the tasks
// payload's 500-per-tenant cap; absent fields keep the fallback.
assert.strictEqual(sr.running, 2,
  "stats without running_count: header falls back to payload tasks");
assert.strictEqual(sFe.running, 1,
  "stats without running_count: tile falls back to payload tasks");
const aggRows = [
  {tenant_id: "adiba", team_id: "t-fe", canonical_team: "Frontend Team",
   total_tasks: 100, queue_tasks: 2, actionable_queue_tasks: 2, delivered_today: 2,
   running_count: 2, verification_count: 1,
   current_task_key: "a-cur", current_title: "Adiba current work",
   current_project: "Dashboard", current_status: "চলছে",
   current_started_at: iso(T0 - 3600 * 1000)},
  {tenant_id: "zara", team_id: "t-fe-z", canonical_team: "Frontend Team",
   total_tasks: 50, queue_tasks: 3, actionable_queue_tasks: 3, delivered_today: 1,
   running_count: 3, verification_count: 2,
   current_task_key: "z-cur", current_title: "Zara older current work",
   current_project: "Office", current_status: "verification",
   current_started_at: iso(T0 - 7200 * 1000)}];
// "all": sums across tenants, current = oldest current_started_at.
// Only ONE payload task — counts must come from the aggregate.
const allPayload = {tenant_view: "all",
  tasks: [task("only1", "Frontend Team", "চলছে", 60)],
  team_work_stats: aggRows};
const ar = D.runningByTeam(allPayload, T0);
const aFe = ar.teams.find(e => e.team === "Frontend Team");
assert.strictEqual(aFe.queue, 5, "all: queue summed across tenants");
assert.strictEqual(aFe.queueLevel, 2, "all: summed queue drives urgent");
assert.strictEqual(aFe.totalTasks, 150, "all: total summed");
assert.strictEqual(aFe.deliveredToday, 3, "all: delivered summed");
assert.strictEqual(aFe.running, 5, "all: running_count summed, not payload");
assert.strictEqual(aFe.verification, 3, "all: verification_count summed");
assert.strictEqual(ar.running, 5, "all: header running from aggregate");
assert.strictEqual(ar.verification, 3, "all: header verification aggregate");
assert.strictEqual(aFe.currentTitle, "Zara older current work",
  "all: current = oldest current_started_at row");
assert.strictEqual(aFe.currentProject, "Office",
  "all: current project follows the oldest row");
assert.strictEqual(aFe.currentTaskKey, "z-cur", "all: current key oldest");
const allHtml = D.runningByTeamHtml(allPayload, T0);
assert(allHtml.includes("5 running · 3 verification · 1 team"),
  "all: header totals from aggregate");
assert(allHtml.includes("Queue 5 · justified wait 0 · Total 150 · Delivered today 3"),
  "all: stats line summed");
assert(allHtml.includes("Project: Office · Zara older current work"),
  "all: current line = oldest row");
assert(allHtml.includes(`data-stopwatch-start="${T0 - 7200_000}"`),
  "all: longest clock = oldest current_started_at");
assert(!allHtml.includes("Adiba current work"),
  "all: newer current row not shown as current");
// slug view: only that tenant's row, other tenant never merged
const slugPayload = {tenant_view: "adiba",
  tasks: [task("only1", "Frontend Team", "চলছে", 60)],
  team_work_stats: aggRows};
const gr = D.runningByTeam(slugPayload, T0);
const gFe = gr.teams.find(e => e.team === "Frontend Team");
assert.strictEqual(gFe.queue, 2, "slug: queue from own tenant only");
assert.strictEqual(gFe.totalTasks, 100, "slug: total own tenant only");
assert.strictEqual(gFe.deliveredToday, 2, "slug: delivered own only");
assert.strictEqual(gFe.running, 2, "slug: running_count own tenant only");
assert.strictEqual(gFe.verification, 1, "slug: verification own only");
assert.strictEqual(gr.running, 2, "slug: header own tenant only");
assert.strictEqual(gFe.currentTitle, "Adiba current work",
  "slug: current own tenant only");
const slugHtml = D.runningByTeamHtml(slugPayload, T0);
assert(!slugHtml.includes("Zara older current work"),
  "slug: other tenant current never leaks");
assert(slugHtml.includes(`data-stopwatch-start="${T0 - 3600_000}"`),
  "slug: clock = own current_started_at");
// beyond the 500 cap: no payload task at all for the team, yet the
// tile, counts, current and clock all come from the aggregate
const capPayload = {tenant_view: "adiba", tasks: [],
  team_work_stats: [
    {tenant_id: "adiba", team_id: "t-be", canonical_team: "Backend Team",
     total_tasks: 640, queue_tasks: 0, delivered_today: 4,
     running_count: 7, verification_count: 2,
     current_task_key: "cap-cur", current_title: "Beyond cap current",
     current_project: "Engine", current_status: "চলছে",
     current_started_at: iso(T0 - 5400 * 1000)}]};
const cr = D.runningByTeam(capPayload, T0);
assert.strictEqual(cr.teams.length, 1, "cap: tile exists with zero payload tasks");
assert.strictEqual(cr.teams[0].running, 7, "cap: running count beyond cap");
assert.strictEqual(cr.teams[0].verification, 2, "cap: verification beyond cap");
assert.strictEqual(cr.running, 7, "cap: header running beyond cap");
assert.strictEqual(cr.verification, 2, "cap: header verification beyond cap");
assert.strictEqual(cr.teams[0].currentTitle, "Beyond cap current",
  "cap: current title beyond cap");
const capHtml = D.runningByTeamHtml(capPayload, T0);
assert(!capHtml.includes("No running work"), "cap: no false empty state");
assert(capHtml.includes("7 running · 2 verification · 1 team"),
  "cap: header from aggregate");
assert(capHtml.includes("Project: Engine · Beyond cap current"),
  "cap: current line beyond cap");
assert(capHtml.includes(`data-stopwatch-start="${T0 - 5400_000}"`),
  "cap: longest clock from current_started_at");
assert(capHtml.includes("data-stopwatch-time>01:30:00<"),
  "cap: elapsed from current_started_at");
assert(!capHtml.includes("not running"), "cap: never 'not running'");
// running_count present but no current_started_at: honest clock label
const noClock = D.runningByTeamHtml({tenant_view: "adiba", tasks: [],
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Backend Team", total_tasks: 9,
     queue_tasks: 0, delivered_today: 0, running_count: 1,
     verification_count: 0, current_title: "No start recorded work",
     current_project: null, current_status: "চলছে",
     current_started_at: null}]}, T0);
assert(noClock.includes("1 running"), "count shown without start");
assert(noClock.includes("start not recorded"),
  "honest no-start label from aggregate count");
assert(!noClock.includes("data-stopwatch-start"), "no invented clock");

// Scheduled split (Alex 2026-12-06 00:19): recurring/scheduled work
// leaves Running tiles (stopwatch only for real running), appears in
// its own Scheduled section below: team, task title, next date;
// equal cards, ellipsis, click task detail / team Kanban.
const schedPayload = {tenant_view:"adiba", tasks:[
  task("run1","Frontend Team","চলছে",600),
  Object.assign(task("weekly-finance","Finance","চলছে",9999),
    {is_recurring:true,recurrence:"weekly",
     next_run_at:"2026-12-12T17:18:00+06:00",
     title:"Weekly finance review with a very long title that must truncate"}),
  Object.assign(task("weekly-ceo","CEO Office","চলছে",9999),
    {is_recurring:true,recurrence:"weekly",
     next_run_at:"2026-12-12T17:18:00+06:00",title:"Weekly CEO review"}),
  Object.assign(task("weekly-done","Finance","সম্পন্ন",9999),
    {is_recurring:true,recurrence:"weekly",
     next_run_at:"2026-12-12T17:18:00+06:00",title:"Done weekly"})],
  scheduled_tasks:[
    {tenant_id:"adiba",task_key:"weekly-finance",title:"Weekly finance review with a very long title that must truncate",
     status:"চলছে",canonical_team:"Finance",recurrence:"weekly",
     next_run_at:"2026-12-12T17:18:00+06:00",project:"Operations"},
    {tenant_id:"adiba",task_key:"weekly-ceo",title:"Weekly CEO review",
     status:"চলছে",canonical_team:"CEO Office",recurrence:"weekly",
     next_run_at:"2026-12-12T17:18:00+06:00",project:"Operations"},
    {tenant_id:"other",task_key:"weekly-other",title:"Other tenant weekly",
     status:"চলছে",canonical_team:"Finance",recurrence:"weekly",
     next_run_at:"2026-12-12T17:18:00+06:00"}]};
const schedRun = D.runningByTeam(schedPayload, T0);
assert(!schedRun.teams.find(e=>e.team==="Finance"),
  "recurring-only Finance leaves Running tiles");
assert(!schedRun.teams.find(e=>e.team==="CEO Office"),
  "recurring-only CEO Office leaves Running tiles");
assert.strictEqual(schedRun.running,1,"running total excludes recurring");
const schedRunHtml = D.runningByTeamHtml(schedPayload, T0);
assert(!schedRunHtml.includes("Recurring · next"),
  "no recurring badge in Running section");
assert(schedRunHtml.includes("stopwatch is-live"),
  "real running keeps live stopwatch");
const sched = D.scheduledByTeam(schedPayload, T0);
assert.strictEqual(sched.total,2,"scheduled total tenant-filtered");
assert.strictEqual(sched.teams.length,2,"scheduled grouped by team");
const schedHtml = D.scheduledHtml(schedPayload, T0);
assert(schedHtml.includes("Scheduled work"),"scheduled section title");
assert(schedHtml.includes("Finance")&&schedHtml.includes("CEO Office"),
  "scheduled teams shown");
assert(schedHtml.includes("Weekly finance review"),"scheduled task title");
assert(schedHtml.includes("Next 12 Dec"),"next date shown");
assert(schedHtml.includes('data-task="weekly-finance"'),
  "click scheduled task opens detail");
assert(schedHtml.includes('data-run-team="Finance"'),
  "click scheduled team opens Kanban");
assert(!schedHtml.includes("Other tenant weekly"),"tenant wall scheduled");
assert(!schedHtml.includes("Done weekly"),"done recurring excluded");
assert(schedHtml.includes('title="Project: Operations · Weekly finance review'),
  "full scheduled title in tooltip");
const homeHtml = D.pageHome(Object.assign({},schedPayload,
  {spaces:[],teams:[],tenants:[{slug:"adiba",display_name:"Adiba"}]}));
assert(homeHtml.indexOf("Running now by team") <
       homeHtml.indexOf("Scheduled work"),
  "Scheduled below Running on Home");
assert(css.includes("grid-auto-rows:1fr;align-items:stretch") && css.includes(".sched-grid{"),"scheduled equal rows");
assert(css.includes(".sched-team{height:100%;min-height:148px"),
  "scheduled equal card height");
assert(css.includes(".sched-task,.sched-next{display:block") &&
       css.includes("text-overflow:ellipsis"),"scheduled ellipsis");
// open-state key যোগ (2026-12-06): placement একই, key arg বেড়েছে
assert(js.includes('scheduledHtml(D),"scheduled")}'),
  "scheduled on Home (minimized fold, Alex 2026-12-06)");
const appPy = fs.readFileSync(path.join(__dirname,"../api/app.py"),"utf8");
assert(appPy.includes('"scheduled_tasks":'),"backend scheduled query");
assert(appPy.includes("AND NOT coalesce(b.is_recurring, false)"),
  "backend stats exclude recurring from running/current");

console.log("test_dashboard_running_by_team: PASS");

// Queue split (Alex 2026-12-06 03:59): Agent Ecosystem 11 =
// actionable queue 2 + justified wait 9, aggregate থেকে।
const splitHtml = D.runningByTeamHtml({tenant_view: "adiba",
  tasks: [task("ae1", "Agent Ecosystem Team", "চলছে", 300)],
  team_work_stats: [{tenant_id: "adiba",
    canonical_team: "Agent Ecosystem Team", total_tasks: 60,
    queue_tasks: 5, actionable_queue_tasks: 2,
    justified_wait_tasks: 9, delivered_today: 4,
    running_count: 1, verification_count: 0,
    current_title: "Cross-task watch", current_status: "চলছে"}]}, T0);
assert(splitHtml.includes("Queue 2 · justified wait 9"),
  "Agent Ecosystem split 2 + 9, not flat 11");
assert(!splitHtml.includes("Queue 11"), "no flat queue 11");
