/* Kanban/Mama Done recent-10 test.
   Alex 2026-12-05 18:17 +06: Done column-এ recent 10, বাকি
   dropdown/Show more-এ; সব একসাথে নয়।
   Run: node backend/tests/test_dashboard_done_recent10.js */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

const iso = mins => new Date(Date.parse("2026-12-05T12:00:00Z") - mins * 60000).toISOString();
const doneTask = (n, mins, extra = {}) => ({
  task_key: `done-${String(n).padStart(2, "0")}`,
  title: `Done task ${n}`,
  status: "সম্পন্ন",
  assignee_team: "Frontend Team",
  assignee_agent: "Frontend Team",
  device: "new_vps",
  gate: n % 2 ? "mama" : "none",
  priority: "normal",
  progress_pct: 100,
  evidence_link: "proof",
  created_at: iso(mins + 100),
  updated_at: iso(mins),
  completed_at: iso(mins),
  receipts: 1,
  open_blockers: 0,
  ...extra,
});

// Deliberately shuffled: sort must use completed_at, not payload order.
const done = Array.from({length: 25}, (_, i) => doneTask(i + 1, (i + 1) * 10)).reverse();
const sorted = D.sortDoneTasks(done);
assert.deepStrictEqual(sorted.slice(0, 3).map(t => t.task_key),
  ["done-01", "done-02", "done-03"], "recent completed first");
assert.strictEqual(sorted[24].task_key, "done-25", "oldest completed last");

// Missing/invalid completed_at falls back to updated_at, then created_at.
const fallback = D.sortDoneTasks([
  doneTask(91, 500, {completed_at: null, updated_at: iso(5)}),
  doneTask(92, 1, {completed_at: "not-a-date", updated_at: null, created_at: iso(2)}),
  doneTask(93, 3),
]);
assert.deepStrictEqual(fallback.map(t => t.task_key),
  ["done-92", "done-93", "done-91"], "timestamp fallback order");

const countCards = html => (html.match(/class="kcard/g) || []).length;
const data = {
  tasks: [
    ...done,
    {task_key: "run-1", title: "Running task", status: "চলছে",
     assignee_team: "Frontend Team", device: "new_vps", gate: "mama",
     progress_pct: 40, created_at: iso(30), updated_at: iso(1),
     receipts: 1, open_blockers: 0},
  ],
  spaces: [], teams: [], tenants: [],
};

// Kanban: 10 done + 1 running initially; total done badge remains 25.
let html = D.pageKanban(data);
assert.strictEqual(countCards(html), 11, "kanban initial cards = 10 done + running");
assert.ok(html.includes('data-done-total="25"'), "kanban total badge data");
assert.ok(html.includes("Showing 10 of 25"), "kanban showing count");
assert.ok(html.includes("Show 10 more"), "kanban next page label");
assert.ok(html.includes("15 older"), "kanban older count");
assert.ok(html.indexOf("Done task 1") < html.indexOf("Done task 10"),
  "kanban recent order in DOM");
assert.ok(!html.includes("Done task 11"), "kanban 11th done hidden initially");

// State transition helper is the same logic click handler uses.
assert.strictEqual(D.nextDoneVisibleCount(10, 25), 20, "show more page 2");
assert.strictEqual(D.nextDoneVisibleCount(20, 25), 25, "show more final page");
assert.strictEqual(D.nextDoneVisibleCount(25, 25), 10, "show less resets to 10");
assert.strictEqual(D.nextDoneVisibleCount(10, 7), 10, "small column stays capped by total");

// Mama Queue: only odd-numbered tasks are Mama-gate (13 done), still 10 first.
html = D.pageMama(data);
assert.strictEqual(countCards(html), 11, "mama initial cards = 10 done + running");
assert.ok(html.includes('data-done-total="13"'), "mama total badge data");
assert.ok(html.includes("Showing 10 of 13"), "mama showing count");
assert.ok(html.includes("Show 3 more"), "mama final page label");
assert.ok(!html.includes("Done task 21"), "mama older done hidden initially");

// Exactly 10 or fewer: no disclosure button.
const small = {tasks: done.slice(0, 10), spaces: [], teams: [], tenants: []};
html = D.pageKanban(small);
assert.strictEqual(countCards(html), 10, "small done column shows all 10");
assert.ok(!html.includes("data-done-more"), "no show-more at exactly 10");

// Expanded states render the next page, then Show less at the end.
D.state.doneVisible[D.doneContextKey("kanban")] = 20;
html = D.pageKanban(data);
assert.strictEqual(countCards(html), 21, "kanban page 2 = 20 done + running");
assert.ok(html.includes("Showing 20 of 25"), "kanban page 2 count");
assert.ok(html.includes("Show 5 more"), "kanban final page label");
D.state.doneVisible[D.doneContextKey("kanban")] = 25;
html = D.pageKanban(data);
assert.strictEqual(countCards(html), 26, "kanban all done expanded");
assert.ok(html.includes("Show less"), "kanban show less at end");
delete D.state.doneVisible[D.doneContextKey("kanban")];

// Exactly 11: one older card behind the disclosure.
const eleven = {tasks: done.slice(0, 11), spaces: [], teams: [], tenants: []};
html = D.pageKanban(eleven);
assert.strictEqual(countCards(html), 10, "11 done shows recent 10");
assert.ok(html.includes("Show 1 more"), "11 done one more label");

// Filter contexts cannot collide through delimiter characters.
D.state.kanbanFilter = {project: "a|b", team: "c", device: "", gate: ""};
const keyA = D.doneContextKey("kanban");
D.state.kanbanFilter = {project: "a", team: "b|c", device: "", gate: ""};
assert.notStrictEqual(keyA, D.doneContextKey("kanban"),
  "filter context keys are collision-safe");
D.state.kanbanFilter = {project: "", team: "", device: "", gate: ""};

// Interaction/accessibility contract.
assert.ok(js.includes('closest("[data-done-more]")'), "click handler wired");
assert.ok(D.pageKanban(data).includes('id="done-more-kanban"'),
  "stable button id for SSE focus restore");
assert.ok(D.pageMama(data).includes('id="done-more-mama"'),
  "stable mama button id");
assert.ok(D.pageKanban(data).includes("Showing 10 of 25 done tasks"),
  "button aria-label carries showing count");
assert.ok(js.includes("aria-expanded"), "aria-expanded present");
assert.ok(js.includes("aria-controls"), "aria-controls present");
assert.ok(js.includes("doneVisible"), "expansion state preserved in state");
assert.ok(css.includes(".done-more-btn"), "disclosure button css");
assert.ok(/\.done-more-btn\{[^}]*min-height:48px/.test(css),
  "48px touch target");
assert.ok(css.includes(".done-more-btn:focus-visible"), "focus visible");
assert.ok(css.includes(".done-more-btn:hover"), "hover state");
assert.ok(/\.done-more-meta\{[^}]*color:var\(--ink\)/.test(css),
  "meta contrast token");
assert.ok(/\.done-more-older\{[^}]*color:var\(--accent-text\)/.test(css),
  "older contrast token");

// Bird-flight remains, including a Done target fallback if the card
// itself is below the recent-10 fold.
assert.ok(js.includes("function flyKanbanGhost"), "bird flight retained");
assert.ok(js.includes("doneFlightTarget"), "hidden done flight fallback");

console.log("DASHBOARD_DONE_RECENT10_TEST_OK");
