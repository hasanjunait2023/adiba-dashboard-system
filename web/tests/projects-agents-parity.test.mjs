import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const projects = read("../src/Projects.tsx");
const agents = read("../src/Agents.tsx");
const app = read("../src/App.tsx");
const flow = read("../src/TaskFlow.tsx");
const decisions = read("../src/Decisions.tsx");
for (const label of ["Project Development / Management","$500K / 6 months","Mentor projects",
  "READY_FOR_TEST","Demo Gate","LOCKED","Roadmap overview","Automated monitoring",
  "Blocked tasks","Gate packs without receipt","Decisions waiting for Alex",
  "No mentor projects in this view","No Demo without a validated spec","Tier C is Alex only"])
  assert.ok(projects.includes(label), `Projects missing parity label: ${label}`);
for (const token of ["spaces","mentor_gates","ready_for_test","space_key","tenant_view","/api/v1/dashboard"])
  assert.ok(projects.includes(token), `Projects missing payload field: ${token}`);
assert.ok(!projects.includes('method: "POST"'), "Projects slice must stay read-only");
for (const label of ["Agents Hub","Owner view only","No tenant overview yet","Security graph — blast radius",
  "No sharing edges — walls closed by default","own tenant only","Blocked pair",
  "No cross-agent messages yet","Team Workload","queue urgent (>4)","queue alarm (>3)",
  "queue healthy","idle","Unassigned (no canonical team)","Nothing running right now",
  "Average progress (open tasks)"])
  assert.ok(agents.includes(label), `Agents missing parity label: ${label}`);
for (const token of ["tenant_overview","cross_tasks","agent_cards","security_graph","blast_radius",
  "principal_kind","teams","team_id","tasks_running","cross_in_pending"])
  assert.ok(agents.includes(token), `Agents missing payload field: ${token}`);
assert.ok(!agents.includes('method: "POST"'), "Agents slice must stay read-only");
assert.ok(app.includes('"projects"') && app.includes('"agents"') && app.includes('"team"'), "App must route projects+agents+team");
// C3: tenant not hardcoded in TaskFlow; Decisions shows tenant badge
assert.ok(flow.includes('localStorage.getItem("adiba-tenant-view")'), "TaskFlow tenant must come from tenant view");
assert.ok(!flow.includes("tenant=adiba"), "TaskFlow tenant must not be hardcoded");
assert.ok(decisions.includes("tenant_view") && decisions.includes("tenantView"), "Decisions tenant badge missing");
console.log("projects-agents-parity: PASS");
