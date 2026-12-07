/* Perf O1 (review loop): Timeline renders the latest 120 tasks
   (chronological order kept) + "Show N older"; expansion persists. */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const T0 = Date.UTC(2026, 11, 1);
const mk = n => [...Array(n)].map((_, i) => ({ task_key: "T" + i,
  title: "Task " + i, status: "চলছে",
  created_at: new Date(T0 + i * 36e5).toISOString(),
  updated_at: new Date(T0 + i * 36e5).toISOString() }));
const rows = h => (h.match(/class="timeline-row"/g) || []).length;
const keys = h => [...h.matchAll(/data-task="(T\d+)"/g)].map(m => m[1]);

let h = D.pageTimeline({ tasks: mk(50) });
assert.strictEqual(rows(h), 50);
assert(!h.includes("data-tl-more"), "small: no pager");

const big = mk(500).reverse();            // payload order irrelevant
h = D.pageTimeline({ tasks: big });
assert.strictEqual(rows(h), 120, "latest page only");
const k = keys(h);
assert.strictEqual(k[0], "T380"); assert.strictEqual(k[119], "T499");
assert(h.includes("Showing latest 120 of 500") && h.includes("Show 240 older"));

assert.strictEqual(D.nextTimelineVisible(0, 500), 360);
assert.strictEqual(D.nextTimelineVisible(360, 500), 500);
assert.strictEqual(D.nextTimelineVisible(500, 500), 120, "collapse");
D.state.timelineVisible = 500;
h = D.pageTimeline({ tasks: big });
assert.strictEqual(rows(h), 500); assert(h.includes("Show latest 120 only"));
assert.strictEqual(keys(h)[0], "T0", "oldest first when fully expanded");
D.state.timelineVisible = 0;
assert(!/left:-|width:-/.test(h), "no negative bar geometry");
console.log("PASS timeline paging");
