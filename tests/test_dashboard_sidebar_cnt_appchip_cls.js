/* Sidebar .cnt + mobile app-chip fixed slot test (2026-12-06)
   node backend/tests/test_dashboard_sidebar_cnt_appchip_cls.js
   Count এলে/গেলে বা digit বাড়লে pin icon / পরের chip সরে যেত।
   এখন slot সবসময় render হয় fixed width-এ, খালি হলে transparent
   placeholder, 99+ cap — layout shift ০। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const blockAt = css.indexOf("Sidebar .cnt + mobile app-chip fixed slot");
assert(blockAt > 0, "fixed slot CSS block exists");
const block = css.slice(blockAt);
assert(block.includes("nav.side .cnt{flex:0 0 38px;width:38px"),
  "sidebar cnt fixed 38px slot");
assert(block.includes(".app-chip .app-chip-n{flex:0 0 36px;width:36px"),
  "app-chip-n fixed 36px slot");
assert(block.includes("nav.side .cnt.cnt-empty{background:transparent"),
  "empty cnt placeholder invisible but space held");
assert(block.includes(".app-chip-n.app-chip-n-empty{background:transparent"),
  "empty chip count placeholder invisible but space held");
assert(block.includes("font-variant-numeric:tabular-nums"),
  "tabular digits");

// slot always rendered (not conditional on count>0)
assert(js.includes('n.badge?`<span class="cnt '),
  "nav badge slot renders whenever badge key exists");
assert(!js.includes("n.badge&&badges[n.badge]?"),
  "old conditional nav cnt insertion gone");
assert(js.includes('class="cnt${projectCounts[s.space_key]?"":" cnt-empty"}"'),
  "project cnt slot always rendered");
assert(!js.includes("projectCounts[s.space_key]?`<span"),
  "old conditional project cnt insertion gone");
assert(js.includes('class="app-chip-n${q[3]?"":" app-chip-n-empty"}"'),
  "quick chip count slot always rendered");
assert(!js.includes('${q[3]?\n      `<span class="app-chip-n">'),
  "old conditional chip count insertion gone");

// 99+ cap so digits can never outgrow the fixed slot; exact in title
assert(js.includes('badges[n.badge]>99?"99+"'), "nav cnt capped 99+");
assert(js.includes('projectCounts[s.space_key]>99?"99+"'),
  "project cnt capped 99+");
assert(js.includes('q[3]>99?"99+"') && js.includes('c[1]>99?"99+"'),
  "chip counts capped 99+");

console.log("PASS sidebar .cnt + app-chip fixed slot (layout shift 0)");
