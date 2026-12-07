/* Watcher Settings card contract (2026-12-06; board
   settings-cf-ntfy-card-20261206): owner-only, scoped permission
   নির্দেশ, password input + confirm, ব্যর্থতায় মান থাকে, সফল
   হলে clear, topic memory-only + Hide, storage-এ secret নয়। */
"use strict";
const assert=require("assert"),fs=require("fs"),path=require("path");
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
assert(js.includes("function watcherCardHtml"),"card exists");
assert(js.includes('D.principal_kind!=="owner"'),"owner-only card");
assert(js.includes("${watcherCardHtml(D)}"),"card in Settings");
assert(js.includes("Workers Scripts Edit"),"scoped permission 1");
assert(js.includes("Workers KV Storage Edit"),"scoped permission 2");
assert(js.includes('id="watcher-cf-input"'),"token input");
assert(js.includes('id="watcher-cf-confirm"'),"confirm tick");
for(const a of ['autocomplete="new-password"',"data-1p-ignore",
  'data-lpignore="true"',"data-bwignore",'data-form-type="other"',
  'name="adiba-watcher-cf-token"'])
  assert(js.includes(a),"autofill guard "+a);
const submit=js.slice(js.indexOf("async function watcherCfSubmit"),
  js.indexOf("async function watcherTopicReveal"));
assert(submit.indexOf("confirm tick")<submit.indexOf('inp.value=""'),
  "validation before any clear");
assert(submit.includes("Paste করা মান ঘরেই আছে"),"value retained note");
assert(submit.includes("/api/v1/watcher-config/cloudflare"),"save route");
assert(js.includes("/api/v1/watcher-config/status"),"status route");
assert(js.includes("/api/v1/watcher-config/ntfy-topic"),"reveal route");
assert(js.includes("data-watcher-topic-reveal"),"reveal button");
assert(js.includes("data-watcher-topic-hide"),"hide button");
assert(js.includes('watcherState.topic=""; render()'),"hide clears topic");
assert(js.includes("ntfy</b> app install করে এই topic"),
  "subscribe instruction");
assert(!js.includes('localStorage.setItem("watcher'),"no secret storage");
assert(!js.includes("sessionStorage.setItem(\"watcher"),
  "no secret session storage");
console.log("WATCHER_CARD_TEST_OK");
