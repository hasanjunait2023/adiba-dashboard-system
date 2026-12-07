/* Task-table column-collapse guard — node backend/tests/test_dashboard_task_table_columns.js
   Alex 2026-12-06 06:37 reference images (Teams/Operations + Owner):
   Running/open tasks Task/Status/Team columns crushed to ~1 char,
   vertical letter break, in squeezed cols2 card. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");

// taskTable renders scroll wrapper + classed table, closed properly
assert.ok(js.includes('<div class="table-scroll"><table class="task-table">'),
  "taskTable wrapper+class");
assert.ok(js.includes("</tbody></table></div>`"), "wrapper closed");

// guard cascade-last: after the anywhere rule it overrides and after
// the 06:29 team-card word-break guard (which must stay intact)
const anywhereAt = css.indexOf("main td,main th{overflow-wrap:anywhere}");
const wordGuardAt = css.indexOf("Team-card name word-break guard");
const guardAt = css.indexOf("Running/open tasks table column-collapse guard");
assert.ok(anywhereAt > 0 && guardAt > anywhereAt, "guard after anywhere rule");
assert.ok(wordGuardAt > 0 && guardAt > wordGuardAt, "word-break guard intact before");
const guard = css.slice(guardAt);
assert.ok(guard.includes(".table-scroll{overflow-x:auto"), "horizontal scroll");
assert.ok(guard.includes("table.task-table{min-width:680px}"), "table min-width");
assert.ok(/table\.task-table th,table\.task-table td\{\s*overflow-wrap:break-word;word-break:normal/.test(guard),
  "cells break-word not anywhere");
for (const [n, w] of [[1, 230], [2, 124], [3, 142], [4, 110], [5, 96]])
  assert.ok(guard.includes(`td:nth-child(${n}){min-width:${w}px}`) ||
            guard.includes(`td:nth-child(${n}){\n  min-width:${w}px`),
    `column ${n} min-width ${w}`);
/* Homepage polish (2026-12-06): analytics sub ellipsis guard
   slice-এর পরে append — table cell-এ ellipsis নয় সেটাই দাবি। */
assert.ok(!/task-table[^{]*\{[^}]*text-overflow:ellipsis/.test(guard),
  "full text: no ellipsis in task table cells");
assert.ok(guard.includes("@media (max-width:760px)"), "mobile stacked reset");
assert.ok(guard.includes("table.task-table{min-width:0}"), "mobile min-width reset");
console.log("PASS test_dashboard_task_table_columns");
