/* Layout minimize + drag reorder everywhere contract
   node backend/tests/test_dashboard_layout.js
   Alex 2026-12-06 22:56 +06: সব page section/card hover
   minimize + drag reorder, reload-এ থাকে, reset পথ আছে। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname,
  "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname,
  "../api/dashboard.css"), "utf8");
const dash = require("../api/dashboard.js");
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

// identity slug: সংখ্যা বাদ — live count বদলালে identity একই
ok(dash.layoutSlug("Running now (12 tasks)")
   === dash.layoutSlug("Running now (3 tasks)"),
   "slug stable across counts");
ok(dash.layoutSlug("Mama queue") === "mama-queue", "slug basic");
ok(dash.layoutSlug("") === "section", "slug fallback");
ok(dash.layoutSlug("Goal — honest status")
   === "goal-honest-status", "slug punctuation");

// order apply: saved ক্রম, unknown default জায়গায়, missing বাদ
/* unknown b নিজের default index-এ (1) বসে: c,b,a */
assert.deepStrictEqual(
  dash.layoutOrderApply(["a", "b", "c"], ["c", "a"]),
  ["c", "b", "a"]); n++;
assert.deepStrictEqual(
  dash.layoutOrderApply(["a", "b", "c"], ["c", "x", "a"]),
  ["c", "b", "a"]); n++;
assert.deepStrictEqual(
  dash.layoutOrderApply(["a", "b"], []), ["a", "b"]); n++;
assert.deepStrictEqual(
  dash.layoutOrderApply(["a", "b", "c", "d"], ["d", "c", "b", "a"]),
  ["d", "c", "b", "a"]); n++;
assert.deepStrictEqual(
  dash.layoutOrderApply([], ["a"]), []); n++;

// route key: project tab আলাদা namespace
ok(dash.layoutRouteKey({page: "home"}) === "home", "route home");
ok(dash.layoutRouteKey({page: "project", project: "mentor-02",
  tab: "overview"}) === "project/mentor-02/overview",
  "route project");

// control bar: drag + minimize, aria, English
const ctl = dash.layoutCtlHtml("Running now", false, false);
ok(ctl.includes('class="layout-drag"'), "drag handle");
ok(ctl.includes("Drag to reorder Running now"), "drag aria");
ok(ctl.includes('aria-expanded="true"'), "min aria-expanded");
ok(ctl.includes("Minimize Running now"), "min aria-label");
const ctlMin = dash.layoutCtlHtml("Running now", true, false);
ok(ctlMin.includes('aria-expanded="false"'), "expand state");
ok(ctlMin.includes("Expand Running now"), "expand aria-label");
const ctlNative = dash.layoutCtlHtml("Running now", false, true);
ok(!ctlNative.includes("layout-min-btn"),
   "native fold: no duplicate minimize");
ok(ctlNative.includes("layout-drag"),
   "native fold: drag still there");

// excluded zone: shell/board internals বাদ, page card নয়
for (const sel of [".topbar", ".app-head", ".kanban",
                   ".mama-board", ".kcol"])
  ok(dash.LAYOUT_EXCLUDE_SEL.includes(sel), "excluded " + sel);

// render পথ: innerHTML-এর পর layoutApply, drag-এ render defer
ok(js.includes("layoutApply(route);"), "render applies layout");
ok(js.includes("layoutDrag.pendingRender=true"),
   "SSE render deferred during drag");
ok(js.includes("adiba-layout-v1:"), "localStorage tenant key");
ok(js.includes("Reset layout"), "reset path");
ok(js.includes("Custom layout on this page"), "reset bar text");
ok(js.includes('"ArrowUp","ArrowDown","Home","End"'),
   "keyboard move keys");
ok(js.includes('e.key==="Escape"&&layoutDrag.active'),
   "esc cancels drag");
ok(js.includes("setPointerCapture"), "pointer capture drag");
ok(js.includes("touch-action") || css.includes("touch-action:none"),
   "touch drag on handle only");

// CSS: hover-only control, minimized bar, placeholder, touch
for (const rule of [".layout-ctl{", "opacity:0",
                    ".layout-unit.layout-hover>.layout-ctl",
                    ".layout-unit:focus-within>.layout-ctl",
                    ".layout-unit.layout-min>*:not(.layout-ctl)",
                    ".layout-placeholder{",
                    ".layout-unit.layout-dragging{",
                    "@media (hover:none)",
                    "@media (prefers-reduced-motion:reduce)"])
  ok(css.includes(rule), "css " + rule);

console.log("test_dashboard_layout: " + n + " assertions PASS");
