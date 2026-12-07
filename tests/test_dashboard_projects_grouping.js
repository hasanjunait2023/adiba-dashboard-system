/* Projects grouping test — node backend/tests/test_dashboard_projects_grouping.js
   Alex 2026-12-05 ~15:56: তিনি শুধু Mentor 1/2/3 project দিয়েছেন;
   Strategy/Backend-Infra/Teams-Operations/Owner হলো system/internal
   bucket, mentor project হিসেবে show হবে না। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const spaces = [
  {space_key:"mentor-01", name:"Mentor 01"},
  {space_key:"mentor-02", name:"Mentor 02"},
  {space_key:"mentor-03", name:"Mentor 03"},
  /* Alex 2026-12-06 02:47: Mentor Discovery clone pilot project
     system/internal-এ গেছে — error। Clone mentor project-ই,
     mentor projects-এর জায়গাতেই থাকবে। */
  {space_key:"mentor-trader-dale", name:"Trader Dale · Mentor clone"},
  {space_key:"mentor-bob-volman", name:"Bob Volman · Mentor clone"},
  {space_key:"strategy", name:"Strategy"},
  {space_key:"backend-infra", name:"Backend/Infra"},
  {space_key:"teams-operations", name:"Teams/Operations"},
  {space_key:"owner", name:"Owner (Alex সিদ্ধান্ত)"},
];

assert.strictEqual(D.spaceKind(spaces[0]), "mentor");
assert.strictEqual(D.spaceKind(spaces[5]), "system");
assert.strictEqual(D.spaceKind({space_key:"hermes"}), "system");
assert.strictEqual(D.spaceKind(null), "system");

const g = D.groupedSpaces(spaces);
assert.strictEqual(D.spaceKind(spaces[3]), "mentor",
  "cloned Trader Dale is a mentor project, not system/internal");
assert.strictEqual(D.spaceKind(spaces[4]), "mentor",
  "cloned Bob Volman is a mentor project, not system/internal");
assert.deepStrictEqual(g.mentor.map(s=>s.space_key),
  ["mentor-01","mentor-02","mentor-03","mentor-trader-dale",
   "mentor-bob-volman"],
  "mentor projects incl. Discovery clones");
assert.deepStrictEqual(g.system.map(s=>s.space_key),
  ["strategy","backend-infra","teams-operations","owner"],
  "system/internal buckets separated, none dropped");
assert.strictEqual(D.mentorIdForSpace("mentor-trader-dale"),
  "MENTOR-TRADER_DALE");
assert.strictEqual(D.mentorIdForSpace("mentor-01"), "MENTOR-001");
assert.strictEqual(D.spaceKeyForMentorId("MENTOR-BOB_VOLMAN"),
  "mentor-bob-volman");
assert.strictEqual(D.spaceKeyForMentorId("MENTOR-002"), "mentor-02");
assert.deepStrictEqual(D.groupedSpaces([]), {mentor:[], system:[]});
assert.deepStrictEqual(D.groupedSpaces(null), {mentor:[], system:[]});

/* Command palette-এও system bucket "Project" নয় */
const items = D.paletteItems({spaces, tasks:[], decision_requests:[],
  chat_threads:[]}, "backend");
assert(items.some(i=>i.kind==="System" && i.title==="Backend/Infra"),
  "palette labels backend as System");
const mentorItems = D.paletteItems({spaces, tasks:[], decision_requests:[],
  chat_threads:[]}, "mentor 01");
assert(mentorItems.some(i=>i.kind==="Mentor project"),
  "palette labels mentor space as Mentor project");
const cloneItems = D.paletteItems({spaces, tasks:[], decision_requests:[],
  chat_threads:[]}, "trader dale");
assert(cloneItems.some(i=>i.kind==="Mentor project"),
  "palette labels cloned mentor space as Mentor project");

/* Live Overview Projects: clone pilot-ও mentor project card পাবে,
   01→02→03-এর পরে; system bucket আসবে না। */
const ov = D.overviewProjects({tenant_projects:[
  {space_key:"mentor-01", name:"Mentor 01", tasks_total:2},
  {space_key:"mentor-trader-dale", name:"Trader Dale · Mentor clone",
   tasks_total:5},
  {space_key:"mentor-bob-volman", name:"Bob Volman · Mentor clone",
   tasks_total:4},
  {space_key:"backend-infra", name:"Backend/Infra", tasks_total:9},
], tasks:[]});
assert.deepStrictEqual(ov.map(e=>e.key),
  ["mentor-01","mentor-02","mentor-03","mentor-trader-dale",
   "mentor-jadecap","mentor-secret-mindset","mentor-bob-volman"],
  "overview projects = mentor 01-03 + Discovery clones, no system");

/* Alex 17:47: clone overview-তে verification + ready-ও গোনা
   হবে, active = running + verification। */
const ov2 = D.overviewProjects({tenant_projects:[
  {space_key:"mentor-daviddtech", name:"DaviddTech · Mentor clone",
   tasks_total:49, tasks_done:44, tasks_running:0,
   tasks_verification:3, tasks_ready:2},
], tasks:[]});
const dav = ov2.find(e=>e.key==="mentor-daviddtech");
assert.strictEqual(dav.verification, 3);
assert.strictEqual(dav.active, 3,
  "verification-only clone active, Idle নয়");
assert.strictEqual(dav.ready, 2);
console.log("test_dashboard_projects_grouping: PASS");
