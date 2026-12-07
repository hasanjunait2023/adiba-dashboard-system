/* Live voice fix frontend contract (2026-12-06, board
   live-voice-mic-latency-wakeup-20261206): mic-first gesture,
   ctx.resume, ছোট chunk, jitter cap, level meter সৎ অবস্থা,
   output picker + earpiece সৎ সীমা, purpose initiation
   (dynamic_variables + first_message override + retry)। */
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/voice-call.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/voice-call.css"), "utf8");
let n = 0;
const ok = (c, m) => { assert(c, m); n++; };

/* ১. Mic শোনা: gesture-এর ভিতরে ctx+getUserMedia, fetch parallel */
const start = js.slice(js.indexOf("function primeVoice"),
                       js.indexOf("function voicePanelHtml"));
ok(start.indexOf("getUserMedia") < start.indexOf("Promise.all"),
   "getUserMedia gesture-এই শুরু");
ok(start.includes('latencyHint: "interactive"'), "latencyHint interactive");
ok((start.match(/ctx\.resume\(\)/g) || []).length >= 2,
   "ctx.resume বাধ্যতামূলক (তৈরি + stream পাওয়ার পর)");
ok(start.includes("autoGainControl: true"), "autoGainControl");
ok(start.includes("channelCount: 1"), "channelCount 1");
ok(start.includes("echoCancellation: true") &&
   start.includes("noiseSuppression: true"), "echo/noise");
ok(start.includes("Promise.all([micP, urlP])"),
   "mic + signed-url একসঙ্গে অপেক্ষা");
ok(js.includes("function answerAndStartVoice") &&
   js.includes("var primed = primeVoice()") &&
   js.includes('var answerP = act("answer")') &&
   js.includes("startVoice(primed, answerP)"),
   "Answer click-এ mic prime + answer-এর পর voice auto-start");
ok(js.includes('if (a === "answer") answerAndStartVoice()'),
   "সব Answer বোতাম (call + Details) auto-start পথে");
ok(start.includes("answerP || Promise.resolve(true)") &&
   start.includes("AnswerFailedError"),
   "signed-url শুধু answer সফল হলে; ব্যর্থ হলে mic cleanup");
ok(!js.includes(">Live voice শুরু করুন</button>") &&
   !js.includes('"Start voice"'),
   "extra Live voice শুরু/Start voice step UI-তে নেই");
ok(js.includes("state.detailsOpen = false; /* Answer -> call view */"),
   "Details থেকে Answer দিলে call view");
ok(js.includes('state.voice.status !== "error"'),
   "voice error answer-load-এ মোছে না");
ok(js.includes('"Retry voice"') &&
   js.includes(">Retry voice</button>"),
   "Retry শুধু ব্যর্থতা/refresh recovery");
ok(js.includes("track.onmute") && js.includes("track.onended") &&
   js.includes("track.onunmute"), "track muted/ended handling");
ok(js.includes('"devicechange"'), "devicechange handling");

/* ২. Latency: chunk 1024 (~21ms), jitter cap, interruption reset */
ok(js.includes("MIC_CHUNK = 1024"), "chunk 1024");
ok(!js.includes("createScriptProcessor(4096"), "পুরনো 4096 নেই");
const chunkMs48 = 1024 / 48000 * 1000, chunkMs44 = 1024 / 44100 * 1000;
ok(chunkMs48 > 20 && chunkMs48 < 22, "chunk 48kHz ~21.3ms: " + chunkMs48);
ok(chunkMs44 > 22 && chunkMs44 < 24, "chunk 44.1kHz ~23.2ms: " + chunkMs44);
ok(js.includes("MAX_BACKLOG_S = 12") && js.includes("function dropBacklog"),
   "playback backlog safety cap 12s (0.7s cap chunk drop করে ভাঙা কথা হতো — Alex 2026-12-06 21:56)");
ok(js.includes("PLAY_LEAD_S = 0.04"), "scheduling buffer 40ms");
ok(js.includes('"interruption") resetPlayback()'),
   "interruption-এ queue reset");
ok(js.includes("stats.dropped"), "drop গণনা (মাপা evidence)");

/* ৩. Mic level meter + সৎ অবস্থা */
ok(js.includes('id="vc-mic-bar"') && js.includes("createAnalyser"),
   "level meter UI");
ok(js.includes("শুনছি বস — mic চলছে"), "শুনছি অবস্থা");
ok(js.includes("শুনতে পাচ্ছি না"), "শুনতে পাচ্ছি না সৎ hint");
ok(js.includes("vc.peak > 0.02"), "peak মাপ দিয়েই সিদ্ধান্ত, দাবি নয়");

