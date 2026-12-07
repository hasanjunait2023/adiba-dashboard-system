/* Spawn-receipt badge + 5m stale truth (2026-12-06,
   board pickup-stale-dashboard-badge-20261206).
   Alex stale rule 03:57: 5m no progress = stale mark.
   Running task without a spawn receipt (chain_events handoff
   'spawn receipt:%') gets its own badge; stale/spawn-less counts
   come from the board_truth aggregate, never the capped payload.
   node backend/tests/test_dashboard_spawn_stale_badge.js */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const appPy = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const now = Date.now(), iso = ms => new Date(ms).toISOString();
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const run = (over) => Object.assign({
  task_key: "t1", title: "Running task", status: "চলছে",
  assignee_team: "Frontend Team", assignee_agent: "Worker A",
  tenant_id: "adiba", gate: "none", receipts: 0, progress_pct: 10,
  created_at: iso(now - 3600e3), updated_at: iso(now - 60e3),
  progress_changed_at: iso(now - 60e3), spawn_receipts: 1}, over || {});

/* --- 5m stale threshold (progress clock, touch does not clear) --- */
ok(D.isStaleTask(run({progress_changed_at: iso(now - 6 * 60e3),
  updated_at: iso(now - 10e3)}), now) === true,
  "6m no progress (fresh touch) is stale");
ok(D.isStaleTask(run({progress_changed_at: iso(now - 4 * 60e3)}), now) === false,
  "4m no progress is not stale yet");
ok(D.isStaleTask(run({status: "verification",
  progress_changed_at: iso(now - 5 * 60e3)}), now) === true,
  "verification at exactly 5m is stale");

/* --- spawn-less running badge --- */
ok(typeof D.isSpawnLessTask === "function", "isSpawnLessTask exported");
ok(D.isSpawnLessTask(run({spawn_receipts: 0})) === true,
  "running + 0 spawn receipts = spawn-less");
ok(D.isSpawnLessTask(run({spawn_receipts: 1})) === false,
  "running with spawn receipt is fine");
ok(D.isSpawnLessTask(run({spawn_receipts: undefined})) === false,
  "unknown field (old payload) never invents the badge");
ok(D.isSpawnLessTask(run({status: "পাওয়া", spawn_receipts: 0})) === false,
  "queued task is pickup territory, not spawn-less");
ok(D.isSpawnLessTask(run({spawn_receipts: 0,
  trigger_type: "queue_pressure"})) === false,
  "alarm-class task exempt");
const flag = D.spawnFlag(run({spawn_receipts: 0}));
ok(flag.includes("NO SPAWN RECEIPT") && flag.includes("pill spawn-less"),
  "distinct badge rendered: " + flag);
ok(D.spawnFlag(run({spawn_receipts: 2})) === "", "no badge with receipt");
const card = D.taskCard(run({spawn_receipts: 0}));
ok(card.includes("NO SPAWN RECEIPT"), "kanban card carries the badge");
ok(!D.taskCard(run({spawn_receipts: 1})).includes("NO SPAWN RECEIPT"),
  "kanban card clean when receipt exists");
ok(css.includes(".pill.spawn-less"), "badge has its own CSS class");

/* --- counts from aggregate, not capped payload --- */
const capped = {
  tenant_view: "adiba",
  tasks: [run({task_key: "s1", spawn_receipts: 0,
    progress_changed_at: iso(now - 9 * 60e3)})],
  attention_tasks: [],
  board_truth: [{tenant_id: "adiba", stale_count: 42,
    spawn_less_count: 7, receipt_less_count: 3,
    done_total: 10, done_evidence: 9}]};
const bt = D.boardTruth(capped, now);
ok(bt.staleCount === 42, "stale count = aggregate 42, got " + bt.staleCount);
ok(bt.spawnLessCount === 7,
  "spawn-less count = aggregate 7, got " + bt.spawnLessCount);
const noAgg = D.boardTruth({tenant_view: "adiba", tasks: capped.tasks,
  attention_tasks: []}, now);
ok(noAgg.staleCount === 1 && noAgg.spawnLessCount === 1,
  "no aggregate -> honest payload fallback");

/* --- Needs Action carries spawn-less as its own kind --- */
const q = D.attentionQueue({tenant_view: "adiba",
  tasks: [run({task_key: "sp1", spawn_receipts: 0})],
  attention_tasks: [], receipts: [], decision_requests: []}, now);
const item = q.find(i => i.taskKey === "sp1");
ok(item && item.kind === "spawn-less" && item.owner && item.nextAction,
  "attention item kind=spawn-less with owner+next action");

/* --- backend aggregate definitions match (5m, spawn receipt) --- */
ok(appPy.includes("AS spawn_less_count"), "board_truth spawn_less_count");
ok(appPy.includes("note LIKE 'spawn receipt:%'"),
  "spawn receipt = chain_events handoff note (board_dispatch guard)");
ok(appPy.split("\n").filter(l => l.includes("interval '30 minutes'"))
    .every(l => l.includes("stale_30m_count")),
  "only the honestly-named stale_30m_count ladder stays at 30m");
ok(appPy.includes("AS stale_5m_count"), "attention_truth stale_5m_count");
ok((appPy.match(/interval '5 minutes'/g) || []).length >= 4,
  "stale aggregates use 5 minutes");
ok(appPy.includes("AS spawn_receipts"), "tasks payload spawn_receipts");

console.log("PASS test_dashboard_spawn_stale_badge (" + n + " checks)");
