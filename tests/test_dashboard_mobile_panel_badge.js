/* Mobile overview panel + team badge guard — Zara visual QA
   2026-12-06: persisted DB/cache "open" preference mobile-এ
   panel পুরো viewport ঢেকে route content লুকিয়ে দিত; Team
   Workload card-এ Idle badge flex squeeze-এ "Idl/e" ভাঙত।
   node backend/tests/test_dashboard_mobile_panel_badge.js */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// helper truth table
const f = D.overviewOpenForViewport;
assert.strictEqual(typeof f, "function", "helper exported");
assert.strictEqual(f("open", 390, null), false,
  "mobile: persisted open does not auto-open");
assert.strictEqual(f("open", 760, null), false, "760 boundary closed");
assert.strictEqual(f("open", 761, null), true, "above mobile: pref wins");
assert.strictEqual(f("open", 1440, null), true, "desktop open pref");
assert.strictEqual(f("min", 1440, null), false, "desktop min pref");
assert.strictEqual(f(null, 1440, null), true, "large default open");
assert.strictEqual(f(null, 1024, null), false, "mid default minimized");
assert.strictEqual(f(null, 390, null), false, "mobile default minimized");
assert.strictEqual(f("open", 390, "open"), true,
  "mobile explicit session toggle opens");
assert.strictEqual(f("open", 390, "min"), false,
  "mobile explicit session minimize stays closed");
assert.strictEqual(f("min", 1440, "open"), true,
  "session choice beats persisted pref");

// boot + DB apply + toggle wiring
assert(js.includes("overviewOpenForViewport(v,"), "boot uses helper");
assert(js.includes("overviewSessionChoice:null"), "session choice state");
assert(js.includes("function overviewPanelApply(v, explicitSession)"),
  "apply takes explicit-session flag");
assert(js.includes("if(explicitSession) state.overviewSessionChoice=next;"),
  "explicit toggle recorded as session choice");
assert(js.includes("overviewPanelApply(next,true)"),
  "toggle is explicit session choice");
assert(js.includes("overviewPanelApply(server)"),
  "DB sync apply stays non-explicit (mobile guard applies)");
assert(js.includes('localStorage.setItem("adiba-overview-panel",next)'),
  "persisted preference still cached, desktop choice intact");

// CSS drawer cap cascade-last (after inset:0 mobile rule)
const guardAt = css.lastIndexOf("Mobile overview drawer + team badge guard");
assert.ok(guardAt > css.indexOf(".overview-panel{position:fixed;inset:0"),
  "drawer guard after full-viewport mobile rule");
const guard = css.slice(guardAt);
assert.ok(guard.includes("width:min(92vw,420px)"), "drawer width cap");
assert.ok(guard.includes("left:auto;right:0"), "right-anchored drawer");
assert.ok(!/\.overview-panel\{[^}]*inset:0/.test(guard),
  "guard rule never full viewport");

// team badge guard
assert.ok(guard.includes(
  "main .team-workload-card .team-status-pill{flex:0 0 auto;white-space:nowrap"),
  "badge nowrap + flex none");
assert.ok(guard.includes("overflow-wrap:normal;word-break:normal"),
  "badge never breaks mid-word");
assert.ok(guard.includes(".team-workload-card .rowflex{flex-wrap:wrap"),
  "badge wraps whole to next line instead of breaking");
assert.ok(guard.includes(".team-workload-card .bar{margin-bottom:6px}"),
  "progress bar spacing, no overlap with average line");

// pageTeam emits the guarded classes, idle badge text intact
const html = D.pageTeam({tenant_view: "adiba", teams: [], tasks: [],
  team_work_stats: []});
assert.ok(html.includes("Team Workload"), "team page renders");
assert(js.includes('class="card team-workload-card"'),
  "team card carries guard class");
assert(js.includes("pill team-status-pill"), "status pill guard class");
assert(js.includes('["green","idle"]'), "idle badge label unchanged");

console.log("MOBILE_PANEL_BADGE_TEST_OK");
