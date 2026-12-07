/* Adiba live presence round-avatar test (Alex 2026-12-06
   21:40 sample; 23:27/23:28 roaming+frame superseded ->
   small round avatar, exact live-avatar clips).
   node backend/tests/test_dashboard_presence_anim.js */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const crypto = require("crypto");
const api = path.join(__dirname, "..", "api");
const js = fs.readFileSync(path.join(api, "presence-anim.js"), "utf8");
const css = fs.readFileSync(path.join(api, "presence-anim.css"), "utf8");
const html = fs.readFileSync(path.join(api, "dashboard.html"), "utf8");
const app = fs.readFileSync(path.join(api, "app.py"), "utf8");
const deploy = fs.readFileSync(
  path.join(__dirname, "..", "deploy", "deploy_dashboard.sh"), "utf8");

// 1) Pure logic from the shipped module
const mod = require(path.join(api, "presence-anim.js"));
assert.strictEqual(mod.stateFromPayload({ on_call: true }), true);
assert.strictEqual(mod.stateFromPayload({ on_call: false }), false);
assert.strictEqual(mod.stateFromPayload(null), false);
assert.strictEqual(mod.stateFromPayload({ on_call: "yes" }), false);
assert.strictEqual(mod.FLAG, "adiba-presence-anim");
// Round avatar (Alex 23:27/23:28): no roaming, no full body
assert.strictEqual(mod.ROUND, true);
assert.deepStrictEqual(mod.AVATAR, { diameter: 84,
  mobileDiameter: 56, right: 16, bottom: 16 });
assert.strictEqual(mod.POSTER, "/adiba-presence-poster.webp");
assert.strictEqual(mod.stepRoam, undefined, "roaming step রয়ে গেছে");
assert.strictEqual(mod.SPEED, undefined, "roaming speed রয়ে গেছে");
// 5 scenarios inside the round avatar, exact clips only
assert.strictEqual(mod.SCENARIO_TOTAL, 33000);
assert.deepStrictEqual(mod.SCENARIOS.map((v) => v.id),
  ["talking", "phone", "globe", "thunder", "computer"]);
assert.deepStrictEqual(mod.SCENARIOS.map((v) => v.video), [
  "/adiba-presence-idle.mp4", "/adiba-presence-idle.mp4",
  "/adiba-presence-making.mp4", "/adiba-presence-milestone.mp4",
  "/adiba-presence-working.mp4"]);
assert.strictEqual(mod.scenarioAt(0).id, "talking");
assert.strictEqual(mod.scenarioAt(6999).id, "talking");
assert.strictEqual(mod.scenarioAt(7000).id, "phone");
assert.strictEqual(mod.scenarioAt(13000).id, "globe");
assert.strictEqual(mod.scenarioAt(20000).id, "thunder");
assert.strictEqual(mod.scenarioAt(26000).id, "computer");
assert.strictEqual(mod.scenarioAt(33000).id, "talking");
assert.deepStrictEqual(mod.SCENARIOS.map((v) => v.caption),
  ["Talking", "On the phone", "Globe power", "Thunder",
   "Working for you"]);
for (const v of mod.SCENARIOS) {
  assert(v.video.endsWith(".mp4"), "exact mp4 নয়: " + v.id);
  assert.strictEqual(v.poster, "/adiba-presence-poster.webp");
  assert.strictEqual(v.moving, undefined,
    "moving/roaming field রয়ে গেছে: " + v.id);
}

// 2) Backend TTL logic: run the actual app.py presence functions
const start = app.indexOf("PRESENCE_CALL_TTL = 120");
const end = app.indexOf("# Perf (2026-12-05): static asset");
assert(start > 0 && end > start, "app.py presence block পাওয়া যায়নি");
const py = "import threading, time, json\n" +
  app.slice(start, end) + `
out = {}
out["initial"] = presence_call_snapshot(now=1000.0)
out["bad"] = presence_call_set("ringing", "x", now=1000.0)
out["on"] = presence_call_set("on_call", "test", now=1000.0)
out["at119"] = presence_call_snapshot(now=1119.0)
out["at121"] = presence_call_snapshot(now=1121.0)
out["off"] = presence_call_set("off", "test", now=1130.0)
print(json.dumps(out))`;
const r = JSON.parse(execFileSync("python3", ["-c", py],
  { encoding: "utf8" }));
