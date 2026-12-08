/* Live-badge + notification digit fixed slot test
   (Alex 2026-12-06 01:26 +06)
   node backend/tests/test_dashboard_live_badge_fixed_slot.js
   Badge state text বদলালে বা notification digit বাড়লে topbar
   সরে যেত। এখন fixed slot: প্রস্থ কখনো বদলায় না, shift ০। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
/* FEBE1505 triage: live-opacity keyframes dashboard-critical.css-এ
   (critical sheet html-এ load হয়); দুই sheet মিলিয়ে খোঁজো। */
const critCss = fs.readFileSync(path.join(__dirname, "../api/dashboard-critical.css"), "utf8");

// live-badge fixed slot in topbar, all states same width
const blockAt = css.indexOf("Live-badge + notification digit fixed slot");
assert(blockAt > 0, "fixed slot CSS block exists");
const block = css.slice(blockAt);
assert(block.includes(".topbar .live-badge{flex:0 0 140px;width:140px"),
  "live-badge fixed 140px slot, no grow/shrink");
assert(block.includes("justify-content:center") &&
  block.includes("white-space:nowrap"),
  "state text centred inside slot, never wraps");
assert(block.includes(".topbar .live-badge{flex-basis:124px;width:124px}"),
  "mobile static slot 124px");
assert(block.includes(".topbar .live-badge{flex-basis:104px;width:104px}"),
  "small-phone static slot 104px");

// longest state label fits the slot (offline shortened, title keeps detail)
assert(js.includes('html:"○ Disconnected"'),
  "offline label fits fixed slot");
assert(js.includes("refreshing by polling every 60s"),
  "polling detail kept in title");
assert(!js.includes('html:"○ Disconnected — polling"'),
  "over-wide offline label gone");

// Alex 2026-12-06 02:12 +06: Live (SSE) badge-এ slide/lighting
// shimmer motion নয় — শুধু bulb-এর মতো ticking dot থাকবে।
assert(!css.includes(".live-badge.syncing"),
  "live badge syncing slide/shimmer CSS রয়ে গেছে");
assert(!js.includes('badge.classList.add("syncing")'),
  "SSE event-এ badge-এ syncing class যোগ হচ্ছে (slide motion)");
assert(css.includes(
  ".live-badge .dot{box-shadow:0 0 0 3px rgba(47,191,113,.25);" +
  "animation:live-opacity 2.4s ease-in-out infinite}"),
  "bulb ticking dot (live-opacity) নেই");
assert(/@keyframes live-opacity\{0%,100%\{opacity:1\}50%\{opacity:\.45\}\}/
  .test(css + critCss), "live-opacity bulb keyframes নেই");

// notification digit: fixed width + 99+ cap, 9->10->99+ same box
assert(block.includes(".top-btn .n-badge{width:27px;min-width:27px"),
  "n-badge fixed 27px");
assert(block.includes(".bn-badge{width:26px;min-width:26px"),
  "bn-badge fixed 26px");
assert(block.includes("font-variant-numeric:tabular-nums"),
  "tabular digits, no width jitter");
assert(js.includes('${badgeCount>99?"99+":badgeCount}'),
  "bell badge capped 99+");
assert(js.includes('${t.badge>99?"99+":t.badge}') &&
  js.includes('${badges.alerts>99?"99+":badges.alerts}'),
  "bottom-nav badges capped 99+");

console.log("PASS live-badge + notification digit fixed slot (layout shift 0)");
