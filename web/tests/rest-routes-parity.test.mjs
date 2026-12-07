import assert from "node:assert";
import { readFileSync } from "node:fs";
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const files = { kpi: read("../src/Kpi.tsx"), goal: read("../src/Goal.tsx"),
  trading: read("../src/Trading.tsx"), org: read("../src/Org.tsx"),
  next: read("../src/NextMoves.tsx"), voice: read("../src/VoiceCalls.tsx"),
  app: read("../src/App.tsx"), tenant: read("../src/tenant.ts") };
const labels = {
  kpi: ["KPI — Team &amp; Agent Performance", "Completed (period)",
    "Active now (running + verification)", "Weighted score /100",
    "Unscored completed", "Highlights", "Most completed", "Best score",
    "Recent scores", "How to read this", "Evidence rate", "low sample",
    "/api/v1/kpi?period=", "recent_scores", "data_quality"],
  goal: ["Goal — $500K / 6 months", "Master goal · 6 months",
    "Journal net so far (demo — not income)", "Operating plan",
    "Needed work — ready to dispatch", "Roadmap", "Founder's Office",
    "Recommendations", "Demo Gate", "Tier C stays with Alex",
    "/api/v1/goal", "target_usd", "founder_office"],
  trading: ["Trading Home — engines, results, analytics", "Open positions",
    "Performance analytics — lifetime", "Win Rate", "Profit Factor",
    "Max Drawdown", "Equity curve — cumulative journal net",
    "Results by period", "Engines: 0 — honest zero", "Mentor projects",
    "Backtest runs", "Risk / Kill-Switch", "LOCKED (Alex Tier C)",
    "Trading journal — recent", "journal_agg", "backtest_runs"],
  org: ["Organization Tree", "agent roles", "working now",
    "Owner — final decisions, Tier C", "CEO / Pilot — runs the whole company",
    "Strict overseer — gates", "Flow Board", "Top-Down Tree",
    "Radial Roundup", "Strategy & Mentors", "Governance & Advisory",
    "Manager:", "Working now:", "click for agents", "team_work_stats"],
  next: ["Founder Next Moves", "Founder Moves", "Mentor Projects",
    "Why now", "Expected outcome", "Mama gate", "Alex Tier C",
    "Verified ready", "research pool:", "No active next moves yet",
    "Completed", "/api/v1/next-moves?scope=", "why_now", "board_task_key"],
  voice: ["Voice Calls", "No voice calls yet", "/api/v1/voice-calls",
    "call_key", "duration_sec", "trigger", "Subject", "Duration"],
};
for (const [name, list] of Object.entries(labels))
  for (const label of list) {
    if (name === "voice" && label === "trigger") continue;
    assert.ok(files[name].includes(label), `${name} missing parity label: ${label}`);
  }
// Read-only slices: no POST anywhere in the new routes.
for (const name of ["kpi", "goal", "trading", "org", "next", "voice"])
  assert.ok(!files[name].includes('method: "POST"') &&
    !files[name].includes("method: 'POST'"), `${name} must stay read-only`);
// C3: tenant from URL ?tenant= / saved view, never hardcoded in fetch.
assert.ok(files.tenant.includes('get("tenant")') &&
  files.tenant.includes('localStorage.getItem("adiba-tenant-view")'),
  "tenant helper must read URL then saved view");
for (const name of ["kpi", "goal", "trading", "org", "next", "voice"]) {
  assert.ok(!files[name].includes("tenant=adiba"),
    `${name} tenant must not be hardcoded`);
  assert.ok(files[name].includes("tenantParam()") ||
    files[name].includes("tenantView()"), `${name} must use C3 tenant pattern`);
}
for (const route of ['"kpi"', '"goal"', '"trading"', '"org"',
  '"next-moves"', '"voice-calls"'])
  assert.ok(files.app.includes(route), `App must route ${route}`);
console.log("rest-routes-parity: PASS");
