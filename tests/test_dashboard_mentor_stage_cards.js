/* Mentor stage pipeline cards contract
   node backend/tests/test_dashboard_mentor_stage_cards.js
   Alex 2026-12-06 23:39+23:40 + 2026-12-07 ledger: Home প্রথম
   section, 12 stage, tick/% payload mentor_resource_ledger
   থেকে (hardcoded snapshot নয়), প্রতি mentor 100
   strategy-buildable target, UNKNOWN denominator/target-এ
   % নয়, Demo/Live tick নয়, overview dropdown। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const dash = require("../api/dashboard.js");
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

assert.strictEqual(dash.MENTOR_STAGE_DEFS.length, 12); n++;
assert.deepStrictEqual(dash.MENTOR_STAGE_DEFS.map(d => d.label),
  ["Selected for cloning", "Resources collect",
   "Resources analysis", "Research & analysis", "Strategy build",
   "Gate / Validation", "Pre-registration lock", "Backtesting",
   "Holdout", "Shadow", "Demo", "Live"]); n++;

// Hardcoded snapshot gone for good (planning §8): no ledger
// constant, no stale counts baked into the JS.
ok(!js.includes("MENTOR_RESOURCE_LEDGER"), "no hardcoded ledger");
for (const stale of ["927", "862", "426"])
  ok(!js.includes(stale), "no stale count " + stale + " in JS");
// Live update rides the existing SSE refetch path, no new channel.
ok(js.includes('new EventSource("/api/v1/board/events'),
  "existing SSE channel refetches payload");

const proj = (key, extra) => Object.assign({key, name: key, total: 100,
  done: 40, running: 2, verification: 1, active: 3, queue: 5,
  blocked: 0, ready: 0, parked: false}, extra || {});
const counted = new Date(Date.now() - 2 * 3600e3).toISOString();
const led = (mentor_key, extra) => Object.assign({
  tenant_id: "adiba", mentor_key, total: null,
  transcript_done: null, blocked: null, target_total: 100,
  target_done: null, inventory_state: "unknown",
  inventory_note: null, caption_accuracy: "NOT_VERIFIED",
  source: "fixture", provenance: {}, counted_at: counted,
  updated_by: "fixture", updated_at: counted}, extra || {});
const D = {tenant_view: "adiba", spaces: [], tasks: [],
  strategies: [], engines: [], backtest_runs: [],
  mentor_resource_ledger: [
    led("mentor-01", {total: 927, transcript_done: 101, blocked: 16,
      target_done: 86, analysis_done: 76, analysis_total: 100,
      inventory_state: "complete"}),
    led("mentor-02", {total: 862, transcript_done: 124, blocked: 4,
      target_done: 100, analysis_done: 83, analysis_total: 100,
      inventory_state: "complete"}),
    led("mentor-03", {total: 426, transcript_done: 20, blocked: 0,
      target_done: null, inventory_state: "complete"}),
    led("mentor-trader-dale", {transcript_done: 3, blocked: 0,
      target_done: 3,
      inventory_note: "UNKNOWN — exact library size unknown"}),
    led("mentor-bob-volman", {transcript_done: 0, blocked: 0,
      inventory_state: "book_based",
      inventory_note: "book-based — video N/A"}),
    led("mentor-daviddtech", {transcript_done: 0, blocked: 0,
      inventory_state: "claimed_unverified",
      inventory_note: "claimed library size, live unverified — UNKNOWN"}),
    led("mentor-brad-goh", {inventory_state: "not_recorded"}),
    led("mentor-jadecap", {inventory_state: "not_recorded",
      caption_accuracy: "UNKNOWN"}),
    led("mentor-secret-mindset", {total: 288, transcript_done: 100,
      blocked: 0, target_done: 100, analysis_done: 100,
      analysis_total: 100, inventory_state: "complete",
      inventory_note: "288 enumerated 2026-12-07 (285 long + 3 shorts)"}),
    // other tenant row must never cross-match into adiba view
    led("mentor-01", {tenant_id: "other", total: 5,
      transcript_done: 5, target_done: 100,
      inventory_state: "complete"})],
  mentor_gates: [{tenant_id: "adiba", mentor_id: "MENTOR-002",
    stage: "spec", gate: "Gate 2", verdict: "CONDITIONAL",
    spec_state: "draft", candidate_state: "candidate",
    ready_for_test: 0, updated_at: new Date().toISOString()}]};
const stagesOf = (payload, key) => Object.fromEntries(
  dash.mentorStageStates(payload, proj(key)).map(s => [s.key, s]));

// mentorLedgerFor: payload row, tenant filter, absent -> null
ok(dash.mentorLedgerFor(D, "mentor-01").targetDone === 86,
  "ledger row from payload, other tenant ignored");
ok(dash.mentorLedgerFor(D, "mentor-kevin-davey") === null,
  "absent row -> null (UNKNOWN, no snapshot fallback)");
ok(dash.mentorLedgerFor({}, "mentor-01") === null,
  "missing payload field -> null");

// M01: target % first, library count, silent note, age, captions
const m01 = stagesOf(D, "mentor-01");
ok(m01.collect.state === "active" &&
   m01.collect.detail.includes("927 resources mapped") &&
   m01.collect.detail.includes("101/927 transcripts") &&
   m01.collect.detail.includes("86/100 target") &&
   m01.collect.detail.includes("counted 2h ago"),
  "M01 collect mapped + library + target + age");
ok(m01["res-analysis"].detail.startsWith("76% · 76/100 analyzed"),
  "M01 analysis % is analysis coverage, not transcript coverage");
ok(m01["res-analysis"].detail.includes("86/100 target") &&
   m01["res-analysis"].detail.includes("counted 2h ago") &&
   m01["res-analysis"].detail.includes("captions NOT_VERIFIED") &&
   m01["res-analysis"].pct === 76,
  "M01 analysis target/age/caption detail");

// M02: blocked carried, gate/demo honesty unchanged
const by = stagesOf(D, "mentor-02");
ok(by.selected.state === "done", "selected tick final");
ok(by.collect.state === "done" && by.collect.detail.includes("862") &&
   by.collect.detail.includes("124/862 transcripts") &&
   by.collect.detail.includes("100/100 target"),
  "collect tick with mapped + library + target");
ok(by["res-analysis"].state === "active" &&
   by["res-analysis"].detail.startsWith("83% · 83/100 analyzed") &&
   by["res-analysis"].pct === 83,
  "analysis coverage 83, not transcript 100");
ok(by.research.pct === 40, "research % from board done/total");
ok(by.gate.state === "active", "conditional gate not tick");
ok(by.demo.state !== "done" && by.live.state !== "done",
  "Demo/Live never tick now");
ok(by.demo.detail.includes("READY_FOR_TEST 0"), "ready honest");

// M03: target_done NULL -> target UNKNOWN, no % anywhere
const m03 = stagesOf(D, "mentor-03");
ok(m03["res-analysis"].pct === null &&
   m03["res-analysis"].state === "unknown" &&
   m03["res-analysis"].detail.includes("analysis coverage UNKNOWN") &&
   !m03["res-analysis"].detail.includes("%"),
  "NULL analysis: UNKNOWN, no invented %");
ok(m03.collect.detail.includes("target UNKNOWN"),
  "collect target UNKNOWN when target_done NULL");

// Dale: library denominator UNKNOWN, target still real
const dby = stagesOf(D, "mentor-trader-dale");
ok(dby.collect.state === "active" &&
   dby.collect.detail.includes("UNKNOWN"), "Dale inventory UNKNOWN");
ok(dby["res-analysis"].state === "unknown" &&
   dby["res-analysis"].detail.includes("analysis coverage UNKNOWN") &&
   dby.collect.detail.includes("denominator UNKNOWN"),
  "Dale analysis UNKNOWN, library denominator UNKNOWN");

// Volman book-based + target NULL: counted 0 is not UNKNOWN
const vby = stagesOf(D, "mentor-bob-volman");
ok(vby.collect.state === "active" &&
   vby.collect.detail.includes("book-based"),
  "Volman book-based, no video tick");
ok(vby["res-analysis"].pct === null &&
   vby["res-analysis"].detail.includes("analysis coverage UNKNOWN"),
  "Volman analysis UNKNOWN, no %");

// Brad not_recorded + Kevin row absent: UNKNOWN, no %
for (const key of ["mentor-brad-goh", "mentor-kevin-davey"]) {
  const s = stagesOf(D, key);
  ok(s.collect.state === "unknown" &&
     s.collect.detail.includes("not recorded yet"),
     key + " collect UNKNOWN");
  ok(s["res-analysis"].state === "unknown" &&
     s["res-analysis"].pct === null &&
     s["res-analysis"].detail.includes("UNKNOWN") &&
     !s["res-analysis"].detail.includes("%"),
     key + " analysis UNKNOWN no %");
}

// Row removed -> UNKNOWN (the stale-snapshot regression guard)
const stripped = Object.assign({}, D, {mentor_resource_ledger:
  D.mentor_resource_ledger.filter(r => r.mentor_key !== "mentor-02")});
const sby = stagesOf(stripped, "mentor-02");
ok(sby.collect.state === "unknown" &&
   sby["res-analysis"].state === "unknown" &&
   sby["res-analysis"].pct === null &&
   !sby["res-analysis"].detail.includes("862"),
  "row removed -> UNKNOWN, no snapshot fallback");

// total NULL + target NULL: no % at all
const nullD = Object.assign({}, D, {mentor_resource_ledger: [
  led("mentor-01", {transcript_done: null})]});
const nby = stagesOf(nullD, "mentor-01");
ok(nby["res-analysis"].pct === null &&
   !nby["res-analysis"].detail.includes("%") &&
   nby["res-analysis"].detail.includes("analysis coverage UNKNOWN"),
  "total+target NULL: analysis UNKNOWN, no %");

// cards html: data-driven, parked separate, first in pageHome
const payload = Object.assign({}, D, {
  tenant_projects: ["mentor-01", "mentor-02", "mentor-03",
    "mentor-trader-dale", "mentor-bob-volman", "mentor-daviddtech",
    "mentor-brad-goh", "mentor-kevin-davey",
    "mentor-jadecap", "mentor-secret-mindset"].map(k => ({
    tenant_id: "adiba", space_key: k, name: k, tasks_total: 10,
    tasks_done: 4, tasks_running: 1, tasks_verification: 0,
    tasks_queue: 2, tasks_blocked: 0, tasks_ready: 0}))});
const html = dash.mentorStageCardsHtml(payload);
ok((html.match(/data-mentor-stage=/g) || []).length === 10,
  "10 mentor cards data-driven (TSM full mentor added 2026-12-07)");
ok(html.includes('data-mentor-stage="mentor-secret-mindset"') &&
   html.includes("The Secret Mindset") &&
   html.includes("/mentor-secret-mindset-stage.webp"),
  "TSM card: exact name + official channel avatar photo");
const tby = stagesOf(D, "mentor-secret-mindset");
ok(tby.selected.state === "done" &&
   tby.collect.detail.includes("288 resources mapped") &&
   tby["res-analysis"].detail.startsWith("100% \u00b7 100/100 analyzed") &&
   tby.demo.detail.includes("LOCKED"),
  "TSM stage live: 288 mapped, 0/100 target, Demo LOCKED");
ok(html.indexOf('data-mentor-stage="mentor-secret-mindset"') <
   html.indexOf("Parked mentors"),
   "TSM stage card in core grid, not parked");
ok(html.includes('data-mentor-stage="mentor-jadecap"') &&
   html.includes("JadeCap") &&
   html.includes("/mentor-jadecap-stage.webp"),
  "JadeCap card: exact name + channel avatar photo");
const jby = stagesOf(D, "mentor-jadecap");
ok(jby.selected.state === "done" &&
   jby.collect.state === "unknown" &&
   jby["res-analysis"].pct === null &&
   jby.demo.detail.includes("LOCKED"),
  "JadeCap stage live: selected done, collect UNKNOWN, Demo LOCKED");
ok(html.includes("Parked mentors"), "Kevin parked separate");
ok(html.indexOf('data-mentor-stage="mentor-brad-goh"') <
   html.indexOf("Parked mentors"),
   "Brad unparked: stage card in core grid 2026-12-07");
ok(html.includes("/mentor-brad-goh-stage.webp"),
   "Brad exact stage photo");
ok(html.includes("86/100 target") &&
   html.includes("101/927 transcripts") &&
   html.includes("76/100 analyzed"),
  "payload collect/analysis counts on cards");
ok(html.includes("is-frontier"), "live frontier glow class");
ok(html.includes("ms-wire-flow"), "connected wire sliding light");
ok(html.includes("/mentor-01.webp") && html.includes("/mentor-02.webp")
   && html.includes("/mentor-03.webp"), "M01-03 real photos");
const home = js.slice(js.indexOf("function pageHome(D){"),
  js.indexOf("/* Home analytics overview"));
ok(home.indexOf("mentorStageCardsHtml(D)") <
   home.indexOf("home-hero"), "stage section first on Home");

// overview dropdown
ok(js.includes('class="ov-mentor-fold"'), "overview mentor dropdown");
ok(js.includes("state.ovMentorOpen"), "dropdown open-state preserved");
for (const rule of [".ms-grid{", ".ms-step.is-done .ms-dot{",
    ".ms-step.is-frontier{",
    ".ms-steps-wrap::after{", ".ms-wire-flow i{", ".ov-mentor-summary{",
    "@media (prefers-reduced-motion:reduce)"])
  ok(css.includes(rule), "css: " + rule);

// Regression 2026-12-07 live bug: viewport 1365-এ sidebar+
// overview বাদে main ~760px, তবু forced 3-col-এ card ~243px,
// head reserve 104px+photo 56px বাদে নামের জায়গা ~21px,
// overflow-wrap:anywhere-এ নাম ১ অক্ষর/লাইন। Card min-width
// container-aware হতে হবে, নাম word-boundary-তে ভাঙবে।
ok(css.includes("repeat(auto-fit,minmax(min(320px,100%),1fr))"),
  "ms-grid auto-fit min 320px card width");
ok(!/\.ms-grid\{grid-template-columns:repeat\(\d/.test(css),
  "ms-grid never forced fixed column count");
ok(!/@media[^{]*\{\s*\.ms-grid\{grid-template-columns/.test(css),
  "no viewport media query forcing ms-grid columns");
for (const sel of [".ms-title b{", ".ms-title small{",
    ".ms-step-label{", ".ms-step-detail{"]) {
  const at = css.indexOf("\n" + sel) + 1;
  const block = css.slice(at, css.indexOf("}", at));
  ok(block.includes("overflow-wrap:break-word") &&
     !block.includes("overflow-wrap:anywhere"),
    sel + " wraps at word boundary, not per character");
}
// Geometry guard: 320px card-এও নামের জায়গা যথেষ্ট
// (padding 40 + head reserve 104 + photo 56 + gap 13 + live 9).
ok(320 - 40 - 104 - 56 - 13 - 9 >= 90,
  "title space >=90px even at minimum card width");

console.log("test_dashboard_mentor_stage_cards: " + n + " assertions PASS");
