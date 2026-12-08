/* Adiba live presence — small round avatar (Alex 2026-12-06
   23:27/23:28 +06, superseding roaming 21:56 and the
   full-body frame 23:21): exactly like the Muse app, Adiba
   stays inside a small round avatar at bottom-right. The
   running live-avatar asset itself is shifted here, not
   redrawn: the exact avatar clips (steel-blue blazer
   option 4) are byte-identical to the source files in
   ~/workspace/avatars (sha256 locked in the test):
   idle/working/making/milestone mp4 + poster webp.
   No full body, no roaming, no frame-walking, no rigged
   cutout. Inside the round avatar a 5-scenario story loop
   rotates on call: talking (exact idle clip), phone (idle
   clip + phone badge cue), globe (exact making clip),
   blue thunder (exact milestone clip + bolt cue), computer
   work (exact working clip). Silent: same round avatar,
   dim, "Not on call". Both call scenarios share one state:
   Muse call presence POST and the dashboard's own voice
   call observed read-only (#vc-overlay.vc-call-mode /
   vc-details-mode); Call click never goes fullscreen.
   Polls GET /api/v1/presence/call every 5s.
   Small fixed footprint, pointer-events none except the
   x toggle and its other side (reopen, only while hidden);
   video/poster clipped inside the circle, halo/wave/spark
   are pointer-none glow a few px beyond it (checker note).
   Performance: ONE <video>, muted/loop/playsinline,
   preload="none", src only after first authed poll, scenario
   clips lazy-load one at a time, no rAF loop, tab-hidden
   pause, reduced-motion/Save-Data get the exact poster.
   Remove: x toggle (localStorage flag) or delete
   presence-anim js/css + 2 lines in dashboard.html
   (backups/presence-round-avatar-*). */
