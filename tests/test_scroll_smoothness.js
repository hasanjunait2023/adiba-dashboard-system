/* Scroll smoothness R32 (review loop): guards against the three
   measured causes of stop-start scrolling.
   1) No document/window-level non-passive wheel listener: zoom canvases
      bind element-scoped via wheelZoom(); everything else scrolls on
      the compositor without waiting for JS.
   2) No scroll-time class toggle on <html> (full-document recalc).
   3) No background-attachment:fixed in effect (forces main-thread
      scrolling); no backdrop blur on scroll content or on chrome that
      sits over scrolling content. */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const rd = f => fs.readFileSync(path.join(__dirname, "../api", f), "utf8");
const js = rd("dashboard.js"), chunk = rd("chunk-task-flow.js");
const css = rd("dashboard.css"), crit = rd("dashboard-critical.css");

/* 1) wheel */
for (const [name, src] of [["dashboard.js", js], ["chunk-task-flow.js", chunk]]) {
  assert(!/(document|window)\.addEventListener\(\s*"wheel"[^;]*passive:false/.test(
    src.replace(/\(\(sel,h\)=>document\.addEventListener\("wheel",h,\{passive:false\}\)\)/, "")),
    name + ": document-level non-passive wheel listener");
  assert(!/(document|window)\.addEventListener\(\s*"(touchstart|touchmove)"/.test(src),
    name + ": document-level touch listener");
}
for (const sel of [".brain-viewport", ".org-viewport", ".kanban-viewport"])
  assert(js.includes(`wheelZoom("${sel}",`), "scoped zoom " + sel);
for (const sel of [".tf-board-canvas", ".tf-inner-canvas"])
  assert(chunk.includes(`wheelZoom("${sel}",`), "scoped zoom " + sel);
assert(js.includes("ago,avatar,wheelZoom}"), "chunk gets wheelZoom dep");
assert(js.includes("queueMicrotask(()=>bindWheelZooms(document))"),
  "re-bind after every render");

/* Behaviour: binding is per element+selector, idempotent, and the
   handler is the one registered. Minimal DOM double. */
const bound = [];
const mkEl = sels => ({ sels, matches: s => sels.includes(s),
  addEventListener: (t, h, o) => bound.push({ t, h, o, el: sels }) });
const els = [mkEl([".org-viewport"]), mkEl([".kanban-viewport"])];
const D = require("../api/dashboard.js");
global.document = { querySelectorAll: () => els, addEventListener() {} };
const h1 = () => 1, h2 = () => 2;
D.wheelZoom(".org-viewport", h1);
D.wheelZoom(".kanban-viewport", h2);
D.bindWheelZooms(document); D.bindWheelZooms(document);
const wheels = bound.filter(b => b.t === "wheel");
assert.strictEqual(wheels.length, 2, "one listener per element, idempotent");
assert(wheels.every(b => b.o && b.o.passive === false), "zoom listener can preventDefault");
assert(wheels.find(b => b.el[0] === ".org-viewport").h === h1);
assert(wheels.find(b => b.el[0] === ".kanban-viewport").h === h2);

/* 2) no scroll-time toggle */
assert(!js.includes('classList.add("is-scrolling")'), "no is-scrolling toggle");
assert(!css.includes("html.is-scrolling") && !crit.includes("html.is-scrolling"),
  "no is-scrolling css");

/* 3) css: final overrides present in both sheets */
for (const [name, sheet] of [["dashboard.css", css], ["dashboard-critical.css", crit]]) {
  const tail = sheet.slice(sheet.lastIndexOf("Scroll smoothness R32"));
  assert(tail.includes("body{background-attachment:scroll!important}"), name + " fixed bg");
  assert(/body::before\{content:"";position:fixed;inset:0;z-index:-1;\s*pointer-events:none;background:inherit/.test(tail),
    name + " fixed background layer");
  assert(/\.card,\.kcard,\.kcol,[^{]*\{\s*backdrop-filter:none!important/.test(tail),
    name + " scroll-content blur off");
  assert(/\.topbar,\.bottom-nav,\.decision-slide,\.decision-pill,\.pa-pill\{\s*backdrop-filter:none!important/.test(tail),
    name + " chrome blur off");
}
console.log("scroll smoothness: PASS");
