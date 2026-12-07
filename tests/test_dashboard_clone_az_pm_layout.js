/* Clone A-to-Z + Project Management layout test —
   node backend/tests/test_dashboard_clone_az_pm_layout.js
   Alex 2026-12-06 02:48: cloning Project Management-এ update
   হয়নি; A-to-Z সব জায়গায় total update হতে হবে। Right sidebar
   খুললে PM page-এ card irrelevant, text downward/ভেঙে গেছে। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const css = fs.readFileSync(
  path.join(__dirname, "../api/dashboard.css"), "utf8");

const spaces = [
  {space_key:"mentor-01", name:"Mentor 01"},
  {space_key:"mentor-02", name:"Mentor 02"},
  {space_key:"mentor-03", name:"Mentor 03"},
  {space_key:"mentor-trader-dale", name:"Trader Dale · Mentor clone"},
  {space_key:"mentor-bob-volman", name:"Bob Volman · Mentor clone"},
  {space_key:"backend-infra", name:"Backend/Infra"},
];
const payload = {
  tenant_view:"adiba", spaces, tasks:[
    {task_key:"clone-trader-dale-intake-20261206", title:"Clone intake",
     status:"চলছে", space_key:"mentor-trader-dale",
     canonical_team:"mentor-trader-dale-team", tenant_id:"adiba"},
    {task_key:"clone-bob-volman-intake-20261206", title:"Clone intake",
     status:"চলছে", space_key:"mentor-bob-volman",
     canonical_team:"mentor-bob-volman-team", tenant_id:"adiba"},
  ],
  mentors:[
    {mentor_id:"MENTOR-001", name:"Inner Circle Trader", status:"ACTIVE"},
    {mentor_id:"MENTOR-TRADER_DALE", name:"Trader Dale", status:"ACTIVE"},
    {mentor_id:"MENTOR-BOB_VOLMAN", name:"Bob Volman", status:"ACTIVE"},
  ],
  mentor_gates:[], engines:[], strategies:[], backtest_runs:[],
  decision_requests:[], chain_events:[], blockers:[],
  tenant_projects:[
    {space_key:"mentor-trader-dale", name:"Trader Dale · Mentor clone",
     tenant_id:"adiba", tasks_total:5, tasks_done:1, tasks_running:1},
    {space_key:"mentor-bob-volman", name:"Bob Volman · Mentor clone",
     tenant_id:"adiba", tasks_total:4, tasks_done:0, tasks_running:1},
  ],
  team_work_stats:[], chat_threads:[
    {thread_key:"mentor-trader-dale", name:"Trader Dale — Branch",
     agent_name:"Trader Dale coordinator"},
  ],
};

/* Project Management: clone দুটোই roadmap + detail card-এ */
const pm = D.pageProjects(payload);
assert(pm.includes("Trader Dale"), "PM page shows Trader Dale clone");
assert(pm.includes("Bob Volman"), "PM page shows Bob Volman clone");
assert(pm.includes('data-goto="project/mentor-trader-dale"'),
  "PM roadmap card links Dale project");
assert(pm.includes('id="pm-mentor-bob-volman"'),
  "PM detail card for Volman");
assert(!pm.includes("Backend/Infra"),
  "PM page does not show system bucket as mentor project");

/* Right Live Overview: clone project card */
const ov = D.overviewPanelHtml(payload, Date.now(), {open:true});
assert(ov.includes("Trader Dale"), "overview panel shows Dale");
assert(ov.includes("Bob Volman"), "overview panel shows Volman");

/* Org Tree: clone mentor team Strategy & Mentors-এ */
payload.teams = [
  {team_key:"mentor-trader-dale-team", name:"Trader Dale team",
   kind:"mentor"},
  {team_key:"mentor-bob-volman-team", name:"Bob Volman team",
   kind:"mentor"},
];
const org = D.pageOrg(payload);
assert(org.includes("Trader Dale team"), "org tree shows Dale team");
assert(org.includes("Bob Volman team"), "org tree shows Volman team");

/* Kanban project filter: clone space option */
const kb = D.pageKanban(payload);
assert(kb.includes('value="mentor-trader-dale"'),
  "kanban filter has Dale project");
assert(kb.includes('value="mentor-bob-volman"'),
  "kanban filter has Volman project");

/* Chat label clone thread ভাঙা নয় */
assert.strictEqual(
  D.displayChatThreadName(payload.chat_threads[0]),
  "Trader Dale · Mentor clone — Branch");

/* Layout: right panel খুললে main সরু হয় — viewport media query
   যথেষ্ট নয়, main container query দিয়ে card grid ভাঙতে হবে
   যাতে text downward না ভাঙে। */
assert(/main\{[^}]*container-type:\s*inline-size/.test(css) ||
       /main\s*\{[^}]*container:/.test(css),
  "main is a size container");
assert(css.includes("@container"),
  "container queries drive card grids when panel open");
const cq = css.slice(css.indexOf("@container"));
assert(/\.grid\.cols-4\{grid-template-columns:repeat\(2/.test(cq),
  "cols-4 drops to 2 in narrow main");
assert(/\.grid\.cols-3\{grid-template-columns:repeat\(2/.test(cq) ||
       /\.grid\.cols-3\{grid-template-columns:1fr/.test(cq),
  "cols-3 drops in narrow main");
assert(/\.grid\.cols-3>\.card[^{]*\{[^}]*min-width:\s*0/.test(css) ||
       /\.pm-overview[^{]*\{[^}]*min-width:\s*0/.test(css),
  "PM cards can shrink without text overflow");

console.log("test_dashboard_clone_az_pm_layout: PASS");
