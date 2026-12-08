/* chunk-task-flow.js — lazy route chunk (code-split 2026-12-06).
   Planning: teams/frontend/DASHBOARD-CODE-SPLIT-PLANNING-2026-12-06.md
   slice (kha). Shudhu #/task-flow route-e load hoy (core loader
   loadRouteChunk); core dashboard.js-e page logic nei, cold load
   halka. Marker-er majher block dashboard.js theke verbatim
   sorano — logic bodlale ei file-ei bodlao, core-e noy.
   Gesture listener chunk load-er porei register hoy (factory
   toirir somoy); .tf-* element shudhu ei route-ei thake bole
   achoron oporibortito. Classic script, CSP script-src 'self'
   ottut. */
(function(){
"use strict";
/*__CHUNK_LOGIC_START__*/
function createTaskFlowPage(deps){
const {esc,icon,emptyState,fmtDate,fmtStopwatch,stopwatchHtml,STATUS_META,ACTIVE_STATUSES,num,state,parseRoute,render,ago,avatar}=deps;
/* R32: scoped non-passive wheel (core helper); old core fallback. */
const wheelZoom=deps.wheelZoom||((sel,h)=>document.addEventListener("wheel",h,{passive:false}));
/*__TASKFLOW_LOGIC_START__*/
/* ---------- Live Task Flow (Alex 2026-12-06 14:08) ----------
   Planning teams/frontend/LIVE-TASK-FLOW-PAGE-PLANNING-2026-12-06.md;
   checker PASS WITH CONDITIONS C1-C7 binding:
   C1 actor->team শুধু backend registry mapping (agents/aliases/teams);
      অজানা actor = initials avatar + "team unknown"; বর্তমান
      assignee_team শুধু title note-এ "Current team" label-এ, flow note-এ নয়।
   C2 branch deterministic নিয়ম: (ক) note-এ explicit "branch:"/"help:"
      prefix, অথবা (খ) dispatch/handoff যেখানে from_actor আগের node
      তালিকায় আছে কিন্তু immediate predecessor নয় (আগের actor side
      work খুলল)। এর বাইরে সব linear — অনুমানে branch নয়।
   C3 origin: প্রথম chain record-এর from_actor-ই origin node; Adiba
      হলে Adiba avatar+নাম explicit; অন্য কেউ হলে সেই নামই সৎ label,
      fake Adiba origin নয়; chain record না থাকলে "No chain record"।
   C4 timer দুই স্তর: title note total = stopwatchHtml (started_at, NULL
      হলে created_at fallback tooltip-এ লিখিত) + per-node hop সময়
      (occurred_at -> পরের event; চলমান node ticking, বাকি frozen)।
   C5 SSE: scheduleRefetch এই page-এ loadTaskFlow(true) চালায় — খোলা
      canvas-এ নতুন node/edge reload ছাড়া; celebration শুধু session-এ
      দেখা সম্পন্ন transition-এ একবার, প্রথম load/reload-এ replay নয়;
      node-এ শুধু tick।
   C6 scope (Alex correction 2026-12-06 14:24): একটাই animated
      canvas (world plane, drag-pan + wheel/pinch/button zoom);
      individual card list নয় — প্রত্যেক কাজ canvas-এর ভিতরে
      heading node। API newest-first default 30 (max 60) শুধু
      not-done কাজ canvas-এ; gate pass হয়ে সম্পন্ন হলে node
      canvas ছেড়ে "Completed today" dropdown-এ (completed_at আজ,
      Asia/Dhaka) — page-এ লিখিত।
   C7 motion: animation শুধু active node/edge-এ, node cap 30,
      heading node-এ শেষ 8 hop; reduced-motion CSS-এ বন্ধ।
   C8 (Alex 2026-12-06 14:31 BINDING): card system নয় — প্রত্যেক
      কাজ title-wise note (heading note, card look বাতিল); প্রত্যেক
      note-এর ভিতরের flow canvas-এ আলাদা inner zoom in/out/
      fit/reset/100% + wheel/pinch/drag-pan, default fit (total
      এক নজরে); global canvas zoom/pan অটুট, inner gesture global-কে
      নাড়ায় না।
   C9 (Alex 2026-12-06 14:44 BINDING): Canvas-এ card view/card
      based নয়, কোনো card system নয় — box/shadow/radius look
      সম্পূর্ণ বাতিল। প্রত্যেকটা note individual: একটা কাজের title
      note-এর under-এ তার flow notes (Adiba origin, team hop,
      branch, roadmap) আলাদা আলাদা note হিসেবে উপর থেকে নিচে
      connected line/edge দিয়ে যুক্ত tree; নতুন task canvas-এ
      side-by-side stack হয়। Inner zoom এখন ওই কাজের connected
      notes tree-র zoom (আলাদা বাক্স-viewport নয়), global
      zoom/pan + blinking active + celebration একবার + Completed
      today dropdown + SSE append অটুট। */
const taskFlowState={data:null,error:"",loading:false,at:0,attemptAt:0,
  expanded:{},view:{x:24,y:24,k:.72},filter:"all",offsetMs:0,
  seenStatus:{},celebrated:{},celebrateNow:{},lastKnown:{},innerView:{},
  newKeys:{},doneOpen:false};
function taskFlowStateForTest(patch){
  Object.assign(taskFlowState,patch||{}); return taskFlowState; }
async function loadTaskFlow(force){
  if(typeof window!=="undefined"&&window.__adibaLivePaused
     &&window.__adibaLivePaused()) return; /* Live OFF: pulling 0 */
  if(typeof fetch==="undefined"||!state.authed||taskFlowState.loading)
    return;
  const now=Date.now();
  if(!force&&taskFlowState.data&&now-taskFlowState.at<15000) return;
  if(!force&&taskFlowState.error&&now-taskFlowState.attemptAt<15000)
    return;
  taskFlowState.loading=true; taskFlowState.attemptAt=now;
  try{
    const tenant=encodeURIComponent(state.tenantView||"adiba");
    const r=await fetch("/api/v1/task-flow?limit=30&tenant="+tenant);
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    const serverMs=Date.parse(j.server_time||"");
    if(Number.isFinite(serverMs))
      taskFlowState.offsetMs=serverMs-Date.now();
    /* C5 celebration: শুধু আগে দেখা non-done -> done transition-এ,
       একবার; প্রথম দেখায় seed মাত্র (reload replay নয়)। Done কাজ
       canvas payload-এ থাকে না (completed_today dropdown-এ যায়),
       তাই transition ধরা হয় completed_today থেকে; celebration
       node-টা lastKnown cache থেকে একবার দেখিয়ে তারপর canvas
       ছেড়ে dropdown-এই থাকে। নতুন কাজের heading node entrance
       animation পায় (প্রথম load-এ নয়)। */
    const hadData=!!taskFlowState.data;
    taskFlowState.newKeys={};
    for(const t of j.tasks||[]){
      if(hadData&&!(t.task_key in taskFlowState.seenStatus))
        taskFlowState.newKeys[t.task_key]=true;
      taskFlowState.lastKnown[t.task_key]=t;
      taskFlowState.seenStatus[t.task_key]=t.status;
    }
    for(const c of j.completed_today||[]){
      const prev=taskFlowState.seenStatus[c.task_key];
      if(prev&&prev!=="সম্পন্ন"
          &&!taskFlowState.celebrated[c.task_key]
          &&taskFlowState.lastKnown[c.task_key]){
        taskFlowState.celebrated[c.task_key]=true;
        taskFlowState.celebrateNow[c.task_key]=Object.assign({},
          taskFlowState.lastKnown[c.task_key],
          {status:"সম্পন্ন",completed_at:c.completed_at,
           progress_pct:100});
      }
      taskFlowState.seenStatus[c.task_key]="সম্পন্ন";
    }
    if(Object.keys(taskFlowState.celebrateNow).length
        &&typeof setTimeout!=="undefined")
      setTimeout(()=>{ taskFlowState.celebrateNow={};
        if(typeof location!=="undefined"
            &&parseRoute().page==="task-flow") render(); },5000);
    taskFlowState.data=j; taskFlowState.error="";
    taskFlowState.at=Date.now();
  }catch(e){ taskFlowState.error=String(e.message||e); }
  finally{ taskFlowState.loading=false;
    if(typeof location!=="undefined"
        &&parseRoute().page==="task-flow") render(); }
}
function taskFlowNodes(task){
  const events=(Array.isArray(task&&task.events)?task.events:[])
    .filter(e=>e&&(e.from_actor||e.to_actor))
    .slice().sort((a,b)=>String(a.occurred_at||"")
      .localeCompare(String(b.occurred_at||"")));
  if(!events.length) return {nodes:[],edges:[],hasChain:false};
  const nodes=[],edges=[];
  const first=events[0];
  nodes.push({actor:first.from_actor||"Unknown",team:first.from_team||null,
    kind:/^adiba$/i.test(String(first.from_actor||"").trim())
      ?"origin-adiba":"origin-recorded",
    at:first.occurred_at||task.created_at||null,eventType:"origin",
    branch:false});
  events.forEach((e,i)=>{
    const to=String(e.to_actor||"").trim();
    if(!to) return;
    const prev=nodes[nodes.length-1];
    if(prev&&prev.actor===to&&i>0) return;
    const note=String(e.note||"");
    const explicit=/^\s*(branch|help)\s*:/i.test(note);
    const from=String(e.from_actor||"").trim();
    const earlier=nodes.slice(0,-1).some(n=>n.actor===from);
    const branch=explicit||(earlier&&prev&&prev.actor!==from
      &&["dispatch","handoff"].includes(e.event_type));
    nodes.push({actor:to,team:e.to_team||null,kind:"hop",
      at:e.occurred_at||null,eventType:e.event_type||"handoff",
      branch:!!branch,note:note.slice(0,160)});
    edges.push({from:nodes.length-2,to:nodes.length-1,
      eventType:e.event_type||"handoff",at:e.occurred_at||null,
      branch:!!branch});
  });
  /* Per-node end: পরের node-এর সময়; শেষ node task অবস্থা অনুযায়ী। */
  nodes.forEach((n,i)=>{
    n.endAt=i+1<nodes.length?nodes[i+1].at
      :task.status==="সম্পন্ন"?(task.completed_at||task.updated_at)
      :task.updated_at||null;
    n.isLast=i===nodes.length-1;
  });
  return {nodes,edges,hasChain:true};
}
function taskFlowNodeTimerHtml(task,node,now){
  const start=Date.parse(node.at||"");
  if(!Number.isFinite(start)) return "";
  const at=now||Date.now();
  if(node.isLast&&ACTIVE_STATUSES.includes(task.status)){
    const adj=start-(taskFlowState.offsetMs||0);
    return `<span class="tf-timer is-live" data-stopwatch-start="${adj}"`
      +` title="This hop is running now; ticks live (server-time synced)">`
      +`${icon("clock")} <span data-stopwatch-time>`
      +`${fmtStopwatch(at-adj)}</span></span>`;
  }
  const end=Date.parse(node.endAt||"");
  if(!Number.isFinite(end)||end<start) return "";
  return `<span class="tf-timer" title="Time spent on this hop `
    +`(recorded chain timestamps)">${icon("clock")} `
    +`${fmtStopwatch(end-start)}</span>`;
}
function taskFlowInitials(name){
  const parts=String(name||"?").trim().split(/\s+/).filter(Boolean);
  return esc(((parts[0]||"?")[0]+((parts[1]||"")[0]||"")).toUpperCase());
}
/* C9: প্রত্যেক flow note individual — কোনো box/card নয়, শুধু
   বাম accent rule + dot; title note-এর under-এ connector line
   দিয়ে যুক্ত। Branch note ডানদিকে সরে (indent) dashed rule-এ। */
function taskFlowNodeHtml(task,node,idx,total){
  const active=node.isLast&&ACTIVE_STATUSES.includes(task.status);
  const blocked=node.isLast&&task.status==="blocked";
  const done=task.status==="সম্পন্ন"||!node.isLast;
  const cls=["tf-flow-note",node.branch?"is-branch":"",
    active?"is-active":"",blocked?"is-blocked":"",
    done?"is-done":"is-waiting"].filter(Boolean).join(" ");
  const team=node.team?esc(node.team):"team unknown";
  const kind=node.kind==="origin-adiba"||node.kind==="origin-recorded"
    ?"origin":node.branch?"branch":"hop";
  const kindLabel=node.kind==="origin-adiba"?"Origin · CEO / Pilot"
    :node.kind==="origin-recorded"?"Origin (as recorded)"
    :node.branch?"Branch / help (recorded)":esc(node.eventType);
  return `<div class="${cls}" data-tf-note="1" `
    +`data-tf-note-kind="${kind}" data-tf-note-idx="${idx}" `
    +`data-tf-parent="${esc(task.task_key)}"`
    +` title="${esc(node.actor)} — ${team}">`
    +`<span class="tf-note-dot" aria-hidden="true"></span>`
    +`<div class="tf-note-head-row">${node.team||/^adiba$/i.test(node.actor)
      ?avatar(node.actor,"tf-avatar")
      :`<span class="avatar tf-avatar tf-initials" aria-hidden="true">`
        +`${taskFlowInitials(node.actor)}</span>`}`
    +`<div class="tf-note-names"><b>${esc(node.actor)}</b>`
    +`<small class="${node.team?"":"tf-unknown"}">${team}</small></div>`
    +`${done?`<span class="tf-tick" aria-label="Done">${icon("check")}</span>`:""}`
    +`</div><div class="tf-note-meta-row"><span class="pill ${active?"run"
      :blocked?"blocked":done?"done":"wait"}">${kindLabel}</span>`
    +`${taskFlowNodeTimerHtml(task,node)}</div>`
    +`<div class="tf-note-time small muted">${node.at?esc(fmtDate(node.at)):"time not recorded"}</div>`
    +`</div>`;
}
/* Connector edge: title note -> origin -> hop -> ... -> roadmap,
   উপর থেকে নিচে vertical line; live edge-এ pulse নিচে নামে,
   branch edge dashed + horizontal stub দিয়ে indent note-এ যায়। */
function taskFlowConnectorHtml(task,label,opts){
  const o=opts||{};
  const cls=["tf-connector",o.branch?"is-branch":"",
    o.live?"is-live":"",o.blocked?"is-blocked":""]
    .filter(Boolean).join(" ");
  return `<div class="${cls}" data-tf-connector="1" `
    +`data-tf-parent="${esc(task.task_key)}" aria-hidden="true">`
    +`<span class="tf-connector-line"></span>`
    +`${o.branch?'<span class="tf-connector-stub"></span>':""}`
    +`${o.live?'<span class="tf-pulse"></span>':""}`
    +`<small>${esc(label||"")}</small></div>`;
}
/* Tree geometry (C9): task column side-by-side (width 380);
   notes tree natural height থেকে inner fit zoom — default fit-এ
   পুরো connected tree এক নজরে, zoom-in-এ detail। */
const TF_TREE_W=380,TF_NOTE_W=340,TF_FLOW_NOTE_H=104,
  TF_CONNECTOR_H=40,TF_ROADMAP_H=64,TF_TREE_FIT_H=620;
function taskFlowInnerGeom(task){
  const {nodes,hasChain}=taskFlowNodes(task);
  const shown=Math.min(nodes.length,8);
  const branch=nodes.slice(-8).some(n=>n.branch);
  const notesH=hasChain
    ?(shown+1)*TF_CONNECTOR_H+shown*TF_FLOW_NOTE_H+TF_ROADMAP_H
    :TF_CONNECTOR_H+72;
  const fit=Math.min(1,TF_TREE_FIT_H/notesH);
  return {nodes,hasChain,shown,branch,notesW:TF_TREE_W,notesH,
    trackW:TF_TREE_W,trackH:notesH,fit};
}
function taskFlowInnerFitView(task){
  const g=taskFlowInnerGeom(task);
  return {k:g.fit,x:0,y:0};
}
function taskFlowInnerView(task){
  const saved=taskFlowState.innerView[task.task_key];
  if(saved&&Number.isFinite(saved.k)) return saved;
  return taskFlowInnerFitView(task);
}
/* Inner zoom per task tree: dir -1 out, 1 in, 0 reset(=fit,total
   view), 2 fit, 3 = 100%. Zoom keeps tree centre anchored. */
function taskFlowInnerZoom(task,dir,cx,cy){
  const g=taskFlowInnerGeom(task);
  let v;
  if(dir===0||dir===2) v=taskFlowInnerFitView(task);
  else if(dir===3) v={k:1,x:0,y:0};
  else{
    const cur=taskFlowInnerView(task);
    const factor=dir>0?1.3:1/1.3;
    const k=Math.max(Math.min(.12,g.fit*.6),Math.min(2.2,cur.k*factor));
    const px=cx==null?28:cx, py=cy==null?0:cy;
    const wx=(px-cur.x)/cur.k, wy=(py-cur.y)/cur.k;
    v={k,x:px-wx*k,y:py-wy*k};
  }
  v.x=Math.max(-160,Math.min(60,v.x));
  v.y=Math.max(-(g.notesH*v.k)+160,Math.min(0,v.y));
  taskFlowState.innerView[task.task_key]=v;
  return v;
}
function taskFlowCanvasHtml(task){
  /* Connected notes tree under the title note (C9): origin/hop/
     branch/roadmap প্রত্যেকটা individual note, connector edge
     দিয়ে যুক্ত; inner zoom এই tree-রই zoom, বাক্স-viewport নয়।
     Roadmap = recorded path, future not predicted. */
  const {nodes,edges,hasChain}=taskFlowNodes(task);
  const g=taskFlowInnerGeom(task), v=taskFlowInnerView(task);
  const key=esc(task.task_key);
  const btn=(dir,label,aria)=>`<button type="button" `
    +`data-tf-inner-zoom="${dir}" data-tf-inner-key="${key}" `
    +`aria-label="${aria}">${label}</button>`;
  const bar=`<div class="tf-inner-bar"><span class="tf-inner-title">`
    +`Connected notes</span>`
    +`<span class="tf-zoom tf-inner-zoom" role="group" `
    +`aria-label="Notes zoom for this task">`
    +btn(-1,"−","Notes zoom out")
    +`<span data-tf-inner-label="${key}">${Math.round(v.k*100)}%</span>`
    +btn(1,"+","Notes zoom in")+btn(2,"Fit","Fit whole notes tree")
    +btn(3,"100%","Notes zoom to 100 percent")
    +btn(0,"Reset","Reset notes zoom to fit")
    +`</span><span class="small muted">scroll / pinch on the notes `
    +`to zoom them</span></div>`;
  let inner="";
  if(!hasChain){
    inner=taskFlowConnectorHtml(task,"no record yet")
      +`<div class="tf-flow-note tf-empty-note" data-tf-note="1" `
      +`data-tf-note-kind="empty" data-tf-parent="${key}">`
      +`<span class="tf-note-dot" aria-hidden="true"></span>`
      +`No chain record for this task yet — the connected notes `
      +`will appear here when dispatch/handoff events are `
      +`recorded. No edge is drawn without a record.</div>`;
  }else{
    const cap=8, shown=nodes.slice(-cap),
      skipped=nodes.length-shown.length;
    const parts=[];
    shown.forEach((node,i)=>{
      const edge=i===0?null:(edges[skipped+i-1]||{});
      const toActive=node.isLast
        &&ACTIVE_STATUSES.includes(task.status);
      const toBlocked=node.isLast&&task.status==="blocked";
      parts.push(taskFlowConnectorHtml(task,
        i===0?(skipped?`latest ${cap} of ${nodes.length} notes`
          :"origin")
          :(edge.eventType||""),
        {branch:!!node.branch,live:toActive,blocked:toBlocked}));
      parts.push(taskFlowNodeHtml(task,node,skipped+i,nodes.length));
    });
    parts.push(taskFlowConnectorHtml(task,"roadmap"));
    parts.push(`<div class="tf-flow-note tf-roadmap-note" `
      +`data-tf-note="1" data-tf-note-kind="roadmap" `
      +`data-tf-parent="${key}">`
      +`<span class="tf-note-dot" aria-hidden="true"></span>`
      +`<b>Roadmap</b> <span class="small muted">= the recorded `
      +`path above (${nodes.length} notes${skipped
        ?`, latest ${cap} shown, ${skipped} earlier in the record`
        :""}). Future steps are not predicted.</span></div>`);
    inner=parts.join("");
  }
  return `<div class="tf-tree-wrap" data-tf-flow="${key}">`+bar
    +`<div class="tf-inner-canvas" data-tf-inner-canvas="${key}" `
    +`tabindex="0" aria-label="Connected notes under this task. `
    +`Zoom in or out on these notes to see the whole tree or its `
    +`detail." style="height:${Math.round(g.notesH*v.k)}px">`
    +`<div class="tf-inner-world" data-tf-inner-world="${key}" `
    +`style="width:${g.notesW}px;height:${g.notesH}px;`
    +`transform:translate(${v.x}px,${v.y}px) scale(${v.k})">`
    +inner+`</div></div></div>`;
}
function taskFlowOpen(task){
  return task.task_key in taskFlowState.expanded
    ?!!taskFlowState.expanded[task.task_key]
    :ACTIVE_STATUSES.includes(task.status)
      ||task.status==="সম্পন্ন";
}
/* Deterministic shelf packing on the world plane (C9): প্রত্যেক
   task একটা notes tree column, নতুন task side-by-side stack হয়
   (সারি ভরলে পরের shelf); position শুধু task order/size/inner
   zoom-এর ওপর নির্ভর করে, SSE append-এ আগের tree নড়ে না
   (নিজের shelf-এর বাইরে)। Tree কোনো box নয় — transparent
   region, ভিতরে individual notes। */
function taskFlowLayout(tasks){
  const WORLD_W=2640,GAP=44,PAD=40;
  let x=PAD,y=PAD,rowH=0;
  const places=tasks.map(task=>{
    const open=taskFlowOpen(task);
    const g=taskFlowInnerGeom(task);
    const celebrate=!!taskFlowState.celebrateNow[task.task_key];
    const w=TF_TREE_W;
    const titleH=232, barH=56;
    const h=titleH+(celebrate?42:0)
      +(open?barH+Math.round(g.notesH*taskFlowInnerView(task).k)+16:0);
    if(x+w>WORLD_W-PAD&&x>PAD){ x=PAD; y+=rowH+GAP; rowH=0; }
    const place={task,x,y,w,h,open};
    x+=w+GAP; rowH=Math.max(rowH,h);
    return place;
  });
  return {places,worldW:WORLD_W,worldH:y+rowH+PAD};
}
function taskFlowNoteHtml(task,place){
  const meta=STATUS_META[task.status]
    ||{cls:"wait",label:task.status||"Unknown"};
  const open=place?place.open:taskFlowOpen(task);
  const celebrate=!!taskFlowState.celebrateNow[task.task_key];
  const isNew=!!taskFlowState.newKeys[task.task_key];
  const style=place?` style="left:${place.x}px;top:${place.y}px;`
    +`width:${place.w}px;height:${place.h}px"`:"";
  return `<article class="tf-task-tree${celebrate?" tf-celebrate":""}`
    +`${ACTIVE_STATUSES.includes(task.status)?" is-running":""}`
    +`${task.status==="blocked"?" is-blocked-node":""}`
    +`${isNew?" is-new":""}"${style} `
    +`data-tf-tree="${esc(task.task_key)}" `
    +`data-tf-note-key="${esc(task.task_key)}" `
    +`data-tf-heading-node="1">`
    +`${celebrate?`<div class="tf-confetti" aria-hidden="true">`
      +Array.from({length:14},(_,i)=>`<i style="--i:${i}"></i>`).join("")
      +`</div><p class="tf-done-banner">${icon("party")} Completed — `
      +`moving to Completed today. Nice work, team!</p>`:""}`
    +`<div class="tf-title-note" data-tf-note="1" `
    +`data-tf-note-kind="title" data-tf-parent="${esc(task.task_key)}">`
    +`<span class="tf-note-dot" aria-hidden="true"></span>`
    +`<div class="tf-note-head"><div class="tf-note-title">`
    +`<h2>${esc(task.title||task.task_key)}</h2>`
    +`<div class="small muted tf-note-meta"><code>${esc(task.task_key)}</code>`
    +` · Current team: <b>${esc(task.canonical_team||task.assignee_team||"not assigned")}</b>`
    +`${task.assignee_agent?` · ${esc(task.assignee_agent)}`:""}</div></div>`
    +`<div class="tf-note-badges"><span class="pill ${meta.cls}">`
    +`${esc(meta.label)}</span>${stopwatchHtml(task)}`
    +`<span class="pill team">${num(task.progress_pct)}%</span></div></div>`
    +`<div class="bar"><i style="width:${Math.max(0,Math.min(100,num(task.progress_pct)))}%"></i></div>`
    +`<div class="tf-note-actions">`
    +`<button class="btn" data-tf-toggle="${esc(task.task_key)}" `
    +`aria-expanded="${open}">${open?"Hide notes":"Show connected notes"}</button>`
    +`<span class="small muted">Updated ${ago(task.updated_at)}</span></div>`
    +`</div>`
    +`${open?taskFlowCanvasHtml(task):""}</article>`;
}
function taskFlowDoneDropdownHtml(doneToday){
  if(!taskFlowState.doneOpen) return "";
  const items=doneToday.map(c=>{
    const ev=String(c.evidence_link||"");
    return `<li class="tf-done-item"><div class="tf-done-main">`
      +`<b>${esc(c.title||c.task_key)}</b>`
      +`<span class="small muted"><code>${esc(c.task_key)}</code> · `
      +`${esc(c.canonical_team||c.assignee_team||"team not recorded")}`
      +`${c.assignee_agent?` · ${esc(c.assignee_agent)}`:""}</span></div>`
      +`<span class="tf-done-when">${icon("check")} `
      +`${c.completed_at?esc(fmtDate(c.completed_at)):"time not recorded"}</span>`
      +`${/^https?:\/\//.test(ev)
        ?`<a class="btn" href="${esc(ev)}" target="_blank" `
          +`rel="noopener">Evidence</a>`:""}</li>`;
  }).join("");
  const total=(taskFlowState.data
    &&taskFlowState.data.completed_today_count!=null)
    ?taskFlowState.data.completed_today_count:doneToday.length;
  const countLabel=total>doneToday.length
    ?`latest ${doneToday.length} of ${total}`:String(total);
  return `<div class="tf-done-panel" data-tf-done-panel="1" `
    +`role="region" aria-label="Completed today">`
    +`<h2>${icon("check")} Completed today `
    +`<span class="small muted">(Asia/Dhaka · ${countLabel})</span></h2>`
    +(doneToday.length?`<ul class="tf-done-list">${items}</ul>`
      :`<p class="muted">No completed tasks today yet. When work `
        +`passes its gate and is done, its node leaves the canvas `
        +`and appears here.</p>`)
    +`</div>`;
}
/*__TASKFLOW_LOGIC_END__*/
/*__TASKFLOW_PAGE_START__*/
function pageTaskFlow(D){
  if(state.authed&&!taskFlowState.data) loadTaskFlow(false);
  const data=taskFlowState.data;
  /* Canvas = not-done work only (defensive filter; backend already
     splits). A just-completed task shows once with celebration,
     then lives in the Completed today dropdown. */
  const all=((data&&Array.isArray(data.tasks))?data.tasks:[])
    .filter(t=>t.status!=="সম্পন্ন");
  const doneToday=(data&&Array.isArray(data.completed_today))
    ?data.completed_today:[];
  const celebrating=Object.values(taskFlowState.celebrateNow)
    .filter(t=>!all.some(a=>a.task_key===t.task_key));
  const filter=taskFlowState.filter||"all";
  const tasks=celebrating.concat(all.filter(t=>filter==="all"?true
    :filter==="active"?ACTIVE_STATUSES.includes(t.status)
    :filter==="blocked"?t.status==="blocked":true));
  const counts={all:all.length,
    active:all.filter(t=>ACTIVE_STATUSES.includes(t.status)).length,
    blocked:all.filter(t=>t.status==="blocked").length,
    done:(data&&data.completed_today_count!=null)
      ?data.completed_today_count:doneToday.length};
  const view=taskFlowState.view||{x:24,y:24,k:.72};
  let body="";
  if(!data&&taskFlowState.error)
    body=`<div class="tf-flow-note tf-empty-note"><h2>Live Task Flow data unavailable</h2>`
      +`<p class="muted">${esc(taskFlowState.error)} — nothing is `
      +`invented here; retry when the API is back.</p></div>`;
  else if(!data)
    body=`<div class="tf-flow-note tf-empty-note"><p class="muted">Reading live task flow…</p></div>`;
  else{
    const {places,worldW,worldH}=taskFlowLayout(tasks);
    body=`<div class="tf-board-canvas" data-tf-single-canvas="1" `
      +`tabindex="0" aria-label="Single live task canvas. Each task is `
      +`a title note with its own connected notes under it, stacked `
      +`side by side. Drag to pan, scroll or pinch to zoom.">`
      +`<div class="tf-world" data-tf-world="1" `
      +`style="width:${worldW}px;height:${Math.max(worldH,640)}px;`
      +`transform:translate(${view.x}px,${view.y}px) scale(${view.k})">`
      +(places.length
        ?places.map(p=>taskFlowNoteHtml(p.task,p)).join("")
        :`<div class="tf-canvas-empty">${emptyState("Canvas is clear",
            "No open work right now. New work appears here as a title note with connected notes under it the moment it is dispatched.")}</div>`)
      +`</div>`
      +`<div class="tf-canvas-hint" aria-hidden="true">Drag to pan · `
      +`scroll / pinch to zoom</div></div>`;
  }
  return `<h1>${icon("network")} Live Task Flow</h1>`
    +`<p class="sub">One animated canvas for all live work — no `
    +`cards. Every task is a title note, and under it each step `
    +`(Adiba origin, team hops, help branches, roadmap) is its own `
    +`individual note, connected top to bottom by lines; tasks `
    +`stack side by side. New work appears automatically (live, `
    +`no reload) and stays until the work is done, then it moves `
    +`to Completed today. Each task's connected notes zoom in/out `
    +`on their own (buttons, scroll or pinch on the notes) so the `
    +`whole path and timers can be read at any size; the outer `
    +`canvas zoom stays separate.</p>`
    +`<div class="tf-toolbar" role="group" aria-label="Task flow controls">`
    +[["all","All open"],["active","Running"],
      ["blocked","Blocked"]].map(([k,label])=>
      `<button class="btn${filter===k?" on":""}" data-tf-filter="${k}" `
      +`aria-pressed="${filter===k}">${label} (${counts[k]})</button>`)
      .join("")
    +`<button class="btn${taskFlowState.doneOpen?" on":""}" `
    +`data-tf-done-toggle="1" aria-expanded="${!!taskFlowState.doneOpen}" `
    +`aria-haspopup="true">${icon("check")} Completed today `
    +`(${counts.done}) ${taskFlowState.doneOpen?"▴":"▾"}</button>`
    +`<button class="btn" data-tf-refresh="1">${icon("refresh")} Refresh</button>`
    +`<span class="tf-zoom" role="group" aria-label="Canvas zoom">`
    +`<button data-tf-canvas-zoom="-1" aria-label="Canvas zoom out">−</button>`
    +`<span data-tf-zoom-label="1">${Math.round(view.k*100)}%</span>`
    +`<button data-tf-canvas-zoom="1" aria-label="Canvas zoom in">+</button>`
    +`<button data-tf-canvas-zoom="2">Fit</button>`
    +`<button data-tf-canvas-zoom="0">Reset</button></span>`
    +`<span class="small muted">Scope: newest ${data?data.limit:30} `
    +`open tasks on the canvas (newest-first); a task's notes stay until `
    +`the work is done (gate passed), then it moves to Completed `
    +`today (Asia/Dhaka).</span></div>`
    +taskFlowDoneDropdownHtml(doneToday)
    +body;
}
/*__TASKFLOW_PAGE_END__*/
function taskFlowHandleClick(e){
/*__TASKFLOW_CLICK_START__*/
    const tfToggle=e.target.closest("[data-tf-toggle]");
    if(tfToggle){
      const k=tfToggle.dataset.tfToggle;
      const curOpen=k in taskFlowState.expanded
        ?!!taskFlowState.expanded[k]
        :!!document.querySelector(
          `[data-tf-note-key="${CSS.escape(k)}"] .tf-tree-wrap`);
      taskFlowState.expanded[k]=!curOpen;
      render(); return; }
    if(e.target.closest("[data-tf-done-toggle]")){
      taskFlowState.doneOpen=!taskFlowState.doneOpen;
      render(); return; }
    const tfInnerZoomBtn=e.target.closest("[data-tf-inner-zoom]");
    if(tfInnerZoomBtn){
      const key=tfInnerZoomBtn.dataset.tfInnerKey;
      const task=(taskFlowState.data&&taskFlowState.data.tasks||[])
        .concat(Object.values(taskFlowState.celebrateNow||{}))
        .find(t=>t.task_key===key);
      if(task){ taskFlowInnerZoom(task,
          Number(tfInnerZoomBtn.dataset.tfInnerZoom));
        render(); }
      return; }
    const tfCanvasZoom=e.target.closest("[data-tf-canvas-zoom]");
    if(tfCanvasZoom){
      const dir=Number(tfCanvasZoom.dataset.tfCanvasZoom);
      const cv=document.querySelector(".tf-board-canvas");
      const world=document.querySelector(".tf-world");
      if(dir===0){ taskFlowState.view={x:24,y:24,k:.72}; render(); }
      else if(dir===2&&cv&&world){
        const k=Math.max(.22,Math.min(1,
          (cv.clientWidth-32)/Math.max(1,world.offsetWidth)));
        taskFlowState.view={x:16,y:16,k}; render(); }
      else if(cv&&window.__tfZoomAt)
        window.__tfZoomAt(cv.clientWidth/2,cv.clientHeight/2,
          dir>0?1.25:0.8);
      return; }
    const tfFilter=e.target.closest("[data-tf-filter]");
    if(tfFilter){ taskFlowState.filter=tfFilter.dataset.tfFilter;
      render(); return; }
    if(e.target.closest("[data-tf-refresh]")){
      loadTaskFlow(true); render(); return; }
/*__TASKFLOW_CLICK_END__*/
}
function taskFlowInitEvents(){
/*__TASKFLOW_GESTURES_START__*/
  /* Live Task Flow single canvas: drag-pan + wheel/pinch zoom on
     the world plane (transform translate+scale, view kept in
     taskFlowState so SSE re-renders never reset the camera). */
  const tfPointers=new Map(); let tfPan=null, tfPinch=null;
  const tfApplyView=()=>{
    const w=document.querySelector(".tf-world");
    const v=taskFlowState.view;
    if(w) w.style.transform=
      `translate(${v.x}px,${v.y}px) scale(${v.k})`;
    const lab=document.querySelector("[data-tf-zoom-label]");
    if(lab) lab.textContent=Math.round(v.k*100)+"%";
  };
  const tfZoomAt=(cx,cy,factor)=>{
    const v=taskFlowState.view;
    const k=Math.max(.22,Math.min(1.8,v.k*factor));
    const wx=(cx-v.x)/v.k, wy=(cy-v.y)/v.k;
    v.k=k; v.x=cx-wx*k; v.y=cy-wy*k; tfApplyView();
  };
  window.__tfZoomAt=tfZoomAt; window.__tfApplyView=tfApplyView;
  document.addEventListener("pointerdown",e=>{
    if(e.target.closest&&e.target.closest(".tf-inner-canvas")) return;
    const cv=e.target.closest
      &&e.target.closest(".tf-board-canvas");
    if(!cv||e.target.closest("button,a,input,select,textarea")) return;
    tfPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(tfPointers.size===2){
      const pts=[...tfPointers.values()];
      tfPinch={d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)};
      tfPan=null;
    }else{
      tfPan={x:e.clientX,y:e.clientY,
        vx:taskFlowState.view.x,vy:taskFlowState.view.y};
    }
    cv.classList.add("panning");
  });
  document.addEventListener("pointermove",e=>{
    if(!tfPointers.has(e.pointerId)) return;
    tfPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const cv=document.querySelector(".tf-board-canvas");
    if(tfPinch&&tfPointers.size===2&&cv){
      const pts=[...tfPointers.values()];
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      const r=cv.getBoundingClientRect();
      if(tfPinch.d>0)
        tfZoomAt((pts[0].x+pts[1].x)/2-r.left,
          (pts[0].y+pts[1].y)/2-r.top,d/tfPinch.d);
      tfPinch={d};
    }else if(tfPan){
      taskFlowState.view.x=tfPan.vx+(e.clientX-tfPan.x);
      taskFlowState.view.y=tfPan.vy+(e.clientY-tfPan.y);
      tfApplyView();
    }
  },{passive:true});
  const tfPanEnd=e=>{
    tfPointers.delete(e.pointerId);
    if(tfPointers.size<2) tfPinch=null;
    if(!tfPointers.size){ tfPan=null;
      const cv=document.querySelector(".tf-board-canvas");
      if(cv) cv.classList.remove("panning"); }
  };
  document.addEventListener("pointerup",tfPanEnd);
  document.addEventListener("pointercancel",tfPanEnd);
  wheelZoom(".tf-board-canvas",e=>{
    if(e.target.closest&&e.target.closest(".tf-inner-canvas")) return;
    const cv=e.target.closest
      &&e.target.closest(".tf-board-canvas");
    if(!cv) return;
    e.preventDefault();
    const r=cv.getBoundingClientRect();
    tfZoomAt(e.clientX-r.left,e.clientY-r.top,
      Math.exp(-e.deltaY*0.0015));
  });
  /* Inner canvas gestures (C8): wheel/pinch/drag inside a note zoom
     and pan ONLY that note's flow; global view untouched. Pointer
     coords divided by global scale (viewport is inside world). */
  const tfApplyInner=key=>{
    const task=(taskFlowState.data&&taskFlowState.data.tasks||[])
      .concat(Object.values(taskFlowState.celebrateNow||{}))
      .find(t=>t.task_key===key);
    if(!task) return null;
    const v=taskFlowInnerView(task);
    const w=document.querySelector(
      `[data-tf-inner-world="${CSS.escape(key)}"]`);
    if(w) w.style.transform=
      `translate(${v.x}px,${v.y}px) scale(${v.k})`;
    const cv=document.querySelector(
      `[data-tf-inner-canvas="${CSS.escape(key)}"]`);
    if(cv) cv.style.height=
      Math.round(taskFlowInnerGeom(task).notesH*v.k)+"px";
    const lab=document.querySelector(
      `[data-tf-inner-label="${CSS.escape(key)}"]`);
    if(lab) lab.textContent=Math.round(v.k*100)+"%";
    return {task,v};
  };
  window.__tfApplyInner=tfApplyInner;
  const tfInnerTask=key=>(taskFlowState.data
    &&taskFlowState.data.tasks||[])
    .concat(Object.values(taskFlowState.celebrateNow||{}))
    .find(t=>t.task_key===key);
  wheelZoom(".tf-inner-canvas",e=>{
    const cv=e.target.closest
      &&e.target.closest(".tf-inner-canvas");
    if(!cv) return;
    e.preventDefault(); e.stopPropagation();
    const key=cv.dataset.tfInnerCanvas, task=tfInnerTask(key);
    if(!task) return;
    const r=cv.getBoundingClientRect(), gk=taskFlowState.view.k||1;
    const cur=taskFlowInnerView(task);
    const factor=Math.exp(-e.deltaY*0.0015);
    const geom=taskFlowInnerGeom(task);
    const k=Math.max(Math.min(.12,geom.fit*.6),
      Math.min(2.2,cur.k*factor));
    const px=(e.clientX-r.left)/gk, py=(e.clientY-r.top)/gk;
    const wx=(px-cur.x)/cur.k, wy=(py-cur.y)/cur.k;
    taskFlowState.innerView[key]={k,x:Math.max(-160,Math.min(60,px-wx*k)),y:Math.min(0,py-wy*k)};
    tfApplyInner(key);
    clearTimeout(window.__tfInnerRelayout);
    window.__tfInnerRelayout=setTimeout(()=>render(),220);
  });
  const tfInnerPointers=new Map(); let tfInnerPan=null,tfInnerPinch=null;
  document.addEventListener("pointerdown",e=>{
    const cv=e.target.closest
      &&e.target.closest(".tf-inner-canvas");
    if(!cv||e.target.closest("button,a,input,select,textarea")) return;
    const key=cv.dataset.tfInnerCanvas, task=tfInnerTask(key);
    if(!task) return;
    tfInnerPointers.set(e.pointerId,{x:e.clientX,y:e.clientY,key});
    const pts=[...tfInnerPointers.values()].filter(p=>p.key===key);
    if(pts.length===2){
      tfInnerPinch={key,
        d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)};
      tfInnerPan=null;
    }else{
      const v=taskFlowInnerView(task);
      tfInnerPan={key,x:e.clientX,y:e.clientY,vx:v.x,vy:v.y};
    }
    cv.classList.add("panning");
  });
  document.addEventListener("pointermove",e=>{
    if(!tfInnerPointers.has(e.pointerId)) return;
    const rec=tfInnerPointers.get(e.pointerId);
    tfInnerPointers.set(e.pointerId,{x:e.clientX,y:e.clientY,key:rec.key});
    const key=rec.key, task=tfInnerTask(key);
    if(!task) return;
    const gk=taskFlowState.view.k||1;
    const pts=[...tfInnerPointers.values()].filter(p=>p.key===key);
    if(tfInnerPinch&&tfInnerPinch.key===key&&pts.length===2){
      const cv=document.querySelector(
        `[data-tf-inner-canvas="${CSS.escape(key)}"]`);
      if(!cv) return;
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      const r=cv.getBoundingClientRect();
      const cur=taskFlowInnerView(task), geom=taskFlowInnerGeom(task);
      const k=Math.max(Math.min(.12,geom.fit*.6),
        Math.min(2.2,cur.k*(tfInnerPinch.d>0?d/tfInnerPinch.d:1)));
      const px=((pts[0].x+pts[1].x)/2-r.left)/gk;
      const py=((pts[0].y+pts[1].y)/2-r.top)/gk;
      const wx=(px-cur.x)/cur.k, wy=(py-cur.y)/cur.k;
      taskFlowState.innerView[key]={k,x:Math.max(-160,Math.min(60,px-wx*k)),y:Math.min(0,py-wy*k)};
      tfInnerPinch={key,d}; tfApplyInner(key);
    }else if(tfInnerPan&&tfInnerPan.key===key){
      const cur=taskFlowInnerView(task);
      taskFlowState.innerView[key]={k:cur.k,
        x:Math.max(-160,Math.min(60,
          tfInnerPan.vx+(e.clientX-tfInnerPan.x)/gk)),
        y:Math.min(0,tfInnerPan.vy+(e.clientY-tfInnerPan.y)/gk)};
      tfApplyInner(key);
    }
  },{passive:true});
  const tfInnerEnd=e=>{
    const had=tfInnerPointers.has(e.pointerId);
    tfInnerPointers.delete(e.pointerId);
    if(tfInnerPointers.size<2) tfInnerPinch=null;
    if(!tfInnerPointers.size){ tfInnerPan=null;
      document.querySelectorAll(".tf-inner-canvas.panning")
        .forEach(el=>el.classList.remove("panning"));
      if(had) render(); }
  };
  document.addEventListener("pointerup",tfInnerEnd);
  document.addEventListener("pointercancel",tfInnerEnd);
/*__TASKFLOW_GESTURES_END__*/
}
if(typeof document!=="undefined"&&document.addEventListener
   &&typeof window!=="undefined") taskFlowInitEvents();
return {pageTaskFlow,loadTaskFlow,taskFlowHandleClick,
  taskFlowInitEvents,taskFlowState,taskFlowStateForTest,
  taskFlowNodes,taskFlowNoteHtml,taskFlowCanvasHtml,
  taskFlowConnectorHtml,taskFlowLayout,taskFlowDoneDropdownHtml,
  taskFlowInnerView,taskFlowInnerZoom,taskFlowInnerGeom,
  taskFlowOpen,taskFlowInitials,taskFlowNodeHtml,
  taskFlowNodeTimerHtml,taskFlowInnerFitView};
}
/*__CHUNK_LOGIC_END__*/
const data={createTaskFlowPage};
if(typeof window!=="undefined") window.__chunk_task_flow=data;
if(typeof module!=="undefined"&&module.exports) module.exports=data;
})();
