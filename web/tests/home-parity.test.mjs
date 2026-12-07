// Home parity checks (Phase 4): shell, mentor stage pipeline, Live
// overview, Today Focus, black token default, error-card guard, flag doc.
import { readFileSync, existsSync } from "node:fs";
import assert from "node:assert";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const home = read("../src/Home.tsx");
const app = read("../src/App.tsx");
const tokens = read("../src/tokens.css");
const vite = read("../vite.config.ts");

for (const label of ["Mentor stage pipeline", "Live overview", "Today Focus", "Data unavailable"]) {
  assert.ok(home.includes(label), `Home missing parity label: ${label}`);
}
assert.ok(app.includes('aria-label="Primary"'), "shell nav missing");
assert.ok(tokens.includes("--bg: #0b0c0e"), "black default token missing");
assert.ok(tokens.includes("--accent:"), "accent token must be defined once (FE6)");
assert.ok(vite.includes("/web-v2/"), "feature-flag base path missing");
const oldJs = new URL("../../api/dashboard.js", import.meta.url);
if (existsSync(new URL("../../api", import.meta.url))) {
  assert.ok(existsSync(oldJs), "old dashboard.js must remain");
}
console.log("home-parity: PASS");