assert.strictEqual(r.initial.on_call, false, "restart/initial silent নয়");
assert.strictEqual(r.bad, null, "অজানা state refuse হয়নি");
assert.strictEqual(r.on.on_call, true);
assert.strictEqual(r.on.ttl_seconds, 120);
assert.strictEqual(r.at119.on_call, true, "TTL-এর ভিতরে on নয়");
assert.strictEqual(r.at121.on_call, false, "TTL পেরিয়ে auto-silent নয়");
assert.strictEqual(r.at121.state, "off");
assert.strictEqual(r.off.on_call, false);

// 3) Endpoint auth wiring (owner read, owner/agent write, no new secret)
assert(app.includes('path == "/api/v1/presence/call"'));
assert(/presence\/call":\s*\n\s*# Presence sample read[^\n]*\n\s*if self\._require_owner\(\)/.test(app),
  "GET owner-only নয়");
assert(app.includes('principal = self._require_scope("write:own")'),
  "POST write:own scope নয়");
assert(app.includes('"/presence-anim.js"') &&
  app.includes('"/presence-anim.css"'), "STATIC_FILES-এ নেই");
assert(app.includes('"presence-anim.js", "presence-anim.css"'),
  "versioned asset তালিকায় নেই");

// 3b) Exact avatar media: byte-identical to Adiba's own avatar
// source files (sha256 locked; substitute character হলে fail)
const EXACT = {
  "adiba-presence-poster.webp":
    "d516d5641629d1156d9e7556ff2f3b16e36f1fc3fa738b9e3193dfd11e7b4b0b",
  "adiba-presence-idle.mp4":
    "e2f9824f5ea715e2b1cac985d6363428f2e78575c817a5560cd5e348f8fb1721",
  "adiba-presence-working.mp4":
    "86572d182483f70a5ee9894419ae6dc7c78ac223f8ea3c968419c04dcb0f9617",
  "adiba-presence-making.mp4":
    "d143de7847fb24ff1b21a33f63b1e1fc6959a3ed5efd0f43fb6bb9ce8399b865",
  "adiba-presence-milestone.mp4":
    "4aae3693a12f130dd8f84fdddb1e01e3211f64fb51861eaaba20e226f9505513" };
const mediaBytes = {};
for (const [name, want] of Object.entries(EXACT)) {
  const buf = fs.readFileSync(path.join(api, name));
  mediaBytes[name] = buf.length;
  assert.strictEqual(
    crypto.createHash("sha256").update(buf).digest("hex"), want,
    `${name} exact avatar source-এর সঙ্গে hash মেলে না`);
  assert(app.includes(`"/${name}"`), `STATIC_FILES-এ নেই: ${name}`);
  assert(deploy.includes(name), `deploy list-এ নেই: ${name}`);
}
assert.strictEqual((app.match(/"video\/mp4"/g) || []).length, 4,
  "mp4 mime ঠিক নয়");
// Rigged cutouts are GONE, not just unrendered (checker
// condition 2, 2026-12-06): the 10 walk/phone/thunder/
// computer/roam WebM+poster files were archived outside the
// served dir (backups/presence-round-conditions-*/rigged-
// archive) and must not return to backend/api, STATIC_FILES
// or the deploy list. "No rigged" is now file-level true.
const RIGGED = ["adiba-presence-roam.webm",
  "adiba-presence-roam-poster.webp", "adiba-presence-walk.webm",
  "adiba-presence-walk-poster.webp", "adiba-presence-phone.webm",
  "adiba-presence-phone-poster.webp",
  "adiba-presence-thunder.webm",
  "adiba-presence-thunder-poster.webp",
  "adiba-presence-computer.webm",
  "adiba-presence-computer-poster.webp"];
