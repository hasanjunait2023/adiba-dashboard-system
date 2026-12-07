/* Total roadmap visibility test —
   node backend/tests/test_dashboard_roadmap_visibility.js
   Alex 2026-12-06 (pm0846): Projects, Home, right overview,
   Founder Mentor toggle, Adiba Kanban and board show ONE truth
   (home default minimized + overview compact card since Alex
   2026-12-06 20:05 — full truth on expand/click-detail):
   every mentor project with current stage, destination, gate and
   at least 3 next works — never just one. Clone projects with no
   live board task show gate/roadmap preparation labelled as a
   binding gap, never a fake task. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(
  path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(
  path.join(__dirname, "../api/dashboard.css"), "utf8");

const spaces = [
  ["mentor-01", "Mentor 01"], ["mentor-02", "Mentor 02"],
  ["mentor-03", "Mentor 03"],
  ["mentor-trader-dale", "Trader Dale (Dale) · Mentor clone"],
  ["mentor-bob-volman", "Bob Volman · Mentor clone"],
  ["mentor-daviddtech", "Trading with DaviddTech (Davidd) · Mentor clone"],
].map(([space_key, name]) => ({space_key, name, tenant_id: "adiba"}));
const gates = [
  ["MENTOR-001", "extraction-pilot", "PASS_WITH_CONDITIONS",
   "Candidate register gate decision"],
  ["MENTOR-002", "spec-freeze", "APPROVED_WITH_CONDITIONS",
   "OC-1/OC-2 Mama decision"],
  ["MENTOR-003", "transcript-batch-a", "ACCEPTED_WITH_CONDITIONS",
   "Batch C one-probe runbook"],
  ["MENTOR-TRADER_DALE", "intake", "UNKNOWN",
   "Video1 lawful identity check"],
  ["MENTOR-BOB_VOLMAN", "intake", "UNKNOWN",
   "Extractor E checker closure"],
  ["MENTOR-DAVIDDTECH", "intake", "UNKNOWN",
   "Mama Batch A verdict follow-up"],
].map(([mentor_id, stage, verdict, next_action]) => ({
  mentor_id, stage, gate: "mama", verdict, next_action,
  ready_for_test: 0, owner_team: "Mentor team",
  updated_at: "2026-12-06T08:00:00+06:00"}));
const task = (key, space_key, title, status, extra) =>
  Object.assign({task_key: key, space_key, title, status,
    tenant_id: "adiba", gate: "none", priority: "high",
    progress_pct: 10, receipts: 0, assignee_team: "Mentor team",
    canonical_team: "Mentor team",
    created_at: "2026-12-06T07:00:00+06:00",
    updated_at: "2026-12-06T08:30:00+06:00"}, extra || {});
const tasks = [];
for (const sk of ["mentor-01", "mentor-02", "mentor-03"]) {
  tasks.push(task(sk + "-run", sk, sk + " running work", "চলছে",
    {assignee_agent: "Worker A"}));
  tasks.push(task(sk + "-ready", sk, sk + " ready work", "পাওয়া",
    {is_ready: true}));
  tasks.push(task(sk + "-queue", sk, sk + " queued work", "planning"));
  tasks.push(task(sk + "-gate", sk, sk + " gate work",
    "অনুমোদন-অপেক্ষা", {gate: "mama", receipts: 1}));
}
const payload = {tenant_view: "adiba", spaces, mentor_gates: gates,
  mentors: [], tasks, strategies: [], engines: [], backtest_runs: [],
  decision_requests: [], receipts: [], blockers: [], counts: [{}],
  tenant_projects: spaces.map(s => ({tenant_id: "adiba",
    space_key: s.space_key, name: s.name, tasks_total: 4,
    tasks_done: 0, tasks_running: 1, tasks_blocked: 0,
    tasks_queue: 1, workers_running: 1, teams_running: 1,
    delivered_today: 0, incoming_today: 0}))};

/* One derivation: 6 projects, stage+destination+gate+>=3 next. */
const entries = D.roadmapVisibility(payload);
assert.strictEqual(entries.length, 6, "six mentor projects");
for (const e of entries) {
  assert.ok(e.stage && !/UNKNOWN/.test(e.stage), e.spaceKey + " stage");
  assert.ok(/profitable strategy portfolio/.test(e.destination),
    e.spaceKey + " destination");
  assert.ok(e.gate && e.gate !== "UNKNOWN — no gate row recorded",
    e.spaceKey + " gate");
  assert.ok(e.nextWorks.length >= 3,
    e.spaceKey + " at least 3 next works, got " + e.nextWorks.length);
  assert.strictEqual(e.ready, 0, e.spaceKey + " READY 0");
}
/* Core mentors: next works are live board tasks, running first. */
for (const sk of ["mentor-01", "mentor-02", "mentor-03"]) {
  const e = entries.find(x => x.spaceKey === sk);
  assert.strictEqual(e.nextWorks[0].title, sk + " running work");
  assert.ok(e.nextWorks.slice(0, 3).every(w => w.source === "board"),
    sk + " board-sourced next works");
}
/* Clones with no board task: gate + roadmap preparation, gap
   labelled, no fake board task invented. */
