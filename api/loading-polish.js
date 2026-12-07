/* Loading polish (Alex 2026-12-06 22:15 +06): reload অভিজ্ঞতা
   smooth — boot skeleton থেকে content-এ crossfade + হালকা
   staggered entrance, শুধু প্রথম content paint-এ। Live SSE
   re-render-এ entrance নয় (ঝাঁকি/বিরক্তি), number motion
   dashboard.js-এর নিজের system-এই থাকে (duplicate নয়)।
   dashboard.js ছোঁয়া ছাড়া standalone, remove সহজ: এই ফাইল +
   dashboard.html-এর দুই লাইন সরালেই আগের অবস্থা। */
(function () {
  "use strict";
  var t0 = performance.now();
  window.__lp = { bootMs: null, cls: 0, entered: false };
  try { performance.mark("lp-boot"); } catch (e) { /* noop */ }

  /* CLS মাপ (সৎ প্রমাণের জন্য; UI-তে কিছু দেখায় না) */
  try {
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (en) {
        if (!en.hadRecentInput) window.__lp.cls += en.value;
      });
    }).observe({ type: "layout-shift", buffered: true });
  } catch (e) { /* পুরনো browser: মাপ নেই, আচরণ একই */ }

  var reduced = false;
  try {
    reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch (e) { /* noop */ }

  function enter(app) {
    if (window.__lp.entered) return;
    window.__lp.entered = true;
    window.__lp.bootMs = Math.round(performance.now() - t0);
    try { performance.mark("lp-content"); } catch (e) { /* noop */ }
    if (reduced || document.hidden) return;
    /* প্রথম সারির card/section-এ stagger — cap 12, 35ms করে,
       মোট < 500ms; transform/opacity only (layout shift নয়) */
    var items = app.querySelectorAll(
      ".shell > *, .card, .kpi, .ov-stat, .panel, section");
    var n = Math.min(items.length, 12);
    for (var i = 0; i < n; i++) {
      items[i].style.setProperty("--lp-i", String(i));
      items[i].classList.add("lp-in");
    }
    document.body.classList.add("lp-enter");
    setTimeout(function () {
      document.body.classList.remove("lp-enter");
      for (var j = 0; j < n; j++) items[j].classList.remove("lp-in");
    }, 950);
  }

  function watch() {
    var app = document.getElementById("app");
    if (!app) return;
    if (!app.querySelector(".boot")) { enter(app); return; }
    var obs = new MutationObserver(function () {
      if (!app.querySelector(".boot")) { obs.disconnect(); enter(app); }
    });
    obs.observe(app, { childList: true });
    /* Safety: 15s-এও boot থাকলে observer ছেড়ে দাও (leak নয়) */
    setTimeout(function () { obs.disconnect(); }, 15000);
    /* Boot watchdog (Alex 2026-12-06 23:52 "loading error"):
       dashboard.js/API আটকে গেলে skeleton অনন্তকাল ঘুরত, কোনো
       error/escape ছিল না (boot fetch-এ timeout-ও নেই)। 8s-এও
       boot থাকলে সৎ বার্তা + Reload বোতাম; content এলে observer
       আগেই সরিয়ে দেয়, এই timer তখন no-op। */
    setTimeout(function () {
      var boot = app.querySelector(".boot");
      if (!boot || window.__lp.entered) return;
      var note = boot.querySelector(".boot-note");
      if (!note || boot.querySelector(".boot-retry")) return;
      note.textContent =
        "Still loading — the connection or server is slow.";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "boot-retry";
      btn.textContent = "Reload dashboard";
      btn.style.cssText = "display:block;margin:14px auto 0;" +
        "padding:10px 18px;border-radius:999px;cursor:pointer;" +
        "border:1px solid rgba(124,196,255,.45);" +
        "background:rgba(124,196,255,.12);color:#e8ecf3;" +
        "font:inherit;font-weight:600";
      btn.addEventListener("click", function () {
        location.reload();
      });
      note.parentNode.appendChild(btn);
    }, 8000);
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", watch);
  else watch();

  /* bfcache থেকে ফিরলে entrance আবার নয় */
  addEventListener("pageshow", function (e) {
    if (e.persisted) window.__lp.entered = true;
  });
})();
