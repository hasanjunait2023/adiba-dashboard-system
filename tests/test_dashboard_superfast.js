/* Site superfast frontend contract (2026-12-06)
   node backend/tests/test_dashboard_superfast.js
   Report: teams/frontend/SITE-SUPERFAST-FRONTEND-2026-12-06.md */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const api = f => fs.readFileSync(path.join(__dirname, "../api", f), "utf8");
const js = api("dashboard.js"), css = api("dashboard.css"),
      html = api("dashboard.html"), sw = api("sw.js");

// avatar/icon/fmtDate memoization — output identical, CPU saved
assert(js.includes("AVATAR_CACHE") && js.includes("ICON_CACHE"),
  "avatar+icon memoized");
assert(js.includes("new Intl.DateTimeFormat"), "fmtDate formatter cached");
assert(!js.includes('d.toLocaleString("en-GB"'),
  "no per-call formatter construction");

// Kanban card avatar = sprite <use>, one <symbol> per unique avatar
assert(js.includes("function avatarUse") && js.includes("<use href="),
  "card avatar uses sprite");
/* R33: sprite is persistent (outside #app, append-only) instead of
   being reset and re-injected on every render. */
assert(js.includes("function flushAvatarSprite") &&
       !js.includes("AVATAR_SPRITE.clear()"), "persistent sprite");

// identical payload: no re-render, no localStorage write on render path
// (2026-12-06 realtime round: raw compare replaced by volatile-stripped
// signature — generated_at/host changed every rebuild, raw never matched)
assert(js.includes("sigNext===lastPayloadSig"), "unchanged payload detected");
assert(js.includes("requestIdleCallback(writeCache"),
  "cache write deferred to idle");

// polling only when SSE is not live; hidden tab paused; visible resyncs
assert(js.includes('state.conn!=="live"){') &&
  js.includes("loadData(); refreshPageLoader();"),
  "60s polling is fallback-only");
assert(js.includes('classList.toggle("doc-hidden"'),
  "hidden tab animation pause class");
assert(css.includes("html.doc-hidden"), "doc-hidden pauses animations");
assert(css.includes("content-visibility:auto"),
  "offscreen cards skip layout/paint");

// inline-style re-apply loop only when probe says it is needed
assert(js.includes("inlineStyleWorks"), "inline style probe gate");

// FLIP capture stores rects only; clone happens for the flying card
assert(!js.includes("clone:el.cloneNode(true)"),
  "no clone of every visible card per render");

// scripts deferred; SW cache-first only for versioned immutable assets
assert(html.includes('<script src="/dashboard.js" defer>'), "dashboard defer");
assert(html.includes('<script src="/voice-call.js" defer fetchpriority="low">'),
  "voice defer low priority (loading bug 2026-12-06)");
assert(sw.includes('url.searchParams.has("v")'),
  "SW cache-first is versioned-only");
assert(sw.includes("adiba-shell-v9"), "SW cache version bumped");

// --- realtime round (2026-12-06, board dashboard-superfast-realtime) ---
const D = require("../api/dashboard.js");
const base = { generated_at: "2026-12-06T00:00:00Z",
  host: { loadavg: [1, 2, 3], mem_available: 100, uptime_s: 10 },
  tasks: [{ task_key: "a", status: "চলছে", progress_pct: 40 }],
  decisions: [] };
const volatileOnly = { ...base, generated_at: "2026-12-06T00:00:30Z",
  host: { loadavg: [9, 9, 9], mem_available: 5, uptime_s: 40 } };
assert.strictEqual(D.payloadSignature(base, "adiba"),
  D.payloadSignature(volatileOnly, "adiba"),
  "generated_at/host-only change keeps signature (render skip)");
assert.notStrictEqual(D.payloadSignature(base, "adiba"),
  D.payloadSignature({ ...base,
    tasks: [{ task_key: "a", status: "সম্পন্ন", progress_pct: 100 }] },
    "adiba"), "real task change changes signature (render happens)");
assert.notStrictEqual(D.payloadSignature(base, "adiba"),
  D.payloadSignature({ ...base, decisions: [{ decision_key: "d1" }] },
    "adiba"), "added decision changes signature");
assert.notStrictEqual(D.payloadSignature(base, "adiba"),
  D.payloadSignature(base, "hermes"),
  "tenant switch changes signature (always renders)");
assert.strictEqual(D.payloadSignature(null, "adiba"), null);
assert.strictEqual(base.generated_at, "2026-12-06T00:00:00Z",
  "signature does not mutate payload");
assert(!js.includes("lastPayloadRaw"), "raw-JSON compare removed");
assert(js.includes('querySelector("[data-generated-at]")')
  && js.includes("<span data-generated-at>"),
  "unchanged path updates only the Data: timestamp node");
assert(js.includes("pendingRender=true")
  && js.includes("if(pendingRender){ pendingRender=false;"),
  "hidden tab defers render, visible flushes it");
const tick = js.slice(js.indexOf("function tickStopwatches"),
  js.indexOf("function attentionTasks"));
assert(tick.indexOf("getClientRects") < tick.indexOf("textContent=text"),
  "stopwatch ticker reads layout before writing (no thrash)");
assert(!/<link rel="stylesheet" href="\/voice-call\.css">/.test(html),
  "voice-call.css not render-blocking in HTML");
assert(js.includes('assetUrl("asset-voice-call-css","/voice-call.css")'),
  "dashboard.js injects versioned voice-call.css async (CSP-safe)");
assert(html.includes('<meta name="asset-voice-call-css" content="/voice-call.css">')
  && html.includes('<meta name="asset-office-js" content="/office.js">'),
  "async/lazy assets carry server-versioned URLs");
assert(html.includes('as="script" fetchpriority="high"'),
  "dashboard.js preload high priority");
assert(sw.includes('"/voice-call.js"') && sw.includes('"/Geist-Variable.woff2"')
  && sw.includes('"/GeistMono-Variable.woff2"'),
  "voice assets + fonts precached");
assert((sw.match(/ignoreSearch: true/g) || []).length >= 3,
  "versioned SW branch has offline fallback");
assert(sw.includes('url.pathname.startsWith("/api/")'),
  "API still network-only, never cached");
assert(/\.timeline-row,\.att-row,\.hourly-row,\.prob-entry\{\s*content-visibility:auto/
  .test(css), "long-list rows use content-visibility:auto");

console.log("SUPERFAST_TEST_OK");
