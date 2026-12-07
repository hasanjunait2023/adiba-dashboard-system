/* Kanban live-move FLIP test — node backend/tests/test_dashboard_kanban_flip.js
   Alex 2026-12-05 ~15:45: status column বদলালে card drag-এর মতো
   live move হতে দেখা যাবে। Static contract checks (DOM proof আলাদা
   Playwright harness-এ)। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// columns carry identity so a column change is detectable
assert((js.match(/class="kcol" data-col="\$\{ci\}"/g) || []).length >= 2,
  "kanban + mama columns have data-col");
// capture before re-render, play after
assert(js.includes("const kanbanFlip=captureKanbanFlip(sameRoute);"),
  "capture hook in render");
assert(js.indexOf("captureKanbanFlip(sameRoute)") <
       js.indexOf('document.getElementById("app").innerHTML=sprite+html;'),
  "capture happens before innerHTML swap");
assert(js.includes("playKanbanFlip(kanbanFlip);"), "play hook in render");
// ghost drag mechanics
assert(js.includes("function flyKanbanGhost"), "ghost flight exists");
assert(js.includes("kcard-ghost") && js.includes("kcard-slot") &&
       js.includes("drop-target"), "ghost/slot/drop-target classes wired");
assert(js.includes("ghosts<6"), "ghost cap prevents chaos");
assert(js.includes("reducedMotion"), "reduced-motion respected");
assert(js.includes("anim.onfinish=land") && js.includes("anim.oncancel=land"),
  "ghost always lands/cleans up");
// css contract
assert(css.includes(".kcard-ghost{position:fixed"), "ghost fixed position");
assert(css.includes("pointer-events:none"), "ghost never blocks pointer");
assert(css.includes(".kcol.drop-target"), "drop target highlight");
assert(css.includes("prefers-reduced-motion:reduce"), "reduced motion css");

console.log("KANBAN_FLIP_TEST_OK");

/* Bird-flight upgrade (Alex 2026-12-05 ~17:00): one-blink নয় —
   ধীর bobbing flight, butterfly, sparkle trail, Done celebration,
   কিছুই block নয়। */
assert(js.includes("Math.max(2000"), "flight at least 2s, not one blink");
assert(js.includes("kcard-butterfly") && js.includes("BUTTERFLY_SVG"),
  "butterfly rides the flying card");
assert(js.includes("kcard-trail") && js.includes("trailCount>=26"),
  "sparkle trail capped");
assert(js.includes("celebrateKanbanLanding") && js.includes("kc-pill"),
  "done celebration exists");
assert(js.includes("setTimeout(land,delay+dur+700)"),
  "ghost safety landing, never stuck");
assert(css.includes(".kcard-butterfly") && css.includes("bf-flap-l"),
  "wing flap css");
assert(css.includes(".kcard-celebrate{position:fixed") &&
       css.includes(".kcard-trail{position:fixed"),
  "trail/celebration fixed overlay");
assert((css.match(/pointer-events:none/g) || []).length >= 4,
  "flight layers never block pointer");
console.log("KANBAN_BIRD_FLIGHT_TEST_OK");
