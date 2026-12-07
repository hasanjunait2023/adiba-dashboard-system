/* Adiba Kanban + Problems page UI test (2026-12-06)
   node backend/tests/test_dashboard_adiba_kanban.js
   API contract (planning): GET /api/v1/adiba-kanban,
   POST /api/v1/adiba-kanban/advance,
   POST /api/v1/adiba-kanban/problems {title,severity,...}.
   Fixture fallback must stay honestly labelled and disabled;
   live data renders 7 stages + problem severity/status/owner/
   re-verify/recurrence, escaped. */
"use strict";
const assert=require("assert");
const D=require("../api/dashboard.js");
const fs=require("fs");
const path=require("path");

/* Nav: Overview section membership (Alex: Overview sidebar) */
assert(D.NAV.some(n=>n.key==="adiba-kanban"
  &&/Adiba Kanban/.test(n.label)),"NAV adiba-kanban entry");
const overview=D.NAV_SECTIONS.find(s=>s.label==="OVERVIEW");
assert(overview&&overview.keys.includes("adiba-kanban"),
  "adiba-kanban inside OVERVIEW section");
assert.strictEqual(D.AK_STAGES.length,7,"7 stages");
assert.deepStrictEqual(D.AK_STAGES.map(s=>s.label),
  ["Received","Planning","Jamal","Team","Checker",
   "Final / Done","Monitoring"],"stage order");

/* Source wiring: route, API paths, handlers */
const src=fs.readFileSync(path.join(__dirname,"..","api",
  "dashboard.js"),"utf8");
for(const needle of ['"adiba-kanban":pageAdibaKanban',
    '"/api/v1/adiba-kanban"','"/api/v1/adiba-kanban/advance"',
    '"/api/v1/adiba-kanban/problems"','"/api/v1/problem-registry"',
    "data-ak-advance","data-ak-refresh","data-ak-problem-submit",
    "data-ak-problem-filter","data-ak-draft",
    "loadAdibaKanban(true)"])
  assert(src.includes(needle),"wiring: "+needle);
const css=fs.readFileSync(path.join(__dirname,"..","api",
  "dashboard.css"),"utf8");
for(const cls of [".ak-board",".ak-col",".ak-card",".ak-problems",
    ".ak-sev-critical",".ak-sev-high",".ak-sev-medium",
    ".ak-sev-low",".ak-problem-form"])
  assert(css.includes(cls),"css "+cls);

/* Loading state: honest, no invented cards */
D.adibaKanbanStateForTest({data:null,error:"",loading:false,at:0,
  fixture:false,busy:{},problemFilter:"all",problemBusy:false,
  draft:{title:"",severity:"medium",owner:"",description:""}});
let html=D.pageAdibaKanban({principal_kind:"owner"});
assert(html.includes("Adiba Kanban"),"heading");
assert(html.includes("Reading Adiba's board"),"honest loading");
assert(!html.includes("ak-card\""),"no cards while loading");

/* Fixture fallback: labelled, actions + form disabled */
D.adibaKanbanStateForTest({error:"http 404",fixture:true,at:0,
  data:{tasks:D.AK_FIXTURE_TASKS,problems:D.AK_FIXTURE_PROBLEMS,
    summary:null}});
html=D.pageAdibaKanban({principal_kind:"owner"});
assert(html.includes("Preview fixture — not live cards"),
  "fixture honest label");
assert(html.includes("http 404"),"fixture error detail");
for(const label of ["Received","Planning","Jamal","Team","Checker",
    "Final / Done","Monitoring","Problems","Report a problem",
    "Record problem","Critical","High","Medium","Low"])
  assert(html.includes(label),"fixture render: "+label);
