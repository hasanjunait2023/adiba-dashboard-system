/* Founder Next Moves page UI test (2026-12-06)
   node backend/tests/test_dashboard_next_moves.js
   API contract (primary): GET /api/next-moves,
   POST /api/next-moves/{id}/dispatch|tick|complete.
   Fixture fallback must stay honestly labelled and disabled;
   live data renders every card field, escaped. */
"use strict";
const assert=require("assert");
const D=require("../api/dashboard.js");
const fs=require("fs");
const path=require("path");

/* Nav: Overview section membership (Alex: menubar overview item) */
assert(D.NAV.some(n=>n.key==="next-moves"
  &&/Founder Next Moves/.test(n.label)),"NAV next-moves entry");
const overview=D.NAV_SECTIONS.find(s=>s.label==="OVERVIEW");
assert(overview&&overview.keys.includes("next-moves"),
  "next-moves inside OVERVIEW section");

/* Source wiring: route, API paths, handlers */
const src=fs.readFileSync(path.join(__dirname,"..","api","dashboard.js"),
  "utf8");
for(const needle of ['"next-moves":pageNextMoves',
    '"/api/next-moves"','data-nm-action','data-nm-tick',
    'data-nm-refresh','loadNextMoves(true,nextMovesState.scope)',
    'data-nm-scope','data-nm-select','dispatch-many',
    'Dispatch selected ('])
  assert(src.includes(needle),"wiring: "+needle);
for(const act of ["dispatch","tick","complete"])
  assert(src.includes('"/"+action')||src.includes(act),
    "action path segment "+act);
const css=fs.readFileSync(path.join(__dirname,"..","api","dashboard.css"),
  "utf8");
for(const cls of [".nm-grid",".nm-card",".nm-fixture",".nm-completed",
    ".nm-gate-tierc",".nm-tick",".nm-toggle",".nm-batchbar",
    ".nm-verified",".nm-select"])
  assert(css.includes(cls),"css "+cls);

/* Loading state: honest, no invented cards */
D.nextMovesStateForTest({data:null,error:"",loading:false,at:0,
  fixture:false,busy:{}});
let html=D.pageNextMoves({principal_kind:"owner"});
assert(html.includes("Founder Next Moves"),"heading");
assert(html.includes("Reading your next moves"),"honest loading");
assert(!html.includes("nm-card\""),"no cards while loading");
assert(html.includes("— / 15 active"),"no invented count");

/* Fixture fallback: 15 samples, labelled, actions disabled */
assert.strictEqual(D.NM_FIXTURE_CARDS.length,15,"15 fixture cards");
D.nextMovesStateForTest({error:"http 404",fixture:true,at:0,
  data:{active:D.NM_FIXTURE_CARDS,completed:[],pool:null,
    target:15,refill:null}});
html=D.pageNextMoves({principal_kind:"owner"});
assert(html.includes("Preview fixture — not live recommendations"),
  "fixture honest label");
