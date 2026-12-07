/* Perf R30 (review loop): Needs Action page renders the first 40 rows
   + "Show N more"; critical rows are never hidden; heading count stays
   the full total; click handler re-renders and keeps focus. */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const mk = (n, sev) => [...Array(n)].map((_, i) => ({ id: sev + i,
  title: "Item " + sev + i, severity: sev, kind: "stale_task",
  owner: "Ops", nextAction: "check", ageMs: 6e4 }));
const rows = h => (h.match(/class="att-row /g) || []).length;

let h = D.attentionListHtml(mk(40, "high"), "queue");
assert.strictEqual(rows(h), 40, "<= page size: all rows");
assert(!h.includes("data-att-more"), "no pager when it all fits");

const q = [...mk(5, "critical"), ...mk(100, "high"), ...mk(90, "medium")];
h = D.attentionListHtml(q, "queue");
assert.strictEqual(rows(h), 40, "first page only");
assert(h.includes("Show 80 more") && h.includes("155 hidden"));
assert(h.includes('data-att-total="195"') && h.includes('data-att-shown="40"'));
assert((h.match(/sev-critical/g) || []).length >= 5, "criticals in first page");

/* More criticals than a page: all of them stay visible. */
const many = [...mk(55, "critical"), ...mk(30, "high")];
assert.strictEqual(D.attentionVisibleCount(many, 0), 55, "criticals never hidden");
assert.strictEqual(rows(D.attentionListHtml(many, "queue")), 55);

/* Step / collapse. */
assert.strictEqual(D.nextAttentionVisible(40, 195), 120);
assert.strictEqual(D.nextAttentionVisible(120, 195), 195);
assert.strictEqual(D.nextAttentionVisible(195, 195), 40, "collapse");
assert.strictEqual(D.nextAttentionVisible(undefined, 195), 120);

/* Page wiring: queue/snoozed/acked all go through the pager. */
const page = js.slice(js.indexOf("function pageAlerts"), js.indexOf("function pageAudit"));
for (const k of ["queue", "snoozed", "acked"])
  assert(page.includes(`attentionListHtml(${k === "queue" ? "q" : k},"${k}")`), k);
assert(!/\.map\(attentionRow\)/.test(page), "no unpaged list on Alerts page");
assert(js.includes('closest("[data-att-more]")') && js.includes("attVisible:{}"),
  "click handler + state");
console.log("attention paging: PASS");
