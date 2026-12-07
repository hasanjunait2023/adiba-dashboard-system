/* Word-break guard test — node backend/tests/test_dashboard_word_break_guard.js
   Alex 2026-12-06 06:29: Dec 5 reference image team names broke
   mid-word (Communicators/Finance/Owner Advisory) in squeezed card. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// guard block exists and is cascade-last (after every anywhere rule
// that touches these selectors)
const guardAt = css.lastIndexOf("Team-card name word-break guard");
assert.ok(guardAt > 0, "guard block present");
const guard = css.slice(guardAt);
for (const sel of [".rbt-name", ".sched-name", ".org-team .org-name",
                   ".ov-card-head b", ".ov-detail-head b"])
  assert.ok(guard.includes(sel), "guard covers " + sel);
assert.ok(guard.includes("overflow-wrap:normal"), "names: no mid-word break");
assert.ok(guard.includes("word-break:normal"), "names: word-break normal");
assert.ok(guard.includes("hyphens:none"), "names: no hyphen break");
assert.ok(/main \.card h2,\.card h3\{overflow-wrap:break-word/.test(guard),
  "headings break-word not anywhere");
// rbt ellipsis layout from 00:05 fix still intact
assert.ok(css.includes(".rbt-open{display:grid;grid-template-columns:44px minmax(0,1fr)"),
  "rbt grid layout intact");
assert.ok(/\.rbt-name,\.rbt-counts\{[^}]*white-space:nowrap[^}]*text-overflow:ellipsis/.test(css),
  "rbt name one-line ellipsis intact");
// Live Overview full-text rule (05:54) not regressed by guard
const ovRules = css.split("\n").filter(l => l.startsWith(".ov-")).join("\n");
assert.ok(!ovRules.includes("text-overflow:ellipsis"), "ov full-text: no ellipsis");
console.log("PASS test_dashboard_word_break_guard");