for (const sk of ["mentor-trader-dale", "mentor-bob-volman",
                  "mentor-daviddtech"]) {
  const e = entries.find(x => x.spaceKey === sk);
  assert.ok(e.nextWorks.some(w => w.source === "gate tracker"),
    sk + " gate next action visible");
  assert.ok(e.nextWorks.some(w => /roadmap step/.test(w.source)),
    sk + " roadmap preparation visible");
  assert.ok(!e.nextWorks.some(w => w.source === "board"),
    sk + " no fake board task");
  assert.ok(/binding gap/.test(D.roadmapVisibilityHtml(e, {})),
    sk + " gap labelled");
}

/* Every surface renders the same titles/stage/destination. */
D.nextMovesStateForTest({scope: "mentor", fixture: false, error: "",
  data: {scope: "mentor", active: [], completed: [], dispatched: [],
    pool: 20, target: 15}});
D.adibaKanbanStateForTest({fixture: false, error: "",
  data: {tasks: [], problems: []}});
/* Alex 2026-12-06 20:05: home roadmap default minimized আর
   Live Overview mentor card compact — পুরো truth home expand /
   card click-detail-এ, অন্য surface আগের মতোই পুরো খোলা। */
D.state.homeRoadmapOpen = false;
const homeMin = D.pageHome(payload);
assert(/data-rmv-surface="home"/.test(homeMin), "home strip আছে");
assert(homeMin.includes("rmv-strip is-min"), "home roadmap default minimized");
assert(homeMin.includes('data-home-roadmap-toggle="1"'),
  "home roadmap toggle আছে");
assert(homeMin.includes('aria-expanded="false"'),
  "minimized toggle aria-expanded false");
assert(homeMin.includes("Show roadmap"), "expand করার label");
assert(!homeMin.includes('aria-controls="home-roadmap-body"'),
  "collapsed-এ অনুপস্থিত body-র aria-controls নয়");
assert(!homeMin.includes("data-rmv-next="),
  "minimized home-এ next works grid render নয়");
assert(!homeMin.includes("profitable strategy portfolio"),
  "minimized home-এ destination grid নয়");
assert(homeMin.includes("READY_FOR_TEST 0") &&
  homeMin.includes("Demo Gate LOCKED"),
  "minimized header hint-এও সৎ অবস্থা live");
D.state.homeRoadmapOpen = true;
const homeOpen = D.pageHome(payload);
D.state.homeRoadmapOpen = false;
assert(homeOpen.includes('aria-controls="home-roadmap-body"') &&
  homeOpen.includes('id="home-roadmap-body"'),
  "expanded-এ aria-controls target DOM-এ আছে");
assert(homeOpen.includes('aria-expanded="true"') &&
  homeOpen.includes("Hide roadmap"), "expanded home toggle অবস্থা");
const overviewCompact = D.overviewPanelHtml(payload, Date.now(),
  {open: true, expand: null});
assert(overviewCompact.includes("ov-proj-card"),
  "overview mentor card compact");
assert(!overviewCompact.includes("data-rmv-next="),
  "compact overview card-এ next works নয়");
assert(!overviewCompact.includes("Destination:"),
  "compact overview card-এ destination নয়");
const overviewDetail = D.overviewPanelHtml(payload, Date.now(),
  {open: true, expand: {type: "project", key: "mentor-01"}});
assert((overviewDetail.match(/data-rmv-next=/g) || []).length >= 3,
  "click-detail-এ mentor-01 next works");
assert(/profitable strategy portfolio/.test(overviewDetail),
  "click-detail-এ destination");
assert(overviewDetail.includes(D.esc(entries[0].stage)),
  "click-detail-এ stage");
const surfaces = {
  projects: D.pageProjects(payload),
  home: homeOpen,
  founderMentor: D.pageNextMoves(payload),
  adibaKanban: D.pageAdibaKanban(payload),
  board: D.pageKanban(payload),
};
for (const [name, html] of Object.entries(surfaces)) {
  const nextCount = (html.match(/data-rmv-next=/g) || []).length;
  assert.ok(nextCount >= 18,
    name + " shows >=3 next works x 6 projects, got " + nextCount);
  assert.ok(/profitable strategy portfolio/.test(html),
    name + " destination visible");
  assert.ok(/Demo Gate LOCKED/.test(html), name + " Demo LOCKED");
  for (const e of entries) {
    assert.ok(html.includes(D.esc(e.stage)),
      name + " stage for " + e.spaceKey);
    for (const w of e.nextWorks.slice(0, 3))
      assert.ok(html.includes(D.esc(w.title)),
        name + " next work '" + w.title + "' for " + e.spaceKey);
  }
}
assert.ok(/data-rmv-surface="home"/.test(surfaces.home));
assert.ok(/data-rmv-surface="founder-mentor"/.test(surfaces.founderMentor));
assert.ok(/data-rmv-surface="adiba-kanban"/.test(surfaces.adibaKanban));
assert.ok(/data-rmv-surface="board"/.test(surfaces.board));

assert(js.includes("[data-home-roadmap-toggle]"),
  "home roadmap toggle handler বসানো");
assert(js.includes("adiba-home-roadmap"),
  "home roadmap পছন্দ localStorage-এ থাকে");
assert(js.includes("homeRoadmapOpen"), "home roadmap state আছে");
assert(css.includes(".rmv-toggle:hover"),
  "toggle hover glow style");
assert(!/\.rmv-toggle:hover\{[^}]*transform/.test(css),
  "toggle hover-এ lift/transform নয়, glow only");
console.log("ROADMAP_VISIBILITY_TEST_OK");
