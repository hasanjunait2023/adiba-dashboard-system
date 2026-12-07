import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const timeline = read("../src/Timeline.tsx");
const chats = read("../src/Chats.tsx");
const app = read("../src/App.tsx");
for (const label of ["Timeline", "Each task from creation to now/completion; colour = status.", "No tasks", "Received", "Awaiting Approval", "Running", "Verification", "Done", "Blocked", "Parked"])
  assert.ok(timeline.includes(label), `Timeline missing parity label: ${label}`);
for (const token of ["created_at", "started_at", "completed_at", "canonical_team", "assignee_team", "/api/v1/dashboard"])
  assert.ok(timeline.includes(token), `Timeline missing payload field: ${token}`);
for (const label of ["Chats", "No chat threads in this view", "No messages yet", "Boss", "will reply"])
  assert.ok(chats.includes(label), `Chats missing parity label: ${label}`);
for (const token of ["chat_threads", "chat_messages", "thread_key", "unread_count", "direction", "from_alex", "tenant_id"])
  assert.ok(chats.includes(token), `Chats missing payload field: ${token}`);
assert.ok(app.includes('"timeline"') && app.includes('"chats"'), "App must route timeline+chats");
assert.ok(!timeline.includes("team_name") && !chats.includes("display_name"), "must not read non-payload fields");
console.log("timeline-chats-parity: PASS");
