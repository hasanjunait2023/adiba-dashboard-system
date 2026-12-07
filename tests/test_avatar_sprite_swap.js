/* Bug (review loop 2026-12-07): same-route region swap kept the old
   avatar <defs> sprite, so an avatar first seen in a live SSE update
   (new team/agent) rendered blank (dangling <use href="#av-...">).
   Repro in Chromium: main = 2 dangling refs after a live task with a
   new team; fixed = 0. Guard the sync code statically here. */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
assert(js.includes('<svg data-avatar-sprite width="0"'), "sprite marked");
const i = js.indexOf("Avatar sprite sync"), j = js.indexOf("regionSwapped=true;", i);
assert(i > 0 && j > i, "sync runs inside the region-swap branch");
const block = js.slice(i, j);
assert(/spriteOf\(appEl\)/.test(block) && /spriteOf\(frag\)/.test(block));
assert(!/:scope>/.test(block), ":scope never matches a DocumentFragment");
assert(/replaceWith\(newSp\)/.test(block) && /prepend\(newSp\)/.test(block));
console.log("PASS avatar sprite synced on region swap");
