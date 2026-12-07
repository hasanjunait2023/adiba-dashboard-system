/* Homepage card polish + card archive/restore contract
   node backend/tests/test_dashboard_homepage_polish.js
   Alex 2026-12-06 23:23 (irrelevant/uneven/half-empty cards,
   spacing, scroll sticking) + 23:25 (cross -> footer Archive,
   restore to place; layout/archive desktop only). */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const dash = require("../api/dashboard.js");
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// --- relevance: duplicate KPI cards gone, totals strip once ---
const home = js.slice(js.indexOf("function pageHome(D){"),
  js.indexOf("/* Home analytics overview"));
ok(!home.includes('class="grid kpis"'), "duplicate KPI grid removed");
ok(home.includes('class="card home-totals"'), "compact totals strip");
ok(!home.includes("Alex decisions pending"),
  "decisions not duplicated (hero + Today Focus keep it)");
ok(home.includes("grid cols2eq home-visuals"),
  "visuals two equal cards, no sparse third");
ok(home.includes("Mama gate · Goal"), "Mama+Goal merged filled card");
const analytics = js.slice(js.indexOf("function homeAnalytics(D,k){"),
  js.indexOf("function pageDecisions(D){"));
ok(analytics.includes('class="card home-system"'),
  "chain/devices/risk one system strip");
ok(!analytics.includes('style="margin-top:18px"'),
  "no inline spacing in analytics");
ok(!home.includes('style="margin-bottom:18px"'),
  "no inline card margin on home");

// --- uniform grid/spacing rules ---
for (const rule of ["main.page-home{--home-gap:16px}",
    "main.page-home>*+*{margin-top:var(--home-gap)}",
    "align-items:stretch", ".home-totals{display:grid",
    ".home-system{display:grid", ".home-empty{display:flex",
    "main.page-home .home-below{content-visibility:visible",
    "main.page-home .home-fold-body{content-visibility:visible"])
  ok(css.includes(rule), "css: " + rule);

// --- scroll jank: capture listener + render defer decision ---
ok(js.includes('document.addEventListener("scroll"') &&
   js.includes("{passive:true,capture:true}"),
  "capture scroll listener catches main scroller");
assert.strictEqual(dash.scrollRenderDecision(10000, 0, 0), "render"); n++;
assert.strictEqual(dash.scrollRenderDecision(10000, 9950, 0), "defer"); n++;
assert.strictEqual(dash.scrollRenderDecision(10000, 9950, 8400),
  "render", "1.5s cap: data never stuck"); n++;
assert.strictEqual(dash.scrollRenderDecision(10000, 9800, 9000),
  "render", "scroll stopped 180ms -> render"); n++;

// --- archive/restore pure logic ---
assert.deepStrictEqual(dash.layoutArchiveToggle([], "a"), ["a"]); n++;
assert.deepStrictEqual(dash.layoutArchiveToggle(["a", "b"], "a"),
  ["b"]); n++;
assert.deepStrictEqual(dash.layoutArchiveToggle(null, "x"), ["x"]); n++;
// restore order: archived key keeps its saved index
assert.deepStrictEqual(
  dash.layoutMergeArchivedOrder(["a", "c"], ["a", "b", "c"],
    new Set(["b"])), ["a", "b", "c"]); n++;
assert.deepStrictEqual(
  dash.layoutMergeArchivedOrder(["c", "a"], ["b", "c", "a"],
    new Set(["b"])), ["b", "c", "a"]); n++;
assert.deepStrictEqual(
  dash.layoutMergeArchivedOrder(["a"], [], new Set(["b"])),
  ["a"], "no saved order -> default order restores"); n++;

// ctl: cross on normal, Restore on archived, no drag/min archived
const ctl = dash.layoutCtlHtml("Task status", false, false, false);
ok(ctl.includes('class="layout-archive-btn"'), "cross button");
ok(ctl.includes('aria-label="Archive Task status"'), "cross aria");
const ctlArch = dash.layoutCtlHtml("Task status", false, false, true);
ok(ctlArch.includes('class="layout-restore-btn"'), "restore button");
ok(!ctlArch.includes("layout-drag") &&
   !ctlArch.includes("layout-archive-btn"),
  "archived: restore only");

// wiring: archive box, persistence, undo, desktop-only
for (const needle of ['box.className="card layout-archive"',
    "layout-archive-count", "layoutArchiveToggle(",
    'label:"Undo"', "layoutSaveRoute(route,order,min,arch)",
    "arch:Array.isArray(p.arch)?p.arch:[]",
    'window.matchMedia("(min-width:761px)")',
    "if(!layoutIsDesktop()) return;"])
  ok(js.includes(needle), "js: " + needle);
ok(css.includes(".layout-archive>summary{"), "archive summary css");
ok(css.includes(".layout-ctl,.layout-archive{display:none!important}"),
  "mobile: no layout/archive control (Alex 23:25 desktop only)");
ok(!js.includes("ui_preferences") ||
   !js.slice(js.indexOf("layoutArchiveToggle"),
     js.indexOf("layoutArchiveToggle") + 400)
     .includes("fetch"),
  "archive persistence local only, no DB sync");

console.log("test_dashboard_homepage_polish: " + n + " assertions PASS");
