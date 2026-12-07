/* Alarm-class badge + heartbeat progress কড়া test
   node backend/tests/test_dashboard_alarm_class.js
   2026-12-06: alarm-class (queue_pressure/verdict_record/stale/
   stale-escalation-*) queue নয় — আলাদা ALARM badge, queue
   threshold ফোলায় না। Stale ঘড়ি progress_changed_at — শুধু
   touch-এ updated_at এগোলেও stale কাটে না। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const T0 = Date.parse("2026-12-06T01:30:00Z");
const iso = ms => new Date(ms).toISOString();
const task = (key, team, status, extra) => Object.assign({
  task_key: key, title: "Task " + key, status,
  canonical_team: team, assignee_team: team, team_id: "team-" + team,
  created_at: iso(T0 - 3600 * 1000),
  started_at: iso(T0 - 600 * 1000),
  updated_at: iso(T0 - 60 * 1000),
  progress_changed_at: iso(T0 - 60 * 1000)}, extra || {});

// alarm predicate
for (const tt of ["queue_pressure", "verdict_record", "stale"])
  assert(D.isAlarmTask(task("a", "T", "পাওয়া", {trigger_type: tt})), tt);
assert(D.isAlarmTask(task("stale-escalation-abc", "T", "পাওয়া")));
assert(D.isAlarmTask(task("x", "T", "পাওয়া",
  {source_ref: "stale-task-guard:adiba:y:1"})));
assert(!D.isAlarmTask(task("replica-abc", "T", "পাওয়া")),
  "replica is real work, not alarm");
assert(!D.isAlarmTask(task("normal", "T", "পাওয়া")));
assert(!D.isAlarmTask(null));

// alarm is never queue, even in waiting statuses
for (const st of ["পাওয়া", "planning", "অনুমোদন-অপেক্ষা"])
  assert(!D.isQueueTask(task("stale-escalation-a", "T", st)), st);
assert(D.isQueueTask(task("normal", "T", "পাওয়া")));

// Monitoring-style payload: queue 2 + alarm 9 must NOT queue-alarm
const payload = {tasks: [
  task("m-q1", "Monitoring", "পাওয়া"),
  task("m-q2", "Monitoring", "planning"),
  ...[1,2,3,4,5,6,7].map(i =>
    task("stale-escalation-" + i, "Monitoring", "পাওয়া")),
  task("auto-queue-monitoring-20261206", "Monitoring", "পাওয়া",
    {trigger_type: "queue_pressure"}),
  task("verdict-alarm", "Monitoring", "পাওয়া",
    {trigger_type: "verdict_record"})],
  teams: [{team_key: "team-Monitoring", name: "Monitoring"}]};
const r = D.runningByTeam(payload, T0);
const mon = r.teams.find(e => e.team === "Monitoring");
assert(mon, "alarm-only team still gets a tile");
assert.strictEqual(mon.queue, 2, "alarm tasks do not inflate queue");
assert.strictEqual(mon.alarm, 9, "alarm counted separately");
assert.strictEqual(mon.queueLevel, 0, "no false queue alarm");
const html = D.runningByTeamHtml(payload, T0);
assert(html.includes("ALARM 9 · not queue"), "separate ALARM badge");
assert(!html.includes("QUEUE 11"), "old inflated queue gone");
// Needs Action queue item: none for Monitoring
assert.strictEqual(
  D.attentionQueue(payload, T0).filter(i => i.kind === "queue").length, 0,
  "Needs Action uses same queue definition");

// backend aggregate alarm_tasks wins over payload fallback
const aggPayload = {tasks: payload.tasks, teams: payload.teams,
  tenant_view: "adiba",
  team_work_stats: [{tenant_id: "adiba", canonical_team: "Monitoring",
    queue_tasks: 2, alarm_tasks: 12, total_tasks: 30,
    delivered_today: 1, running_count: 0, verification_count: 0}]};
const mon2 = D.runningByTeam(aggPayload, T0)
  .teams.find(e => e.team === "Monitoring");
assert.strictEqual(mon2.alarm, 12, "aggregate alarm_tasks (cap-proof)");
assert.strictEqual(mon2.queue, 2);

// task card badge
const card = D.taskCard(task("stale-escalation-z", "Monitoring", "পাওয়া"));
assert(card.includes("ALARM · not queue"), "card alarm badge");

// heartbeat progress কড়া: touch fresh, progress old => stale
const touched = task("run1", "T", "চলছে", {
  updated_at: iso(T0 - 60 * 1000),
  progress_changed_at: iso(T0 - 45 * 60 * 1000)});
assert(D.isStaleTask(touched, T0),
  "touch alone does not clear stale (progress clock)");
const progressed = task("run2", "T", "চলছে", {
  updated_at: iso(T0 - 45 * 60 * 1000),
  progress_changed_at: iso(T0 - 60 * 1000)});
assert(!D.isStaleTask(progressed, T0),
  "real progress change clears stale");
// old payload fallback: no progress_changed_at -> updated_at
const legacy = task("run3", "T", "verification",
  {updated_at: iso(T0 - 45 * 60 * 1000)});
delete legacy.progress_changed_at;
assert(D.isStaleTask(legacy, T0), "legacy fallback still works");
// alarm task itself never stale-flagged
assert(!D.isStaleTask(task("stale-escalation-q", "T", "চলছে",
  {progress_changed_at: iso(T0 - 3600 * 1000)}), T0));

console.log("test_dashboard_alarm_class: PASS");
