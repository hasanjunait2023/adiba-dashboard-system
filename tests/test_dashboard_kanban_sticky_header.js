/* Kanban sticky column header test —
   node backend/tests/test_dashboard_kanban_sticky_header.js
   Column (.kcol) নিজেই vertical scroll container; গভীরে scroll
   করলে header (h3) হারিয়ে যেত। এখন header sticky — Kanban ও
   Mama দুই board-এই, theme token background, hover lift নয়।
   DOM/screenshot proof: teams/frontend/tools/
   kanban_sticky_header_proof.py */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// override block exists and wins the cascade (appended after the
// horizontal-scroll block it builds on)
const blockAt = css.indexOf("Kanban sticky column header");
assert(blockAt > css.indexOf("Kanban comfortable columns + horizontal scroll"),
  "sticky header block appended after horizontal-scroll block");
const blockEnd = css.indexOf("/* KPI page", blockAt);
const block = css.slice(blockAt, blockEnd > blockAt ? blockEnd : undefined);

// both boards, direct-child header only (note/breakdown scroll away)
assert(block.includes(".kanban>.kcol>h3,.mama-board>.kcol>h3"),
  "sticky header covers kanban and mama columns");
assert(block.includes("position:sticky"), "header is sticky");
// sticky top is relative to the column content box, so the offset
// must cancel border+padding or cards peek through the strip above
// the stuck header (probe: gap 11px desktop compact, 12px mobile)
assert(block.includes("top:-12px"), "mobile compact flush offset");
assert(block.includes("top:-11px"), "desktop compact flush offset");
assert(block.includes("top:-17px"), "desktop comfortable flush offset");
assert(block.includes("top:-15px"), "mobile comfortable flush offset");
// above cards, below drawer/modal
const z = block.match(/z-index:(\d+)/);
assert(z && Number(z[1]) >= 10 && Number(z[1]) < 40,
  "header z-index above cards, below overlays");
// readable over scrolling cards: theme-token surface, no hard white
assert(block.includes("var(--surface-card)"),
  "header background from theme token");
assert(!/background:\s*(#fff|#ffffff|white)\b/i.test(block),
  "no hard-coded white header (dark theme stays dark)");
// separation while stuck: border or shadow
assert(block.includes("border-bottom") || block.includes("box-shadow"),
  "stuck header visually separated from cards below");
// standing rules: hover glow only, no lift; no layout width change
assert(!/\.kcol>h3:hover\{[^}]*translate/.test(block),
  "no hover lift introduced");
assert(!/flex:0 0 \d+px/.test(block),
  "column widths untouched by sticky block");

console.log("KANBAN_STICKY_HEADER_TEST_OK");
