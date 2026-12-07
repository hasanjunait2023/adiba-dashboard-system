/* Perf O1 (review loop): non-done kanban columns render the first
   KCOL_PAGE_SIZE cards + "Show N more"; badge total unchanged;
   expansion persists per column/filter across live re-renders. */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const N = D.KCOL_PAGE_SIZE;
assert.strictEqual(N, 40);
const mk = n => [...Array(n)].map((_, i) => ({ task_key: "T" + i,
  title: "Task " + i, status: "চলছে", gate: "none", device: "new_vps",
  updated_at: new Date(Date.UTC(2026, 11, 7) - i * 6e4).toISOString(),
  created_at: "2026-12-06T00:00:00Z" }));
const cards = h => (h.match(/class="kcard/g) || []).length;

const small = mk(N);
let h = D.kanbanColumnCardsHtml("running", small, small);
assert.strictEqual(cards(h), N, "<= page size: all cards, no pager");
assert(!h.includes("data-kcol-more"));

const big = mk(166);
h = D.kanbanColumnCardsHtml("blocked", big, big);
assert.strictEqual(cards(h), N, "first page only");
assert(h.includes('data-kcol-total="166"') && h.includes("Show 80 more"));
assert(h.indexOf('data-task="T0"') > -1 && h.indexOf('data-task="T40"') === -1,
  "latest-first order kept, page boundary exact");
const ctx = JSON.parse(h.match(/data-kcol-context="([^"]+)"/)[1]
  .replace(/&quot;/g, '"').replace(/&#34;/g, '"'));
assert.strictEqual(ctx[0], "blocked");

assert.strictEqual(D.nextKcolVisibleCount(undefined, 166), 120);
assert.strictEqual(D.nextKcolVisibleCount(120, 166), 166);
assert.strictEqual(D.nextKcolVisibleCount(166, 166), N, "all shown -> collapse");

D.state.kcolVisible[JSON.stringify(ctx)] = 166;
h = D.kanbanColumnCardsHtml("blocked", big, big);
assert.strictEqual(cards(h), 166, "expansion persists across re-render");
assert(h.includes("Show less"));
D.state.kcolVisible = {};

assert(js.includes("kanbanColumnCardsHtml(c.state,items,D.tasks)"),
  "pageKanban uses the pager");
assert(/closest\("\[data-kcol-more\]"\)/.test(js), "click handler wired");
console.log("PASS kanban column paging");
