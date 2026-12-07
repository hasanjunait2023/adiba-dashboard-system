/* Dashboard animation perf audit test (2026-12-06, Task 3/3)
   Alex: site slow, super fast — স্থায়ী repaint infinite animation নয়,
   live dot opacity-only, hover glow only (lift নয়), reduced-motion সম্মান।
   node backend/tests/test_dashboard_animation_perf.js */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const css = fs.readFileSync(path.join(__dirname, "..", "api", "dashboard.css"), "utf8");

// 1) সরানো repaint/বহু-instance infinite animation আর নেই
for (const gone of ["animation:beam", "adiba-ring", "adiba-breathe",
    "orgBlink", "rbt-avatar-breathe", "home-card-sheen", "pulse-dot",
    "rbt-live-pulse", "tf-note-blocked"]) {
  assert(!css.includes(gone), `dead animation রয়ে গেছে: ${gone}`);
}
// progress bar shimmer নেই (skeleton/syncing ক্ষণস্থায়ী shimmer থাকতে পারে)
assert(!/\.bar>i\{[^}]*animation/.test(css), ".bar>i-তে animation রয়ে গেছে");

// 2) বাকি infinite শুধু অনুমোদিত তালিকা: opacity live dot + ক্ষণস্থায়ী
//    + tf-signal-down (transform-only, শুধু live connector edge-এ JS বসায়)।
// Cap ইতিহাস: audit-পর 12, cap 13; task-flow note যোগে 15 হয়ে guard লাল
// (2026-12-06)। tf-note-blocked (border-color paint, blocked note প্রতি)
// সরিয়ে static red border + dot blink রাখা হলো → 14। Cap 13→14 শুধু
// tf-signal-down-এর জন্য: compositor transform, paint নয়; নিচের keyframes
// property assert সেটা যাচাই করে। পরের infinite যোগ করতে হলে হয় একটা
// সরাতে হবে, নয়তো একইভাবে লিখিত যুক্তি + property প্রমাণ লাগবে।
const allowed = new Set(["live-opacity", "pm-run-pulse", "shimmer",
  "typing-bounce", "bf-hover", "bf-flap-l", "bf-flap-r", "tf-signal-down",
  "ms-wire-slide"]);
const infinite = [...css.matchAll(/animation:([a-z-]+)[^;}]*infinite/g)]
  .map(m => m[1]);
/* Cap 14->15 (Alex 2026-12-06 23:39+23:50): mentor stage
   wire sliding light Alex-এর explicit নির্দেশ; ms-wire-slide
   transform-only compositor, paint নয় (নিচের property
   assert)। আগের stage blink (live-opacity) সরানো হয়েছে,
   তাই মোট সংখ্যা একই। */
assert(infinite.length > 0 && infinite.length <= 15,
  `infinite সংখ্যা অস্বাভাবিক: ${infinite.length}`);
for (const name of infinite)
  assert(allowed.has(name), `অননুমোদিত infinite animation: ${name}`);
// স্থায়ী/ক্ষণস্থায়ী সব allowed keyframes (shimmer বাদে: boot skeleton-এর
// ক্ষণস্থায়ী background-position) শুধু compositor property ছোঁবে —
// paint/layout property (border/box-shadow/background/color/size) নয়।
for (const name of allowed) {
  if (name === "shimmer") continue;
  const start = css.indexOf(`@keyframes ${name}{`);
  assert(start >= 0, `keyframes নেই: ${name}`);
  // brace-matching: শুধু এই @keyframes block-টাই, পরের rule নয়
  let depth = 0, end = start;
  for (; end < css.length; end++) {
    if (css[end] === "{") depth++;
    else if (css[end] === "}" && --depth === 0) { end++; break; }
  }
  const body = css.slice(start, end);
  assert(!/(border|box-shadow|background|color:|width:|height:|top:|left:|margin|padding|filter:)/.test(body),
    `${name} keyframes-এ paint/layout property: ${body.slice(0, 160)}`);
}
// স্থায়ী live dot গুলো opacity-only keyframes ব্যবহার করে
assert(/@keyframes live-opacity\{0%,100%\{opacity:1\}50%\{opacity:\.45\}\}/.test(css),
  "live-opacity keyframes opacity-only নয়");

// 3) hover glow only — শেষ override block-এ lift/scale বন্ধ
for (const sel of ["nav.side button:hover", ".btn:hover", ".avatar.char:hover",
    ".top-btn:hover", ".chat-avatar-btn:hover", ".decision-pill:hover"]) {
  const idx = css.lastIndexOf(sel + "{");
  assert(idx > 0, `hover rule নেই: ${sel}`);
  const body = css.slice(idx, css.indexOf("}", idx));
  assert(body.includes("transform:none"), `${sel} lift বন্ধ নয়: ${body}`);
}

// 4) reduced-motion global rule অক্ষত
assert(css.includes("@media (prefers-reduced-motion:reduce)"),
  "reduced-motion rule নেই");
assert(css.includes("animation-iteration-count:1!important"),
  "reduced-motion iteration cap নেই");

// 5) static premium বিকল্প আছে (look নষ্ট নয়)
assert(css.includes("static glow") && css.includes("static urgent border"),
  "static glow/border বিকল্পের record নেই");

// 6) backdrop-filter guard (2026-12-06 follow-up): standard blur
// declaration cap 32 — নতুন blur যোগে হয় একটা সরাতে হবে, নয়তো
// লিখিত যুক্তি। Black-dark-এ opaque/transparent surface-এর অদৃশ্য
// blur none থাকবে (shell full-viewport blur18 সহ); glass theme-এর
// shell blur অক্ষত (look নষ্ট নয়), topbar glass রাখা।
const blurDecls = [...css.matchAll(/(?<!-webkit-)backdrop-filter:blur\(/g)];
assert(blurDecls.length <= 32,
  `backdrop blur declaration অস্বাভাবিক: ${blurDecls.length} (cap 32)`);
for (const sel of [".shell", "aside.side", ".kcol", ".search",
    ".org-viewport", ".brain-viewport", ".org-section-head"]) {
  assert(css.includes(
    `html[data-theme="black"][data-mode="dark"] ${sel}`),
    `black-dark backdrop-none তালিকায় ${sel} নেই`);
}
assert(css.includes(".shell{background:var(--glass);backdrop-filter:blur(18px)"),
  "glass theme shell blur হারিয়ে গেছে (look regression)");

console.log(`PASS animation perf: infinite=${infinite.length} ` +
  `(${[...new Set(infinite)].join(",")}), repaint infinite=0, hover glow-only, ` +
  `backdrop blur decl=${blurDecls.length} (cap 32), black-dark invisible blur=none`);
