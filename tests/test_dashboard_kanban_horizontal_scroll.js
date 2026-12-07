/* Kanban comfortable columns + horizontal scroll test —
   node backend/tests/test_dashboard_kanban_horizontal_scroll.js
   Alex 2026-12-05 23:52: 5-6 columns squeezed into one screen looked
   congested. Columns keep a comfortable readable width (Compact 320px,
   Comfortable 360px desktop; 84/88vw mobile) and the board scrolls
   left/right. Static contract checks; DOM/screenshot proof in
   teams/frontend/tools/kanban_horizontal_scroll_proof.py. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// the congestion source is gone: no inline 6-column squeeze in JS
assert(!js.includes("repeat(6,minmax(210px,1fr))"),
  "inline 6-column grid removed from pageKanban");
// density preference untouched (same key, compact default)
assert(js.includes('localStorage.getItem("adiba-kanban-density")==="comfortable"'),
  "density preference unchanged");
// SSE re-render preserves horizontal scroll on BOTH boards
assert(js.includes('".kanban",".mama-board"'),
  "scroll preserve covers kanban and mama-board");

// our override block exists and wins the cascade (appended last)
const blockAt = css.indexOf("Kanban comfortable columns + horizontal scroll");
assert(blockAt > css.indexOf("repeat(6,minmax(0,1fr))!important"),
  "override appended after the old 6-column squeeze rule");
const blockEnd = css.indexOf("/* Home rhythm", blockAt);
const block = css.slice(blockAt, blockEnd > blockAt ? blockEnd : undefined);

// desktop/tablet: flex board, horizontal scroll, snap proximity
assert(block.includes(".kanban,.mama-board{display:flex;overflow-x:auto"),
  "desktop boards are horizontal scroll containers");
assert(block.includes("scroll-snap-type:x proximity"),
  "gentle snap, never fights the user");
assert(block.includes("flex:0 0 320px"), "compact column 320px");
assert(block.includes("flex:0 0 360px"), "comfortable column 360px");
assert(block.includes(".density-comfortable>.kcol"),
  "comfortable width keyed to the shared density class");
// visible-but-subtle scrollbar so the scroll affordance is obvious
assert(block.includes("scrollbar-width:thin"), "thin visible scrollbar");
assert(block.includes(".kanban::-webkit-scrollbar"), "webkit scrollbar styled");
assert(!/\.kanban::-webkit-scrollbar\{display:none\}/.test(block),
  "desktop scrollbar not hidden");
// Mama keeps column-internal vertical scroll; Kanban Normal mode
// (two-modes block, later cascade) removes its cap/internal scroll
// so the page goes down unlimited while the board scrolls sideways.
assert(block.includes("overflow-y:auto"), "mama columns scroll vertically inside");
assert(block.includes("max-height:calc(100dvh - 430px)"),
  "mama board height capped to viewport");
assert(css.includes(".kanban.board-normal{max-height:none"),
  "kanban normal board uncapped");
// hover glow only, no lift (standing rule)
assert(!/\.kcard:hover\{[^}]*translate/.test(block),
  "no hover lift introduced");

// mobile: one comfortable column, density width difference, caps
assert(block.includes("flex:0 0 min(84vw,340px)"),
  "mobile compact column 84vw capped");
assert(block.includes("flex:0 0 min(88vw,380px)"),
  "mobile comfortable column 88vw capped");

// FLIP ghost flights respect the scroll clip (no off-board flights)
assert(js.includes("function rectInBoard(r,br)"), "board clip helper");
assert(js.includes("if(!rectInBoard(r,br)||!rectInBoard(r,cr)) return;"),
  "capture skips clipped cards");

console.log("KANBAN_HORIZONTAL_SCROLL_TEST_OK");
