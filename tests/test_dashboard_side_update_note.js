/* Updated changes left panel stable note (Alex 2026-12-06 02:18 +06) —
   node backend/tests/test_dashboard_side_update_note.js
   Topbar-এ "Updated · N changes" বারবার উঠে blink করত — বিরক্তিকর।
   এখন left panel-এ Adiba নামের পাশের name block-এ ছোট stable
   লাইন: জায়গা সবসময় একই, motion/blink/fade নেই, update হলে
   শুধু লেখা বদলায়, শেষ count থেকে যায় (pop/disappear নয়)। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const data = {principal_kind: "owner", tenants: [
  {slug: "adiba", display_name: "Adiba", kind: "ceo", status: "active"}]};

/* update-এর আগে: stable placeholder লাইন নামের block-এই আছে */
D.state.updateNote = null;
let side = D.agentSwitcherHtml(data, "side", "adiba", false);
assert(side.includes('class="side-update-note"'),
  "side update note always rendered (stable slot)");
assert(side.includes("Updated · —"),
  "placeholder text before first update, no pop-in later");
const nameAt = side.indexOf('class="agent-switch-name">Adiba');
const noteAt = side.indexOf('class="side-update-note"');
assert(noteAt > nameAt && noteAt - nameAt < 220,
  "note sits in the name block beside/under Adiba name");

/* update হলে: শুধু লেখা বদলায়, একই জায়গা */
D.state.updateNote = {count: 1, at: Date.now()};
side = D.agentSwitcherHtml(data, "side", "adiba", false);
assert(side.includes("Updated · 1 change"), "singular count text");
D.state.updateNote = {count: 2, at: Date.now() - 60000};
side = D.agentSwitcherHtml(data, "side", "adiba", false);
assert(side.includes("Updated · 2 changes"),
  "last count stays (no 6s disappear/pop)");
D.state.updateNote = null;

/* top variant-এ note নেই; topbar markup-এ update-slot/note নেই */
const top = D.agentSwitcherHtml(data, "top", "adiba", false);
assert(!top.includes("side-update-note"), "top switcher has no note");
assert(!js.includes('class="update-slot"'), "topbar update-slot removed");
assert(!js.includes('class="update-note"'), "topbar update-note removed");

/* motion বন্ধ: blink/note animation CSS নেই, note-এ animation নেই */
assert(!css.includes("@keyframes update-blink"), "blink keyframes removed");
assert(!css.includes("@keyframes note-in-out"), "note pop keyframes removed");
assert(!css.includes(".topbar .update-slot"), "topbar slot CSS removed");
const noteBlockAt = css.indexOf(".side-update-note{");
assert(noteBlockAt > 0, "side-update-note CSS exists");
const noteBlock = css.slice(noteBlockAt, css.indexOf("}", noteBlockAt));
assert(!/animation|transition|transform/.test(noteBlock),
  "side note has no motion at all");
assert(noteBlock.includes("height:") && noteBlock.includes("white-space:nowrap"),
  "fixed height + nowrap: text change cannot shift layout");

/* ছোট ফোনে top নাম লুকালেও left drawer-এর নাম+note দেখা যাবে */
assert(!/^\s*\.agent-switch-name\{display:none\}/m.test(css),
  "side name/note not hidden on small phones");

console.log("PASS side update note stable, topbar motion removed");
