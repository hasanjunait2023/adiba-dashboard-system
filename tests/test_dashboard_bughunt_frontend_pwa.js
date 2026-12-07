/* Frontend/PWA bug hunt 2026-12-06 — node backend/tests/test_dashboard_bughunt_frontend_pwa.js
   1) SW push url: "/\evil.com" / "/\t/evil.com" passed the old
      startsWith("/") check, but URL parsing resolves them to an
      external origin (backslash/tab are normalised) — notification
      click would navigate off-origin, against the stated intent.
   2) Mentor channel_url (DB value) rendered as href with esc()
      only — esc does not stop javascript:/data: schemes; every
      other external href in dashboard.js guards ^https://.
   3) Non-task tables: main td,th{overflow-wrap:anywhere} lets
      auto layout crush headers (PROGRESS-class clip) in narrow
      cols2/cols2eq cards; only task-table had the guard. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const api = p => fs.readFileSync(path.join(__dirname, "../api", p), "utf8");
const sw = api("sw.js"), js = api("dashboard.js"), css = api("dashboard.css");

// 1) push url must be resolved against own origin and rejected if foreign
assert.ok(sw.includes("new URL(url, self.location.origin)"),
  "sw push url parsed against own origin");
assert.ok(sw.includes("parsed.origin !== self.location.origin"),
  "sw push url foreign origin rejected");
// proof the old check was bypassable (URL semantics, not our code)
for (const u of ["/\\evil.com", "/\t/evil.com", "/\n/evil.com"])
  assert.strictEqual(new URL(u, "https://board.example/").origin,
    "https://evil.com", "bypass proof " + JSON.stringify(u));

// 2) channel_url href guarded to https like mentor-discovery links
assert.ok(js.includes("/^https:\\/\\//.test(P.mentor.channel_url||\"\")"),
  "channel_url https guard");
assert.ok(!js.includes('P.mentor.channel_url?` · <a href='),
  "unguarded channel_url href gone");

// 3) generic table header guard, cascade-last, mobile stacked reset
const guardAt = css.indexOf("Generic table header clip guard");
assert.ok(guardAt > css.indexOf("Running/open tasks table column-collapse guard"),
  "generic guard after task-table guard");
const guard = css.slice(guardAt);
assert.ok(guard.includes("main th{white-space:nowrap}"), "headers never break/clip");
assert.ok(guard.includes("main .card:has(>table){overflow-x:auto"),
  "narrow card scrolls instead of crushing/clipping columns");
assert.ok(guard.includes("@media (max-width:760px)"), "mobile reset present");
assert.ok(/@media \(max-width:760px\)\{[^}]*overflow-x:visible/.test(guard),
  "mobile stacked layout not scroll-trapped");
console.log("PASS test_dashboard_bughunt_frontend_pwa");
