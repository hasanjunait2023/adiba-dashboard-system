/* Perf Phase 1 quick wins: source-contract checks (F1/F4/F6/F9,
   FE1/FE4/FE6/FE11). Behavior proof: scheduler test + staging. */
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const assert = require("assert");
const js = fs.readFileSync(path.join(root, "api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(root, "api/dashboard.css"), "utf8");
const py = fs.readFileSync(path.join(root, "api/app.py"), "utf8");
// F1 region swap, sidebar/topbar preserved
assert(js.includes("regionSwapped"), "region swap present");
assert(js.includes('newTop.replaceWith(oldTop)'), "topbar preserved");
assert(js.includes("if(!regionSwapped) appEl.innerHTML"), "full fallback");
// F9 ETag both sides
assert(js.includes('"If-None-Match":lastPayloadEtag'), "client etag");
assert(js.includes("r.status===304"), "client 304 path");
assert(py.includes('"etag"') && py.includes("If-None-Match"), "server etag");
// FE4 brain guards
assert(js.includes("Array.isArray(next.nodes)"), "brain normalize");
assert(js.includes("next.counts.excluded={}"), "brain excluded guard");
assert(js.includes("Array.isArray(D.nodes)?D.nodes:[]"), "brain guard");
// F4/F6 css
/* F4 superseded by R32: scroll-content blur is off permanently
   (no scroll-time toggle). */
assert(/\.card,\.kcard,\.kcol,[^{]*\{\s*backdrop-filter:none!important/.test(css),
  "scroll-content blur off");
assert(css.includes(".timeline-row"), "content-visibility rows");
// FE6 tokens + FE1 floating offset
assert(css.includes("--accent:#2563eb"), "accent token");
assert(css.includes("--z-modal:120"), "z token");
assert(css.includes("bottom:calc(150px"), "floating layer offset");
// FE11 bell exact count
assert(js.includes('class="n-badge" title='), "bell exact count");
assert(js.includes("overlayInvolved"), "overlay guard");
assert(js.includes(".notif-panel,.agent-menu,.task-drawer"), "overlay sel");
assert(js.includes('querySelector(".topbar .n-badge")'), "bell badge update");
console.log("perf-phase1 checks PASS");
