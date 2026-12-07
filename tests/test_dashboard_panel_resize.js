/* Panel resize + right hidden scrollbar contract test —
   node backend/tests/test_dashboard_panel_resize.js
   Alex 2026-12-06 02:00: left sidebar ও right overview panel
   drag-resize (min/max clamp), width ui_preferences DB-sync
   (migration 0063), right panel scrollbar hidden কিন্তু scroll
   চলবে (left-এর মতো), mobile-এ handle layout ভাঙবে না। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// clamp helper: pure, exported, bounds exact
assert.strictEqual(typeof D.clampPanelWidth, "function",
  "clampPanelWidth exported");
assert.strictEqual(D.clampPanelWidth("side", 100), 180, "side min 180");
assert.strictEqual(D.clampPanelWidth("side", 999), 360, "side max 360");
assert.strictEqual(D.clampPanelWidth("side", 260.6), 261, "side rounds");
assert.strictEqual(D.clampPanelWidth("overview", 100), 260,
  "overview min 260");
assert.strictEqual(D.clampPanelWidth("overview", 999), 560,
  "overview max 560");
assert.strictEqual(D.clampPanelWidth("overview", "420"), 420,
  "numeric string ok");
assert.strictEqual(D.clampPanelWidth("side", "junk"), null,
  "junk -> null (default থাকে)");

// handles rendered both panels, accessible separator
assert(D.panelResizeHandleHtml("side")
  .includes('data-panel-resize="side"'), "left resize handle");
assert(D.panelResizeHandleHtml("overview")
  .includes('data-panel-resize="overview"'),
  "right resize handle");
assert(D.panelResizeHandleHtml("side").includes('role="separator"'),
  "separator role");
assert(D.panelResizeHandleHtml("side")
  .includes('aria-orientation="vertical"'), "vertical separator");
assert(js.includes('panelResizeHandleHtml("side")'),
  "sidebar renders handle");
assert(js.includes('panelResizeHandleHtml("overview")'),
  "overview renders handle");

// drag: pointer events, live CSS var, push only on release
assert(js.includes("[data-panel-resize]"), "resize handler selector");
assert(js.includes('"--side-w"') && js.includes('"--overview-w"'),
  "CSS vars driven from JS");
assert(js.includes("panelWidthSync"), "width DB sync objects");
assert(js.includes('"side_panel_width"'), "side width pref key");
assert(js.includes('"overview_panel_width"'),
  "overview width pref key");
assert(js.includes("sidePanelWidthSync.sync(false)"),
  "sync after authenticated load");
assert(js.includes("sidePanelWidthSync.sync(true)"),
  "forced sync on SSE/online");
assert(js.includes("overviewPanelWidthSync.sync(true)"),
  "overview width forced sync");
// keyboard resize + double-click reset
assert(js.includes("ArrowLeft") && js.includes("ArrowRight"),
  "keyboard arrow resize");

// CSS: grid templates consume vars with old defaults as fallback
assert(css.includes("clamp(180px,var(--side-w,232px),360px)"),
  "base sidebar column var+clamp");
assert(css.includes(
  "clamp(260px,var(--overview-w,clamp(320px,26vw,380px)),560px)"),
  "overview column var+clamp, default অপরিবর্তিত");
// no hard-coded 232px first column left in shell templates
assert(!/grid-template-columns:232px/.test(css),
  "no fixed 232px shell column");
// handle styling + mobile hidden
assert(css.includes(".panel-resize-handle"), "handle style");
assert(/@media\(max-width:760px\)\{[^}]*\.panel-resize-handle\{display:none\}/s
  .test(css) || css.includes(".panel-resize-handle{display:none}"),
  "mobile handle hidden");
// right panel: scrollbar hidden, scroll still on (left pattern)
const ov = css.match(/\n\.overview-panel\{[^}]*\}/)[0];
assert(ov.includes("overflow-y:auto"), "overview scrolls");
assert(ov.includes("scrollbar-width:none"),
  "overview scrollbar hidden (thin নয়)");
assert(!ov.includes("scrollbar-width:thin"), "thin override gone");
assert(css.includes(".overview-panel::-webkit-scrollbar{display:none}"),
  "overview webkit scrollbar hidden");

console.log("PANEL_RESIZE_TEST_OK");
