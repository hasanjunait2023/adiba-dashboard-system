// Exercise the actual refresh path with a deterministic clock and changing snapshots.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const file = process.argv[2] || path.join(__dirname, "../api/dashboard.js");

async function run() {
  let now = 30000, nextTimer = 0, version = 0, reads = 0;
  const timers = new Map(), paints = [];
  const context = vm.createContext({
    console, Date: class extends Date { static now() { return now; } },
    setTimeout(fn, delay) {
      const id = ++nextTimer;
      timers.set(id, {fn, at: now + delay});
      return id;
    },
    clearTimeout: id => timers.delete(id),
    localStorage: {getItem: () => null, setItem() {}, removeItem() {}},
    fetch: async url => {
      if (url === "/api/v1/preferences") reads++;
      return {ok: true, json: async () => url === "/api/v1/preferences"
        ? {items: {}} : {tasks: [{task_key: "x", progress_pct: version}]}};
    },
    record: value => paints.push([now, value])
  });
  const evaluate = source => vm.runInContext(source, context);
  evaluate(fs.readFileSync(file, "utf8"));
  context.document = {hidden: false, querySelector: () => null};
  evaluate('render=()=>record(state.data.tasks[0].progress_pct); markVisibleChatRead=()=>{}; pushResyncQuiet=()=>{};');
  function advance(target) {
    for (;;) {
      const entry = [...timers].sort((a,b) => a[1].at-b[1].at)[0];
      if (!entry || entry[1].at > target) break;
      const [id, timer] = entry;
      timers.delete(id); now = timer.at; timer.fn();
    }
    now = target;
  }
  await evaluate("loadData()");
  const bootReads = reads;
  paints.length = 0;
  evaluate("lastScrollAt=Date.now()");
  version++;
  await evaluate("loadData()");
  for (let i=0; i<16; i++) {
    advance(now + 50);
    evaluate("lastScrollAt=Date.now()");
  }
  const midGesture = paints.length;
  version++;
  await evaluate("loadData()");
  advance(now + 200);
  console.log({bootReads, midGesture, finalPaints: paints.slice()});
  assert.equal(bootReads, 1);
  assert.equal(midGesture, 0);
  assert.deepEqual(paints, [[30980, 2]]);
  paints.length = 0;
  evaluate("lastScrollAt=Date.now()");
  version++;
  await evaluate("loadData()");
  for (let i=0; i<32; i++) {
    advance(now + 50);
    evaluate("lastScrollAt=Date.now()");
  }
  assert.deepEqual(paints, [[32500, 3]]);
}
run().catch(err => { console.error(err); process.exitCode = 1; });
