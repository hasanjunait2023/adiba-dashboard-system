/* Real-time tick audit fix (Alex 2026-12-06): SSE debounce starvation,
   page-loader refresh, watchdog, reconnect resync, notify coverage. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");
const mig = fs.readFileSync(path.join(__dirname,
  "../migrations/0062_realtime_notify_coverage.sql"), "utf8");

/* Debounce-এর max-wait: continuous event-এ refetch অনন্ত পিছোবে না */
assert(js.includes("refetchFirstAt"), "refetch max-wait anchor");
assert(js.includes("REFETCH_MAX_WAIT_MS"), "refetch max wait cap");
/* SSE-তে বর্তমান page-এর আলাদা loader-ও force refresh */
for (const s of ["loadGoal(true)", "loadAccess()", "loadPerformance(true)",
                 "loadKpi(true)", "loadBrain()", "loadNextSteps(true)"])
  assert(js.includes(s), "SSE page refresh: " + s);
/* Watchdog: SSE live হলেও নীরব gap-এ periodic resync */
assert(js.includes("lastLoadAt"), "watchdog anchor");
assert(js.includes("WATCHDOG"), "watchdog interval");
/* Reconnect/open-এ resync (loadData→SSE race gap) */
assert(js.includes("sse.onopen=()=>{") && js.includes("scheduleRefetch(); };"),
  "onopen resync");
/* Load coalescing (Alex 2026-12-06 15:06 live update দেখা যাচ্ছে না):
   SSE refetch প্রতি 1s-এ নতুন loadData শুরু করলে আগের ধীর fetch
   seq guard-এ discard হতো — continuous event-এ কোনো render-ই নয়।
   এখন in-flight থাকলে queued, শেষ হলে একবার refetch। */
assert(js.includes("loadInFlight"), "loadData coalesce in-flight guard");
assert(js.includes("loadQueued"), "loadData coalesce queued refetch");
/* Server queue-full-এ event হারিয়ে নয়, resync marker */
assert(app.includes("resync"), "queue-full resync marker");
/* Migration: বাকি dashboard table-এ notify trigger */
for (const t of ["approvals", "decisions", "engines", "strategies",
  "signals", "risk_configs", "mentors", "learning_progress",
  "task_scores", "task_status_events", "goal_recommendations",
  "goal_roadmap_steps", "goal_founder_office", "background_jobs",
  "jobs", "backtest_runs", "journal_trades", "order_records",
  "position_records", "trading_rules", "audit_log", "team_aliases",
  "attention_action_events", "voice_calls"])
  assert(mig.includes("'" + t + "'"), "notify trigger: " + t);
console.log("realtime tick: PASS");
