/* Live Task Flow page test (Alex 2026-12-06; checker C1-C7)
   node backend/tests/test_dashboard_task_flow.js — fixture only. */
"use strict";
const assert=require("assert");
const fs=require("fs"), path=require("path");
const D=require("../api/dashboard.js");
/* Code-split slice (kha): page logic chunk-task-flow.js-e; test
   chunk load korei delegator chalabe (browser-e gate load kore). */
assert.strictEqual(D.applyRouteChunkData("task-flow",
  require("../api/chunk-task-flow.js")),true,"task-flow chunk load");
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8")
  +fs.readFileSync(path.join(__dirname,"../api/chunk-task-flow.js"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");

assert(D.NAV.some(n=>n.key==="task-flow"),"NAV task-flow");
assert(D.NAV_SECTIONS.some(s=>s.keys.includes("task-flow")),"section");
assert(js.includes('fetch("/api/v1/task-flow?limit=30'),"API fetch");
assert(js.includes('pg==="task-flow") loadTaskFlow(true)'),"C5 SSE refetch");
assert(css.includes("@media (prefers-reduced-motion:reduce)"),"C7 reduced");
assert(css.includes(".tf-flow-note.is-active"),"C9 active note class");
assert(css.includes(".tf-flow-note.is-active .tf-note-dot"),"C9 blinking active dot");
assert(css.includes(".tf-pulse"),"signal pulse");

const T0="2026-12-06T08:00:00+06:00";
const task=(over)=>Object.assign({
  task_key:"demo-task",title:"Demo <b>task</b>",status:"চলছে",
  assignee_team:"Frontend Team",canonical_team:"Frontend Team",
  assignee_agent:"Frontend Development Lead",progress_pct:40,
  created_at:T0,started_at:T0,completed_at:null,
  updated_at:"2026-12-06T08:30:00+06:00",
  events:[
    {from_actor:"Adiba",from_team:"CEO / Pilot",
     to_actor:"Jamal",to_team:"Project Delivery",
     event_type:"dispatch",note:"handover",
     occurred_at:"2026-12-06T08:01:00+06:00"},
    {from_actor:"Jamal",from_team:"Project Delivery",
     to_actor:"Frontend Development Lead",to_team:"Frontend Team",
     event_type:"handoff",note:"",
     occurred_at:"2026-12-06T08:05:00+06:00"},
    {from_actor:"Mystery Person",from_team:null,
     to_actor:"Unknown Helper",to_team:null,
     event_type:"handoff",note:"help: need review",
     occurred_at:"2026-12-06T08:20:00+06:00"},
  ]},over||{});

/* C3 origin explicit Adiba; C1 unknown team honest; C2 explicit branch */
let flow=D.taskFlowNodes(task());
assert.strictEqual(flow.hasChain,true);
assert.strictEqual(flow.nodes[0].actor,"Adiba");
assert.strictEqual(flow.nodes[0].kind,"origin-adiba");
assert.strictEqual(flow.nodes[1].team,"Project Delivery");
assert.strictEqual(flow.nodes[3].team,null);
assert.strictEqual(flow.nodes[3].branch,true,"explicit help: branch");
assert.strictEqual(flow.nodes[2].branch,false,"linear hop not branch");

/* C2: no explicit prefix + sequential = linear, never guessed branch */
flow=D.taskFlowNodes(task({events:[
  {from_actor:"Adiba",from_team:"CEO / Pilot",to_actor:"A Team",
   to_team:"A Team",event_type:"dispatch",note:"",
   occurred_at:T0},
  {from_actor:"A Team",from_team:"A Team",to_actor:"B Team",
   to_team:"B Team",event_type:"handoff",note:"please check",
   occurred_at:"2026-12-06T08:10:00+06:00"}]}));
assert(flow.nodes.every(n=>!n.branch),"no guessed branch");

/* C3: non-Adiba origin recorded honestly, no fake Adiba */
flow=D.taskFlowNodes(task({events:[
  {from_actor:"Alex",from_team:"Owner",to_actor:"Jamal",
   to_team:"Project Delivery",event_type:"dispatch",note:"",
   occurred_at:T0}]}));
assert.strictEqual(flow.nodes[0].actor,"Alex");
assert.strictEqual(flow.nodes[0].kind,"origin-recorded");

/* No chain record: honest empty, no fake edge */
flow=D.taskFlowNodes(task({events:[]}));
assert.strictEqual(flow.hasChain,false);
const noChain=D.taskFlowCanvasHtml(task({events:[]}));
assert(noChain.includes("No chain record"),"honest no-chain label");
assert(noChain.includes('data-tf-note-kind="empty"'),"C9 empty is a note");
assert(noChain.includes("data-tf-connector"),"C9 empty note connected");

/* Card: English status, current team labelled, escaped title,
   total timer + per-node timer, unknown initials */
D.taskFlowStateForTest({data:{limit:30,tasks:[task()],
  completed_today:[{task_key:"done-1",title:"Finished <i>thing</i>",
    status:"সম্পন্ন",canonical_team:"Backend Team",
    assignee_agent:"Backend Lead",
    completed_at:"2026-12-06T10:00:00+06:00",
    evidence_link:"https://example.com/proof"}]},
  error:"",expanded:{"demo-task":true},filter:"all",
  celebrateNow:{},doneOpen:false,view:{x:24,y:24,k:.72},
  newKeys:{},innerView:{}});
let html=D.pageTaskFlow({principal_kind:"owner"});
assert(html.includes("Live Task Flow"),"heading");
assert(html.includes("Running"),"English status");
assert(html.includes("Current team:"),"C1 current team labelled");
assert(html.includes("Demo &lt;b&gt;task&lt;/b&gt;"),"escaped");
assert(html.includes("team unknown"),"C1 unknown label");
assert(html.includes("tf-initials"),"C1 initials avatar");
assert(html.includes("Origin · CEO / Pilot"),"C3 origin label");
assert(html.includes("Branch / help (recorded)"),"C2 branch label");
assert(html.includes("data-stopwatch-start"),"C4 ticking timer");
assert(html.includes("tf-pulse"),"live signal on active edge");
assert(html.includes("newest 30"),"C6 scope written");
assert(html.includes("moves to Completed today"),"done leaves canvas");
assert(html.includes('data-tf-single-canvas="1"'),"single canvas");
assert(html.includes('data-tf-world="1"'),"world plane");
assert(html.includes("translate(24px,24px) scale(0.72)"),"camera transform");
assert(html.includes('data-tf-heading-node="1"'),"heading node inside");
assert(html.includes("left:40px;top:40px"),"node positioned in canvas");
assert(!html.includes("tf-list"),"no separate card list");
/* C9 Alex 14:44: NO card system — প্রত্যেক note individual,
   title note-এর under-এ flow notes connected tree; inner zoom
   ওই tree-র zoom */
assert(html.includes('data-tf-tree="demo-task"'),"task tree region");
assert(html.includes('data-tf-note-kind="title"'),"title note individual");
assert(html.includes('data-tf-note-kind="origin"'),"origin note individual");
assert(html.includes('data-tf-note-kind="hop"'),"hop note individual");
assert(html.includes('data-tf-note-kind="branch"'),"branch note individual");
assert(html.includes('data-tf-note-kind="roadmap"'),"roadmap note individual");
assert((html.match(/data-tf-note="1"/g)||[]).length>=6,
  "title+origin+2 hop/branch+roadmap = individual notes");
assert((html.match(/data-tf-connector="1"/g)||[]).length>=5,
  "connector edge before every note under title");
assert(html.includes('data-tf-parent="demo-task"'),"notes under this task");
assert(html.includes("tf-connector-line"),"connected line");
assert(html.includes("tf-connector-stub"),"branch connector stub");
assert(html.includes("tf-flow-note is-branch"),"branch note indent class");
assert(!html.includes("tf-card"),"no card classes in html");
assert(!css.includes(".tf-card"),"no card classes in css");
assert(!css.includes(".tf-node"),"no node-card css left");
assert(!css.includes(".tf-edge"),"no horizontal edge-card css left");
assert(!css.includes(".tf-track"),"no horizontal track css left");
assert(!js.includes("taskFlowCardHtml"),"no card renderer");
assert(!html.includes('class="card"'),"no card box in task-flow page");
/* flat note look: no box/shadow/radius/background fill */
const flowNoteCss=css.slice(css.indexOf(".tf-flow-note{"),
  css.indexOf(".tf-flow-note.is-branch"));
assert(flowNoteCss.includes("background:transparent"),"note no fill box");
assert(flowNoteCss.includes("border-radius:0"),"note no card radius");
assert(flowNoteCss.includes("box-shadow:none"),"note no card shadow");
const titleCss=css.slice(css.indexOf(".tf-title-note{"),
  css.indexOf(".tf-task-tree.is-running .tf-title-note"));
assert(titleCss.includes("background:transparent"),"title note no fill");
assert(titleCss.includes("box-shadow:none"),"title note no shadow");
const innerCss=css.slice(css.indexOf(".tf-inner-canvas{"),
  css.indexOf(".tf-inner-canvas.panning"));
assert(innerCss.includes("border:0"),"notes region not a box viewport");
assert(innerCss.includes("background:transparent"),"notes region no fill");
assert(html.includes('data-tf-inner-canvas="demo-task"'),"inner notes region");
assert(html.includes('data-tf-inner-world="demo-task"'),"inner world");
assert(html.includes('data-tf-inner-zoom="-1"'),"inner zoom out btn");
assert(html.includes('data-tf-inner-zoom="1"'),"inner zoom in btn");
assert(html.includes('data-tf-inner-zoom="2"'),"inner fit btn");
assert(html.includes('data-tf-inner-zoom="0"'),"inner reset btn");
assert(html.includes('data-tf-inner-zoom="3"'),"inner 100% btn");
assert(html.includes("Connected notes"),"connected notes labelled");
assert(html.includes("no cards"),"no-card copy");
assert(html.includes("individual note"),"individual note copy");
assert(html.includes("connected top to bottom"),"tree copy");
assert(html.includes("stack side by side"),"side-by-side copy");
assert(css.includes(".tf-inner-canvas"),"inner canvas css");
assert(css.includes(".tf-title-note"),"note css");
assert(css.includes(".tf-connector"),"connector css");
assert(js.includes("tfInnerPointers"),"inner pinch/drag path");
assert(js.includes('closest(".tf-inner-canvas")'),"inner gesture guard");
assert(!html.includes("tf-board-track"),"no card-list track");
assert(html.includes("One animated canvas"),"canvas copy");
assert(html.includes("Completed today (1)"),"dropdown count");
assert(!html.includes("Finished"),"dropdown closed by default");
assert(js.includes("tfZoomAt"),"wheel/pinch zoom path");
assert(js.includes('addEventListener("wheel"'),"wheel zoom bound");
assert(css.includes(".tf-world"),"world css");
assert(css.includes("touch-action:none"),"pinch pan css");

/* Done task never renders on canvas; dropdown lists it escaped */
D.taskFlowStateForTest({doneOpen:true});
html=D.pageTaskFlow({principal_kind:"owner"});
assert(html.includes('data-tf-done-panel="1"'),"dropdown panel");
assert(html.includes("Finished &lt;i&gt;thing&lt;/i&gt;"),"done escaped");
assert(html.includes("https://example.com/proof"),"evidence link");
D.taskFlowStateForTest({data:{limit:30,
  tasks:[task({task_key:"done-2",status:"সম্পন্ন"})],
  completed_today:[]},doneOpen:false});
html=D.pageTaskFlow({principal_kind:"owner"});
assert(!html.includes('data-tf-note-key="done-2"'),"done not on canvas");
assert(html.includes("Canvas is clear"),"empty canvas honest");

/* Layout: deterministic, no overlap, wraps shelves */
const many=Array.from({length:6},(_,i)=>task({task_key:"t"+i}));
const lay=D.taskFlowLayout(many);
assert.strictEqual(lay.places.length,6);
for(let i=0;i<lay.places.length;i++)for(let j=i+1;j<lay.places.length;j++){
  const a=lay.places[i],b=lay.places[j];
  assert(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,
    "no overlap "+i+" "+j);
}
assert(lay.worldH>640,"world grows");

/* Loading + error honest states, no invented numbers */
D.taskFlowStateForTest({data:null,error:"",expanded:{}});
html=D.pageTaskFlow({principal_kind:"owner"});
assert(html.includes("Reading live task flow"),"loading");
D.taskFlowStateForTest({error:"http 503"});
html=D.pageTaskFlow({principal_kind:"owner"});
assert(html.includes("data unavailable"),"error state");

/* SSE append simulation: new task data -> new heading node in same
   canvas on re-render, no reload (loadTaskFlow(true) path, C5) */
D.taskFlowStateForTest({data:{limit:30,tasks:[task()]},error:"",
  expanded:{},filter:"all",celebrateNow:{}});
let before=D.pageTaskFlow({principal_kind:"owner"});
D.taskFlowStateForTest({data:{limit:30,tasks:[
  task({task_key:"new-voice-task",title:"New voice task heading"}),
  task()]}});
let after=D.pageTaskFlow({principal_kind:"owner"});
assert.strictEqual((before.match(/data-tf-heading-node/g)||[]).length,1);
assert.strictEqual((after.match(/data-tf-heading-node/g)||[]).length,2);
assert(after.includes("New voice task heading"),"appended heading node");
assert.strictEqual((after.match(/data-tf-single-canvas/g)||[]).length,1,
  "still one canvas after append");

/* C9 inner zoom behaviour: default fit shows whole connected
   tree, in/out/reset/100% per task, independent of global view
   and other tasks' trees */
D.taskFlowStateForTest({data:{limit:30,tasks:[task(),
  task({task_key:"other-task"})]},error:"",expanded:{},
  filter:"all",celebrateNow:{},innerView:{},
  view:{x:24,y:24,k:.72}});
const t1=task(), geom=D.taskFlowInnerGeom(t1);
const fit=D.taskFlowInnerView(t1);
assert(Math.abs(fit.k-geom.fit)<1e-9,"default inner = fit (total)");
assert(geom.notesH*fit.k<=620,"fit height shows whole tree");
assert.strictEqual(geom.notesW,380,"tree column width");
const zoomed=D.taskFlowInnerZoom(t1,1);
assert(zoomed.k>fit.k,"inner zoom in increases");
const zoomed2=D.taskFlowInnerZoom(t1,1);
assert(zoomed2.k>zoomed.k,"inner zoom in again");
const out=D.taskFlowInnerZoom(t1,-1);
assert(out.k<zoomed2.k,"inner zoom out decreases");
const hundred=D.taskFlowInnerZoom(t1,3);
assert.strictEqual(hundred.k,1,"inner 100%");
const reset=D.taskFlowInnerZoom(t1,0);
assert(Math.abs(reset.k-geom.fit)<1e-9,"inner reset back to fit");
/* other note untouched + global view untouched */
const other=D.taskFlowInnerView(task({task_key:"other-task"}));
assert(Math.abs(other.k-D.taskFlowInnerGeom(task()).fit)<1e-9,
  "other note inner zoom independent");
html=D.pageTaskFlow({principal_kind:"owner"});
assert(html.includes("translate(24px,24px) scale(0.72)"),
  "global canvas zoom intact after inner zoom");
assert.strictEqual((html.match(/data-tf-inner-canvas=/g)||[]).length,2,
  "each task tree has its own notes zoom region");
assert.strictEqual((html.match(/data-tf-note-kind="title"/g)||[]).length,2,
  "two title notes");
assert((html.match(/data-tf-note="1"/g)||[]).length>=12,
  "each task: title+flow+roadmap individual notes");
/* layout: fixed tree width, tasks stack side by side same shelf */
const lay2=D.taskFlowLayout([task(),task({task_key:"x"})]);
assert(lay2.places.every(pl=>pl.w===380),"fixed tree width");
assert(lay2.places[1].x>lay2.places[0].x,"side-by-side stack");
assert.strictEqual(lay2.places[1].y,lay2.places[0].y,"same shelf row");
/* inner zoom-in grows that tree height (re-layout, no overlap) */
D.taskFlowInnerZoom(task(),1); D.taskFlowInnerZoom(task(),1);
const lay3=D.taskFlowLayout([task(),task({task_key:"x"})]);
assert(lay3.places[0].h>lay2.places[0].h,"zoom-in taller tree");
D.taskFlowStateForTest({innerView:{}});

console.log("test_dashboard_task_flow: PASS");
