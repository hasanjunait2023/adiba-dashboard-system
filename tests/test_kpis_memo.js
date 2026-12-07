/* Perf (review loop): kpis(D) memo per synchronous pass — same result,
   computed once; cleared by microtask and at render() start. */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const data = { tasks: [{ task_key: "a", status: "চলছে" }, { task_key: "b", status: "blocked" }] };
const a = D.kpis(data), b = D.kpis(data);
assert.strictEqual(a, b, "same pass -> memoized object");
assert.deepStrictEqual(D.kpis(data, Date.now()), a, "explicit nowMs bypasses memo, same values");
(async () => {
  await null;
  data.tasks.push({ task_key: "c", status: "চলছে" });
  const c = D.kpis(data);
  assert.notStrictEqual(c, a, "new pass recomputes");
  assert.strictEqual(c.running, a.running + 1, "fresh after in-place patch");
  const i = js.indexOf("function render(){");
  assert(js.slice(i, i + 600).includes("kpisMemo=null"), "render clears memo");
  console.log("PASS kpis memo");
})().catch(e => { console.error(e); process.exit(1); });
