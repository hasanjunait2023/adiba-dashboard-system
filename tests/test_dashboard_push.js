/* PWA push card test — node backend/tests/test_dashboard_push.js
   Alex 2026-12-05 ~16:53: Settings-এ Push notifications card,
   Enable/Test বোতাম, cookie note, owner ছাড়া card নেই। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

/* Node-এ PushManager নেই: supported=false পথ — সৎ বার্তা + test বোতাম */
D.pushState.checked = true;
D.pushState.status = {configured: true, subscriptions: 2};
const html = D.pushCardHtml({principal_kind: "owner"});
assert(html.includes("Push notifications"), "card title");
assert(html.includes('data-push-test="1"'), "test button");
assert(html.includes("2 device subscribed"), "server count");
assert(html.includes("Cookies"), "cookie note");
assert(html.includes("Chrome"), "unsupported guidance");

/* Owner নয় (agent view): card একদম নেই */
assert.strictEqual(D.pushCardHtml({principal_kind: "agent"}), "",
  "agent view-এ push card নয়");
assert.strictEqual(D.pushCardHtml(null), "", "null data safe");

/* Subscribed অবস্থা: Disable বোতাম, Enable নয় */
D.pushState.subscribed = true;
const on = D.pushCardHtml({principal_kind: "owner"});
assert(on.includes('data-push-disable="1"'), "disable button");
assert(!on.includes('data-push-enable="1"'), "no enable when on");
D.pushState.subscribed = false;

/* VAPID key base64url -> Uint8Array (65 byte uncompressed point) */
const key = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)])
  .toString("base64url");
const bytes = D.urlB64ToUint8(key);
assert.strictEqual(bytes.length, 65, "65 byte key");
assert.strictEqual(bytes[0], 4, "uncompressed point marker");
assert.strictEqual(bytes[1], 7, "key bytes preserved");

console.log("dashboard push card: all assertions passed");