for (const name of RIGGED) {
  assert(!fs.existsSync(path.join(api, name)),
    `rigged ফাইল backend/api-তে ফিরেছে: ${name}`);
  assert(!app.includes(name), `rigged STATIC_FILES-এ ফিরেছে: ${name}`);
  assert(!deploy.includes(name), `rigged deploy list-এ ফিরেছে: ${name}`);
  assert(!js.includes(name) && !css.includes(name),
    `rigged JS/CSS reference ফিরেছে: ${name}`);
}
assert(!app.includes('"video/webm"'),
  "webm mime রয়ে গেছে — rigged served পথ ফিরতে পারে");
assert(app.includes("_BINARY_EXTS") && app.includes('".mp4"') &&
  app.includes("not fname.endswith(_BINARY_EXTS)"),
  "binary media compress-skip নেই (প্রথম video delay হবে)");

// 4) Frontend behaviour contract
for (const s of ["On call with Alex", "Not on call",
    "/api/v1/presence/call", "setInterval(poll, 5000)",
    "adiba-presence-anim", "/adiba-avatar.webp",
    "prefers-reduced-motion", "visibilitychange",
    "vc-call-mode", "vc-details-mode", "dashboard-voice",
    // exact-media performance contract
    'preload="none"', "muted loop playsinline",
    "saveData", "unloadVideo", "canplay",
    // Round-avatar contract (Alex 23:27/23:28)
    "pa-round", "pa-face", "tickScenario",
    "setInterval(tickScenario, 500)",
    "Talking", "Working for you",
    "Globe power", "On the phone", "Thunder", "scenarioAt",
    "dataset.scenario",
    "/adiba-presence-idle.mp4", "/adiba-presence-making.mp4",
    "/adiba-presence-milestone.mp4",
    "/adiba-presence-working.mp4",
    "/adiba-presence-poster.webp"])
  assert(js.includes(s), `presence-anim.js-এ নেই: ${s}`);
assert(js.includes("label.textContent ="),
  "label textContent দিয়ে বসানো নয়");
assert.strictEqual((js.match(/<video class/g) || []).length, 1,
  "একবারে একটা video element নয়");
assert(!js.includes('poster="'), "poster login screen-এই load হবে");
assert(!js.includes("autoplay"), "autoplay attribute আছে");
// No roaming/full-body machinery may come back (Alex 23:27)
for (const bad of ["stepRoam", "requestAnimationFrame", "pa-roam",
    "pa-frame", "pa-char", "pa-flip", "hoverPause", "innerWidth",
    "translate3d", "speedForHeight", "dataset.moving",
    "adiba-presence-walk.webm", "adiba-presence-phone.webm",
    "adiba-presence-thunder.webm", "adiba-presence-computer.webm",
    "adiba-presence-roam.webm", "getImageData"])
  assert(!js.includes(bad), `roaming code রয়ে গেছে: ${bad}`);

// 5) CSS: transform/opacity keyframes only, overlay contract
for (const m of css.matchAll(/@keyframes (pa-[a-z-]+)\{/g)) {
  let depth = 0, i = m.index;
  for (; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) break;
  }
  const body = css.slice(m.index, i);
  assert(!/(border|box-shadow|background|color:|width:|height:|top:|left:|margin|padding|filter:)/.test(body),
    `${m[1]} keyframes-এ paint/layout property`);
}
assert(css.includes("pointer-events:none"), "overlay click আটকাবে");
assert(css.includes(".pa-toggle{pointer-events:auto"),
  "toggle clickable নয়");
assert(css.includes("@media (prefers-reduced-motion:reduce)"));
assert(css.includes("env(safe-area-inset-bottom"),
  "mobile bottom-tab/safe-area guard নেই");
assert(css.includes('[data-on="0"]'), "silent state style নেই");
assert(css.includes('[data-paused="1"]'), "tab-hidden pause নেই");
for (const s of [".pa-round{", ".pa-face{", ".pa-video{",
    ".pa-halo", ".pa-spark", ".pa-caption",
    "backdrop-filter:blur", "border-radius:50%",
    '[data-scenario="thunder"] .pa-bolt',
    '[data-scenario="phone"] .pa-phone'])
  assert(css.includes(s), `presence-anim.css-এ নেই: ${s}`);
