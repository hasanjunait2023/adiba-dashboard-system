/* Queue definition unified test — node backend/tests/test_dashboard_queue_unified.js
   Alex 2026-12-06: ONE queue definition everywhere (Home running
   tile, Needs Action attentionQueue, Team page, Kanban filter,
   kpis waiting): Waiting/Planning EXCLUDING Ready + alarm;
   Awaiting Approval = justified wait (04:32 number truth).
   Running/verification/blocked/Ready/awaiting never queue.
   Queue chip carries oldest queue age (created_at basis, same as
   Kanban waiting age; no created_at = no invented age). */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const T0 = Date.parse("2026-12-06T00:10:00Z");
const iso = ms => new Date(ms).toISOString();
const task = (key, team, status, createdAgoS, extra) => Object.assign({
  task_key: key, title: "Task " + key, status,
  canonical_team: team, assignee_team: team, team_id: "team-" + team,
  created_at: iso(T0 - createdAgoS * 1000),
  started_at: iso(T0 - 600 * 1000),
  updated_at: iso(T0 - 60 * 1000)}, extra || {});

// canonical predicate
assert(D.isQueueTask(task("a", "T", "পাওয়া", 10)));
assert(D.isQueueTask(task("a", "T", "planning", 10)));
assert(!D.isQueueTask(task("a", "T", "অনুমোদন-অপেক্ষা", 10)),
  "awaiting approval is justified wait, not queue");
assert(D.isAwaitingTask(task("a", "T", "অনুমোদন-অপেক্ষা", 10)));
assert(!D.isQueueTask(task("a", "T", "planning", 10, {is_ready: true})),
  "Ready is not queue");
for (const st of ["চলছে", "verification", "blocked", "parked", "সম্পন্ন"])
  assert(!D.isQueueTask(task("a", "T", st, 10)), st + " is not queue");
assert(!D.isQueueTask(null) && !D.isQueueTask(undefined));

// oldest age: queue only, created_at basis, honest null
const mixed = [
  task("q-old", "Frontend Team", "পাওয়া", 3 * 3600 + 900),   // 3h15m
  task("q-new", "Frontend Team", "planning", 600),
  task("ready-old", "Frontend Team", "planning", 9 * 3600, {is_ready: true}),
  task("run-old", "Frontend Team", "চলছে", 8 * 3600),
  task("blk-old", "Frontend Team", "blocked", 7 * 3600)];
assert.strictEqual(D.oldestQueueAgeMs(mixed, T0), (3 * 3600 + 900) * 1000,
  "oldest = oldest queue task only, Ready/running/blocked ignored");
assert.strictEqual(D.oldestQueueAgeMs(
  [{status: "পাওয়া", title: "no created"}], T0), null,
  "no created_at = null, never invented");
assert.strictEqual(D.oldestQueueAgeMs([], T0), null);

// Payload: Frontend queue 4 (alarm) + running/Ready/blocked noise;
// Backend running-heavy (6 open, queue 2) — old OPEN definition
// false-alarmed Backend; unified must not.
const payload = {tasks: [
  ...mixed,
  task("q3", "Frontend Team", "অনুমোদন-অপেক্ষা", 1800),
  task("q4", "Frontend Team", "পাওয়া", 1200),
  task("q5", "Frontend Team", "planning", 900),
  ...[1, 2, 3, 4].map(i => task("be-run" + i, "Backend Team", "চলছে", 3600)),
  task("be-ver", "Backend Team", "verification", 3600),
  task("be-blk", "Backend Team", "blocked", 3600),
  task("be-q1", "Backend Team", "planning", 7200),
  task("be-q2", "Backend Team", "পাওয়া", 3600),
  task("be-ready", "Backend Team", "planning", 3600, {is_ready: true})],
  teams: [{team_key: "team-Frontend Team", name: "Frontend Team"},
          {team_key: "team-Backend Team", name: "Backend Team"}]};

// Home tile: queue 4 alarm + oldest on chip
const r = D.runningByTeam(payload, T0);
const fe = r.teams.find(e => e.team === "Frontend Team");
assert.strictEqual(fe.queue, 4, "Home queue = waiting/planning only, awaiting/Ready out");
assert.strictEqual(fe.oldestQueueAgeMs, (3 * 3600 + 900) * 1000);
const homeHtml = D.runningByTeamHtml(payload, T0);
assert(homeHtml.includes("QUEUE 4 · ALARM (&gt;3) · oldest 3h 15m"),
  "chip shows oldest queue age");
assert(homeHtml.includes("oldest waiting 3h 15m"), "aria-label carries oldest");
const be = r.teams.find(e => e.team === "Backend Team");
assert.strictEqual(be.queue, 2, "running/blocked/Ready do not inflate queue");
assert.strictEqual(be.queueLevel, 0, "no false alarm for running-heavy team");

// Needs Action: same number, no Backend queue item
const items = D.attentionQueue(payload, T0).filter(i => i.kind === "queue");
assert.strictEqual(items.length, 1, "only the real queue alarm");
assert(items[0].title.includes("Frontend Team: queue 4 waiting/planning"),
  "Needs Action number = Home number");
assert(items[0].detail.includes("oldest waiting 3h 15m"),
  "Needs Action detail carries oldest age");
assert(items[0].detail.includes("Ready backlog excluded"));
assert.strictEqual(items[0].ageMs, (3 * 3600 + 900) * 1000);
assert(!items.some(i => i.title.includes("Backend")),
  "Backend open-heavy but queue-calm: no queue alarm");

// Team page: same definition, queue + oldest + Ready separate, open honest
const teamHtml = D.pageTeam(payload);
assert(teamHtml.includes("queue 4 · justified wait"),
  "Team page queue count + oldest");
assert(teamHtml.includes("queue alarm (>3)"), "Team page alarm on queue");
assert(teamHtml.includes("Ready 1 · not queue"), "Ready separate on Team page");
assert(teamHtml.includes("open 9"), "Backend open count still honest (9)");
assert.strictEqual((teamHtml.match(/queue alarm/g) || []).length, 1,
  "exactly one team in queue alarm on Team page");
assert(teamHtml.includes("same definition as Home, Kanban"),
  "definition stated on Team page");

// kpis waiting = canonical queue total (4 + 2), awaiting separate
assert.strictEqual(D.kpis(payload).waiting, 6, "kpis waiting = queue");
assert.strictEqual(D.kpis(payload).ready, 2, "kpis ready separate");
assert.strictEqual(D.kpis(payload).awaiting, 1, "kpis awaiting separate");

console.log("test_dashboard_queue_unified: PASS");