/* ৪. Audio mode: output picker + সৎ সীমা */
ok(js.includes("enumerateDevices") && js.includes("audiooutput"),
   "output enumerate");
ok(js.includes("setSinkId"), "setSinkId যেখানে supported");
ok(js.includes("earpiece বেছে") &&
   js.includes("native Android app"), "earpiece সৎ সীমা UI-তে");

/* ৫. Purpose contract */
ok(js.includes("state.call.purpose"), "call payload purpose পড়ে");
ok(js.includes("dynamic_variables"), "dynamic_variables পাঠায়");
ok(js.includes("conversation_config_override") &&
   js.includes("first_message"), "first_message override সম্ভব হলে");
ok(js.includes("connectWs(signedUrl, false, true, gen)"),
   "override বন্ধ থাকলে override ছাড়া retry, call ভাঙে না");
ok(js.includes("function purposeHtml") &&
   js.includes("p.context_summary"), "purpose subject/context UI");
ok(js.includes("if (!p) return msg;"),
   "purpose না থাকলে আগের আচরণ");
ok(js.includes("call_briefing: 1800") &&
   js.includes("caps[k] || 500"),
   "call_briefing whitelist cap 1800, বাকি 500");
ok(js.includes("state.call.purpose = r.j.purpose"),
   "signed-url live purpose initiation-এ বসে");

/* ৬. Android call page + in-call Details (Alex 2026-12-06) */
ok(js.includes("function callControlsHtml") &&
   js.includes('label: "Answer"') && js.includes('label: "Decline"') &&
   js.includes('label: "Details"') && js.includes('label: "End"'),
   "Android ধাঁচের Answer/Decline/Details/End control");
ok(js.includes("data-vc-details-open") &&
   js.includes("data-vc-details-close") &&
   js.includes("state.detailsOpen = true") &&
   js.includes("state.detailsOpen = false"),
   "Details খোলা/বন্ধ view state");
const detailsFn = js.slice(js.indexOf("function detailsHtml"),
                           js.indexOf("function renderLoading"));
ok(detailsFn.includes("purposeHtml(c)") &&
   detailsFn.includes("voicePanelHtml()") &&
   detailsFn.includes("briefingHtml(c)"),
   "Details-এ purpose + voice + total summary");
ok(!detailsFn.includes("stopVoice()"),
   "Details খুললে voice বন্ধ নয়");
ok(js.includes("Total summary") && js.includes("সিদ্ধান্ত বাকি") &&
   js.includes("Project অবস্থা") && js.includes("Demo Gate"),
   "total summary section");
ok(js.includes('src="/adiba-avatar.webp"') &&
   js.includes("Adiba live avatar") &&
   js.includes("avatarStateClass") &&
   js.includes("agentSpeakingUntil") &&
   js.includes("vc.listening"),
   "current live avatar + আসল listening/speaking state");
ok(js.includes("answered_at") && js.includes("formatDuration") &&
   js.includes("vc-call-timer") && js.includes("timerTimer"),
   "answered_at থেকে live call timer");
ok(js.includes('state.call.status !== "answered"'),
   "ringing Details summary read-only, decision submit নয়");
ok(css.includes(".vc-controls") && css.includes(".vc-control-icon") &&
   css.includes(".vc-details-head") && css.includes(".vc-avatar.speaking") &&
   css.includes(".vc-avatar.listening") &&
   css.includes("prefers-reduced-motion"),
   "css Android controls/details/avatar/reduced-motion");

/* ৭. Quality Gate bugfind fix (H1-H5/M1-M5) */
ok(css.includes("max-height:560px") &&
   css.includes("overflow-y:auto") &&
   css.includes("min(38vw,30dvh,188px)"),
   "H1 ছোট/landscape screen-এ control পৌঁছানো যায়");
ok(js.includes('querySelector(".vc-voice-note")') &&
   js.includes("note.textContent = nt"),
   "H2 call view mic সৎ অবস্থা live update");
ok(js.includes("data-vc-retry") && js.includes("state.loadSeq") &&
   js.includes("seq !== state.loadSeq"),
   "H3 load fail error+retry, পুরনো response guard");
ok(js.includes("load(true, true)") &&
   js.includes("error মুছে যাবে না"),
   "H4 action/decision error থাকে");
ok(js.includes("vc.voiceGen") &&
   js.includes("gen !== vc.voiceGen || id !== currentId"),
   "H5 voice start async race generation guard");
ok(js.includes("state.confirmNote") &&
   js.includes("restoreFocus") && js.includes("prevScroll"),
   "M1 note/focus/scroll সংরক্ষণ");