assert.strictEqual((html.match(/class="ak-col /g)||[]).length,7,
  "7 columns rendered");
assert(/data-ak-advance="fixture-ak-1"[^>]*disabled/.test(html),
  "fixture advance disabled");
assert(/data-ak-draft="title"[^>]*disabled/.test(html),
  "fixture problem title disabled");
assert(/data-ak-problem-submit="1"[^>]*disabled/.test(html),
  "fixture problem submit disabled");
assert(html.includes("Severity"),"severity field in form");

/* Live data: stages, gates, watcher, evidence, problems */
const task=(over)=>Object.assign({id:1,
  title:"Adiba Kanban Board Creation",stage:"team",
  owner_team:"Frontend Team",gate:"none",
  board_task_key:"adiba-kanban-frontend-20261206",
  alex_instruction:"Overview sidebar page banao",
  created_at:"2026-12-06T05:15:00+06:00"},over||{});
const problem=(over)=>Object.assign({key:"prob-1",kind:"problem",
  title:"Stale pickup",severity:"critical",status:"open",
  owner_team:"Permanent Fixer Team",recurrence_count:3,
  last_verified_at:"2026-12-06T04:00:00+06:00",
  last_verify_result:"fail",
  verify_due_at:"2026-12-06T12:00:00+06:00"},over||{});
const live={tasks:[
    task(),
    task({id:2,title:"Spec freeze <script>alert(1)</script>",
      stage:"final_done",gate:"mama",
      evidence:"teams/frontend/REPORT.md"}),
    task({id:3,title:"Count truth",stage:"monitoring",
      gate:"alex_tier_c",watcher_status:"maintained",
      last_watcher_check_at:"2026-12-06T05:00:00+06:00",
      evidence:"https://example.com/proof"}),
    task({id:4,title:"Mystery stage card",stage:"outer-space"})],
  problems:[
    problem(),
    problem({key:"prob-2",title:"Count mismatch",
      severity:"low",status:"fixed-verified",
      owner_team:"Production Operations",recurrence_count:0,
      last_verify_result:"pass"}),
    problem({key:"prob-3",title:"Registry legacy entry",
      severity:undefined,status:"recurred",recurrence_count:1})],
  summary:null};
D.adibaKanbanStateForTest({error:"",fixture:false,
  at:Date.now(),data:live,busy:{},problemFilter:"all"});
html=D.pageAdibaKanban({principal_kind:"owner"});
for(const label of ["Frontend Team","No gate","Mama gate",
    "Alex Tier C","adiba-kanban-frontend-20261206",
    "Move to Checker","watcher: maintained","Evidence",
    "teams/frontend/REPORT.md","1 card(s) arrived with an unknown stage",
    "Problems","Critical","Low","Open","Fixed · Verified",
    "Recurred","Permanent Fixer Team","Recurrences:",
    "Last re-verified:","Next check due:","re-verify fail",
    "re-verify pass","Severity not recorded",
    "2 open · 3 total","3 active · 4 total"])
  assert(html.includes(label),"live render: "+label);
assert(!html.includes("<script>alert(1)</script>"),
  "title escaped");
assert(html.includes("&lt;script&gt;"),"escaped title visible");
assert(html.includes("Tier C: advancing means approval"),
  "tier C honesty note");
assert(/data-ak-advance="1" data-ak-to="checker"(?![^>]*disabled)/
  .test(html),"live advance enabled to next stage");
assert(!html.includes('data-ak-advance="3"'),
  "monitoring card has no advance button");
assert(html.indexOf("ak-board")<html.indexOf("ak-problems"),
  "problems below board");
/* severity sort: critical before low before unrecorded */
assert(html.indexOf("Stale pickup")
  <html.indexOf("Count mismatch"),"critical sorts before low");
assert(html.indexOf("Count mismatch")
  <html.indexOf("Registry legacy entry"),
  "recorded severity before unrecorded");
/* severity filter */
D.adibaKanbanStateForTest({problemFilter:"critical"});
html=D.pageAdibaKanban({principal_kind:"owner"});
assert(html.includes("Stale pickup"),"critical filter shows critical");
assert(!html.includes("Count mismatch"),
  "critical filter hides low");
D.adibaKanbanStateForTest({problemFilter:"all"});

/* Normalizer: alternate backend shapes stay truthful */
let n=D.akNormalize({columns:{received:[task({stage:undefined})],
  monitoring:[task({id:9,stage:undefined})]},
  problems:[problem()]});
assert.strictEqual(n.tasks.length,2,"columns shape flattened");
assert.strictEqual(D.akStageKey(n.tasks[0].stage),"received",
  "column stage kept");
assert.strictEqual(n.problems.length,1,"problems kept");
n=D.akNormalize([task()]);
assert.strictEqual(n.tasks.length,1,"array shape");
assert.strictEqual(n.problems,null,
  "missing problems stays null, not invented");
assert.strictEqual(D.akStageKey("Final / Done"),"final");
assert.strictEqual(D.akStageKey("done"),"final");
assert.strictEqual(D.akStageKey("verification"),"checker");
assert.strictEqual(D.akStageKey("nonsense"),null);
assert.strictEqual(D.akSeverityKey({severity:"High"}),"high");
assert.strictEqual(D.akSeverityKey({severity_level:"LOW"}),"low");
assert.strictEqual(D.akSeverityKey({}),null);
const reg=D.akProblemsFromRegistry({entries:[
  problem(),{key:"dec-1",kind:"decision",title:"A decision"}]});
assert.strictEqual(reg.length,1,"registry problems only");

/* Checker FAIL fix (2026-12-06): advance payload-এ card_key
   বাধ্যতামূলক — backend card_key/key ছাড়া 400 দেয়। Backend
   card-এ numeric id + card_key দুটোই আসে, তাই normalizer
   id-কে card_key বানায়; Move button-ও card_key-ই বহন করে। */
assert(src.includes("card_key:id"),
  "advance payload carries card_key:id");
n=D.akNormalize({cards:[task({id:99,
  card_key:"adiba-kanban-board-creation",
  key:"adiba-kanban-board-creation"})]});
assert.strictEqual(n.tasks[0].id,"adiba-kanban-board-creation",
  "normalizer: id becomes card_key, not numeric db id");
assert.strictEqual(n.tasks[0].card_key,
  "adiba-kanban-board-creation","card_key preserved");
n=D.akNormalize({columns:{team:[task({id:7,
  card_key:"seed-card",stage:undefined})]}});
assert.strictEqual(n.tasks[0].id,"seed-card",
  "columns shape: id becomes card_key");
D.adibaKanbanStateForTest({error:"",fixture:false,
  at:Date.now(),busy:{},problemFilter:"all",
  data:{tasks:[task({id:99,card_key:"seed-card",
    key:"seed-card"})],problems:[],summary:null}});
html=D.pageAdibaKanban({principal_kind:"owner"});
assert(html.includes('data-ak-advance="seed-card"'),
  "Move button carries card_key, not numeric id");
assert(!html.includes('data-ak-advance="99"'),
  "Move button never carries numeric db id");

/* Two layers (Alex 2026-12-06 06:40): Normal + Interactive,
   main Kanban-এর একই state.kanbanMode preference + viewport/
   canvas/controls reuse; Normal-এ স্পষ্ট left/right scroll। */
D.adibaKanbanStateForTest({error:"",fixture:false,
  at:Date.now(),busy:{},problemFilter:"all",
  data:{tasks:[task({id:99,card_key:"seed-card",
    key:"seed-card"})],problems:[problem()],summary:null}});
D.state.kanbanMode="normal"; D.state.kanbanDensity="compact";
html=D.pageAdibaKanban({principal_kind:"owner"});
assert(html.includes('data-kanban-mode="normal"')
  &&html.includes('data-kanban-mode="interactive"'),
  "mode toggle rendered");
assert(/data-kanban-mode="normal" aria-pressed="true"/.test(html),
  "normal toggle pressed in normal mode");
assert(html.includes("ak-board ak-board-normal"),
  "normal layer class");
assert(!html.includes("kanban-viewport"),
  "normal layer has no interactive viewport");
assert.strictEqual((html.match(/class="ak-col /g)||[]).length,7,
  "normal: 7 stages");
assert(html.indexOf("ak-board-normal")<html.indexOf("ak-problems"),
  "normal: problems below board");
assert(html.includes('data-ak-advance="seed-card"'),
  "normal: Move button present");
D.state.kanbanMode="interactive";
html=D.pageAdibaKanban({principal_kind:"owner"});
assert(/data-kanban-mode="interactive" aria-pressed="true"/
  .test(html),"interactive toggle pressed");
assert(html.includes("kanban-viewport ak-viewport"),
  "interactive viewport reused");
assert(html.includes("kanban-canvas"),"interactive canvas");
assert(html.includes("width:2316px"),
  "canvas width 7 cols compact (7*320+6*12+4)");
assert(html.includes("ak-board ak-board-interactive"),
  "interactive layer class");
for(const z of ["out","in","fit","reset"])
  assert(html.includes('data-kanban-zoom="'+z+'"'),
    "zoom control "+z);
assert(html.includes("kanban-hint")
  &&html.includes("Drag = pan"),"interactive hint");
assert.strictEqual((html.match(/class="ak-col /g)||[]).length,7,
  "interactive: 7 stages");
assert(html.indexOf("kanban-viewport")<html.indexOf("ak-problems"),
  "interactive: problems below board");
assert(html.includes('data-ak-advance="seed-card"'),
  "interactive: Move button present");
D.state.kanbanDensity="comfortable";
html=D.pageAdibaKanban({principal_kind:"owner"});
assert(html.includes("width:2620px"),
  "canvas width 7 cols comfortable (7*360+6*16+4)");
assert(html.includes("ak-board-interactive density-comfortable"),
  "comfortable density class interactive");
assert.strictEqual(D.kanbanCanvasWidth(),2248,
  "main Kanban canvas width unchanged comfortable");
D.state.kanbanDensity="compact"; D.state.kanbanMode="normal";
assert.strictEqual(D.kanbanCanvasWidth(),1992,
  "main Kanban canvas width unchanged compact");
assert.strictEqual(D.kanbanCanvasWidth(7),2316,"ak canvas width fn");
/* CSS: Normal LR scroll স্পষ্ট, column fixed, snap, scrollbar
   দৃশ্যমান, board cap, column vertical scroll, mobile 84vw */
for(const needle of [".ak-board{display:flex",
    ".ak-board-normal{overflow-x:auto",
    "max-height:calc(100dvh - 240px)",
    "scroll-snap-type:x proximity",
    ".ak-board-normal::-webkit-scrollbar{height:12px}",
    "flex:0 0 320px","flex:0 0 360px",
    ".ak-board-normal>.ak-col{overflow-y:auto",
    ".ak-board-interactive{overflow:visible",
    "width:max-content","min(84vw,340px)","min(88vw,380px)"])
  assert(css.includes(needle),"two-layer css: "+needle);
assert(!css.includes("repeat(7,minmax(248px,1fr))"),
  "old squeezed 7-col grid gone");
assert(!/\.ak-board[^{]*\{[^}]*scrollbar[^}]*display:none/.test(css),
  "ak LR scrollbar never hidden");
/* Wiring: fit on adiba-kanban entry, Move drag guard */
assert(src.includes('route.page==="adiba-kanban"')
  &&src.includes("kanbanView.board"),"interactive fit wiring");
assert((src.match(/kanbanDragMovedAt<250/g)||[]).length>=2,
  "drag-moved guard on card + Move button");

console.log("adiba-kanban UI test: ALL PASS");
