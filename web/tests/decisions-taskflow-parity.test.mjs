import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const decisions = read("../src/Decisions.tsx");
const flow = read("../src/TaskFlow.tsx");
const app = read("../src/App.tsx");
for (const label of ["Decision Inbox", "yellow at 24h", "red at 72h", "No pending decisions",
  "Decision history", "Search history — title, note or verdict…", "Adiba ack",
  "No decisions given yet", "Tier C", "Deferred", "Adiba's recommendation",
  "Approve does", "Tier C gate"])
  assert.ok(decisions.includes(label), `Decisions missing parity label: ${label}`);
for (const token of ["decision_requests", "decision_responses", "request_key", "risk_note",
  "deferred_until", "acknowledged_by", "decision_given", "/api/v1/dashboard"])
  assert.ok(decisions.includes(token), `Decisions missing payload field: ${token}`);
assert.ok(!decisions.includes('method: "POST"'), "Decisions slice must stay read-only");
for (const label of ["Live Task Flow", "All open", "Running", "Blocked", "Completed today",
  "Asia/Dhaka", "Canvas is clear", "No chain record", "team unknown", "Roadmap",
  "Future steps are not predicted", "Show connected notes", "Hide notes",
  "Origin · CEO / Pilot", "Branch / help (recorded)", "Current team"])
  assert.ok(flow.includes(label), `TaskFlow missing parity label: ${label}`);
for (const token of ["/api/v1/task-flow?limit=30", "completed_today", "completed_today_count",
  "from_actor", "to_actor", "from_team", "to_team", "event_type", "occurred_at",
  "canonical_team", "assignee_team", "progress_pct"])
  assert.ok(flow.includes(token), `TaskFlow missing payload field: ${token}`);
assert.ok(app.includes('"decisions"') && app.includes('"task-flow"'), "App must route decisions+task-flow");
console.log("decisions-taskflow-parity: PASS");