ok(js.includes('role", "dialog"') && js.includes("aria-live") &&
   js.includes('role="meter"'),
   "M2 dialog/live/meter a11y");
ok(js.includes("data-vc-audio-open") &&
   js.includes("vc-voice-section"),
   "M3 Audio আলাদা, voice section-এ যায়");
ok(js.includes('d.tier === "tier_c" || !d.voice_submit_allowed'),
   "M5 Tier C frontend guard");

/* ৮. নিরাপত্তা/সীমা অপরিবর্তিত */
ok(!js.includes("xi-api-key") && !/sk_[A-Za-z0-9]{10}/.test(js),
   "browser-এ key/secret নেই");
ok(js.includes("Tier C সিদ্ধান্ত call-এ"), "Tier C voice approval নয়");
ok(css.includes(".vc-mic-bar") && css.includes(".vc-select") &&
   css.includes(".vc-purpose"), "css meter/picker/purpose");
ok(css.includes(".vc-control.decline .vc-control-icon svg") &&
   css.includes("rotate(135deg)"), "End/Decline phone-down icon");

/* ৯. Call Adiba (Alex 2026-12-06 21:43; board
   dashboard-call-adiba-20261206): click = সরাসরি live voice */
const fabJs = js.slice(js.indexOf("function fab()"),
                       js.indexOf("/* --- Call screen --- */"));
ok(fabJs.includes('"<span>Call Adiba</span>"') &&
   fabJs.includes('"Call Adiba"') &&
   !fabJs.includes("Test call"),
   "FAB এখন Call Adiba, Test call নয়");
ok(fabJs.includes('source: "self", push: false'),
   "outbound self call, নিজের phone-এ push নয়");
ok(fabJs.indexOf("primeVoice()") <
   fabJs.indexOf('api("/api/v1/voice-calls"'),
   "mic click gesture-এ prime, create fetch-এর আগে");
ok(fabJs.includes("primed.id = r.j.call_id") &&
   fabJs.includes("open(r.j.call_id)") &&
   fabJs.includes('var answerP = act("answer")') &&
   fabJs.includes("startVoice(primed, answerP)"),
   "create -> open -> auto-answer -> live voice, ringing ধাপ নয়");
ok(fabJs.includes("vc-call-adiba-hidden") &&
   !js.includes('getItem("vc-fab-hidden")'),
   "hide toggle নতুন key: আগে লুকানো থাকলেও বোতাম ফিরবে");
ok(fabJs.includes("wrap.hidden = !!routeCallId() || !!overlay") &&
   js.includes("fab(); /* panel খোলা থাকলে hidden"),
   "call panel খোলা থাকলে FAB hidden, dashboard-এ দৃশ্যমান");
ok(css.includes(".vc-fab-wrap{position:fixed;left:16px") &&
   css.includes(".vc-fab-avatar"),
   "FAB বামদিকে (presence overlay ডানদিকে ঢাকবে না) + avatar");

/* ১০. No-fullscreen panel (Alex live test 2026-12-06 21:56;
   board call-no-fullscreen-20261206) */
ok(!css.includes("#vc-overlay{position:fixed;inset:0") &&
   css.includes("width:min(320px,calc(100vw - 24px))") &&
   css.includes("max-height:min(76dvh,700px)"),
   "overlay fullscreen নয়: docked compact panel");
ok(css.includes("#vc-overlay.vc-details-mode{width:min(460px") &&
   css.includes(".vc-wrap{min-height:0"),
   "Details একই panel-এ, 100dvh screen নয়");
ok(!fabJs.includes('location.hash = "#/call/"'),
   "Call click hash বদলায় না: page অটুট");
ok(js.includes('aria-modal", "false"') &&
   !js.includes('aria-modal", "true"'),
   "non-modal panel: focus trap নেই, page ব্যবহারযোগ্য");
ok(js.includes("lastPageHash") &&
   js.includes('["completed", "declined", "missed", "failed"]'),
   "navigation-এ live call অটুট, শেষ call panel নিজে বন্ধ");
ok(js.includes('overlay.id = "vc-overlay"') &&
   js.includes('overlay.className = "vc-call-mode"') &&
   js.includes('overlay.className = "vc-details-mode"'),
   "presence contract: id + call/details class অপরিবর্তিত");

console.log("VOICE_CALL_FRONTEND_TEST_OK assertions=" + n +
  " chunkMs48=" + chunkMs48.toFixed(1) +
  " chunkMs44=" + chunkMs44.toFixed(1) +
  " playLeadMs=40 maxBacklogMs=12000");
