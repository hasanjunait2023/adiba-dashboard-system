/* Sara load polling fix (2026-12-07): SSE refetch min-gap 3s
   trailing coalesce + preferences shared in-flight/TTL cache.
   Baseline: dashboard 0.91/s x 624KB, preferences 0.79/s. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const py = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");

/* --- refetchWaitMs behavior (extracted, not reimplemented) --- */
const m = js.match(/function refetchWaitMs[\s\S]*?\n\}/);
assert(m, "refetchWaitMs present");
const REFETCH_MAX_WAIT_MS = 1000, REFETCH_MIN_GAP_MS = 3000;
eval(m[0] + ";globalThis.refetchWaitMs=refetchWaitMs;");
const refetchWaitMs = globalThis.refetchWaitMs;
assert.strictEqual(refetchWaitMs(10000, 10000, 0), 350, "idle first event debounce");
assert.strictEqual(refetchWaitMs(10500, 10000, 0), 350, "debounce within max-wait");
assert.strictEqual(refetchWaitMs(10900, 10000, 0), 100, "max-wait cap");
assert.strictEqual(refetchWaitMs(11000, 11000, 10000), 2000, "min-gap trailing");
assert.strictEqual(refetchWaitMs(12900, 12900, 10000), 350, "gap nearly done, debounce wins");
assert.strictEqual(refetchWaitMs(13100, 13100, 10000), 350, "gap done");
/* Storm simulation: event every 100ms for 60s.
   Old (350ms debounce, 1s max-wait): ~1 refetch/s.
   New (3s min-gap trailing): <=0.34 refetch/s, last event covered. */
function simulate(waitFn) {
  let firstAt = 0, lastAt = 0, fireAt = null, count = 0;
  for (let t = 0; t <= 60000; t += 100) {
    if (fireAt !== null && fireAt <= t) { count++; lastAt = fireAt; firstAt = 0; fireAt = null; }
    if (!firstAt) firstAt = t;
    fireAt = t + waitFn(t, firstAt, lastAt);
  }
  if (fireAt !== null) count++;
  return count;
}
const oldCount = simulate((now, first) =>
  Math.max(0, Math.min(350, 1000 - (now - first))));
const newCount = simulate(refetchWaitMs);
assert(oldCount >= 55, "old storm ~1/s, got " + oldCount);
assert(newCount <= 21, "new storm <=0.35/s, got " + newCount);
console.log(`storm 60s: old=${oldCount} new=${newCount} refetches`);

/* --- preferences shared cache behavior --- */
let passed = false;
process.on("exit", code => { if (!passed && code === 0) {
  console.error("sara polling: async block never finished");
  process.exitCode = 1; } });
let fetchCount = 0, serverEtag = '"pref1"', serverItems = { theme: "black" };
global.fetch = async (url, opts) => {
  fetchCount++;
  const inm = opts && opts.headers && opts.headers["If-None-Match"];
  if (inm === serverEtag)
    return { status: 304, ok: false, headers: { get: () => serverEtag } };
  return { status: 200, ok: true,
    headers: { get: () => serverEtag },
    json: async () => ({ ok: true, items: serverItems }) };
};
for (const n of ["densitySyncFromServer", "kanbanModeSyncFromServer",
                 "overviewPanelSyncFromServer"])
  global[n] = () => {};
for (const n of ["themeSync", "themeModeSync", "chatPanelSync",
                 "restModeSync", "sidePanelWidthSync",
                 "overviewPanelWidthSync"])
  global[n] = { sync: () => {} };
const start = js.indexOf("let preferenceRead=null");
const end = js.indexOf("async function densitySyncFromServer");
assert(start > -1 && end > start, "preference cache block");
eval(js.slice(start, end) +
  ";globalThis.__pref={readPreferences,invalidatePreferencesCache," +
  "setAt:v=>{preferenceCacheAt=v}};");
(async () => {
  const P = globalThis.__pref;
  const rs = await Promise.all(Array.from({ length: 9 },
    () => P.readPreferences(false)));
  assert.strictEqual(fetchCount, 1, "9 concurrent readers = 1 fetch");
  assert(rs.every(r => r.items.theme === "black"));
  await P.readPreferences(false);
  assert.strictEqual(fetchCount, 1, "non-force TTL cache");
  await P.readPreferences(true);
  assert.strictEqual(fetchCount, 1, "force within 3s min-gap = cache");
  P.setAt(Date.now() - 4000);
  await P.readPreferences(true);
  assert.strictEqual(fetchCount, 2, "force after min-gap refetches (304)");
  P.setAt(Date.now() - 21000);
  await P.readPreferences(false);
  assert.strictEqual(fetchCount, 3, "non-force after TTL refetches (304)");
  serverEtag = '"pref2"'; serverItems = { theme: "sky" };
  P.setAt(Date.now() - 4000);
  const changed = await P.readPreferences(true);
  assert.strictEqual(changed.items.theme, "sky", "changed etag = new data");
  P.invalidatePreferencesCache();
  await P.readPreferences(false);
  assert.strictEqual(fetchCount, 5, "invalidate after POST refetches");
  /* Race: GET in-flight (old data) while own POST invalidates —
     stale response must not repopulate the cache. */
  let release; const gate = new Promise(r => { release = r; });
  const realFetch = global.fetch;
  global.fetch = async () => { fetchCount++; await gate;
    return { status: 200, ok: true, headers: { get: () => '"old"' },
      json: async () => ({ ok: true, items: { theme: "stale" } }) }; };
  P.setAt(Date.now() - 21000);
  const inflight = P.readPreferences(false);
  P.invalidatePreferencesCache();
  global.fetch = realFetch;
  serverEtag = '"pref3"'; serverItems = { theme: "fresh" };
  const freshP = P.readPreferences(false);
  release();
  const fresh = await freshP; await inflight;
  assert.strictEqual(fresh.items.theme, "fresh", "post-invalidate read is fresh");
  const after = await P.readPreferences(false);
  assert.strictEqual(after.items.theme, "fresh",
    "stale in-flight GET did not overwrite cache");
  /* Server contract: private, no-cache only dashboard+preferences */
  assert.strictEqual((py.match(/cache="private, no-cache"/g) || []).length, 2,
    "private no-cache x2");
  assert(py.includes('cache="no-store"'), "default no-store kept");
  assert(js.includes('headers:{"If-None-Match":preferenceEtag}'),
    "preferences client etag");
  console.log("sara polling: PASS"); passed = true;
})().catch(e => { console.error(e); process.exit(1); });