// Round geometry: small fixed footprint bottom-right, circle
// clipped, never full-screen, never a tall frame
assert(css.includes(".pa-root{position:fixed;right:16px;" +
  "bottom:16px;width:132px"), "round avatar bottom-right নয়");
assert(css.includes(".pa-round{position:relative;width:84px;" +
  "height:84px"), "round diameter 84 নয়");
assert(css.includes("overflow:hidden"),
  "circle clip নেই — effect বাইরে যাবে");
assert(!css.includes("inset:0;z-index:9990"),
  "full-screen overlay রয়ে গেছে — card ঢাকবে");
assert(!css.includes(".pa-roam") && !css.includes(".pa-frame"),
  "roaming/frame unit রয়ে গেছে");
assert(!css.includes('[data-moving="1"]'),
  "moving state রয়ে গেছে");
// Mobile/PWA: smaller circle above bottom tab + safe area
assert(css.includes("@media (max-width:640px)"),
  "mobile breakpoint নেই");
assert(css.includes(".pa-round{width:56px;height:56px}"),
  "mobile round avatar ছোট নয়");
// Checker condition 3: mobile pill beside the circle in one
// short row (not a tall column over card text), pill small.
assert(css.includes("flex-direction:row"),
  "mobile pill avatar-এর পাশে সরে নি");
assert(css.includes("body:has(.pa-root:not([hidden])) main") &&
  css.includes("padding-bottom:calc(148px"),
  "mobile শেষ card-এর জন্য reserved space নেই");
assert(css.includes("max-width:88px"),
  "mobile pill ছোট করা হয়নি");
// Only the toggle pair is clickable (x hide + reopen show,
// never both visible); avatar/pill pass clicks through.
assert.strictEqual((css.match(/pointer-events:auto/g) || []).length,
  2, "toggle/reopen ছাড়া অন্য কিছু clickable");
assert(css.includes(".pa-reopen{pointer-events:auto"),
  "reopen clickable স্পষ্ট নয়");
assert(css.includes('[data-scenario="thunder"]') &&
  css.includes('[data-scenario="phone"]'),
  "scenario CSS selector নেই");
assert(!css.includes("@keyframes pa-walk"),
  "CSS bob দিয়ে হাঁটা fake করা হচ্ছে");
// Phone badge/wave light ONLY in the phone scenario.
assert(!css.includes('[data-scenario="talking"] .pa-phone') &&
  !css.includes('[data-scenario="talking"] .pa-wave'),
  "phone badge talking scenario-তেও জ্বলে");
assert(css.includes(
  '[data-scenario="phone"] .pa-phone{opacity:1}') &&
  css.includes('[data-scenario="phone"] .pa-wave{'),
  "phone scenario badge/wave নেই");
// Glow footprint bounds: halo/wave/spark stay small glow.
assert(css.includes("width:108px") &&
  css.includes("scale(1.55)") &&
  css.includes("translateY(-24px)"),
  "halo/wave/spark footprint বড় হয়ে গেছে");

// 6) Wiring: html lazy load + deploy list, asset budget <30KB
assert(html.includes('<meta name="asset-presence-anim-css" ' +
  'content="/presence-anim.css">'));
assert(html.includes(
  '<script src="/presence-anim.js" defer fetchpriority="low"></script>'),
  "presence script defer+fetchpriority=low নয়");
assert(!html.includes('rel="stylesheet" href="/presence-anim.css"'),
  "presence css render-blocking করা হয়েছে");
assert(deploy.includes("presence-anim.js presence-anim.css"),
  "deploy STATIC list-এ নেই");
const bytes = Buffer.byteLength(js) + Buffer.byteLength(css);
assert(bytes < 30 * 1024, `asset ${bytes}B >= 30KB`);

console.log(`PASS presence-anim: round-avatar assets=${bytes}B ` +
  "ttl=120s auth=owner-read/write:own-post flag=ok " +
  `exact-media=${JSON.stringify(mediaBytes)}`);
