import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const files = { brain: read("../src/Brain.tsx"),
  devices: read("../src/Devices.tsx"), finance: read("../src/Finance.tsx"),
  risk: read("../src/Risk.tsx"), app: read("../src/App.tsx"),
  goal: read("../src/Goal.tsx"), next: read("../src/NextMoves.tsx"),
  voice: read("../src/VoiceCalls.tsx") };
const labels = {
  brain: ["Brain — Second Brain", "01-Alex", "06-Decisions",
    "Search notes, tags, text…", "Sync mirror not ready",
    "Loading the vault…", "Synced ·", "Links to", "Linked from",
    "structural links (section map → note, dashed)", "unresolved",
    "excluded:", "/api/v1/brain?", "tenantParam()"],
  devices: ["Devices — Live Compute", "devices live", "Live devices",
    "Busiest now", "RAM available", "Running on devices",
    "peak pressure now", "High pressure", "Comfortable", "UNKNOWN",
    "No metrics yet", "Device unreachable at last check",
    "Host-reclaimed (balloon)", "Load average", "Routing rule",
    "slice=devices", "tenantParam()", "device_metrics"],
  finance: ["Finance — Trading Chapter (global)",
    "Demo profit is not real", "Total", "Net P&L", "Win rate",
    "Average R", "Recent journal trades", "Journal is empty for now",
    "By mentor", "No mentor finance data", "slice=finance",
    "tenantParam()", "journal_by_mentor"],
  risk: ["Risk &amp; Kill-Switch", "Status only — no control buttons",
    "Per-trade risk", "Kill-switch threshold", "Demo Gate", "LOCKED",
    "Risk config (DB)", "No risk config", "Approvals",
    "No approval records", "without a validated engine",
    "slice=risk", "tenantParam()", "risk_configs", "(raw "],
};
for (const [name, list] of Object.entries(labels))
  for (const label of list)
    assert.ok(files[name].includes(label),
      `${name} missing parity label: ${label}`);
for (const name of ["brain", "devices", "finance", "risk"]) {
  assert.ok(!files[name].includes('method: "POST"')
    && !files[name].includes("method: 'POST'"),
    `${name} must stay read-only`);
  assert.ok(!files[name].includes("tenant=adiba"),
    `${name} tenant must not be hardcoded`);
}
for (const route of ['"brain"', '"devices"', '"finance"', '"risk"'])
  assert.ok(files.app.includes(route), `App must route ${route}`);
// C3: non-tenant-scoped endpoints must label the pill owner view.
for (const name of ["goal", "next", "voice"])
  assert.ok(files[name].includes("owner view ·")
    && files[name].includes("data not tenant-scoped"),
    `${name} C3 owner-view pill label missing`);
console.log("final-routes-parity: PASS");
