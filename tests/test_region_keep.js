/* R34 region keep: same-route live render compared the new HTML with
   the LIVE region outerHTML, which post-render code (layoutApply,
   labelTableCells, number motion …) always mutates — so <main> was
   replaced on every SSE update even with identical data (full style +
   layout of 1–3k nodes, 15–34ms). Now: pristine compare + dirty
   tracking (any non-render mutation → replace, the old behaviour). */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const D = require("../api/dashboard.js");

const el = (html, tag) => ({ tagName: tag || "DIV", outerHTML: html,
  querySelector: () => null });
/* pristine compare: live DOM mutated after insert, data identical → kept */
const live = el('<div class="x">A</div>');
assert.strictEqual(D.regionUnchanged(live, el('<div class="x">A</div>')), true,
  "identical render keeps the region");
live.outerHTML = '<div class="x layout-unit" data-layout-key="k">A</div>';
const fresh = el('<div class="x">B</div>');
assert.strictEqual(D.regionUnchanged(live, fresh), false, "changed data → replace");
/* the replacement remembers its pristine HTML, not the mutated live one */
fresh.outerHTML = '<div class="x layout-unit" data-layout-key="k">B</div>';
assert.strictEqual(D.regionUnchanged(fresh, el('<div class="x">B</div>')), true,
  "post-render mutation of the new region does not force a replace");
/* extra input (layout prefs/dev/office) differs → replace */
assert.strictEqual(D.regionUnchanged(fresh, el('<div class="x">B</div>'), false), false);

/* dirty tracking: a handler mutation inside a region → replace */
const region = el('<div class="y">C</div>');
const n2 = el('<div class="y">C</div>');
assert.strictEqual(D.regionUnchanged(region, n2), true);
const target = { nodeType: 1, parentElement: null,
  closest: sel => sel === "[data-stopwatch-start]" ? null : region };
region.parentElement = null;
D.markDirtyRegions([{ target }]);
assert.strictEqual(D.regionUnchanged(region, el('<div class="y">C</div>')), false,
  "dirty region is replaced");
/* stopwatch ticks never dirty a region */
const r2 = el('<div class="z">S</div>'); r2.parentElement = null;
D.regionUnchanged(r2, el('<div class="z">S</div>'));
D.markDirtyRegions([{ target: { nodeType: 1, closest: sel =>
  sel === "[data-stopwatch-start]" ? {} : r2 } }]);
assert.strictEqual(D.regionUnchanged(r2, el('<div class="z">S</div>')), true,
  "stopwatch tick ignored");

/* render wiring */
const r = js.slice(js.indexOf("function render(){"),
  js.indexOf("function render(){") + 20000);
assert(r.includes("if(!regionSwapped) recordPristineRegions(appEl);"),
  "full render snapshots pristine regions");
assert(r.includes("if(!mainKept) layoutApply(route);"),
  "layoutApply (not idempotent) skipped for a kept main");
assert(r.includes("regionObserver.takeRecords();\n}"),
  "render's own mutations discarded at the end");
assert(r.includes('newTop&&newTop.querySelector(".n-badge")'),
  "bell badge read from the new topbar (main already left the frag)");
assert(js.includes('+Math.min(98.5,Math.max(0,(s-start)/span*100)).toFixed(2)'),
  "timeline bar precision stable between renders");
console.log("PASS region keep");