assert(html.includes("http 404"),"fixture error detail");
assert.strictEqual((html.match(/class="card nm-card/g)||[]).length,15,
  "15 fixture cards rendered");
assert(html.includes("15 / 15 active"),"fixture count line");
assert(/data-nm-action="dispatch"[^>]*disabled/.test(html),
  "fixture dispatch disabled");
assert(/data-nm-tick="fixture-1"[^>]*disabled/.test(html),
  "fixture tick disabled");
assert(html.includes("pool / refill status unavailable"),
  "fixture pool honest");
assert(html.includes("Completed"),"completed section in fixture");
assert(html.includes("Nothing completed yet"),"completed empty honest");

/* Live data: every field, gates, statuses, escaping, pool line */
const card=(over)=>Object.assign({id:7,card_key:"nm-7",
  title:"Close Mentor 01 holdout gap",category:"mentor",
  why_now:"Holdout is the last blocker before readiness.",
  expected_outcome:"Blind labels complete, tuning firewall intact.",
  owner_team:"mentor-01-team",expected_minutes:90,
  difficulty:"medium",gate:"none",status:"active",score:87},over||{});
const live={active:[
    card(),
    card({id:8,card_key:"nm-8",title:"Spec freeze <script>alert(1)</script>",
      category:"strategy",gate:"mama",status:"ticked",
      expected_minutes:45,score:null}),
    card({id:9,title:"Raw Spread account decision",
      category:"founder",gate:"alex_tier_c",status:"active",
      expected_minutes:30}),
    card({id:10,title:"Already sent",category:"system",
      status:"dispatched",board_task_key:"nm-board-10",
      expected_minutes:125})],
  completed:[card({id:3,card_key:"nm-3",title:"Finished move",
    category:"ai-capability",
    status:"completed",completed_at:"2026-12-06T04:00:00+06:00",
    board_task_key:"nm-board-3"})],
  dispatched:[card({id:11,card_key:"nm-11",title:"Sent move",
    category:"system",status:"dispatched",
    acted_at:"2026-12-06T04:10:00+06:00",
    board_task_key:"nm-board-11"})],
  pool:12,target:15,refill:null};
D.nextMovesStateForTest({error:"",fixture:false,at:Date.now(),
  data:live,busy:{}});
html=D.pageNextMoves({principal_kind:"owner"});
for(const label of ["Why now","Expected outcome","Mentor","Strategy",
    "Founder","System","No gate","Mama gate","Alex Tier C",
    "mentor-01-team","1 h 30 min","45 min","2 h 5 min","Score 87",
    "Dispatch","Dispatch for approval","Tick","Complete",
    "Ticked","Dispatched · nm-board-10","Finished move",
    "research pool: 12 cards ready","refill keeps 15 active",
    "4 / 15 active"])
  assert(html.includes(label),"live render: "+label);
assert(!html.includes("<script>alert(1)</script>"),"title escaped");
assert(html.includes("&lt;script&gt;"),"escaped title visible");
assert(html.includes("Tier C: dispatch sends this for your approval"),
  "tier C honesty note");
assert(html.includes("Only 4 of 15 cards are active"),
  "short-grid honest note, no filler");
assert(/data-nm-tick="nm-8"[^>]*checked/.test(html),
  "ticked checkbox checked (card_key identity)");
assert(html.includes("Sent move")&&html.includes("nm-board-11"),
  "dispatched row under Completed section");
assert(/data-nm-action="dispatch" data-nm-id="nm-7"(?![^>]*disabled)/.test(html),
  "live dispatch enabled with card_key");
assert(src.includes('payload={card_key:id}'),
  "POST body {card_key} backend contract");
assert(src.includes('apiBase+"/"+action'),
  "POST /api/next-moves/{action} backend contract");
assert(html.indexOf("nm-grid")<html.indexOf("nm-completed"),
  "completed below grid");

/* Normalizer: alternate backend shapes stay truthful */
let n=D.nmNormalize({items:[card(),card({id:4,status:"completed"}),
  card({id:5,status:"pool"})],pool_count:9});
assert.strictEqual(n.active.length,1,"items active split");
assert.strictEqual(n.completed.length,1,"items completed split");
assert.strictEqual(n.pool,9,"pool_count");
n=D.nmNormalize({active:[card()],completed:[],pool:{count:3}});
assert.strictEqual(n.pool,3,"pool.count");
n=D.nmNormalize([card(),card({id:6,status:"archived"})]);
assert.strictEqual(n.active.length,1,"array shape, archived out");
assert.strictEqual(n.pool,null,"unknown pool stays null, not invented");
assert.strictEqual(D.nmTime(0),"time not set");
assert.strictEqual(D.nmTime(60),"1 h");

/* Mentor toggle: verified-ready fields + multiple dispatch */
const mentorCard=(over)=>card(Object.assign({scope:"mentor",
  mentor_project:"mentor-02",roadmap_stage:"Freeze gate",
  goal_link:"First READY_FOR_TEST toward profitable portfolio.",
  validation_status:"verified_ready",
  validation_basis:"Checked against roadmap state and Mama gate.",
  title:"Rayner freeze pack"},over||{}));
D.nextMovesStateForTest({scope:"mentor",error:"",fixture:false,
  at:Date.now(),busy:{},selected:{"nm-7":true},
  data:{scope:"mentor",active:[mentorCard(),
    mentorCard({id:12,card_key:"nm-12",mentor_project:"mentor-01",
      title:"ICT OP pack"})],completed:[],dispatched:[],
    pool:15,target:15}});
html=D.pageNextMoves({principal_kind:"owner"});
for(const label of ["Founder Moves","Mentor Projects",
    "Verified ready","Rayner Teo · Mentor 02","ICT · Mentor 01",
    "Roadmap stage · validation basis","Freeze gate",
    "First READY_FOR_TEST","1 selected","Select all","Clear",
    "Dispatch selected (1)","does not claim a validated"])
  assert(html.includes(label),"mentor render: "+label);
assert(/data-nm-select="nm-7"[^>]*checked/.test(html),
  "mentor select checked");
assert(html.includes("nm-selected"),"selected card highlighted");
D.nextMovesStateForTest({scope:"founder",selected:{}});

console.log("next-moves UI test: ALL PASS");
