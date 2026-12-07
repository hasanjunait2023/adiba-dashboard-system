/* Uniform mentor cards contract — Alex 2026-12-06 22:13.
   node backend/tests/test_dashboard_mentor_cards_uniform.js */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const D = require("../api/dashboard.js");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");
const T0 = Date.parse("2026-12-06T22:13:00+06:00");
const mentors = [
  ["mentor-kevin-davey", "Kevin Davey", 12, 1, 0, 0, 1, 1, 0],
  ["mentor-02", "Mentor 02", 200, 30, 5, 4, 2, 9, 0],
  ["mentor-daviddtech", "Trading with DaviddTech", 40, 12, 2, 1, 0, 5, 0],
  ["mentor-01", "Mentor 01", 120, 45, 3, 2, 4, 6, 1],
  ["mentor-brad-goh", "Brad Goh", 10, 0, 0, 0, 0, 0, 0],
  ["mentor-03", "Mentor 03", 80, 8, 1, 0, 3, 2, 2],
  ["mentor-bob-volman", "Bob Volman", 55, 5, 0, 2, 5, 3, 1],
  ["mentor-trader-dale", "Trader Dale", 60, 20, 2, 3, 1, 4, 0]];
const payload = {tenant_view: "adiba", tasks: [], team_work_stats: [],
  spaces: mentors.map(m => ({space_key: m[0], name: m[1]})),
  mentor_gates: mentors.map(m => ({mentor_id: D.mentorIdForSpace(m[0]),
    stage: "spec", gate: "spec", verdict: "CONDITIONS", ready_for_test: 0})),
  tenant_projects: mentors.map(m => ({tenant_id: "adiba",
    space_key: m[0], name: m[1], tasks_total: m[2], tasks_done: m[3],
    tasks_running: m[4], tasks_verification: m[5], tasks_queue: m[6],
    tasks_ready: m[7], tasks_blocked: m[8], workers_running: 2,
    teams_running: 2, delivered_today: 1, incoming_today: 2}))};

// core six order first, parked last + flagged, nothing removed
const projects = D.overviewProjects(payload, T0);
// Brad Goh unparked 2026-12-07 (Alex 02:32): core/active;
// JadeCap zero card core-এ; Kevin+Bob parked শেষে।
assert.deepStrictEqual(projects.map(e => e.key),
  ["mentor-01", "mentor-02", "mentor-03", "mentor-trader-dale",
   "mentor-daviddtech", "mentor-jadecap", "mentor-brad-goh",
   "mentor-secret-mindset",
   "mentor-kevin-davey", "mentor-bob-volman"], "core+brad+tsm then parked");
assert.deepStrictEqual(projects.map(e => !!e.parked),
  [false, false, false, false, false, false, false, false, true, true],
  "parked flag: Brad+TSM active");

const html = D.overviewPanelHtml(payload, T0, {open: true, expand: null});
const cards = html.split("ov-mentor-card").slice(1);
assert.strictEqual(cards.length, 10, "10 mentor cards (incl JadeCap+TSM zero)");
// every card: same structure slots, in same order
for (const c of cards) {
  const slots = ["ov-mentor-name", "ov-mentor-stage",
    "ov-mentor-progress", "ov-mentor-status", "ov-mentor-meta"];
  let last = -1;
  for (const s of slots) {
    const i = c.indexOf(s);
    assert(i > last, `slot ${s} present + ordered`);
    last = i;
  }
  assert(!c.split("</button>")[0].includes("ov-segbar"),
    "no variable segment bar in mentor card");
  assert(!c.split("</button>")[0].includes("ov-wdots"),
    "no conditional worker dots in mentor card");
  assert(/blocked (\d|—)/.test(c.split("</button>")[0]),
    "blocked always shown (uniform meta)");
  assert(/\d+ running · \d+ verification/.test(c), "uniform status");
  assert(/% · \d+\/\d+ done/.test(c) ||
    c.includes("totals not in payload"),
    "progress pct + done/total (zero card honest missing)");
}
// parked: separate section after core grid, badge, not in core grid
const coreGrid = html.split("Parked mentors")[0];
assert(coreGrid.includes('data-overview-project="mentor-brad-goh"'),
  "Brad unparked: in core grid 2026-12-07");
assert(!coreGrid.includes('data-overview-project="mentor-kevin-davey"'),
  "Kevin not in core grid");
assert.strictEqual((html.match(/Parked — decision pending/g) || []).length >= 2,
  true, "parked badge on both");
assert(html.includes("ov-parked-grid"), "parked grid section");
assert(html.includes("Stage:") || html.includes("Strategy spec"),
  "stage shown");
// CSS uniform contract: stretch grid, fixed slots, parked muted
for (const needle of [".ov-mentor-grid{align-items:stretch}",
  ".ov-mentor-card{display:flex", "min-height:140px",
  ".ov-mentor-name{flex:1", ".ov-mentor-card.is-parked{opacity:.72",
  ".ov-mentor-stage.is-parked-badge"])
  assert(css.includes(needle), "css: " + needle);
console.log("PASS mentor cards uniform: core+brad active, parked2, same slots, css contract");
