// Kanban parity checks (Phase 4): columns, count badge, team filter,
// error guard, no hardcoded fallback numbers in Home, flag routing.
import { readFileSync } from "node:fs";
import assert from "node:assert";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const kanban = read("../src/Kanban.tsx");
const home = read("../src/Home.tsx");
const app = read("../src/App.tsx");

for (const label of [
  "Waiting / Planning", "Awaiting Approval", "Ready (প্রস্তুত)", "Alarm",
  "Running", "Verification", "Blocked / Parked", "Done",
  "Filter by team", "Data unavailable", "tasks shown",
]) {
  assert.ok(kanban.includes(label), `Kanban missing parity label: ${label}`);
}
// Column definitions must match old dashboard.js semantics.
for (const token of [
  'ALARM_TRIGGER_TYPES = ["queue_pressure", "verdict_record", "stale"]',
  "stale-escalation-", "stale-task-guard:", "is_ready", "is_recurring",
]) {
  assert.ok(kanban.includes(token), `Kanban missing parity token: ${token}`);
}
assert.ok(!home.includes("100/100"), "Home must not hardcode fallback progress");
assert.ok(!home.includes("FALLBACK"), "Home fallback structure must be gone");
assert.ok(app.includes('"kanban"'), "App must route kanban");
assert.ok(app.includes("hashchange"), "App must listen to hash routing");
assert.ok(app.includes("?ui=v1"), "unported routes must link back to old UI");
for (const token of ["canonical_team", "assignee_team", "headline_counts", "actionable_queue_tasks"]) {
  assert.ok(kanban.includes(token), `Kanban missing payload field: ${token}`);
}
assert.ok(!kanban.includes("team_name"), "Kanban must not read non-payload team_name");
console.log("kanban-parity: PASS");
