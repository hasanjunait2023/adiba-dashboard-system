/* Standing/umbrella badge + parked breakdown test —
   node backend/tests/test_dashboard_standing_parked_breakdown.js
   Alex 2026-12-05 23:52 (audit BLOCKED-PARKED-29): parked 36 =
   duplicate 15, auto 7, Alex/Tier C deferred 6, Mama gate 3,
   umbrella/standing wrong-status 3, other-agent 1, cooldown 1.
   Every parked card carries its reason; Home/Kanban/Blockers show
   the split; standing work gets a badge, never a paused clock. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const T0 = Date.parse("2026-12-05T17:00:00Z");
const iso = ms => new Date(ms).toISOString();
const base = {assignee_team: "DevOps & Infrastructure", device: "new_vps",
  gate: "none", priority: "normal", progress_pct: 0,
  created_at: iso(T0), updated_at: iso(T0), receipts: 0, open_blockers: 0};
const parked = (task_key, title, extra) =>
  ({...base, task_key, title, status: "parked", ...(extra || {})});

/* Audit replica: canonical site-monitor open + 15 parked copies. */
const tasks = [{...base, task_key: "site-monitor-root-20261205-r2123",
  title: "[Site Monitor] root: WARN — dashboard health", status: "চলছে"}];
for (let i = 0; i < 15; i++)
  tasks.push(parked("site-monitor-root-20261205-r" + (2128 + i * 5),
    "[Site Monitor] root: WARN — dashboard health"));
for (const k of ["auto-gate-mentor-001-x", "auto-gate-mentor-002-x",
    "auto-gate-mentor-003-x", "auto-queue-devops-infrastructure-20261205",
    "auto-schedule-backup-verify-20261205",
    "auto-schedule-daily-report-20261205",
    "auto-schedule-weekly-calibration-20261205"])
  tasks.push(parked(k, "Auto task", {origin: "auto"}));
tasks.push(parked("demo-gate", "Demo Gate — LOCKED", {gate: "alex_tier_c"}));
tasks.push(parked("p3-demo-forward-test", "P3 demo", {gate: "alex_tier_c"}));
tasks.push(parked("p15-tunnel-rotation", "Tunnel rotation", {gate: "alex_tier_c"}));
tasks.push(parked("p15-tunnel-rotation-rejected-20261205", "Rejected record",
  {gate: "alex_tier_c"}));
tasks.push(parked("cloudflare-zero-trust-otp-deferred-20261205",
  "Dashboard Cloudflare Zero Trust email OTP second lock — Alex deferred (পরে সিদ্ধান্ত)"));
tasks.push(parked("nautilus-synthetic-backtest-execution",
  "Nautilus synthetic backtest execution (Alex অনুমোদনে parked)"));
tasks.push(parked("mentor-01-main-path", "Mentor 01 — resource→transcript→rules",
  {gate: "mama", progress_pct: 30}));
tasks.push(parked("mentor-02-main-path", "Mentor 02 main path",
  {gate: "mama", progress_pct: 45}));
tasks.push(parked("mama-batch03-20261205", "Mama batch 03",
  {gate: "mama", progress_pct: 90}));
tasks.push(parked("vm-ram-routing", "VM RAM চাপ — routing নিয়ন্ত্রণ",
  {progress_pct: 60}));
tasks.push(parked("deep-analysis", "Deep Analysis cases", {progress_pct: 60}));
tasks.push(parked("live-ingest-proof", "Live market-data ingest প্রমাণ",
  {progress_pct: 30}));
tasks.push(parked("cross-task-esc-brother-brain-l1-20261205",
  "Cross-task L1 escalation: brother Brain reminder task 30m pending — duplicate reminder নয়, L2/L3 অপেক্ষা"));
tasks.push(parked("m01-ready-c10-frame-audio-verify",
  "Mentor 01 C-10 FVG frame and audio verification", {progress_pct: 60}));

const b = D.parkedBreakdown(tasks);
assert.strictEqual(b.total, 36, "audit parked total 36");
const byKey = Object.fromEntries(b.rows.map(r => [r.key, r.count]));
assert.deepStrictEqual(byKey, {duplicate: 15, gate: 3, deferred: 6,
  standing: 3, auto: 7, cooldown: 1, external: 1},
  "audit split duplicate15/auto7/deferred6/gate3/standing3/external1/cooldown1");
assert.strictEqual(b.rows.reduce((a, r) => a + r.count, 0), b.total,
  "breakdown sums to parked total — nothing lost, nothing double-counted");

/* Standing: audit keys, explicit field, key convention; the task
   ABOUT the badge is not standing; done standing shows no badge. */
for (const k of ["vm-ram-routing", "deep-analysis", "live-ingest-proof"])
  assert.strictEqual(D.isStandingTask(tasks.find(t => t.task_key === k)), true, k);
assert.strictEqual(D.isStandingTask({...base, task_key: "x", title: "x",
  status: "parked", is_standing: true}), true, "explicit field wins");
assert.strictEqual(D.isStandingTask({...base,
  task_key: "standing-badge-parked-breakdown-20261205",
  title: "Frontend: standing/umbrella badge + parked breakdown",
  status: "চলছে"}), false, "badge implementation task is not standing work");
