/* Live ON/OFF button test (Junait 2026-12-08 17:20 +06)
   node backend/tests/test_dashboard_live_onoff.js
   vm harness: আসল dashboard.js initসহ চালিয়ে fetch/EventSource
   mock গোনা হয়। প্রমাণ: OFF-এ সব background পথে (SSE, polling,
   watchdog, brain interval, page-loader, preference sync,
   hashchange, online, visibility) network call 0; ON-এ resume;
   hidden auto-pause; manual OFF visible-এ resume নয়; in-flight
   abort; persisted OFF reload-এ fetch 0। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const api = path.join(__dirname, "../api/");
const js = fs.readFileSync(api + "dashboard.js", "utf8");
const css = fs.readFileSync(api + "dashboard.css", "utf8");

/* ---- static: button slot + gates ---- */
assert(js.includes('data-live-toggle="1" aria-pressed='),
  "live badge button + aria-pressed নেই");
assert(js.includes('localStorage.setItem("adiba-live-mode"'),
  "live mode persist নেই");
assert(css.includes(".topbar .live-badge{flex:0 0 168px;width:168px"),
  "fixed slot 168px (explicit Live ON/OFF label) বদলে গেছে (layout shift)");
assert(css.includes("button.live-badge{border:0;cursor:pointer"),
  "button badge CSS নেই");
for (const gate of ["livePaused()||typeof fetch",
    "if(livePaused()) return false; /* force-ও নয়",
    "if(livePaused()||typeof location",
    "!livePaused()\n       &&state.conn",
    "document.hidden||livePaused()",
    "!document.hidden&&!livePaused()"]) /* repo hashchange-এ slice fetch নেই (render-only), তাই slice gate প্রযোজ্য নয় — deploy 2026-12-08 */
  assert(js.includes(gate), "gate নেই: " + gate);
for (const chunk of ["chunk-learning-data.js",
                     "chunk-mentor-discovery-data.js",
                     "chunk-task-flow.js"]) {
  const c = fs.readFileSync(api + chunk, "utf8");
  assert(c.includes("window.__adibaLivePaused"),
    chunk + " live gate নেই");
}

/* presence-anim.js 5s poll-ও gate-এর আওতায় (checker FAIL
   2026-12-08): poll()-এর প্রথম কাজই __adibaLivePaused check,
   fetch তার পরে। Dashboard hook বসায়, presence সেটা পড়ে। */
const presenceJs = fs.readFileSync(api + "presence-anim.js", "utf8");
assert(js.includes("window.__adibaLivePaused=livePaused"),
  "dashboard live hook বসায়নি");
const pollAt = presenceJs.indexOf("function poll()");
const gateAt = presenceJs.indexOf(
  "window.__adibaLivePaused()) return;", pollAt);
const fetchAt = presenceJs.indexOf("fetch(", pollAt);
assert(pollAt >= 0 && gateAt > pollAt && fetchAt > gateAt,
  "presence poll gate fetch-এর আগে নয়");
/* Page-load script audit regression: dashboard.html-এ ঠিক এই
   ৪টা script; loading-polish-এ fetch/interval নেই (শুধু UI
   timeout)। voice-call poll শুধু call panel খোলা থাকলে। */
const html = fs.readFileSync(api + "dashboard.html", "utf8");
assert.deepStrictEqual(
  [...html.matchAll(/<script src="\/([^"]+)"/g)].map(m => m[1]),
  ["loading-polish.js", "dashboard.js", "voice-call.js",
   "presence-anim.js"], "dashboard.html script list বদলে গেছে");
const polish = fs.readFileSync(api + "loading-polish.js", "utf8");
assert(!polish.includes("fetch(") &&
  !polish.includes("setInterval"),
  "loading-polish-এ background poll এসেছে");

