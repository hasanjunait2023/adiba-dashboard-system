/* Perf review loop: parkedReason same-title index must be exactly
   equivalent to the old O(n) per-card scan, and never stale after an
   in-place pool patch (index lives one synchronous pass only). */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const norm = s => String(s || "").trim().toLowerCase();
function refDuplicate(t, pool) {           // old algorithm, duplicate rule
  const title = String(t.title || ""), key = String(t.task_key || "");
  const same = title ? pool.filter(o => o && norm(o.title) === norm(title)) : [];
  return same.some(o => o.task_key !== key && o.status !== "parked" &&
    o.status !== "সম্পন্ন") || same.length >= 3;
}
let seed = 7;
const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const titles = ["Site monitor", " site MONITOR ", "Backtest A", "Backtest B",
  "Unique x", "", "Deploy check", "deploy check"];
const sts = ["parked", "parked", "চলছে", "সম্পন্ন", "todo", "blocked"];
for (let round = 0; round < 20; round++) {
  const pool = [...Array(60 + rnd(200))].map((_, i) => ({
    task_key: "K" + round + "-" + i, title: titles[rnd(titles.length)],
    status: sts[rnd(sts.length)], gate: "none", origin: "manual" }));
  pool.push(null);
  for (const t of pool) {
    if (!t || t.status !== "parked") continue;
    const got = D.parkedReason(t, pool) === "duplicate";
    assert.strictEqual(got, refDuplicate(t, pool),
      `round ${round} ${t.task_key} "${t.title}"`);
  }
}
(async () => {
  const pool = [
    { task_key: "a", title: "Solo job", status: "parked", gate: "none" },
    { task_key: "b", title: "Other", status: "চলছে", gate: "none" }];
  assert.notStrictEqual(D.parkedReason(pool[0], pool), "duplicate");
  await null;                                  // next pass
  pool[1].title = "solo JOB";                  // in-place delta patch
  assert.strictEqual(D.parkedReason(pool[0], pool), "duplicate",
    "index rebuilt after in-place patch");
  console.log("PASS parkedReason same-title index equivalence");
})().catch(e => { console.error(e); process.exit(1); });