const vmCard = D.taskCard(tasks.find(t => t.task_key === "vm-ram-routing"), tasks);
assert(vmCard.includes("pill standing") &&
  vmCard.includes("Standing / umbrella · not parked work"),
  "standing badge says not parked work");
assert.strictEqual((vmCard.match(/pill standing/g) || []).length, 1,
  "standing badge exactly once per card (live probe caught a double)");
assert(vmCard.includes("standing-card"), "standing card border class");
assert(!vmCard.includes("Paused"), "no paused clock on standing work");
assert(!D.stopwatchHtml(tasks.find(t => t.task_key === "deep-analysis"), T0)
  .includes("data-stopwatch"), "standing badge replaces clock");
assert.strictEqual(D.standingBadgeHtml({...base, task_key: "vm-ram-routing",
  title: "x", status: "সম্পন্ন"}), "", "done standing: no badge");

/* Reason badges + honest other bucket. */
const dup = tasks[1];
assert.strictEqual(D.parkedReason(dup, tasks), "duplicate",
  "same-title open canonical => parked copy is duplicate");
/* Canonical completed (live 2026-12-05 23:54 FLAP fix): the 15
   parked copies stay duplicates via the same-title group rule. */
const afterFix = tasks.map(t => t.task_key.endsWith("r2123")
  ? {...t, status: "সম্পন্ন"} : t);
assert.strictEqual(D.parkedBreakdown(afterFix).rows
  .find(r => r.key === "duplicate").count, 15,
  "canonical done => copies still duplicate 15, not Other");
assert.strictEqual(D.parkedReason(parked("mama-x1", "Same gate title",
  {gate: "mama"}), [parked("mama-x1", "Same gate title", {gate: "mama"}),
  parked("mama-x2", "Same gate title", {gate: "mama"}),
  parked("mama-x3", "Same gate title", {gate: "mama"})]), "gate",
  "repeated gate work is gate, never duplicate");
assert(D.taskCard(dup, tasks).includes("reason-duplicate") &&
  D.taskCard(dup, tasks).includes("Duplicate (merged)"), "duplicate badge");
assert.strictEqual(D.parkedReason(
  tasks.find(t => t.task_key.startsWith("cross-task-esc")), tasks), "external",
  "'duplicate reminder নয়' title is NOT a duplicate");
assert.strictEqual(D.parkedReason(parked("zara-welcome-20261205",
  "Welcome"), tasks), "other", "unknown reason stays honest Other");
assert.strictEqual(D.parkedReason({...base, task_key: "x", title: "x",
  status: "parked", parked_reason: "cooldown"}, []), "cooldown",
  "explicit parked_reason field wins");
assert.strictEqual(D.parkedReason({...base, task_key: "x", title: "x",
  status: "চলছে"}, []), null, "non-parked has no parked reason");
assert.strictEqual(D.parkedReason(parked("gate-x", "x",
  {gate: "mama_then_alex"}), []), "gate", "mama_then_alex is gate wait");

/* Surfaces: Kanban column, Home, Blockers page, daily report. */
const data = {tasks, spaces: [], teams: [], tenants: [], blockers: [],
  decision_requests: [], journal_agg: []};
const kanban = D.pageKanban(data);
const col = kanban.split('data-state="blocked"')[1].split('data-state="done"')[0];
assert(col.includes("parked-breakdown in-column"), "Kanban breakdown strip");
assert(col.includes("Parked 36 ="), "Kanban parked total");
for (const s of ["Duplicate (merged) <b>15</b>", "Mama gate <b>3</b>",
    "Deferred · Alex / Tier C <b>6</b>", "Standing / umbrella <b>3</b>",
    "Auto sweep <b>7</b>", "Cooldown / bot-check <b>1</b>",
    "Waiting on other agent <b>1</b>"])
  assert(col.includes(s), "Kanban split: " + s);
assert(col.includes("pill standing"), "standing badge inside Kanban column");
const home = D.pageHome(data);
assert(home.includes("parked-breakdown in-kpi"), "Home KPI breakdown");
assert(home.includes("Duplicate (merged) <b>15</b>"), "Home split visible");
const blockers = D.pageBlockers(data);
assert(blockers.includes("Parked breakdown (36)"), "Blockers page breakdown");
assert(blockers.includes("parked-legend") &&
  blockers.includes("correct wait — opens only on Alex"),
  "Blockers legend explains deferred is correct wait, Demo LOCKED");
assert(D.dailyReportText(data).includes(
  "parked 36 (Duplicate (merged) 15"), "daily report carries the split");
const modal = D.taskModal(data, "vm-ram-routing");
assert(modal.includes("pill standing"), "task drawer standing badge");

/* CSS: theme tokens, reason colours, mobile wrap. */
for (const needle of [".pill.standing{", ".pill.parked-reason.reason-duplicate{",
  ".pill.parked-reason.reason-deferred{background:var(--pill-wait-bg)",
  ".parked-breakdown{display:flex;flex-wrap:wrap",
  "@media (max-width:760px)"])
  assert(css.includes(needle), "css: " + needle);

console.log("PASS standing badge + parked breakdown (audit 36 split)");
