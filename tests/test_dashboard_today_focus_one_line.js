/* Today/Focus one-line regression — Alex 2026-12-06 04:26 +06.
   Home-এর পাঁচ card right panel open/close ও যেকোনো screen width-এ
   এক লাইনে থাকবে: equal shrink, ellipsis, কোনো card নিচে নয়। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const css = fs.readFileSync(
  path.join(__dirname, "../api/dashboard.css"), "utf8");

const html = D.todayStrip({
  tasks: [{task_key: "run-1", title: "A very long running task title",
           status: "চলছে", gate: "none"}],
  decision_requests: [],
}, Date.parse("2026-12-06T04:26:00+06:00"));
assert.strictEqual((html.match(/<button class="today-chip/g) || []).length, 5,
  "Today/Focus-এ ঠিক পাঁচটি card");

assert(!/\.today-chips\{[^}]*auto-fit/.test(css),
  "auto-fit থাকলে জায়গা কমলে card নিচের লাইনে নামবে");
assert(/\.today-chips\{display:grid;grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/.test(css),
  "পাঁচটি সমান minmax(0,1fr) column বাধ্যতামূলক");
assert(/\.today-chip\{[^}]*min-width:0[^}]*overflow:hidden/.test(css),
  "card নিজে shrink করতে পারবে, content বাইরে ঠেলবে না");
assert(/\.today-chip-lbl,\.today-chip-num,\.today-chip-sub\{[^}]*max-width:100%[^}]*white-space:nowrap[^}]*overflow:hidden[^}]*text-overflow:ellipsis/.test(css),
  "label/number/sub এক লাইনে ellipsis হবে");
assert(!/@media \(max-width:760px\)\{[\s\S]{0,500}?\.today-strip\{display:none\}/.test(css),
  "mobile-এও Today/Focus পাঁচ card এক লাইনে দেখা যাবে");
assert(/@media \(max-width:760px\)\{[\s\S]*?\.today-chips\{gap:6px\}[\s\S]*?\.today-chip\{[^}]*padding:10px 6px/.test(css),
  "mobile-এ compact padding-এ পাঁচ card জায়গা পাবে");
assert(css.includes("@media(min-width:761px){aside.side{position:relative}}"),
  "resize handle-এর relative sidebar mobile drawer-কে override করবে না");
/* QG শর্ত ৩ (2026-12-06): 800px-এ panel open হলে Home subtitle
   দুই লাইনে wrap হয়ে strip +18.6px নেমে যেত। 761–900px-এ
   subtitle এক লাইনে ellipsis — panel open/close-এ shift নয়। */
assert(/@media \(min-width:761px\) and \(max-width:900px\)\{[\s\S]*?main\.page-home>\.sub\{[^}]*white-space:nowrap[^}]*overflow:hidden[^}]*text-overflow:ellipsis/.test(css),
  "761-900px-এ Home subtitle এক লাইনে ellipsis, wrap shift নয়");

console.log("PASS Today/Focus five cards one responsive line");
