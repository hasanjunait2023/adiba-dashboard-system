/* Running stopwatch test — node backend/tests/test_dashboard_stopwatch.js
   Alex 2026-12-05 23:30: live ticking elapsed on every running/
   verification task, everywhere it appears; done = static total. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const T0 = Date.parse("2026-12-05T17:00:00Z");
const iso = ms => new Date(ms).toISOString();

// format: MM:SS -> HH:MM:SS -> Nd HH:MM:SS, never negative
assert.strictEqual(D.fmtStopwatch(0), "00:00");
assert.strictEqual(D.fmtStopwatch(65_000), "01:05");
assert.strictEqual(D.fmtStopwatch(3_661_000), "01:01:01");
assert.strictEqual(D.fmtStopwatch(90_061_000), "1d 01:01:01");
assert.strictEqual(D.fmtStopwatch(-5_000), "00:00");

// basis: started_at wins; created_at fallback is labelled honestly
assert.strictEqual(
  D.taskStartMs({started_at: iso(T0), created_at: iso(T0 - 9e5)}).basis,
  "started_at");
assert.strictEqual(D.taskStartMs({created_at: iso(T0)}).basis, "created_at");
assert.strictEqual(D.taskStartMs({}).ms, null);

// running: live ticking span with absolute start for the 1s ticker
const run = D.stopwatchHtml(
  {status: "চলছে", started_at: iso(T0), created_at: iso(T0 - 9e5)},
  T0 + 125_000);
assert(run.includes("stopwatch is-live"), "running is live");
assert(run.includes(`data-stopwatch-start="${T0}"`), "absolute start kept");
assert(run.includes("data-stopwatch-time>02:05<"), "elapsed at render");
assert(run.includes("first entered Running"), "basis in tooltip");

// verification ticks too; waiting/parked show nothing
assert(D.stopwatchHtml({status: "verification", started_at: iso(T0)}, T0)
  .includes("is-live"), "verification ticks");
for (const st of ["পাওয়া", "planning", "অনুমোদন-অপেক্ষা", "parked"])
  assert.strictEqual(
    D.stopwatchHtml({status: st, started_at: iso(T0)}, T0), "",
    st + " has no stopwatch");

// blocked: amber ticking clock from updated_at, honest basis
const blk = D.stopwatchHtml(
  {status: "blocked", updated_at: iso(T0), created_at: iso(T0 - 9e5)},
  T0 + 3_723_000);
assert(blk.includes("stopwatch is-blocked"), "blocked amber clock");
assert(blk.includes(`data-stopwatch-start="${T0}"`), "blocked basis updated_at");
assert(blk.includes("Blocked <span data-stopwatch-time>01:02:03<"),
  "blocked label + elapsed");
assert(blk.includes("last board update"), "blocked basis in tooltip");
assert(D.stopwatchHtml({status: "blocked", created_at: iso(T0)}, T0)
  .includes("no updated_at was recorded"), "blocked honest fallback");
assert.strictEqual(D.stopwatchHtml({status: "blocked"}, T0), "",
  "blocked with no timestamp shows nothing, not invented");

// blocked_at (0041) wins over a later updated_at — clock never restarts
const blkAt = D.stopwatchHtml(
  {status: "blocked", blocked_at: iso(T0), updated_at: iso(T0 + 3_600_000),
   created_at: iso(T0 - 9e5)},
  T0 + 3_723_000);
assert(blkAt.includes(`data-stopwatch-start="${T0}"`),
  "blocked basis blocked_at, not updated_at");
assert(blkAt.includes("Blocked <span data-stopwatch-time>01:02:03<"),
  "blocked_at elapsed ignores later update");
assert(blkAt.includes("exact moment it was set blocked"),
  "blocked_at basis in tooltip");
assert(blkAt.includes("do not restart"), "no-restart stated in tooltip");
// invalid blocked_at falls back honestly to updated_at
assert(D.stopwatchHtml(
  {status: "blocked", blocked_at: "not-a-date", updated_at: iso(T0)}, T0)
  .includes(`data-stopwatch-start="${T0}"`),
  "invalid blocked_at -> updated_at fallback");

// fallback basis note when started_at was never recorded
assert(D.stopwatchHtml({status: "চলছে", created_at: iso(T0)}, T0)
  .includes("no started_at was recorded"), "honest fallback label");

// done: static total, no ticker attribute
const done = D.stopwatchHtml(
  {status: "সম্পন্ন", started_at: iso(T0), completed_at: iso(T0 + 3_723_000)},
  T0 + 9e7);
assert(done.includes("is-done") && done.includes("Took 01:02:03"),
  "done total");
assert(!done.includes("data-stopwatch-start"), "done never ticks");
assert.strictEqual(D.stopwatchHtml({status: "সম্পন্ন", started_at: iso(T0)}),
  "", "done without completed_at shows nothing, not invented");

// everywhere: card (Kanban+Mama), table (Home/Search/Project),
// project strip longest, team, timeline, org, devices, next steps,
// hourly, drawer — one shared helper, no per-page clocks
assert((js.match(/stopwatchHtml\(/g) || []).length >= 11,
  "stopwatch wired into every running surface");
assert(js.includes("longest ${stopwatchHtml(longest,now)}"),
  "project/Home strip shows longest-running clock");
assert(js.includes("tickStopwatches(); },1000)"), "1s ticker at boot");
assert(js.includes('if(!document.hidden) tickStopwatches()'),
  "hidden tab skips, self-corrects from absolute start");

// card + table render the clock for a running task
const task = {task_key: "k1", title: "T", status: "চলছে", progress_pct: 40,
  started_at: iso(Date.now() - 61_000), created_at: iso(Date.now() - 9e5),
  updated_at: iso(Date.now()), assignee_team: "Frontend Team"};
assert(D.taskCard(task).includes("is-live"), "kanban/mama card clock");
assert(D.taskTable([task]).includes("is-live"), "table clock");

// css: tabular monospace (no layout shift), theme tokens only
assert(css.includes(".stopwatch{") &&
       css.includes("font-variant-numeric:tabular-nums"), "tabular digits");
assert(css.includes(".stopwatch.is-live{color:var(--green)"), "live green token");
assert(css.includes(".stopwatch.is-blocked{color:var(--orange)"),
  "blocked amber token");

// KPI step-2 gaps: parked pause, stale colour, office, avatar
const parked = D.stopwatchHtml(
  {status: "parked", started_at: iso(T0), updated_at: iso(T0 + 754_000)},
  T0 + 9e7);
assert(parked.includes("is-paused") && parked.includes("Paused 12:34"),
  "parked frozen pause clock");
assert(!parked.includes("data-stopwatch-start"), "parked never ticks");
assert.strictEqual(
  D.stopwatchHtml({status: "parked", started_at: iso(T0)}, T0), "",
  "parked without updated_at: no invented freeze point");
const stale1 = D.stopwatchHtml(
  {status: "চলছে", started_at: iso(T0), updated_at: iso(T0)}, T0 + 31 * 6e4);
assert(stale1.includes("is-stale-1") && !stale1.includes("is-stale-2"),
  "30m no update = amber stale-1");
const stale2 = D.stopwatchHtml(
  {status: "চলছে", started_at: iso(T0), updated_at: iso(T0)}, T0 + 61 * 6e4);
assert(stale2.includes("is-stale-2"), "60m no update = red stale-2");
const fresh = D.stopwatchHtml(
  {status: "চলছে", started_at: iso(T0), updated_at: iso(T0 + 29 * 6e4)},
  T0 + 30 * 6e4);
assert(!fresh.includes("is-stale"), "fresh update = no stale colour");
assert(js.includes("getClientRects"), "ticker visible-only");
assert(css.includes(".stopwatch.is-paused") &&
  css.includes(".stopwatch.is-live.is-stale-1{color:var(--orange)") &&
  css.includes(".stopwatch.is-live.is-stale-2{color:var(--red)"),
  "paused/stale css tokens");
assert(css.includes("prefers-reduced-motion:reduce") &&
  css.includes(".stopwatch{box-shadow:none"), "reduced-motion respected");
assert(D.taskCard(task).includes("card-avatar") &&
  D.taskCard(task).includes("Frontend Team"),
  "card shows who: avatar + name");
const office = fs.readFileSync(
  path.join(__dirname, "../api/office.js"), "utf8");
assert(office.includes("window.stopwatchHtml") &&
  (office.match(/stopwatchOf\(t\)/g) || []).length >= 2,
  "virtual office detail uses the ONE shared stopwatch");

console.log("test_dashboard_stopwatch: PASS");
