/* Mentor name + concept first, Mentor 01/02/03 after (Alex
   2026-12-06 02:22 +06) — node backend/tests/test_dashboard_mentor_name_concept_labels.js
   Card/place-এ শুধু "Mentor 01" দেখলে কে/কী concept বোঝা যায় না।
   Display label: নাম + বিখ্যাত concept আগে, Mentor নম্বর পরে।
   Internal key/ID (mentor-01, MENTOR-001, team_id) অপরিবর্তিত। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");

const escHtml = s => s.replace(/&/g, "&amp;");
const LABELS = {
  "mentor-01": "Inner Circle Trader (ICT) — ICT Concepts · Mentor 01",
  "mentor-02": "Rayner Teo — Price Action Trading · Mentor 02",
  "mentor-03": "The Trading Channel — Market Structure & Support/Resistance · Mentor 03",
};

assert.strictEqual(typeof D.mentorDisplayLabel, "function",
  "central mentorDisplayLabel helper exported");
assert.strictEqual(typeof D.displaySpaceName, "function",
  "central displaySpaceName helper exported");
assert.strictEqual(typeof D.displayTeamName, "function",
  "central displayTeamName helper exported");

for (const [key, label] of Object.entries(LABELS)) {
  assert.strictEqual(D.mentorDisplayLabel(key), label, key + " full label");
  assert.strictEqual(D.displaySpaceName({space_key: key, name: "Mentor " + key.slice(-2)}),
    label, key + " space label ignores bare DB name");
  assert(label.indexOf("Mentor 0") > label.indexOf("—"),
    key + " name/concept before Mentor number");
}
assert.strictEqual(D.mentorDisplayLabel("MENTOR-001"), LABELS["mentor-01"]);
assert.strictEqual(D.mentorDisplayLabel({mentor_id: "MENTOR-002", name: "Rayner Teo"}),
  LABELS["mentor-02"]);
assert.strictEqual(D.displaySpaceName({space_key: "backend-infra", name: "Backend / Infrastructure"}),
  "Backend / Infrastructure", "non-mentor space unchanged");
assert.strictEqual(D.displayTeamName("Mentor 01 team"), LABELS["mentor-01"] + " team");
assert.strictEqual(D.displayTeamName("mentor-02-team"), LABELS["mentor-02"] + " team");
assert.strictEqual(D.displayTeamName("Frontend Team"), "Frontend Team");

const spaces = Object.keys(LABELS).map(k => ({space_key: k, name: "Mentor " + k.slice(-2)}));
const mentors = Object.keys(LABELS).map((k, i) => ({
  mentor_id: "MENTOR-00" + (i + 1),
  name: ["Inner Circle Trader", "Rayner Teo", "The Trading Channel"][i],
  status: "active",
}));
const data = {
  principal_kind: "owner", tenant_view: "adiba", spaces, mentors,
  tasks: [], lists: [], mentor_gates: [], strategies: [], engines: [],
  backtest_runs: [], journal_by_mentor: [], tenant_projects: [],
};

/* Right live overview project cards: full label, not bare Mentor 01 */
const overview = D.overviewPanelHtml(data, Date.now(), {open: true, expand: null});
for (const label of Object.values(LABELS))
  assert(overview.includes(escHtml(label)), "overview card label: " + label);
assert(!overview.includes("<b title=\"Mentor 01\">Mentor 01</b>"),
  "overview no bare Mentor 01 card title");

/* Home + Trading mentor cards */
const home = D.pageHome(data);
const trading = D.pageTrading(data);
for (const label of Object.values(LABELS)) {
  assert(home.includes(escHtml(label)), "home card label: " + label);
  assert(trading.includes(escHtml(label)), "trading card label: " + label);
}
assert(!home.includes("Mentor 01 — Inner Circle Trader"),
  "home no number-first label");
assert(!trading.includes("Mentor 01 — Inner Circle Trader"),
  "trading no number-first label");

/* Projects overview/detail/next-steps headings */
const projects = D.pageProjects(data);
for (const label of Object.values(LABELS))
  assert(projects.includes(escHtml(label)), "projects label: " + label);
assert(!projects.includes(">Mentor 01</h3>") &&
  !projects.includes(">Mentor 01<"),
  "projects no bare Mentor 01 heading");

/* Command palette + Kanban project filter use display labels,
   while option values stay internal keys. */
const palette = D.paletteItems(data, "Inner Circle");
assert(palette.some(i => i.title === LABELS["mentor-01"]),
  "palette finds mentor by name/concept label");
const kanban = D.pageKanban(data);
for (const [key, label] of Object.entries(LABELS))
  assert(kanban.includes(`value="${key}"`) && kanban.includes(escHtml(label)),
    "kanban filter label/value: " + key);

/* Org tree mentor teams name+concept first */
const org = D.pageOrg(data);
for (const label of Object.values(LABELS))
  assert(org.includes(escHtml(label + " team")), "org team label: " + label);
assert(!org.includes(">Mentor 01 team<"), "org no bare mentor team");

/* Source guard: known number-first render sites are gone.
   (Comments/internal keys may still mention Mentor 01/02/03.) */
for (const bad of [
  '" Mentor 0"+n+(m.name?" — "',
  'Mentor 0${n}${m.name?" — "',
  'e.name="Mentor "+e.key.slice(-2)',
  '{name:"Mentor 01 team"',
  '{name:"Mentor 02 team"',
  '{name:"Mentor 03 team"',
]) assert(!js.includes(bad), "number-first render removed: " + bad);

console.log("PASS mentor name+concept first labels everywhere");
