/* Avatar sprite (review loop): first bug — same-route region swap kept
   the old <defs>, so an avatar first seen in a live SSE update rendered
   blank (dangling <use href="#av-...">). R33 made the sprite persistent:
   it lives outside #app (body), is never rebuilt per render (Org page:
   3,238 sprite nodes re-parsed per SSE render before), and new symbols
   are appended before the DOM swap and in a microtask for any other
   render path. Browser repro: dangling refs 0 after a live new team. */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
assert(!js.includes("sprite+html"), "sprite no longer part of the render html");
assert(!/AVATAR_SPRITE\.clear\(\)/.test(js), "sprite never reset per render");
const r = js.slice(js.indexOf("function render(){"), js.indexOf("layoutApply(route);",
  js.indexOf("function render(){")));
assert(r.indexOf("flushAvatarSprite();") > -1 &&
  r.indexOf("flushAvatarSprite();") < r.indexOf("tpl.innerHTML=html"),
  "new symbols flushed before the DOM swap");
assert(js.includes("queueMicrotask(flushAvatarSprite)"), "microtask flush for other paths");

/* Behaviour with a minimal DOM double. */
const D = require("../api/dashboard.js");
const inserted = []; let prepended = 0;
const mk = tag => ({ tag, isConnected: true, children: [], style: {},
  setAttribute() {}, appendChild(c) { this.children.push(c); },
  insertAdjacentHTML(pos, html) { inserted.push(html); } });
global.document = { body: { prepend() { prepended++; } },
  createElementNS: (ns, tag) => mk(tag) };
D.avatarUse("Alpha Team"); D.avatarUse("Beta Team"); D.avatarUse("Alpha Team");
D.flushAvatarSprite();
assert.strictEqual(prepended, 1, "one sprite root");
assert.strictEqual(inserted.length, 1, "one batched append");
assert.strictEqual((inserted[0].match(/<symbol /g) || []).length, 2, "deduped symbols");
D.flushAvatarSprite();
assert.strictEqual(inserted.length, 1, "nothing re-appended when unchanged");
D.avatarUse("Gamma Team"); D.flushAvatarSprite();
assert.strictEqual(inserted.length, 2, "only the new symbol appended");
assert.strictEqual((inserted[1].match(/<symbol /g) || []).length, 1);
assert(inserted[1].includes(D.avatarUse("Gamma Team").match(/href="#(av-[^"]+)"/)[1]),
  "appended symbol id matches the <use> ref");
assert.strictEqual(prepended, 1, "root reused");
console.log("PASS persistent avatar sprite");