const sleep = ms => new Promise(r => setTimeout(r, ms));
const payload = {
  generated_at: new Date().toISOString(), tasks: [], decisions: [],
  blockers: [], spaces: [], engines: [], teams: [], agents: [],
  chat_threads: [],
};

function boot(preset) {
  const store = new Map(Object.entries(preset || {}));
  const net = {fetch: [], sse: [], hang: false, signal: null};
  const intervals = [], winH = {}, docH = {};
  const el = () => ({
    innerHTML: "", textContent: "", value: "", dataset: {},
    style: {setProperty() {}},
    classList: {add() {}, remove() {}, toggle() {},
      contains: () => false},
    setAttribute() {}, getAttribute: () => null,
    querySelector: () => null, querySelectorAll: () => [],
    appendChild() {}, addEventListener() {}, closest: () => null,
    focus() {}, remove() {},
  });
  const appEl = el(); const badgeEl = el();
  const document = {
    hidden: false, title: "", activeElement: null, head: el(),
    documentElement: el(),
    getElementById: id => id === "app" ? appEl : el(),
    querySelector: sel => sel === ".live-badge" ? badgeEl : null,
    querySelectorAll: () => [],
    createElement: () => el(),
    addEventListener: (t, f) => { (docH[t] = docH[t] || []).push(f); },
  };
  class EventSource {
    constructor(url) {
      this.url = url; this.readyState = 1; this.closed = false;
      net.sse.push(this);
    }
    close() { this.closed = true; this.readyState = 2; }
    addEventListener() {}
  }
  EventSource.CLOSED = 2;
  const fetchMock = (url, opts) => {
    net.fetch.push(String(url));
    if (net.hang && String(url).includes("/api/v1/dashboard")) {
      net.signal = opts && opts.signal;
      return new Promise((_, reject) => {
        if (net.signal) net.signal.addEventListener("abort",
          () => reject(new Error("aborted")));
      });
    }
    let body = {};
    if (String(url).includes("/api/v1/dashboard"))
      body = JSON.parse(JSON.stringify(payload));
    else if (String(url).includes("/api/v1/preferences"))
      body = {items: {}};
    else if (String(url).includes("/api/v1/brain"))
      body = {commit: "x", nodes: [], edges: [], sections: [],
        counts: {}};
    return Promise.resolve({
      ok: true, status: 200, headers: {get: () => null},
      json: async () => body,
    });
  };
  const ctx = {
    console, module: {exports: {}}, exports: {},
    setTimeout, clearTimeout, queueMicrotask, structuredClone,
    setInterval: (f, ms) => { intervals.push({f, ms});
      return intervals.length; },
    clearInterval: () => {},
    requestAnimationFrame: f => setTimeout(f, 0),
    AbortController, URL,
    localStorage: {
      getItem: k => store.has(k) ? store.get(k) : null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    location: {hash: "#/home"}, navigator: {}, document,
    fetch: fetchMock, EventSource,
  };
  ctx.window = {
    addEventListener: (t, f) => { (winH[t] = winH[t] || []).push(f); },
    matchMedia: () => ({matches: false}), innerWidth: 1280, document,
    scrollTo() {},
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(js, ctx, {filename: "dashboard.js"});
  return {D: ctx.module.exports, net, intervals, winH, docH, badgeEl,
    document, store, appEl, ctx};
}

async function allBackgroundPaths(h) {
  const D = h.D;
  await D.loadData(); await D.loadData(true);
  D.scheduleRefetch(); D.startSSE(); D.refreshPageLoader();
  await D.loadBrain(); await D.loadProblems(true);
  await D.loadKpi(true); await D.loadGoal(true);
  await D.loadNextSteps(true); await D.loadNextMoves(true);
  await D.loadAdibaKanban(true); await D.loadAccess();
  await D.loadPerformance(true); D.loadTaskFlow(true);
  await D.densitySyncFromServer(true);
  await D.kanbanModeSyncFromServer(true);
  await D.overviewPanelSyncFromServer(true);
  await D.themeSync.sync(true);
  D.schedulePrefResync(1); D.bootReconnecting(); D.connDropped();
  D.liveOnOnline(); D.markChatRead("t1");
  D.prefetchRouteChunk("task-flow");
  await D.pushResyncQuiet(); await D.devFetchComments(true);
  await D.voiceKeyStatus(); await D.watcherStatus();
  D.pushCardHtml({principal_kind: "owner"});
  for (const i of h.intervals) i.f();          /* polling/watchdog/brain */
  for (const f of h.winH.online || []) f();    /* online event */
  h.ctx.location.hash = "#/brain";
  for (const f of h.winH.hashchange || []) f(); /* hashchange load */
  h.ctx.location.hash = "#/home";
  for (const f of h.winH.hashchange || []) f();
}

(async () => {
  /* ---- boot ON: data + SSE আসে ---- */
  const h = boot({});
  await sleep(300);
  assert(h.net.fetch.length >= 1, "boot fetch হয়নি");
  assert.strictEqual(h.net.sse.length, 1, "boot SSE হয়নি");
  h.net.sse[0].onopen();            /* live + scheduleRefetch */
  await sleep(500);
  assert.strictEqual(h.D.liveStateForTest().conn, "live");
  h.D.state.data.chat_threads=[{thread_key:"t1",unread_count:2}];
  const badgeOn = h.D.liveBadgeHtml();
  assert(badgeOn.includes('aria-pressed="true"'), "ON aria-pressed");
  assert(badgeOn.includes("Live ON"), "ON badge explicit label");
  assert(!badgeOn.includes("Live (SSE)"), "old ambiguous label gone");

  /* ---- আসল click: ON->OFF label বদলায় (preserved topbar
     regression 2026-12-08: region-swap পুরনো topbar ধরে রাখে,
     badge patch না হলে label Live ON-ই থেকে যেত) ---- */
  h.badgeEl.innerHTML = "Live ON";
  const clickLive = () => {
    const ev = {target: {closest: sel =>
      sel === "[data-live-toggle]" ? {} : null}};
    for (const f of h.docH.click || []) f(ev);
  };
  clickLive();
  assert(h.badgeEl.innerHTML.includes("Live OFF"),
    "click OFF-এ badge label বদলায়নি: " + h.badgeEl.innerHTML);
  assert(h.net.sse[0].closed, "click OFF-এ SSE close হয়নি");
  const fetchAtOff = h.net.fetch.length;
  clickLive();
  await sleep(200);
  assert(h.net.fetch.length > fetchAtOff,
    "click ON-এ refetch resume হয়নি");
  assert(h.net.sse.length >= 2, "click ON-এ SSE resume হয়নি");

  /* ---- manual OFF: SSE বন্ধ, সব পথে network 0 ---- */
  h.D.setLiveMode(false);
  assert(h.net.sse[0].closed, "OFF-এ SSE close হয়নি");
  assert.strictEqual(h.store.get("adiba-live-mode"), "off",
    "OFF persist হয়নি");
  const badgeOff = h.D.liveBadgeHtml();
  assert(badgeOff.includes('aria-pressed="false"'), "OFF aria");
  assert(/Live OFF · stale \d{2}:\d{2}/.test(badgeOff),
    "OFF stale badge + time নেই: " + badgeOff);
  assert.strictEqual(h.D.liveStateForTest().dataStale, true,
    "OFF-এ dataStale চিহ্ন নেই");
  h.net.fetch.length = 0; h.net.sse.length = 0;
  await allBackgroundPaths(h);
  await sleep(600);                  /* timer-গুলো fire হওয়ার সময় */
  assert.strictEqual(h.net.fetch.length, 0,
    "OFF-এ background fetch: " + h.net.fetch.join(","));
  assert.strictEqual(h.net.sse.length, 0, "OFF-এ SSE reconnect");

  /* ---- manual OFF: hidden->visible resume নয় ---- */
  h.document.hidden = true;
  for (const f of h.docH.visibilitychange || []) f();
  h.document.hidden = false;
  for (const f of h.docH.visibilitychange || []) f();
  await sleep(300);
  assert.strictEqual(h.net.fetch.length, 0,
    "manual OFF visible-এ fetch হয়েছে");
  assert.strictEqual(h.net.sse.length, 0,
    "manual OFF visible-এ SSE resume হয়েছে");
  assert(h.D.liveBadgeHtml().includes("Live OFF"),
    "visible-এর পরও OFF badge থাকার কথা");

  /* ---- ON: SSE reconnect + সঙ্গে সঙ্গে refetch ---- */
  h.D.setLiveMode(true);
  await sleep(200);
  assert(h.net.sse.length >= 1, "ON-এ SSE reconnect হয়নি");
  assert(h.net.fetch.length >= 1, "ON-এ refetch হয়নি");
  assert.strictEqual(h.store.get("adiba-live-mode"), "on");

  /* ---- hidden auto-pause: সব পথে 0 ---- */
  h.net.sse[h.net.sse.length - 1].onopen();
  await sleep(500);
  h.document.hidden = true;
  for (const f of h.docH.visibilitychange || []) f();
  assert(h.net.sse[h.net.sse.length - 1].closed,
    "hidden-এ SSE close হয়নি (auto-pause)");
  assert(h.D.liveBadgeHtml().includes("paused"),
    "auto-pause badge নেই");
  h.net.fetch.length = 0; h.net.sse.length = 0;
  await allBackgroundPaths(h);
  await sleep(600);
  assert.strictEqual(h.net.fetch.length, 0,
    "hidden auto-pause-এ fetch: " + h.net.fetch.join(","));
  assert.strictEqual(h.net.sse.length, 0,
    "hidden auto-pause-এ SSE");

  /* ---- visible auto-resume ---- */
  h.document.hidden = false;
  for (const f of h.docH.visibilitychange || []) f();
  await sleep(200);
  assert(h.net.sse.length >= 1, "visible-এ SSE resume হয়নি");
  assert(h.net.fetch.length >= 1, "visible-এ refetch হয়নি");

  /* ---- in-flight fetch OFF-এ abort ---- */
  h.net.hang = true;
  const p = h.D.loadData(true);
  await sleep(30);
  assert(h.net.signal && !h.net.signal.aborted,
    "in-flight signal পাওয়া যায়নি");
  h.D.setLiveMode(false);
  assert(h.net.signal.aborted, "OFF-এ in-flight abort হয়নি");
  assert.strictEqual(await p, false, "aborted load false নয়");
  h.net.hang = false;

  /* ---- persisted OFF reload: cache paint, fetch 0 ---- */
  const h2 = boot({"adiba-live-mode": "off",
    "adiba-last-payload": JSON.stringify(payload)});
  await sleep(300);
  assert.strictEqual(h2.net.fetch.length, 0,
    "persisted OFF reload-এ fetch: " + h2.net.fetch.join(","));
  assert.strictEqual(h2.net.sse.length, 0,
    "persisted OFF reload-এ SSE");
  assert(h2.D.state.data, "cache data paint হয়নি");
  assert(h2.D.liveBadgeHtml().includes("Live OFF"),
    "reload OFF badge নেই");

  /* ---- persisted OFF, cache নেই: stale empty + ON button ---- */
  const h3 = boot({"adiba-live-mode": "off"});
  await sleep(300);
  assert.strictEqual(h3.net.fetch.length, 0,
    "OFF no-cache boot-এ fetch হয়েছে");
  assert.strictEqual(h3.net.sse.length, 0, "OFF no-cache SSE");
  assert(h3.appEl.innerHTML.includes("data-live-toggle"),
    "stale empty state-এ ON button নেই");
  assert(h3.appEl.innerHTML.includes("Live updates are OFF"),
    "stale empty state লেখা নেই");

  /* ---- presence-anim poll gate (checker FAIL fix) ----
     আলাদা vm harness: আসল presence-anim.js, dashboard-এর
     hook semantics (manual OFF / hidden auto-pause = paused)
     controllable ref দিয়ে। Init poll + 5s tick দুটোই গোনা। */
  function bootPresence(pausedRef, withHook) {
    const fetches = [], ivs = [];
    const mkEl = () => {
      const kids = {};
      return {
        hidden: false, dataset: {}, className: "", innerHTML: "",
        textContent: "", src: "", playbackRate: 1,
        classList: {add() {}, remove() {},
          contains: () => false},
        style: {setProperty() {}},
        setAttribute() {}, getAttribute: () => null,
        removeAttribute() {}, appendChild() {},
        addEventListener() {}, pause() {}, load() {},
        play: () => Promise.resolve(),
        querySelector: sel => kids[sel] || (kids[sel] = mkEl()),
      };
    };
    const document = {
      hidden: false, head: mkEl(), body: mkEl(),
      querySelector: () => null,
      getElementById: () => null,
      createElement: () => mkEl(),
      addEventListener() {},
    };
    const ctx = {
      console, document, navigator: {},
      localStorage: {getItem: () => null, setItem() {},
        removeItem() {}},
      setInterval: (f, ms) => { ivs.push({f, ms});
        return ivs.length; },
      clearInterval: () => {}, setTimeout, clearTimeout,
      fetch: url => { fetches.push(String(url));
        return Promise.resolve({ok: true, status: 200,
          json: async () => ({on_call: false})}); },
    };
    ctx.window = {matchMedia: () => ({matches: false})};
    if (withHook)
      ctx.window.__adibaLivePaused = () => pausedRef.v;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(presenceJs, ctx,
      {filename: "presence-anim.js"});
    const tick = () => {
      for (const i of ivs.filter(x => x.ms === 5000)) i.f(); };
    return {fetches, tick, document};
  }

  /* Manual OFF: init poll + tick-এ presence fetch 0; ON resume */
  const offRef = {v: true};
  const pr1 = bootPresence(offRef, true);
  pr1.tick(); pr1.tick();
  await sleep(50);
  assert.strictEqual(pr1.fetches.length, 0,
    "manual OFF-এ presence fetch: " + pr1.fetches.join(","));
  offRef.v = false;                       /* ON */
  pr1.tick();
  await sleep(50);
  assert(pr1.fetches.length >= 1 &&
    pr1.fetches.every(u => u === "/api/v1/presence/call"),
    "ON-এ presence poll resume হয়নি");

  /* Hidden auto-pause: fetch 0; visible resume */
  const hidRef = {v: true};
  const pr2 = bootPresence(hidRef, true);
  pr2.document.hidden = true;
  pr2.tick();
  await sleep(50);
  assert.strictEqual(pr2.fetches.length, 0,
    "hidden auto-pause-এ presence fetch হয়েছে");
  pr2.document.hidden = false; hidRef.v = false;
  pr2.tick();
  await sleep(50);
  assert(pr2.fetches.length >= 1,
    "visible-এ presence poll resume হয়নি");

  /* Hook নেই (dashboard.js load হয়নি): আগের আচরণ, poll চলে */
  const pr3 = bootPresence({v: true}, false);
  await sleep(50);
  assert(pr3.fetches.length >= 1,
    "hook ছাড়া presence poll আগের মতো চলার কথা");

  console.log("PASS live on/off: OFF background network 0 " +
    "(SSE/polling/watchdog/brain/page-loader/pref/hashchange/" +
    "online/visibility), ON resume, hidden auto-pause, " +
    "manual OFF respected, in-flight abort, persisted OFF, " +
    "presence poll OFF/hidden 0 + ON resume");
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
