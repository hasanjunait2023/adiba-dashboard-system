/* Kanban density toggle test — node backend/tests/test_dashboard_kanban_density.js
   Alex 2026-12-05: compact (current, default) / comfortable toggle on
   Kanban + Mama board, persisted per browser. Static contract checks;
   DOM/screenshot proof in teams/frontend/tools/kanban_density_proof.py. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// persisted preference, compact default, invalid value falls back
assert(js.includes('localStorage.getItem("adiba-kanban-density")==="comfortable"'),
  "density read from localStorage, only comfortable opts in");
assert(js.includes('localStorage.setItem("adiba-kanban-density",next)'),
  "density persisted on toggle");
// one shared toggle helper, English labels, pressed state for a11y
assert(js.includes("function densityToggleHtml()"), "toggle helper exists");
assert((js.match(/\$\{densityToggleHtml\(\)\}/g) || []).length === 3,
  "toggle on Kanban, Mama and Adiba Kanban pages (2026-12-06 two-layer)");
assert(js.includes('aria-label="Card density"') &&
       js.includes('aria-pressed="${cur===v}"'),
  "toggle group labelled, pressed state exposed");
assert(js.includes('btn("compact","Compact")') &&
       js.includes('btn("comfortable","Comfortable")'),
  "English segmented labels");
// both boards carry the density class from the same state; Kanban
// Normal and Interactive wrappers share the one densityCls value.
assert(js.includes('const densityCls=state.kanbanDensity==="comfortable"?" density-comfortable":""') &&
       js.includes('class="kanban board-normal${densityCls}"') &&
       js.includes('class="kanban board-interactive${densityCls}"'),
  "kanban board density class in both modes");
assert(js.includes('class="mama-board${state.kanbanDensity==="comfortable"?" density-comfortable":""}'),
  "mama board density class");
// click handler: validate, render, restore focus (no focus loss)
assert(js.includes('e.target.closest("[data-density]")'), "density handler");
assert(js.includes("btn.focus({preventScroll:true})"),
  "focus restored after re-render, no scroll jump");
// css: comfortable larger than compact, hover glow only (no lift)
assert(css.includes(".density-comfortable .kcard{padding:15px 16px"),
  "comfortable desktop card padding");
assert(css.includes(".density-comfortable .kcard:hover{transform:none}"),
  "comfortable hover has no lift");
assert(css.includes(".density-btn:focus-visible"), "toggle focus visible");
assert(css.includes(".density-btn.active"), "active segment styled");
const compactPad = css.indexOf(".kcard{padding:10px 11px");
const comfyPad = css.indexOf(".density-comfortable .kcard{padding:15px 16px");
assert(compactPad > -1 && comfyPad > compactPad,
  "comfortable overrides compact later in cascade");

console.log("KANBAN_DENSITY_TEST_OK");
