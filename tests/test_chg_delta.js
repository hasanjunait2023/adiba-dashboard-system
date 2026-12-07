// chg delta apply: row patch, seq dedup, delete, unknown -> refetch.
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const src = fs.readFileSync(
  path.join(__dirname, "../api/dashboard.js"), "utf8");
const start = src.indexOf("let lastChgSeq=0;");
const end = src.indexOf("function startSSE(){");
assert.ok(start > 0 && end > start, "applyChgDelta block");
let renders = 0;
const context = vm.createContext({
  console,
  state: {data: {tasks: [
    {task_key: "k1", tenant_id: "adiba", status: "পাওয়া",
     progress_pct: 0, list_key: "backend-main"},
    {task_key: "k2", tenant_id: "sara", status: "পাওয়া"}]}},
  render: () => { renders++; },
});
vm.runInContext(src.slice(start, end), context);
const apply = context.applyChgDelta;
// patch existing row, derived field থাকে
assert.equal(apply({type: "chg", seq: 5, tenant: "adiba",
  entity: "tasks", op: "UPDATE", key: "k1",
  row: {status: "চলছে", progress_pct: 40}}), true);
assert.equal(context.state.data.tasks[0].status, "চলছে");
assert.equal(context.state.data.tasks[0].list_key, "backend-main");
// পুরনো seq dedup
assert.equal(apply({type: "chg", seq: 5, tenant: "adiba",
  entity: "tasks", op: "UPDATE", key: "k1",
  row: {status: "x"}}), false);
// অজানা task -> false (refetch fallback)
assert.equal(apply({type: "chg", seq: 6, tenant: "adiba",
  entity: "tasks", op: "INSERT", key: "new", row: {}}), false);
// অন্য tenant-এর একই key patch নয়
assert.equal(apply({type: "chg", seq: 7, tenant: "adiba",
  entity: "tasks", op: "UPDATE", key: "k2",
  row: {status: "x"}}), false);
// delete
assert.equal(apply({type: "chg", seq: 8, tenant: "adiba",
  entity: "tasks", op: "DELETE", key: "k1", row: {}}), true);
assert.equal(context.state.data.tasks.length, 1);
assert.ok(renders >= 2);
console.log("chg delta ok");
