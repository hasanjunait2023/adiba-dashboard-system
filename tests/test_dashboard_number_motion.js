/* Number motion contract — node backend/tests/test_dashboard_number_motion.js
   Alex 2026-12-06 22:04: reload static->jump নয়; সব number count-up/
   tween motion-এ, live change-এ আগের মান থেকে, শেষ মান exact truth। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const dash = require("../api/dashboard.js");
const {parseAnimatedNumber, formatAnimatedNumber,
  numberMotionDuration, numberMotionValueAt,
  numberMotionAdvance, numberMotionValueElapsed,
  NUMBER_MOTION_SELECTOR} = dash;

// --- format parse: comma / decimal / % / negative / money / suffix ---
let p = parseAnimatedNumber("1,234");
assert.strictEqual(p.value, 1234); assert.strictEqual(p.grouped, true);
assert.strictEqual(formatAnimatedNumber(500, p), "500");
assert.strictEqual(formatAnimatedNumber(1234, p), "1,234");
p = parseAnimatedNumber("-$1,234.56");
assert.strictEqual(p.value, -1234.56); assert.strictEqual(p.decimals, 2);
assert.strictEqual(formatAnimatedNumber(-600, p), "-$600.00");
assert.strictEqual(formatAnimatedNumber(0, p), "-$0.00");
p = parseAnimatedNumber("12.5%");
assert.strictEqual(p.value, 12.5);
assert.strictEqual(formatAnimatedNumber(6.25, p), "6.3%");
p = parseAnimatedNumber("1.25R");
assert.strictEqual(formatAnimatedNumber(0.5, p), "0.50R");
p = parseAnimatedNumber("99+");
assert.strictEqual(p.value, 99);
assert.strictEqual(formatAnimatedNumber(40, p), "40+");
p = parseAnimatedNumber("123.4 ms");
assert.strictEqual(formatAnimatedNumber(60, p), "60.0 ms");
p = parseAnimatedNumber("-7");
assert.strictEqual(p.value, -7);
assert.strictEqual(formatAnimatedNumber(-3, p), "-3");
p = parseAnimatedNumber("0");
assert.strictEqual(p.value, 0, "zero animates too (old code skipped <=0)");

// --- non-numbers never animate (truth text untouched) ---
for (const t of ["LOCKED", "—", "$500K / 6 months", "UNKNOWN",
                 "12:30", "1,2", "", "Done2", "3 of 5"])
  assert.strictEqual(parseAnimatedNumber(t), null, "skip: " + t);

// --- duration: calm premium, delta-scaled, bounded ---
assert.strictEqual(numberMotionDuration(5, 5, true), 0);
assert(numberMotionDuration(0, 100, true) >= 850);
assert(numberMotionDuration(0, 100000, true) <= 1150);
assert.strictEqual(numberMotionDuration(10, 11, false), 380);
assert(numberMotionDuration(10, 500, false) > 380);
assert(numberMotionDuration(10, 500, false) <= 820);

// --- tween value + retarget mid-flight (no jump, exact final) ---
const dur = numberMotionDuration(0, 100, true);
assert.strictEqual(numberMotionValueAt(0, 100, 1000, dur, 1000), 0);
assert.strictEqual(numberMotionValueAt(0, 100, 1000, dur, 1000 + dur), 100);
assert.strictEqual(numberMotionValueAt(0, 100, 1000, dur, 99999), 100);
const mid = numberMotionValueAt(0, 100, 1000, dur, 1400);
assert(mid > 0 && mid < 100, "mid-flight value between");
// fresh data arrives mid-flight: retarget from displayed mid -> 130
const dur2 = numberMotionDuration(mid, 130, false);
assert.strictEqual(numberMotionValueAt(mid, 130, 1400, dur2, 1400), mid,
  "retarget starts exactly at displayed value — no jump");
assert.strictEqual(
  numberMotionValueAt(mid, 130, 1400, dur2, 1400 + dur2), 130,
  "retarget lands exactly on new truth");
// monotonic ease-out
let prev = -1;
for (let t = 0; t <= dur; t += 50) {
  const v = numberMotionValueAt(0, 100, 0, dur, t);
  assert(v >= prev && v <= 100); prev = v;
}

// --- selector covers all number surfaces, not only .grid.kpis ---
for (const sel of [".kpi .num", ".truth-metric .num", ".auto-stat .num",
                   ".today-chip-num", ".ov-stat b", "nav.side .cnt",
                   ".kcol .cnt"])
  assert(NUMBER_MOTION_SELECTOR.includes(sel), "selector: " + sel);

// --- wiring contract ---
assert(js.indexOf("captureNumberSnapshot();") <
       js.indexOf("if(!regionSwapped) appEl.innerHTML=sprite+html;"),
  "snapshot captured before innerHTML swap");
assert(js.includes("applyNumberMotion(routeChanged);"),
  "route=count-up, same-route=tween");
assert(!js.includes("parseInt(el.textContent,10)"),
  "old parseInt count-up gone");
assert(js.includes("numMotion.active") &&
       js.includes("requestAnimationFrame(numberMotionTick)"),
  "one shared rAF animator");
assert(js.includes("document.hidden") &&
       js.includes('addEventListener("visibilitychange"') &&
       js.includes("finishNumberMotion"),
  "hidden tab: finish to truth, no wasted work");
assert(js.includes("reducedMotion||"), "reduced-motion instant truth");
assert(js.includes("el.textContent=tw.parsed.exact"),
  "final frame is exact board text");
assert(js.includes('el.setAttribute("aria-label",parsed.exact.trim())'),
  "screen reader gets final truth, not tween noise");
assert(css.includes(".num-motion") &&
       css.includes("font-variant-numeric:tabular-nums"),
  "tabular digits, no layout shift");

// --- regression Alex 2026-12-06 22:25: stuck at 130 then jump ---
// Wall-clock tween jumped when a frame was blocked past duration.
// Frame-capped elapsed: a 5s block advances at most 50ms, value
// continues smoothly from ~130, never straight to final.
{
  const tw = {elapsed: 0, last: 1000, dur: 1100};
  // normal frames to ~130 of 1031
  let now = 1000, v = 0;
  while (v < 130 && now < 3000) {
    now += 16; numberMotionAdvance(tw, now);
    v = numberMotionValueElapsed(0, 1031, tw.elapsed, tw.dur);
  }
  assert(v >= 130 && v < 400, "reached ~130 zone: " + v);
  const beforeBlock = v, elapsedBefore = tw.elapsed;
  now += 5000; // main thread blocked 5s (heavy render)
  numberMotionAdvance(tw, now);
  assert(tw.elapsed - elapsedBefore <= 50,
    "blocked frame capped at 50ms, not 5000ms");
  v = numberMotionValueElapsed(0, 1031, tw.elapsed, tw.dur);
  assert(v > beforeBlock && v < 1031,
    "after block: smooth continue, no jump to final: " + v);
  // then normal frames land exactly on truth, monotonic
  let prev = v;
  while (tw.elapsed < tw.dur) {
    now += 16; numberMotionAdvance(tw, now);
    v = numberMotionValueElapsed(0, 1031, tw.elapsed, tw.dur);
    assert(v >= prev && v <= 1031, "monotonic to truth");
    prev = v;
  }
  assert.strictEqual(v, 1031, "exact final truth");
  // stagger: negative elapsed shows from-value
  assert.strictEqual(numberMotionValueElapsed(0, 500, -200, 900), 0);
}
assert(js.includes("numMotion.byKey") &&
       js.includes("carry?prev.elapsed"),
  "re-render carries tween progress, no duration restart crawl");
assert(js.includes('querySelectorAll(".pill,.badge,.hint")'),
  "stable key: dynamic pill text stripped, snapshot cannot miss");

console.log("NUMBER_MOTION_TEST_OK");
