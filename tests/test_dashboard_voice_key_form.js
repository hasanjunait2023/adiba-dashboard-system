/* ElevenLabs key form reload fix (Alex bug 2026-12-06):
   SSE render innerHTML বদলালে paste করা key মুছে যেত; confirm
   tick ছাড়া submit-এও clear হতো। এখন draft preserve + validation
   ব্যর্থতায় মান থাকে + password-manager ignore attributes। */
"use strict";
const assert=require("assert"),fs=require("fs"),path=require("path");
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
assert(js.includes("savedDrafts"),"draft capture in render");
assert(js.includes('querySelectorAll("input[id],textarea[id],select[id]")'),
  "all id form fields captured");
assert(js.includes("el.value=d.value"),"draft value restored");
assert(js.includes("el.checked=d.checked"),"checkbox restored");
assert(js.includes("setSelectionRange(selStart,selEnd)"),"selection restored");
const submit=js.slice(js.indexOf("async function voiceKeySubmit"),
  js.indexOf("function voiceKeyCardHtml"));
assert(submit.indexOf("confirm tick")<submit.indexOf('inp.value=""'),
  "validation before any clear");
assert(submit.includes('voiceKeyState.error="Key saved হয়নি: "'),
  "clear inline error");
assert(submit.includes("Paste করা মান ঘরেই আছে"),"value retained note");
for(const a of ['autocomplete="new-password"',"data-1p-ignore",
  'data-lpignore="true"',"data-bwignore",'data-form-type="other"',
  'name="adiba-voice-provider-key"'])
  assert(js.includes(a),"autofill guard "+a);
assert(!js.includes("localStorage.setItem(\"voice"),"key never stored");
console.log("VOICE_KEY_FORM_TEST_OK");