"use strict";
(function () {
  var FLAG = "adiba-presence-anim";
  var POSTER = "/adiba-presence-poster.webp";
  var CAPTIONS = ["Talking", "On the phone", "Globe power",
    "Thunder", "Working for you"];
  /* Story loop inside the round avatar (~33s), exact clips:
     talking/phone = idle, globe = making, thunder =
     milestone, computer = working. */
  var SCENARIOS = [
    { id: "talking", caption: "Talking", dur: 7000,
      video: "/adiba-presence-idle.mp4", poster: POSTER },
    { id: "phone", caption: "On the phone", dur: 6000,
      video: "/adiba-presence-idle.mp4", poster: POSTER },
    { id: "globe", caption: "Globe power", dur: 7000,
      video: "/adiba-presence-making.mp4", poster: POSTER },
    { id: "thunder", caption: "Thunder", dur: 6000,
      video: "/adiba-presence-milestone.mp4", poster: POSTER },
    { id: "computer", caption: "Working for you", dur: 7000,
      video: "/adiba-presence-working.mp4", poster: POSTER }];
  var SCENARIO_TOTAL = SCENARIOS.reduce(function (a, s) {
    return a + s.dur; }, 0);
  var IDLE = SCENARIOS[0]; /* silent: exact idle clip, dim */
  function scenarioAt(elapsedMs) {
    var t = ((elapsedMs % SCENARIO_TOTAL) + SCENARIO_TOTAL) %
      SCENARIO_TOTAL;
    for (var i = 0; i < SCENARIOS.length; i++) {
      if (t < SCENARIOS[i].dur) return SCENARIOS[i];
      t -= SCENARIOS[i].dur;
    }
    return SCENARIOS[0];
  }
  /* Round avatar contract (Alex 23:27/23:28): small fixed
     circle bottom-right, everything clipped inside it. */
  var ROUND = true;
  var AVATAR = { diameter: 84, mobileDiameter: 56,
    right: 16, bottom: 16 };

  function stateFromPayload(p) {
    return !!(p && p.on_call === true);
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { stateFromPayload: stateFromPayload,
      FLAG: FLAG, POSTER: POSTER, CAPTIONS: CAPTIONS,
      ROUND: ROUND, AVATAR: AVATAR, SCENARIOS: SCENARIOS,
      SCENARIO_TOTAL: SCENARIO_TOTAL, scenarioAt: scenarioAt };
  }
  if (typeof document === "undefined") return;

  function flagOff() {
    try { return localStorage.getItem(FLAG) === "off"; }
    catch (e) { return false; }
  }
  function setFlag(v) {
    try {
      if (v) localStorage.setItem(FLAG, v);
      else localStorage.removeItem(FLAG);
    } catch (e) { /* private mode: session-only toggle */ }
  }

  /* Lazy CSS (voice-call.css pattern): never render-blocking. */
  var meta = document.querySelector(
    'meta[name="asset-presence-anim-css"]');
  var link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = (meta && meta.getAttribute("content")) ||
    "/presence-anim.css";
  document.head.appendChild(link);

  var BOLT = '<svg viewBox="0 0 24 48" aria-hidden="true">' +
    '<path d="M14 0 L4 28 L11 28 L7 48 L21 18 L13 18 Z"/></svg>';
  var PHONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' +
    "M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 " +
    "1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 " +
    "13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.2.2 2.5.6 3.6" +
    '.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>';
  var SPARKS = "";
  for (var i = 0; i < 6; i++)
    SPARKS += '<span class="pa-spark s' + i + '"></span>';

  var root = document.createElement("div");
  root.className = "pa-root";
  root.dataset.on = "0";
  root.setAttribute("aria-label", "Adiba presence");
  root.innerHTML =
    '<div class="pa-pill"><span class="pa-dot"></span>' +
    '<span class="pa-label">Not on call</span>' +
    '<span class="pa-caption"></span></div>' +
    '<div class="pa-round">' +
    '<div class="pa-halo"></div>' + SPARKS +
    '<div class="pa-bolt bl">' + BOLT + "</div>" +
    '<div class="pa-bolt br">' + BOLT + "</div>" +
    '<div class="pa-face">' +
    '<img class="pa-poster" alt="Adiba">' +
    '<video class="pa-video" muted loop playsinline ' +
    'preload="none" aria-label="Adiba"></video>' +
    "</div>" +
    '<span class="pa-wave"></span><span class="pa-wave w2"></span>' +
    '<span class="pa-phone">' + PHONE + "</span>" +
    '<button class="pa-toggle" type="button" ' +
    'title="Hide Adiba presence" aria-label="Hide Adiba presence">' +
    "&times;</button></div>";

  var reopen = document.createElement("button");
  reopen.className = "pa-reopen";
  reopen.type = "button";
  reopen.title = "Show Adiba presence";
  reopen.setAttribute("aria-label", "Show Adiba presence");
  reopen.innerHTML = '<img src="/adiba-avatar.webp" alt="">';
  reopen.hidden = true;

  var video = root.querySelector(".pa-video");
  var poster = root.querySelector(".pa-poster");
  var label = root.querySelector(".pa-label");
  var caption = root.querySelector(".pa-caption");
  var onCall = false;
  var scenario = IDLE, scenarioEpoch = null, videoSrc = "";
  var authed = false; /* media loads only after first authed poll */
  var reduced = !!(window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var saveData = !!(navigator.connection &&
    navigator.connection.saveData);
  var posterOnly = reduced || saveData;

  /* Scenario rotation: a light 500ms tick swaps the exact
     clip inside the round avatar; no rAF, no translation. */
  function tickScenario() {
    if (!onCall || reduced || document.hidden || flagOff())
      return;
    if (scenarioEpoch === null) scenarioEpoch = Date.now();
    setScenario(scenarioAt(Date.now() - scenarioEpoch));
  }

  function ensurePoster() {
    /* Poster set only post-auth: login screen downloads no media. */
    if (authed && poster.getAttribute("src") !== scenario.poster)
      poster.src = scenario.poster;
  }
  function setScenario(next) {
    if (next === scenario && videoSrc === next.video) {
      caption.textContent = onCall ? next.caption : "";
      return;
    }
    scenario = next;
    root.dataset.scenario = next.id;
    caption.textContent = onCall ? next.caption : "";
    ensurePoster();
    if (authed && !posterOnly) ensureVideo();
  }
  function playVideo() {
    if (posterOnly || document.hidden || flagOff()) return;
    video.playbackRate = onCall ? 1 : 0.55;
    var p = video.play();
    if (p && p.catch) p.catch(function () { /* poster stays */ });
  }
  function unloadVideo() {
    try { video.pause(); } catch (e) { /* noop */ }
    videoSrc = "";
    video.removeAttribute("src");
    try { video.load(); } catch (e) { /* noop */ }
    root.classList.remove("pa-video-live");
  }
  function ensureVideo() {
    ensurePoster();
    if (posterOnly || !authed) return;
    /* Lazy: only the current scenario downloads; rotation swaps
       src on the single video element, repeats hit long cache. */
    if (videoSrc !== scenario.video) {
      videoSrc = scenario.video;
      root.classList.remove("pa-video-live");
      video.src = scenario.video;
      video.load();
    }
    playVideo();
  }
  video.addEventListener("canplay", function () {
    root.classList.add("pa-video-live");
    playVideo();
  });
  video.addEventListener("error", function () {
    root.classList.remove("pa-video-live"); /* poster fallback */
  }, true);

  function applyFlag() {
    var off = flagOff();
    root.hidden = off;
    reopen.hidden = !off;
    if (off) unloadVideo();
    else if (authed) ensureVideo();
  }
  var toggle = root.querySelector(".pa-toggle");
  toggle.addEventListener("click", function () {
    setFlag("off"); applyFlag();
  });
  reopen.addEventListener("click", function () {
    setFlag(null); applyFlag(); poll();
  });

  function setOnCall(v) {
    if (v === onCall) {
      if (authed) ensureVideo();
      return;
    }
    onCall = v;
    root.dataset.on = v ? "1" : "0";
    label.textContent = v ? "On call with Alex" : "Not on call";
    if (v) {
      scenarioEpoch = Date.now(); /* story loop starts at talking */
      setScenario(SCENARIOS[0]);
    } else {
      caption.textContent = "";
      setScenario(IDLE);
    }
    ensureVideo();
  }
  document.addEventListener("visibilitychange", function () {
    root.dataset.paused = document.hidden ? "1" : "0";
    if (document.hidden) {
      try { video.pause(); } catch (e) { /* noop */ }
    } else if (authed && !flagOff()) {
      ensureVideo();
    }
  });

  function postPresence(state) {
    return fetch("/api/v1/presence/call", {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state: state,
        source: "dashboard-voice" })
    }).catch(function () { /* presence is best-effort */ });
  }
  var dashCall = false, dashRefreshAt = 0;
  function syncDashboardCall() {
    var el = document.getElementById("vc-overlay");
    var active = !!(el && (el.classList.contains("vc-call-mode") || el.classList.contains("vc-details-mode")));
    var now = Date.now();
    if (active && (!dashCall || now - dashRefreshAt > 30000)) {
      dashCall = true; dashRefreshAt = now;
      postPresence("on_call");
    } else if (!active && dashCall) {
      dashCall = false;
      /* Only clear presence we set ourselves. */
      fetch("/api/v1/presence/call",
        { credentials: "same-origin" })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (p) {
          if (p && p.source === "dashboard-voice")
            postPresence("off");
        }).catch(function () {});
    }
    return active;
  }

  function poll() {
    /* Live ON/OFF gate (Junait 2026-12-08): manual OFF / hidden
       auto-pause-এ presence GET/POST কিছুই নয়। Interval চলতে
       থাকে, ON/visible-এর পরের tick-এ নিজে resume। */
    if (window.__adibaLivePaused &&
        window.__adibaLivePaused()) return;
    if (flagOff()) return;
    var local = syncDashboardCall();
    fetch("/api/v1/presence/call", { credentials: "same-origin" })
      .then(function (r) {
        if (r.status === 401 || r.status === 403) {
          root.hidden = true; /* login screen: no presence/media */
          authed = false;
          unloadVideo();
          return null;
        }
        return r.ok ? r.json() : null;
      })
      .then(function (p) {
        if (!p) {
          if (local) { authed = true; setOnCall(true); }
          return;
        }
        authed = true;
        if (!flagOff()) root.hidden = false;
        setOnCall(stateFromPayload(p) || local);
      })
      .catch(function () {
        if (local) { authed = true; setOnCall(true); }
      });
  }

  function init() {
    document.body.appendChild(root);
    document.body.appendChild(reopen);
    setScenario(IDLE);
    applyFlag();
    poll();
    setInterval(poll, 5000);
    setInterval(tickScenario, 500);
  }
  if (document.body) init();
  else document.addEventListener("DOMContentLoaded", init);
})();
