"use strict";
/* Adiba Dashboard App — SPA (no framework/CDN, CSP 'self').
   Source of truth: PostgreSQL; on SSE event, re-read /api/v1/dashboard and render.
   No data means an honest empty state — never invented numbers. */

const STATUS_META = {
  "পাওয়া":            {cls:"wait",    color:"#f5b301", label:"Received"},
  "planning":          {cls:"plan",    color:"#7c5cff", label:"Planning"},
  "অনুমোদন-অপেক্ষা":  {cls:"wait",    color:"#ff9f43", label:"Awaiting Approval"},
  "চলছে":             {cls:"run",     color:"#2fbf71", label:"Running"},
  "verification":      {cls:"verify",  color:"#3d9bdc", label:"Verification"},
  "সম্পন্ন":          {cls:"done",    color:"#22b8a6", label:"Done"},
  "blocked":           {cls:"blocked", color:"#f04e4e", label:"Blocked"},
  "parked":            {cls:"parked",  color:"#9aa3b2", label:"Parked"}
};
const OPEN_STATUSES = ["পাওয়া","planning","অনুমোদন-অপেক্ষা","চলছে","verification","blocked"];
const DEVICE_LABEL = {VM:"VM (coordination)", new_vps:"New VPS (heavy)",
  old_vps:"Old VPS (tunnel/light)", pc:"Local PC", multiple:"Multiple devices",
  unknown:"Unknown"};
const GOAL = {total:500000, monthly:[83333,83333,83333,83333,83333,83335],
  months:["Dec 2026","Jan 2027","Feb 2027","Mar 2027","Apr 2027","May–Jun 2027"]};
/* Panel resize (Alex 2026-12-06 02:00): left sidebar + right
   overview panel drag handle-এ resize, width ui_preferences
   DB-sync (0063)। null = CSS default (232 / clamp), সংখ্যা =
   Alex-এর বাছা width, সবসময় min/max clamp-এর ভিতরে। */
const PANEL_WIDTHS = {
  side:{min:180, max:360, def:232, cssVar:"--side-w",
    cacheKey:"adiba-side-panel-width"},
  overview:{min:260, max:560, def:360, cssVar:"--overview-w",
    cacheKey:"adiba-overview-panel-width"}};
function clampPanelWidth(which, v){
  const cfg=PANEL_WIDTHS[which];
  if(!cfg) return null;
  const n=typeof v==="string"&&/^[0-9]{3}$/.test(v)?Number(v)
    :typeof v==="number"?v:NaN;
  if(!Number.isFinite(n)) return null;
  return Math.max(cfg.min, Math.min(cfg.max, Math.round(n))); }
function panelWidthFromCache(which){
  try{ return clampPanelWidth(which,
    localStorage.getItem(PANEL_WIDTHS[which].cacheKey)); }
  catch(e){ return null; } }
/* Mobile overview guard (Zara visual QA 2026-12-06): DB/cache-এর
   persisted "open" preference desktop থেকে sync হয়ে mobile-এ
   route content পুরো ঢেকে দিত। ≤760px-এ persisted preference
   panel খুলবে না — শুধু এই session-এ user নিজে toggle করে
   খুললেই খুলবে (sessionChoice), আর তখনও CSS drawer width cap
   পুরো viewport ঢাকতে দেয় না। Preference নিজে বদলায় না, তাই
   desktop-এ open পছন্দ অটুট থাকে। */
function overviewOpenForViewport(pref, width, sessionChoice){
  if(sessionChoice==="open"||sessionChoice==="min")
    return sessionChoice==="open";
  if(width&&width<=760) return false;
  if(pref==="open") return true;
  if(pref==="min") return false;
  return !width||width>=1280; }

/* Live ON/OFF (Junait 2026-12-08 17:20 +06): VPS processor
   বাঁচাতে dashboard-এর সব background data pulling এক gate-এ।
   liveManualOff = user-এর OFF (localStorage persist, reload-এও
   থাকে); liveAutoPaused = tab hidden। livePaused() একটাই সত্য —
   SSE/polling/watchdog/brain/page-loader/preference-sync/hashchange/
   online/visibility সব পথ এই gate পার হয়। User-এর explicit
   action (login/chat/decision) pulling নয়, বন্ধ হয় না। */
let liveManualOff=(()=>{ try{
    return localStorage.getItem("adiba-live-mode")==="off"; }
  catch(e){ return false; } })();
let liveAutoPaused=typeof document!=="undefined"&&!!document.hidden;
let liveLoadCtl=null; /* in-flight dashboard fetch-এর abort ref */
function livePaused(){ return liveManualOff||liveAutoPaused; }

const state = {
  data:null, authed:false, live:false, lastEvent:null,
  conn:"connecting", dataStale:false,
  drafts:{}, searchQ:"", inboxSearch:"", modalTask:null, toast:null,
  kanbanFilter:{project:"",team:"",device:"",gate:"",queue:""},
  /* Card density (Alex 2026-12-05; DB sync 2026-12-06): compact =
     default, comfortable = larger cards. One preference for Kanban
     + Mama board, synced via /api/v1/preferences (DB wins on load,
     SSE live); localStorage is the instant/offline cache. */
  kanbanDensity:(()=>{ try{
      return localStorage.getItem("adiba-kanban-density")==="comfortable"
        ?"comfortable":"compact"; }
    catch(e){ return "compact"; } })(),
  doneVisible:{}, /* Done recent-10 expansion, per board/filter/tenant */
  kcolVisible:{},
  attVisible:{},
  timelineVisible:0, /* Timeline latest-N paging (perf O1) */ /* Kanban non-done column paging (perf O1), per column/filter */
  /* Kanban mode (Alex 2026-12-06; DB sync 0057): normal large
     canvas is default; interactive is the n8n/Organization-Tree
     zoom-pan board. Synced via /api/v1/preferences like density
     (DB wins on load, SSE live); localStorage is the cache. */
  kanbanMode:(()=>{ try{
      return localStorage.getItem("adiba-kanban-mode")==="interactive"
        ?"interactive":"normal"; }
    catch(e){ return "normal"; } })(),
  loginError:"", submitting:{}, navOpen:false,
  chatThread:null,
  /* Chat panel (Alex 2026-12-06; DB sync 0061): খোলা thread-এর
     পছন্দ সব device-এ একই — localStorage instant cache থেকে
     boot, DB মান load-এ জেতে, SSE live। Preference adiba
     tenant-এর; অন্য tenant view-তে restore/push নয় (thread key
     collision এড়াতে)। "closed" = বন্ধ। */
  chatPanel:(()=>{ try{
      if((localStorage.getItem("adiba-tenant-view")||"adiba")
          !=="adiba") return null;
      const v=localStorage.getItem("adiba-chat-panel");
      return v&&v!=="closed"&&/^[a-z][a-z0-9-]{1,60}$/.test(v)
        ?v:null; }
    catch(e){ return null; } })(),
  chatDrafts:{}, chatSending:false,
  chatMarkingRead:{}, chatError:null, chatPinBottom:null,
  updateNote:null,
  tenantView:(()=>{ try{ return localStorage.getItem("adiba-tenant-view")||"adiba"; }
    catch(e){ return "adiba"; } })(),
  agentMenuOpen:null, /* null | "side" | "top" — avatar switcher menu */
  notifOpen:false, /* bell dropdown card (Alex 2026-12-05 ~15:46) */
  chatMenuOpen:false, /* topbar chat dropdown (Alex 2026-12-06 19:47) */
  /* Home roadmap (Alex 2026-12-06 20:05): default minimized,
     Alex চাইলে expand; পছন্দ localStorage-এ, SSE re-render-এ থাকে।
     অন্য surface-এর roadmap strip অপরিবর্তিত পুরো খোলা। */
  homeRoadmapOpen:(()=>{ try{
      return localStorage.getItem("adiba-home-roadmap")==="open"; }
    catch(e){ return false; } })(),
  /* Home fold open-state (2026-12-06): native <details> খুলে
     রাখলে SSE re-render-এ innerHTML বদলে বন্ধ হয়ে যেত।
     Stable fold key -> open, শুধু এই session-এর memory-তে
     (localStorage নয়); route বদলালে render()-এ reset। */
  homeFoldOpen:{},
  restMode:(()=>{ try{ return localStorage.getItem("adiba-rest-mode")==="on"; }
    catch(e){ return false; } })(), /* rest toggle (0091) */
  decisionSlideIdx:0, /* decision slide corner rotation (Alex ~16:09) */
  decisionSlideSeenKey:null, /* enter animation শুধু নতুন item-এ একবার */
  decisionSlideShownAt:0, /* ২০s পর ছোট pill-এ minimize (Alex ~16:14) */
  decisionSlideMinimized:false,
  decisionSlideDismissed:(()=>{ try{
      return JSON.parse(localStorage.getItem(
        "adiba-decision-slide-dismissed")||"{}"); }
    catch(e){ return {}; } })(),
  deviceDetail:null /* Devices page: expanded card key (click detail) */,
  /* Right live overview panel (Alex 2026-12-06 01:29): minimize/
     open সব page-এ; পছন্দ DB-তে sync (0060, সব device-এ একই),
     localStorage instant cache/offline fallback, default বড়
     screen-এ open, ছোটতে minimized। Expand detail panel-এর
     ভিতরেই, SSE re-render-এ state থাকে। */
  overviewOpen:(()=>{ try{
      const v=localStorage.getItem("adiba-overview-panel");
      return overviewOpenForViewport(v,
        typeof window==="undefined"?0:window.innerWidth,null); }
    catch(e){ return overviewOpenForViewport(null,
      typeof window==="undefined"?0:window.innerWidth,null); } })(),
  overviewSessionChoice:null, /* এই session-এ নিজে toggle করা মান */
  overviewExpand:null, /* {type:"team"|"project",key} | null */
  ovMentorOpen:false, /* Mentor Projects dropdown (Alex 23:39) */
  /* Panel width পছন্দ (Alex 2026-12-06): null = CSS default;
     localStorage instant cache, DB sync নিচে panelWidthSync। */
  sidePanelWidth:panelWidthFromCache("side"),
  overviewPanelWidth:panelWidthFromCache("overview"),
  /* Minimized Live tab drag অবস্থান (Alex 2026-12-06 01:38):
     উপর-নিচ/এদিক-ওদিক সরানো যায়, পছন্দ মনে থাকে। */
  overviewEdgePos:(()=>{ try{
      const v=JSON.parse(localStorage.getItem(
        "adiba-overview-edge-pos")||"null");
      return v&&Number.isFinite(v.x)&&Number.isFinite(v.y)?v:null; }
    catch(e){ return null; } })()
};
/* Tenant toggle (A-to-Z ধাপ ৪): owner session-এ Adiba/Brother/All।
   Server owner-kind gate দেয়; UI শুধু view বাছে। All-এ প্রতিটা
   item-এ tenant badge — badge ছাড়া item নয় (cross-match চোখে ধরা)। */
function tenantLabel(D, slug){
  const t=(D&&D.tenants||[]).find(x=>x.slug===slug);
  return t?t.display_name:slug;
}
function tenantBadge(row){
  if(state.tenantView!=="all"||!row||!row.tenant_id) return "";
  return `<span class="pill tenant" title="Tenant">${esc(tenantLabel(state.data,row.tenant_id))}</span>`;
}
/* Duplicate tenant selector সরানো (Alex 2026-12-05 ~16:12):
   avatar switcher-ই যথেষ্ট। */
/* Avatar agent switcher (Alex 2026-12-05 ~15:28): Adiba avatar-এ
   click করলে agent list — বাছলে পুরো dashboard সেই tenant-এর
   view-তে shift। Existing Tenant card-এর সঙ্গে একই state
   (state.tenantView + data-tenant-set handler), তাই দুটো সবসময়
   sync। Registry (D.tenants) থেকে auto — নতুন agent এলে code
   বদল ছাড়াই list-এ আসে। Owner session ছাড়া switcher নেই। */
function currentAgent(D, view){
  const v=view||state.tenantView;
  if(v==="all") return {key:"all",name:"All agents",
    sub:"All tenants · read-only"};
  const t=(D&&D.tenants||[]).find(x=>x.slug===v);
  const name=t?t.display_name:(v==="adiba"?"Adiba":v);
  return {key:v,name,
    sub:v==="adiba"?"CEO · Command Center":v==="brother"?"Agent view · read-only":"Agent view · interactive"};
}
function agentAvatarHtml(agent, cls){
  if(agent.key==="all")
    return `<span class="avatar char agent-all-avatar ${esc(cls||"")}"
      title="All agents" role="img" aria-label="All agents">${icon("users")}</span>`;
  return avatar(agent.name, cls);
}
/* Updated changes (Alex 2026-12-06 02:18 +06): topbar-এ বারবার
   উঠে blink করা note বিরক্তিকর — left panel-এ নামের পাশের
   name block-এ ছোট stable লাইন। জায়গা সবসময় একই (placeholder
   "Updated · —"), motion নেই, update হলে শুধু লেখা বদলায় আর
   শেষ count থেকে যায় — pop/disappear নয়। */
function sideUpdateNoteHtml(){
  const n=state.updateNote&&state.updateNote.count;
  return `<span class="side-update-note">${n
    ?`Updated · ${n} change${n===1?"":"s"}`:"Updated · —"}</span>`;
}
function agentSwitcherHtml(D, variant, view, open){
  const cur=currentAgent(D, view);
  const v=view||state.tenantView;
  const isOpen=open!==undefined?open:state.agentMenuOpen===variant;
  if(!D||D.principal_kind!=="owner"){
    /* Agent principal: নিজের identity, switch করার দরজা নেই। */
    return variant==="side"
      ? `<div class="logo">${agentAvatarHtml(cur)}<span>${esc(cur.name)}<small>${esc(cur.sub)}</small>${sideUpdateNoteHtml()}</span></div>`
      : "";
  }
  const tenants=D.tenants||[];
  const item=(key,name,sub,badge,tenant)=>{
    const on=v===key;
    /* Edit/Delete (Alex 2026-12-05 ~16:28): avatar menu থেকেই —
       Adiba (owner ঘর) delete নয়, All-এর edit/delete নেই। */
    const admin=tenant?`<span class="agent-menu-admin">
      <button class="agent-menu-mini" data-tenant-edit="${esc(key)}"
        data-tenant-name="${esc(name)}" data-tenant-kind="${esc(tenant.kind||"external")}"
        title="Edit ${esc(name)}" aria-label="Edit ${esc(name)}">Edit</button>
      ${key!=="adiba"?`<button class="agent-menu-mini danger" data-tenant-delete="${esc(key)}"
        data-tenant-name="${esc(name)}"
        title="Delete ${esc(name)}" aria-label="Delete ${esc(name)}">Delete</button>`:""}
    </span>`:"";
    return `<div class="agent-menu-row${on?" on":""}">
    <button class="agent-menu-item${on?" on":""}" role="menuitemradio"
      aria-checked="${on}" data-tenant-set="${esc(key)}"
      title="View dashboard as ${esc(name)}">
      ${agentAvatarHtml({key,name})}
      <span class="agent-menu-text"><b>${esc(name)}</b>
        <small>${esc(sub)}</small></span>
      <span class="pill tenant">${esc(badge)}</span>
      ${on?`<span class="agent-menu-check" aria-hidden="true">${icon("check")}</span>`:""}
    </button>${admin}</div>`;
  };
  const menu=isOpen?`<div class="agent-menu" role="menu"
      aria-label="Switch agent view">
      <div class="agent-menu-head">Switch agent — dashboard shifts to
        that agent's own data</div>
      ${tenants.map(t=>item(t.slug,t.display_name,
        [t.slug,t.kind,t.status&&t.status!=="active"?t.status:""]
          .filter(Boolean).join(" · "),t.slug,t)).join("")}
      ${item("all","All agents","Every tenant together, with badges","all")}
    </div>`:"";
  if(variant==="side"){
    return `<div class="agent-switcher side">
      <button class="logo agent-switch-btn" data-agent-switcher="side"
        aria-haspopup="menu" aria-expanded="${isOpen}"
        title="Switch agent view — currently ${esc(cur.name)}"
        aria-label="Switch agent view, currently ${esc(cur.name)}">
        ${agentAvatarHtml(cur)}<span class="agent-switch-name">${esc(cur.name)}<small>${esc(cur.sub)}</small>${sideUpdateNoteHtml()}</span>
        <span class="agent-chevron" aria-hidden="true"></span>
      </button>${menu}</div>`;
  }
  return `<span class="agent-switcher top">
    <button class="agent-switch-btn top" data-agent-switcher="top"
      aria-haspopup="menu" aria-expanded="${isOpen}"
      title="Switch agent view — currently ${esc(cur.name)}"
      aria-label="Switch agent view, currently ${esc(cur.name)}">
      ${agentAvatarHtml(cur)}
      <span class="agent-switch-name">${esc(cur.name)}</span>
      <span class="agent-chevron" aria-hidden="true"></span>
    </button>${menu}</span>`;
}
/* Alex 2026-12-05 ~16:01: শুধু Brother read-only (পরে তিনি
   বলবেন); বাকি নিজের agent (Hermes/News/Adiba) interactive —
   ওদের view থেকেও decision/chat/action করা যাবে। All view
   মিশ্র tenant বলে read-only থাকে (কোন tenant-এ action যাবে
   অস্পষ্ট)। Server owner session-এই action বাঁধা। */
function isReadOnlyView(view){
  const v=view||state.tenantView;
  return v==="brother"||v==="all"; }
function readOnlyGuard(){
  if(!isReadOnlyView()) return false;
  toast("Read-only view — actions are disabled here. Choose your agent from the avatar menu.",
    "warning","Read-only");
  return true;
}

/* Tenant visibility (Boss 2026-12-05 ~22:40: "Hermes tenant-e kichui
   dekha jacche na, Adiba A-Z dekha jay"). Root cause audit: query/
   RLS ঠিক — owner view-তে payload tenant-scoped আসে; কিন্তু
   Hermes/Zara/Sara/Brother-এর আসল কাজ cross_tasks + chat + Brain-এ,
   নিজের tasks টেবিলে মাত্র seed welcome task। Home/Kanban শুধু
   tasks দেখাত বলে tenant খালি লাগত, আর cross-work শুধু Agents
   Hub-এ ছিল। Fix: প্রতি non-Adiba tenant view-তে নিজের panel —
   identity, integration checklist, cross-work feed, last activity;
   Adiba-scope পেজে honest scope note। Data invented নয়: সবই
   payload (tenant_overview/cross_tasks/agent_cards/hub_chat_threads/
   security_graph token edge + RLS-scoped tasks/chat/audit)। */
function tenantWork(D, slug){
  const cross=(D.cross_tasks||[])
    .filter(c=>c.from_tenant===slug||c.to_tenant===slug)
    .slice().sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
  const byStatus={};
  for(const c of cross) byStatus[c.status]=(byStatus[c.status]||0)+1;
  return {cross, byStatus,
    crossIn:cross.filter(c=>c.to_tenant===slug),
    crossOut:cross.filter(c=>c.from_tenant===slug),
    crossPending:cross.filter(c=>c.status==="pending"),
    crossDone:cross.filter(c=>c.status==="done")};
}
function crossPill(status){
  const cls={pending:"wait",accepted:"verify",done:"done",
    rejected:"blocked",blocked:"blocked",
    cancelled:"parked"}[status]||"parked";
  const label={cancelled:"Cancelled"}[status]||status;
  return `<span class="pill ${cls}">${esc(label||"—")}</span>`;
}
function tenantPanelHtml(D, view){
  const slug=view||state.tenantView;
  if(!D||slug==="adiba"||slug==="all") return "";
  const name=tenantLabel(D,slug);
  const tenant=(D.tenants||[]).find(t=>t.slug===slug)||{};
  const ov=(D.tenant_overview||[]).find(o=>(o.slug||o.tenant_id)===slug)||{};
  const w=tenantWork(D,slug);
  const tasks=D.tasks||[];
  const thread=(D.hub_chat_threads||[]).find(t=>t.tenant_id===slug)
    ||(D.chat_threads||[]).find(t=>t.tenant_id===slug)||null;
  const card=(D.agent_cards||[]).find(c=>c.tenant_id===slug)||null;
  const skills=(card&&card.card&&card.card.skills)||[];
  const tokenEdges=((D.security_graph||{}).edges||[])
    .filter(e=>e.kind==="token"&&e.from===slug);
  const scopes=[...new Set(tokenEdges.flatMap(e=>
    String(e.scope||"").split(",").filter(Boolean)))];
  const lastActivity=[...w.cross.map(c=>c.updated_at||c.created_at),
    ...(D.chat_messages||[]).map(m=>m.created_at),
    ...tasks.map(t=>t.updated_at),
    ...(D.audit_recent||[]).map(a=>a.acted_at)]
    .filter(Boolean).sort().pop()||null;
  const online=!!(thread&&thread.agent_is_online);
  const presence=online?"online (heartbeat <90s)"
    :thread&&thread.agent_last_heartbeat_at
      ?"last heartbeat "+ago(thread.agent_last_heartbeat_at)
      :"no heartbeat yet — activity below is the proof of life";
  /* True totals tenant_overview থেকে (cross_tasks payload LIMIT 200,
     tasks LIMIT 500 — payload গুনলে undercount হতো)। Overview না
     থাকলে payload-derived fallback, label-এ সৎ। */
  const hasOv=ov.cross_in_total!=null||ov.tasks_total!=null;
  const crossIn=hasOv?num(ov.cross_in_total):w.crossIn.length;
  const crossOut=hasOv?num(ov.cross_out_total):w.crossOut.length;
  const crossPending=hasOv
    ?num(ov.cross_in_pending)+num(ov.cross_out_pending)
    :w.crossPending.length;
  const ownTasks=hasOv?num(ov.tasks_total):tasks.length;
  /* Projects: tenant-এর নিজের spaces (RLS-scoped payload) +
     per-space open/done + milestones। Mentor project Adiba-scope,
     tenant-এর নিজের space-ই তার project। */
  const spaces=D.spaces||[];
  const lists=D.lists||[];
  const milestones=D.project_milestones||[];
  const projectRows=spaces.map(s=>{
    const st=tasks.filter(t=>t.space_key===s.space_key);
    const proj=(D.tenant_projects||[]).find(x=>
      x.space_key===s.space_key&&
      String(x.tenant_id??"")===String(s.tenant_id??"")&&
      x.tasks_total!=null);
    const done=proj?Number(proj.tasks_done)||0
      :st.filter(t=>t.status==="সম্পন্ন").length;
    const running=proj?Number(proj.tasks_running)||0
      :st.filter(t=>t.status==="চলছে").length;
    const totalSt=proj?Number(proj.tasks_total)||0:st.length;
    const sl=lists.filter(l=>l.space_key===s.space_key).length;
    return `<div class="rowflex tenant-cross-row">
      <span class="pill team">${icon("folder")} project</span>
      <span class="tenant-cross-title"><b>${esc(displaySpaceName(s))}</b>
      <small class="muted"> ${esc(s.space_key)} · ${totalSt} tasks
      (${running} running · ${done} done) · ${sl} lists${
        s.description?" · "+esc(s.description):""}</small></span></div>`;
  }).join("");
  const milestoneRows=milestones.slice(0,5).map(m=>
    `<div class="rowflex tenant-cross-row">
      <span class="pill verify">${esc(m.stage||"milestone")}</span>
      <span class="tenant-cross-title"><b>${esc(m.title)}</b>
      <small class="muted"> ${esc(m.project_key||"")}${
        m.next_action?" · next: "+esc(m.next_action):""}</small></span></div>`
  ).join("");
  /* Chat: latest preview (tenant-scoped chat_messages, newest first
     payload; sort নিশ্চিত করে নেওয়া)। */
  const msgs=(D.chat_messages||[]).slice()
    .sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
  const chatRows=msgs.slice(0,3).map(m=>{
    const body=String(m.body||"");
    const preview=body.length>110?body.slice(0,110)+"…":body;
    return `<div class="rowflex tenant-cross-row">
      <span class="pill ${m.direction==="from_alex"?"wait":"done"}">${
        m.direction==="from_alex"?"Alex → "+esc(name):esc(name)+" → Alex"}</span>
      <span class="tenant-cross-title">${esc(preview)}
      <small class="muted"> ${ago(m.created_at)} · ${esc(m.status||"")}</small></span></div>`;
  }).join("");
  /* Brain: live note count শুধু brainState এই tenant view-এর হলে;
     নইলে বানানো সংখ্যা নয় — path + Brain page link (সেখানে live
     load হয়)। আগে সবসময় ✓ ছিল, নতুন agent-এও — অসৎ, ঠিক হলো। */
  let brainNotes=null, brainSections=null;
  try{
    if(typeof brainState!=="undefined"&&brainState.data
        &&brainState.viewKey===slug){
      brainNotes=(brainState.data.nodes||[]).length;
      brainSections=(brainState.data.sections||[]).length;
    }
  }catch(e){ /* brainState এখনো init হয়নি — count অজানা, সৎ */ }
  const brainDetail=brainNotes!=null
    ?brainNotes+" notes live · "+brainSections+" sections · tenants/"
      +slug+"/ + shared/"
    :"tenants/"+slug+"/ + shared/ — open Brain page, notes load live there";
  const integ=(label,ok,detail)=>`<div class="rowflex tenant-integ">
    <span>${ok?icon("check"):icon("clock")} <b>${esc(label)}</b></span>
    <span class="small muted">${esc(detail)}</span></div>`;
  const feed=w.cross.slice(0,12).map(c=>`<div class="rowflex tenant-cross-row">
    ${crossPill(c.status)}
    <span class="tenant-cross-title"><b>${esc(c.title)}</b>
      <small class="muted"> ${esc(c.from_tenant)} → ${esc(c.to_tenant)} ·
      ${c.to_tenant===slug?"received by "+esc(name):"sent by "+esc(name)} ·
      ${fmtDate(c.created_at)} (${ago(c.created_at)})</small></span></div>`).join("");
  return `<section class="card tenant-panel" aria-label="${esc(name)} tenant overview">
    <div class="agent-hub-head">${agentAvatarHtml({key:slug,name})}
      <span><b>${esc(name)} — own dashboard</b>
      <small>${esc(slug)} · ${esc(tenant.kind||ov.kind||"agent")} ·
      ${esc(tenant.status||ov.status||"active")}${isReadOnlyView(slug)
        ?" · read-only":" · interactive"} · last activity
      ${lastActivity?fmtDate(lastActivity)+" ("+ago(lastActivity)+")":"—"}</small></span>
      <span class="pill ${online?"done":"parked"}" title="Presence">${online?"● online":"○ "+esc(presence.split(" — ")[0])}</span>
      <span class="pill tenant">${esc(slug)}</span></div>
    <p class="small muted" style="margin:8px 0">${esc(name)}'s real work
      arrives as cross-agent tasks, chat, projects and Brain notes — not
      Adiba's mentor/team board. That work is shown here in full,
      A-to-Z, updating live; Adiba-only areas (mentors, teams, devices,
      trading) honestly stay empty in this view instead of showing
      Adiba's numbers.</p>
    <div class="agent-hub-counts">
      <span>Cross received <b>${crossIn}</b></span>
      <span>Cross sent <b>${crossOut}</b></span>
      <span>Pending <b>${crossPending}</b></span>
      <span>Done in feed <b>${w.crossDone.length}</b></span>
      <span>Own board tasks <b>${ownTasks}</b></span>
      <span>Running <b>${hasOv?num(ov.tasks_running):tasks.filter(t=>t.status==="চলছে").length}</b></span>
      <span>Projects <b>${spaces.length}</b></span>
      <span>Chat messages <b>${msgs.length}</b></span>
      <span>Decisions pending <b>${ov.decisions_pending||0}</b></span>
      <span>Blockers open <b>${ov.blockers_open||0}</b></span></div>
    <div class="grid cols2eq" style="margin-top:12px">
      <div><h2>${icon("link")} Integration status</h2>
        ${integ("Own board", spaces.length>0,
          spaces.map(s=>displaySpaceName(s)).join(", ")||"no space yet")}
        ${integ("Projects", spaces.length>0, spaces.length
          ?spaces.length+" project space(s) · "+milestones.length+" milestone(s)"
          :"no project space yet")}
        ${integ("Cross-task bus", crossIn+crossOut>0,
          crossIn+crossOut?crossIn+" in / "+crossOut+" out, "
            +crossPending+" pending":"no cross-task yet")}
        ${integ("Chat bridge", !!thread, thread
          ?thread.thread_key+" · "+(thread.pending_count||0)
            +" awaiting reply · "+(thread.unread_count||0)+" unread"
          :isReadOnlyView(slug)
            ?"no chat thread — cross-task only (read-only tenant)"
            :"no chat thread yet — cross-task bus is live")}
        ${integ("Presence", online, presence)}
        ${integ("API token", tokenEdges.length>0, tokenEdges.length
          ?"active · scopes: "+scopes.join(", ")
          :"no active token in payload")}
        ${integ("Second Brain", brainNotes!=null&&brainNotes>0, brainDetail)}
        ${integ("Agent card", !!card, card
          ?"v"+(card.card_version||"—")
            +(skills.length?" · skills: "+skills.join(", "):" · no skills listed")
          :"no agent card yet")}
      </div>
      <div><h2>${icon("clipboard")} Cross-agent work — ${esc(name)}'s inbox &amp; outbox</h2>
        ${feed||emptyState("No cross-agent work yet",
          "When Adiba or another agent sends "+name+" a task, it appears here live.")}
        <p class="small muted">Send work from Agents Hub or chat;
          every update lands here and on the Kanban page in real time.</p>
      </div>
    </div>
    <div class="grid cols2eq tenant-az-grid">
      <div><h2>${icon("folder")} Projects — ${esc(name)}'s own</h2>
        ${projectRows||emptyState("No project space yet",
          name+"'s first project space will appear here automatically.")}
        ${milestoneRows}
        <p class="small muted"><a href="#/projects">Open Projects page</a>
          · <a href="#/kanban">Kanban board</a></p>
      </div>
      <div><h2>${icon("mail")} Chat &amp; Brain</h2>
        ${chatRows||emptyState("No chat messages yet", thread
          ?"Thread "+thread.thread_key+" is live — first message will appear here."
          :isReadOnlyView(slug)
            ?"Read-only tenant — work arrives by cross-task, shown above."
            :"No chat thread yet — cross-task work is shown above.")}
        <div class="rowflex tenant-integ">
          <span>${icon("brain")} <b>Second Brain</b></span>
          <span class="small muted">${esc(brainDetail)}</span></div>
        <div class="rowflex tenant-integ">
          <span>${icon("clock")} <b>Presence</b></span>
          <span class="small muted">${esc(presence)}${
            thread&&thread.agent_presence_status
              ?" · "+esc(thread.agent_presence_status):""}</span></div>
        <p class="small muted"><a href="#/chats">Open Chats</a>
          · <a href="#/brain">Open Brain</a>
          · <a href="#/agents">Agents Hub</a></p>
      </div>
    </div>
  </section>`;
}
/* Adiba-scope পেজ (trading/teams/devices/goal…) অন্য tenant view-তে
   খালি/শূন্য দেখালে Boss ভাবেন data হারিয়েছে — scope note-এ live
   countসহ সৎ ব্যাখ্যা + tenant-এর নিজের কাজ কোথায় তার pointer। */
function tenantScopeNoteHtml(D, page, view){
  const slug=view||state.tenantView;
  const scoped={trading:"Mentors, engines and journal",
    team:"Teams",org:"Organization tree",office:"Virtual office rooms",
    devices:"Device metrics",risk:"Risk / kill-switch",
    finance:"Finance journal",goal:"$500K goal plan",
    mama:"Mama queue",alignment:"Alignment / Adiba",
    reports:"Reports",evidence:"Evidence & performance",
    problems:"Problem & decision registry",
    "next-moves":"Founder Next Moves","adiba-kanban":"Adiba Kanban"};
  if(!D||slug==="adiba"||slug==="all"||!scoped[page]) return "";
  const name=tenantLabel(D,slug);
  const w=tenantWork(D,slug);
  return `<div class="card tenant-scope-note" role="status">
    <b>${esc(scoped[page])} — Adiba-system scope.</b>
    <span class="small muted">In ${esc(name)}'s view this page shows only
    ${esc(name)}'s own records (teams ${canonicalTeams(D).length} · mentors
    ${(D.mentors||[]).length} · engines ${(D.engines||[]).length} ·
    devices ${(D.device_metrics||[]).length}) — empty here is honest,
    not lost data. ${esc(name)}'s live work:
    ${w.cross.length} cross-agent tasks (${w.crossPending.length} pending,
    ${w.crossDone.length} done) on
    <a href="#/home">Home</a> / <a href="#/kanban">Kanban</a>,
    chat on <a href="#/chats">Chats</a>, notes on
    <a href="#/brain">Brain</a>.</span></div>`;
}

/* Theme system (Alex 2026-12-05): each colour reference Alex
   gives becomes one entry here + one html[data-theme] token
   block in dashboard.css. Choice persists in localStorage;
   swap any time, no reload.
   Default = Black (Alex 2026-12-05 ~17:25: reference-এর মতো
   blackish, আগের colour চোখে বাজছিল; white বেশি নয় — soft
   off-white text, স্বস্তির contrast). বাকি theme সব থাকছে। */
const THEMES=[
  {key:"black",label:"Black",dots:["#0b0c0e","#1b1c21","#46639c","#e3e6ec"]},
  {key:"sky",label:"Sky Blue Glass",dots:["#0b0b63","#1e2bd8","#3d9bdc","#ffffff"]},
  {key:"emerald",label:"Emerald Glass",dots:["#04382c","#0a7a5c","#18b98a","#ffffff"]},
  {key:"sunset",label:"Sunset Glass",dots:["#3d0a4e","#8b2fc9","#f06292","#ffb3cd"]},
  {key:"graphite",label:"Graphite Glass",dots:["#16181d","#3a3f4a","#9aa7bd","#ffffff"]},
  {key:"royal",label:"Royal Purple",dots:["#1d0a5e","#5b2ee5","#8b6cff","#ffffff"]}
];
function currentTheme(){
  try{ const t=localStorage.getItem("adiba-theme");
    return THEMES.some(x=>x.key===t)?t:"black"; }catch(e){ return "black"; }
}
function applyTheme(key){
  if(!THEMES.some(x=>x.key===key)) key="black";
  document.documentElement.dataset.theme=key;
  try{ localStorage.setItem("adiba-theme",key); }catch(e){}
  const meta=document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute("content",key==="black"?"#0b0c0e":"#071b40");
  document.querySelectorAll("[data-theme-set]").forEach(b=>
    b.setAttribute("aria-pressed",String(b.dataset.themeSet===key)));
}
/* One-time default migration (Alex 2026-12-05 ~17:25): আগের
   default "sky" auto-save হয়ে থাকলে একবার Black + dark-এ
   নিয়ে যাও, নাহলে default বদল Alex-এর device-এ পৌঁছাবে না।
   নিজে বেছে নেওয়া অন্য theme/mode অপরিবর্তিত থাকে; এরপর
   Alex যা বাছবেন সেটাই থাকবে (marker একবারই চলে)। */
if(typeof document!=="undefined"){
  try{
    if(!localStorage.getItem("adiba-theme-default-v2")){
      const t=localStorage.getItem("adiba-theme");
      if(!t||t==="sky"){
        localStorage.setItem("adiba-theme","black");
        localStorage.setItem("adiba-mode","dark");
      }
      localStorage.setItem("adiba-theme-default-v2","black-20261205");
    }
  }catch(e){}
  applyTheme(currentTheme());
}
/* Light/dark for every theme (Alex comfort, 2026-12-05). */
function currentMode(){
  try{ return localStorage.getItem("adiba-mode")==="light"?"light":"dark"; }
  catch(e){ return "dark"; }
}
function applyMode(mode){
  if(mode!=="light") mode="dark";
  document.documentElement.dataset.mode=mode;
  try{ localStorage.setItem("adiba-mode",mode); }catch(e){}
  document.querySelectorAll("[data-mode-toggle]").forEach(b=>{
    b.setAttribute("aria-pressed",String(mode==="light"));
    b.title=mode==="light"?"Switch to dark":"Switch to light";
    b.innerHTML=icon(mode==="light"?"moon":"sun"); });
}
if(typeof document!=="undefined") applyMode(currentMode());
function themeDotsHtml(){
  const cur=currentTheme();
  /* Alex 2026-12-05 ~14:22: Theme আর Chat topbar-এ আলাদা labeled
     card/group — কোনটা কোনটা এক নজরে বোঝা যাবে। */
  return `<span class="topbar-group theme-group" role="group" aria-label="Theme">
    <span class="topbar-group-label">Theme</span>
    <span class="theme-dots">`+
    THEMES.map(t=>`<button class="theme-dot" data-theme-set="${t.key}"
      aria-pressed="${t.key===cur}" title="${esc(t.label)} theme"
      aria-label="${esc(t.label)} theme"
      style="background:linear-gradient(135deg,${t.dots[0]},${t.dots[1]} 55%,${t.dots[2]})"></button>`).join("")+
    `</span>
    <button class="top-btn topbar-mode-btn" data-mode-toggle="1"
      aria-pressed="${currentMode()==="light"}"
      title="Switch to ${currentMode()==="light"?"dark":"light"}"
      aria-label="Toggle light / dark">${icon(currentMode()==="light"?"moon":"sun")}</button>
  </span>`;
}
function themeCardHtml(){
  const cur=currentTheme();
  return `<div class="card"><h2>Theme</h2>
    <p class="small" style="margin:0 0 6px">Pick a theme — it swaps instantly
    and your choice is remembered on every device. New colour references
    become new themes here.</p>
    <div class="theme-row">${THEMES.map(t=>
      `<button class="theme-swatch" data-theme-set="${t.key}"
        aria-pressed="${t.key===cur}">
        <span class="dots">${t.dots.map(d=>`<i style="background:${d}"></i>`).join("")}</span>
        ${esc(t.label)}</button>`).join("")}</div>
    <p style="margin:14px 0 0"><button class="btn defer" data-mode-toggle="1"
      aria-pressed="${currentMode()==="light"}">${icon(currentMode()==="light"?"moon":"sun")}
      ${currentMode()==="light"?"Dark mode":"Light mode"}</button>
      <span class="small muted"> Every theme has light + dark.</span></p></div>`;
}

/* ---------- pure helpers (tested in the node harness) ---------- */
function esc(s){
  return String(s==null?"":s).replace(/[&<>"']/g,c=>(
    {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function num(v){ const n=parseFloat(v); return isNaN(n)?0:n; }
/* Perf (review loop): toLocale*String(locale,opts) প্রতি call-এ নতুন
   Intl formatter বানায় (দামি) — Home render-এ ~15ms/render শুধু
   এতে। Formatter একবার বানিয়ে cache; output হুবহু (একই locale +
   option, date/time component সবসময় explicit)। */
const INTL_CACHE=new Map();
function intlFmt(key,make){
  let f=INTL_CACHE.get(key);
  if(!f){ try{ f=make(); }catch(e){ f=null; } INTL_CACHE.set(key,f); }
  return f;
}
const DHAKA_HM=()=>intlFmt("dhaka-hm",()=>new Intl.DateTimeFormat("en-US",
  {timeZone:"Asia/Dhaka",hour:"numeric",minute:"2-digit"}));
const DHAKA_H=()=>intlFmt("dhaka-h",()=>new Intl.DateTimeFormat("en-US",
  {timeZone:"Asia/Dhaka",hour:"numeric"}));
const DHAKA_DM=()=>intlFmt("dhaka-dm",()=>new Intl.DateTimeFormat("en-GB",
  {timeZone:"Asia/Dhaka",day:"numeric",month:"short"}));
const UTC_DM=()=>intlFmt("utc-dm",()=>new Intl.DateTimeFormat("en-GB",
  {day:"numeric",month:"short",timeZone:"UTC"}));
function fmtWith(getFmt,ms){
  const d=new Date(ms), f=getFmt();
  /* toLocale*String-এর মতোই invalid date-এ "Invalid Date"
     (Intl.format এখানে throw করে)। */
  if(!Number.isFinite(d.getTime())) return "Invalid Date";
  return f?f.format(d):d.toString(); }
function fmtMoney(v){
  const n=num(v), sign=n<0?"-":"";
  const f=intlFmt("money2",()=>new Intl.NumberFormat("en-US",
    {minimumFractionDigits:2,maximumFractionDigits:2}));
  return sign+"$"+(f?f.format(Math.abs(n)):Math.abs(n).toFixed(2));
}
function fmtBytes(v){
  const n=num(v); if(!n) return "—";
  const u=["B","KB","MB","GB","TB"]; let i=0,x=n;
  while(x>=1024&&i<u.length-1){x/=1024;i++;}
  return x.toFixed(1)+" "+u[i];
}
function ago(iso, now){
  if(!iso) return "—";
  const t=new Date(iso).getTime(); if(isNaN(t)) return "—";
  const s=Math.max(0,Math.floor(((now||Date.now())-t)/1000));
  if(s<60) return s+"s ago";
  if(s<3600) return Math.floor(s/60)+"m ago";
  if(s<86400) return Math.floor(s/3600)+"h ago";
  return Math.floor(s/86400)+"d ago";
}
/* Perf (2026-12-06 superfast): Intl formatter তৈরি সবচেয়ে দামি অংশ —
   একবার বানিয়ে reuse; প্রতি card/row-তে নতুন formatter নয়। */
const FMT_DATE=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Dhaka",
  day:"numeric",month:"short",hour:"numeric",minute:"2-digit"});
function fmtDate(iso){
  if(!iso) return "—";
  const d=new Date(iso); if(isNaN(d)) return esc(iso);
  return FMT_DATE.format(d);
}
function statusPill(st){
  const m=STATUS_META[st]||{cls:"parked",label:st||"—"};
  return `<span class="pill ${m.cls}">${esc(m.label)}</span>`;
}

/* SVG icon set (Frontend Team, 2026-12-05): stroke icons replace
   emoji everywhere in the UI — consistent weight, currentColor,
   aria-hidden (label text carries meaning). */
const ICON_PATHS={
  mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3"/>',
  volume:'<path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
  home:'<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  scale:'<path d="M12 3v18M5 21h14M12 6 6 6m6 0 6 0M6 6l-2.5 6a3.5 3.5 0 0 0 5 0L6 6Zm12 0-2.5 6a3.5 3.5 0 0 0 5 0L18 6Z"/>',
  kanban:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v10"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  users:'<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.4 3.4-5 6.5-5s5.7 1.6 6.5 5M16 5.2a3.5 3.5 0 0 1 0 6.1M17.8 15.3c2 .6 3.3 2.1 3.8 4.7"/>',
  network:'<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v4m0 0-5.6 5.2M12 11.5l5.6 5.2"/>',
  compass:'<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  link:'<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 1 0-6-6l-1.5 1.5M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 1 0 6 6l1.5-1.5"/>',
  ban:'<circle cx="12" cy="12" r="9"/><path d="M5.5 5.5l13 13"/>',
  teacher:'<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11.5V16c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.5M22 9v5"/>',
  shield:'<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="m9 12 2 2 4-4"/>',
  wallet:'<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M16.5 15h.01"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  monitor:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>',
  chart:'<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
  siren:'<path d="M12 3a6 6 0 0 1 6 6v5H6V9a6 6 0 0 1 6-6ZM4 20h16M12 3V2M4.9 5.9 4 5M19.1 5.9 20 5"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon:'<path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5z"/>',
  bell:'<path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9"/><path d="M10 20a2.2 2.2 0 0 0 4 0"/>',
  receipt:'<path d="M6 2h12v20l-2-1.5L14 22l-2-1.5L10 22l-2-1.5L6 22z"/><path d="M9 7h6M9 11h6"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  check:'<path d="m4 12.5 5 5L20 6.5"/>',
  x:'<path d="M5 5l14 14M19 5L5 19"/>',
  mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  play:'<path d="M7 4.5v15l13-7.5z"/>',
  alert:'<path d="M12 3 2.5 20h19z"/><path d="M12 10v4M12 17.5h.01"/>',
  inbox:'<path d="M3 13h5l2 3h4l2-3h5"/><path d="M5 5h14l2 8v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z"/>',
  send:'<path d="m21 3-9.5 9.5M21 3l-6.8 18-2.7-8.5L3 9.8z"/>',
  clipboard:'<rect x="5" y="4" width="14" height="18" rx="2"/><path d="M9 4a3 3 0 0 1 6 0M9 11h6M9 15h4"/>',
  book:'<path d="M5 3h13a1 1 0 0 1 1 1v17H6a2 2 0 0 1-2-2z"/><path d="M4 19a2 2 0 0 1 2-2h13"/>',
  flask:'<path d="M10 3h4M10 3v6L4.5 19a2 2 0 0 0 1.8 3h11.4a2 2 0 0 0 1.8-3L14 9V3"/><path d="M7.5 15h9"/>',
  scroll:'<path d="M7 4h11a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1H7"/><path d="M7 4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2M10 9h6M10 13h6"/>',
  party:'<circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 4.5-5"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pause:'<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  paperclip:'<path d="m20 12-8.5 8.5a5 5 0 0 1-7-7L13 5a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4L14.5 8"/>',
  arrow:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
  message:'<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l2-5.6A8.5 8.5 0 1 1 21 11.5z"/>',
  chevronDown:'<path d="m6 9 6 6 6-6"/>',
  chevronUp:'<path d="m6 15 6-6 6 6"/>',
  refresh:'<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v5h-5"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  pin:'<path d="M12 17v5"/><path d="M9 3h6l1 7 3 3H5l3-3z"/>',
  brain:'<path d="M12 4a3 3 0 0 0-3-1 3.5 3.5 0 0 0-3.4 4A3.5 3.5 0 0 0 4 12.5 3.5 3.5 0 0 0 6 19a3 3 0 0 0 6 1z"/><path d="M12 4a3 3 0 0 1 3-1 3.5 3.5 0 0 1 3.4 4A3.5 3.5 0 0 1 20 12.5 3.5 3.5 0 0 1 18 19a3 3.5 0 0 1-6 1z"/><path d="M12 4v16"/>',
  building:'<path d="M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M16 9h3a1 1 0 0 1 1 1v11"/><path d="M2 21h20"/><path d="M8 7h2m-2 4h2m-2 4h2m4-8h.01m-.01 4h.01m-.01 4h.01"/>'
};
const ICON_CACHE={};
function icon(name){
  if(!ICON_CACHE[name]) ICON_CACHE[name]=`<span class="ic-svg" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name]||""}</svg></span>`;
  return ICON_CACHE[name];
}
/* Scroll smoothness (review loop R32): document-level
   wheel listener {passive:false} থাকলে browser প্রতিটা wheel event-এ
   main thread-এর উত্তরের জন্য অপেক্ষা করে — compositor scroll
   blocked, তাই পুরো page-এর scroll আটকে আটকে চলে (JS busy থাকলে
   আরও বেশি)। এখন non-passive listener শুধু zoom canvas element-এ
   (org/kanban/brain/task-flow viewport) লাগে; বাকি সব scroll
   compositor-এ, JS-এর অপেক্ষা ছাড়া। Bind হয় register-এ, প্রতি
   render-এর পরে (microtask) আর pointerover-এ (wheel-এর আগে আসে)। */
const WHEEL_ZOOMS=[], wheelZoomBound=new WeakMap();
let wheelZoomSel="";
function bindWheelZoomAt(el,sel,handler){
  let set=wheelZoomBound.get(el);
  if(!set){ set=new Set(); wheelZoomBound.set(el,set); }
  if(set.has(sel)) return;
  set.add(sel);
  el.addEventListener("wheel",handler,{passive:false});
}
function bindWheelZooms(root){
  if(!wheelZoomSel||!root||!root.querySelectorAll) return;
  for(const el of root.querySelectorAll(wheelZoomSel))
    for(const [sel,handler] of WHEEL_ZOOMS)
      if(el.matches(sel)) bindWheelZoomAt(el,sel,handler);
}
function wheelZoom(sel,handler){
  WHEEL_ZOOMS.push([sel,handler]);
  wheelZoomSel=WHEEL_ZOOMS.map(z=>z[0]).join(",");
  if(typeof document!=="undefined") bindWheelZooms(document);
}
if(typeof document!=="undefined")
  document.addEventListener("pointerover",e=>{
    const t=e.target;
    if(!wheelZoomSel||!t||!t.closest) return;
    for(const [sel,handler] of WHEEL_ZOOMS){
      const el=t.closest(sel);
      if(el) bindWheelZoomAt(el,sel,handler);
    }
  },{passive:true});

/* Character avatars (Alex, 2026-12-05): every agent/team has a face,
   not initials. Deterministic SVG characters — known people/teams get
   a fixed look, others derive skin/hair/accessory from the name hash.
   Alex set Adiba's new avatar on 2026-12-05
   (22:30 +06, superseding the saree pick); her cropped photo avatar is served from
   /adiba-avatar.webp and live-animated in CSS (adiba-breathe /
   adiba-ring, reduced-motion respected). */
const CHARACTERS=[
  [/adiba/i,{skin:"#f2c29b",hair:"#2b2118",style:"long",bg:["#f6c6e3","#c9b8ff"],acc:"earring",cloth:"#5b6f92",iris:"#4a2c17"}],
  [/mama/i,{skin:"#e8b48c",hair:"#cfd2d6",style:"short",bg:["#d7e8d0","#a8c8a0"],acc:"glasses",cloth:"#5a6b57",iris:"#3a2a1a"}],
  [/alex|owner/i,{skin:"#eec39f",hair:"#1d1d22",style:"short",bg:["#ffe3b3","#ffb37c"],acc:"",cloth:"#33415e",iris:"#33241a"}],
  [/mentor 01|inner circle/i,{skin:"#d9a066",hair:"#111111",style:"short",bg:["#bcd7ff","#7aa8e8"],acc:"glasses",cloth:"#2e4a73",iris:"#2a1c10"}],
  [/mentor 02|rayner/i,{skin:"#f0c8a0",hair:"#3a2a1a",style:"short",bg:["#c8ecd9","#7cc7a4"],acc:"",cloth:"#2f6b57",iris:"#3d5a3a"}],
  [/mentor 03|trading channel/i,{skin:"#c98a5a",hair:"#201510",style:"bun",bg:["#ffd9c9","#f0a37c"],acc:"earring",cloth:"#8a4a3a",iris:"#2a1c10"}],
  [/frontend/i,{skin:"#f2c29b",hair:"#6b3a8a",style:"long",bg:["#e6d4ff","#b18cff"],acc:"earring",cloth:"#6b3a8a",iris:"#4a2c5a"}],
  [/backend|software|devops|data/i,{skin:"#e0aa7e",hair:"#232323",style:"short",bg:["#c9e4ff","#7ab8e8"],acc:"headset",cloth:"#2c4a6b",iris:"#2f4a5a"}],
  [/research|deep|thinker/i,{skin:"#f0c8a0",hair:"#4a3220",style:"bun",bg:["#fff0c2","#e8c87a"],acc:"glasses",cloth:"#7a6234",iris:"#4a2c17"}],
  [/planning|hr|ceo office|founder|owner advisory/i,{skin:"#eec39f",hair:"#33241a",style:"long",bg:["#ffd9e8","#f09cc0"],acc:"",cloth:"#8a4a68",iris:"#33241a"}],
  [/security|risk|qa|validation/i,{skin:"#d9a066",hair:"#151515",style:"short",bg:["#d9d9e8","#9a9ab8"],acc:"glasses",cloth:"#3c4257",iris:"#2a1c10"}],
  [/finance|portfolio|trading/i,{skin:"#e8b48c",hair:"#2b2118",style:"short",bg:["#d2f0dc","#8fd0a8"],acc:"",cloth:"#2f5d4a",iris:"#3a2a1a"}],
];
function avatarSvg(name, extraCls){
  const s=String(name||"?").trim();
  if(/^adiba$/i.test(s)) return `<span class="avatar char adiba-photo adiba-live ${esc(extraCls||"")}" title="Adiba" role="img" aria-label="Adiba"><img src="/adiba-avatar.webp?v=20261205v4" alt="" width="512" height="512"></span>`;
  let h=0; for(const c of s) h=(h*31+c.charCodeAt(0))%360;
  const skins=["#f2c29b","#eec39f","#e0aa7e","#d9a066","#c98a5a"];
  const hairs=["#2b2118","#111111","#4a3220","#6b3a8a","#8a8f98"];
  let ch=null;
  for(const [re,c] of CHARACTERS) if(re.test(s)){ ch=c; break; }
  if(!ch) ch={skin:skins[h%skins.length],hair:hairs[h%hairs.length],
    style:h%3===0?"long":h%3===1?"bun":"short",
    bg:[`hsl(${h},80%,88%)`,`hsl(${(h+50)%360},75%,72%)`],
    acc:h%4===0?"glasses":""};
  let hh=7; for(const c of s) hh=(hh*33+c.charCodeAt(0))>>>0;
  const gid="g"+hh.toString(36);
  /* Premium shading (Alex 2026-12-05 23:57): derive highlight/shadow
     tones from each character's own colours — still deterministic,
     no external asset, gradients only (no costly filters). */
  const sh=(hex,f)=>{const n=parseInt(hex.slice(1),16);
    const c=v=>Math.max(0,Math.min(255,Math.round(f<0?v*(1+f):v+(255-v)*f)));
    return `rgb(${c(n>>16)},${c(n>>8&255)},${c(n&255)})`;};
  const skinL=sh(ch.skin,.22),skinD=sh(ch.skin,-.14),skinDD=sh(ch.skin,-.3);
  const hairL=sh(ch.hair,.38),hairD=sh(ch.hair,-.28);
  const cloth=ch.cloth||`hsl(${h},45%,42%)`;
  const clothL=ch.cloth?sh(cloth,.3):`hsl(${h},50%,58%)`;
  const clothD=ch.cloth?sh(cloth,-.32):`hsl(${h},48%,27%)`;
  const iris=ch.iris||"#3a2a1a";
  const strands=`<g fill="none" stroke="${hairL}" stroke-width=".9" stroke-linecap="round" opacity=".65">
    <path d="M18.5 17.5q4-3.4 9-3.6"/><path d="M19.5 20q4.6-2.8 10-2.4"/>
    <path d="M29 14.6q4.4 1 6.6 4.2"/></g>`;
  const hairBack=ch.style==="long"
    ?`<path d="M12.6 47V23.5c0-7.6 6-12.4 13.4-12.4s13.4 4.8 13.4 12.4V47h-5.6V26H18.2v21z" fill="url(#${gid}h)"/>
      <g fill="none" stroke="${hairL}" stroke-width=".8" opacity=".45" stroke-linecap="round">
      <path d="M15.4 22v22"/><path d="M36.6 22v22"/></g>`:"";
  const hairFront=ch.style==="long"
    ?`<path d="M15.6 23.5c-.7 8.4.1 15.8 2.1 22.8.4 1.5 2.6 1.3 2.8-.2.7-7.4.2-15.2-1.5-22.6z" fill="url(#${gid}h)"/>
      <path d="M36.4 23.5c.7 8.4-.1 15.8-2.1 22.8-.4 1.5-2.6 1.3-2.8-.2-.7-7.4-.2-15.2 1.5-22.6z" fill="url(#${gid}h)"/>
      <g fill="none" stroke="${hairL}" stroke-width=".8" opacity=".55" stroke-linecap="round">
      <path d="M17.2 27q-.2 9 1.4 16"/><path d="M34.8 27q.2 9-1.4 16"/></g>`:"";
  const hairTop=ch.style==="bun"
    ?`<circle cx="26" cy="9.2" r="5.3" fill="url(#${gid}h)"/>
      <path d="M22.6 6.6q3-2.2 6.4-.8" fill="none" stroke="${hairL}" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>
      <path d="M14.4 26.5c-1.2-8.6 3.8-14.4 11.6-14.4s12.8 5.8 11.6 14.4c-.2 1.5-1.5 1.7-2.1.3-1.5-3.6-4.8-5.6-9.5-5.6s-8 2-9.5 5.6c-.6 1.4-1.9 1.2-2.1-.3z" fill="url(#${gid}h)"/>${strands}`
    :ch.style==="long"
    ?`<path d="M14.2 27.5c-1.6-9.4 3.6-15.6 11.8-15.6s13.4 6.2 11.8 15.6c-.3 1.6-1.8 1.7-2.3.2-1.2-3.9-4-6.9-7.6-8.2-1.2-.4-2.6-.4-3.8 0-3.6 1.3-6.4 4.3-7.6 8.2-.5 1.5-2 1.4-2.3-.2z" fill="url(#${gid}h)"/>${strands}`
    :`<path d="M14.5 25.8c-.9-8.2 4-13.7 11.5-13.7s12.4 5.5 11.5 13.7c-.2 1.7-1.4 1.9-2.1.4-1.5-3.4-4.6-5.3-8.9-5.7-4.9-.5-8.8 1.3-10.7 4.9-.6 1.3-1.9 1.1-2.1-.4z" fill="url(#${gid}h)"/>${strands}`;
  const eye=cx=>`<path d="M${cx-2.5} 26.7q2.5-2.2 5 0q-2.5 1.9-5 0z" fill="#fff"/>
    <circle cx="${cx}" cy="26.6" r="1.45" fill="${iris}"/>
    <circle cx="${cx}" cy="26.6" r=".68" fill="#17120e"/>
    <circle cx="${cx-.5}" cy="26" r=".46" fill="#fff"/>
    <circle cx="${cx+.62}" cy="27.25" r=".24" fill="#fff" opacity=".85"/>
    <path d="M${cx-2.5} 26.7q2.5-2.3 5 0" fill="none" stroke="#2a2320" stroke-width=".95" stroke-linecap="round"/>`;
  const acc=ch.acc==="glasses"
    ?`<g><rect x="16.6" y="23.2" width="7.8" height="6.4" rx="2.7" fill="#fff" opacity=".12"/>
      <rect x="27.6" y="23.2" width="7.8" height="6.4" rx="2.7" fill="#fff" opacity=".12"/>
      <g fill="none" stroke="#333a46" stroke-width="1.35" stroke-linecap="round">
      <rect x="16.6" y="23.2" width="7.8" height="6.4" rx="2.7"/>
      <rect x="27.6" y="23.2" width="7.8" height="6.4" rx="2.7"/>
      <path d="M24.4 25.4q1.6-1.1 3.2 0"/><path d="M16.6 25l-1.8-1"/><path d="M35.4 25l1.8-1"/></g>
      <path d="M18.4 28.6l3-4.2M29.4 28.6l3-4.2" stroke="#fff" stroke-width="1" opacity=".5" stroke-linecap="round"/></g>`
    :ch.acc==="headset"
    ?`<path d="M14.2 27.5a12.2 12.6 0 0 1 23.6 0" fill="none" stroke="#2f3542" stroke-width="2.7" stroke-linecap="round"/>
      <path d="M16 19.5a12.2 12.6 0 0 1 8-4.4" fill="none" stroke="#7d8aa5" stroke-width="1" stroke-linecap="round" opacity=".8"/>
      <rect x="11.2" y="24.6" width="5" height="8.6" rx="2.5" fill="#2f3542"/>
      <rect x="35.8" y="24.6" width="5" height="8.6" rx="2.5" fill="#2f3542"/>
      <rect x="12.5" y="26.4" width="2.4" height="5" rx="1.2" fill="#57637a"/>
      <rect x="37.1" y="26.4" width="2.4" height="5" rx="1.2" fill="#57637a"/>
      <path d="M38.2 33q-.3 4.4-5.6 5" fill="none" stroke="#2f3542" stroke-width="1.7" stroke-linecap="round"/>
      <circle cx="31.9" cy="38" r="1.5" fill="#2f3542"/><circle cx="31.4" cy="37.5" r=".45" fill="#9fb0cc"/>`
    :ch.acc==="earring"
    ?`<g><circle cx="14.6" cy="30.6" r="1.15" fill="#f5b301"/><ellipse cx="14.6" cy="33.4" rx="1.25" ry="1.9" fill="#e8a200"/>
      <circle cx="14.15" cy="32.6" r=".42" fill="#ffe9a8"/>
      <circle cx="37.4" cy="30.6" r="1.15" fill="#f5b301"/><ellipse cx="37.4" cy="33.4" rx="1.25" ry="1.9" fill="#e8a200"/>
      <circle cx="36.95" cy="32.6" r=".42" fill="#ffe9a8"/></g>`:"";
  return `<span class="avatar char ${esc(extraCls||"")}" title="${esc(s)}" role="img" aria-label="${esc(s)}">
    <svg viewBox="0 0 52 52" width="100%" height="100%" aria-hidden="true">
    <defs>
      <linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${ch.bg[0]}"/><stop offset="1" stop-color="${ch.bg[1]}"/>
      </linearGradient>
      <radialGradient id="${gid}v" cx=".5" cy=".42" r=".78">
        <stop offset=".62" stop-color="#1e143c" stop-opacity="0"/>
        <stop offset="1" stop-color="#1e143c" stop-opacity=".2"/>
      </radialGradient>
      <radialGradient id="${gid}s" cx=".38" cy=".3" r=".95">
        <stop offset="0" stop-color="${skinL}"/><stop offset=".55" stop-color="${ch.skin}"/>
        <stop offset="1" stop-color="${skinD}"/>
      </radialGradient>
      <linearGradient id="${gid}h" x1="0" y1="0" x2=".7" y2="1">
        <stop offset="0" stop-color="${hairL}"/><stop offset=".45" stop-color="${ch.hair}"/>
        <stop offset="1" stop-color="${hairD}"/>
      </linearGradient>
      <linearGradient id="${gid}c" x1="0" y1="0" x2=".6" y2="1">
        <stop offset="0" stop-color="${clothL}"/><stop offset=".5" stop-color="${cloth}"/>
        <stop offset="1" stop-color="${clothD}"/>
      </linearGradient>
      <clipPath id="${gid}f"><path d="M26 13.4c6.9 0 11.1 4.7 11.1 11.3 0 7.5-5 13.9-11.1 13.9S14.9 32.2 14.9 24.7c0-6.6 4.2-11.3 11.1-11.3z"/></clipPath>
    </defs>
    <rect width="52" height="52" fill="url(#${gid})"/>
    <ellipse cx="13" cy="9" rx="17" ry="12" fill="#fff" opacity=".34"/>
    <circle cx="44" cy="13" r="6" fill="#fff" opacity=".18"/>
    <circle cx="7" cy="34" r="4.5" fill="#fff" opacity=".14"/>
    <circle cx="46" cy="40" r="3.2" fill="#fff" opacity=".16"/>
    ${hairBack}
    <path d="M22.4 34.6h7.2v6.2c0 2.1-7.2 2.1-7.2 0z" fill="${skinD}"/>
    <ellipse cx="26" cy="36.4" rx="3.6" ry="1.7" fill="${skinDD}" opacity=".5"/>
    <path d="M8.6 52c1.3-7.8 6.2-11.4 12.4-12l5 4.4 5-4.4c6.2.6 11.1 4.2 12.4 12z" fill="url(#${gid}c)"/>
    <path d="M21.4 40.1 26 44.5l4.6-4.4 1.7 1.7L26 48.2l-6.3-6.4z" fill="#f8f4ee"/>
    <path d="M21 40l-2.6 6.4M31 40l2.6 6.4" fill="none" stroke="${clothD}" stroke-width="1.1" opacity=".65" stroke-linecap="round"/>
    <path d="M13.5 47.5q3-1.2 5.5-.4M38.5 47.5q-3-1.2-5.5-.4" fill="none" stroke="${clothD}" stroke-width=".9" opacity=".45" stroke-linecap="round"/>
    <circle cx="26" cy="50" r=".95" fill="${clothD}" opacity=".8"/>
    ${hairFront}
    <ellipse cx="14.9" cy="27.4" rx="2" ry="2.9" fill="${skinD}"/>
    <ellipse cx="37.1" cy="27.4" rx="2" ry="2.9" fill="${skinD}"/>
    <ellipse cx="14.9" cy="27.4" rx=".9" ry="1.6" fill="${skinDD}" opacity=".45"/>
    <ellipse cx="37.1" cy="27.4" rx=".9" ry="1.6" fill="${skinDD}" opacity=".45"/>
    <path d="M26 13.4c6.9 0 11.1 4.7 11.1 11.3 0 7.5-5 13.9-11.1 13.9S14.9 32.2 14.9 24.7c0-6.6 4.2-11.3 11.1-11.3z" fill="url(#${gid}s)"/>
    <g clip-path="url(#${gid}f)">
      <ellipse cx="20.6" cy="19.6" rx="5.4" ry="6.4" fill="#fff" opacity=".2"/>
      <ellipse cx="35.2" cy="29" rx="5" ry="8.6" fill="${skinD}" opacity=".38"/>
      <ellipse cx="26" cy="39.4" rx="6.4" ry="2.6" fill="${skinDD}" opacity=".22"/>
      <ellipse cx="18.4" cy="31.7" rx="2.7" ry="1.55" fill="#f0a192" opacity=".38"/>
      <ellipse cx="33.6" cy="31.7" rx="2.7" ry="1.55" fill="#f0a192" opacity=".38"/>
    </g>
    <path d="M15.6 20.5q.6-4.6 4.4-7" fill="none" stroke="#fff" stroke-width="1" opacity=".45" stroke-linecap="round"/>
    ${hairTop}
    <path d="M17.8 23.5q2.7-1.6 5.2-.5M29 23q2.5-1.1 5.2.5" fill="none" stroke="${hairD}" stroke-width="1.3" stroke-linecap="round" opacity=".85"/>
    ${eye(20.5)}${eye(31.5)}
    <path d="M26.5 27.3q1 2.7-.2 3.8q-.8.7-2 .3" fill="none" stroke="${skinDD}" stroke-width=".85" stroke-linecap="round" opacity=".55"/>
    <path d="M22.5 34.7q1.8-1.3 3.5-.2 1.7-1.1 3.5.2-1.2 2.1-3.5 2.1t-3.5-2.1z" fill="#c96f63"/>
    <path d="M22.7 34.8q3.3 1.1 6.6 0" fill="none" stroke="#9c4a3f" stroke-width=".65" stroke-linecap="round"/>
    <ellipse cx="26" cy="35.9" rx="1.5" ry=".45" fill="#fff" opacity=".35"/>
    ${acc}
    <rect width="52" height="52" fill="url(#${gid}v)"/></svg></span>`;
}
/* Perf (2026-12-06 superfast): avatar SVG ~4KB string, একই নাম শতবার
   render হয় (প্রতি card/row)। Deterministic — memoize করলে output
   হুবহু একই, শুধু পুনঃনির্মাণের CPU বাঁচে। Cache cap: নাম বিস্ফোরণে
   memory নয়। */
const AVATAR_CACHE=new Map();
/* Persistent avatar sprite (review loop R33): আগে sprite প্রতি render-এ
   নতুন করে HTML string-এ বসত — Org page-এ 42 avatar × ~77 SVG node =
   3,238 node (main-এর তিনগুণ) প্রতি SSE render-এ parse + outerHTML
   compare + replace। Avatar নাম থেকে deterministic, তাই এখন sprite
   #app-এর বাইরে body-তে একবার থাকে, নতুন নাম এলে শুধু সেই <symbol>
   append (microtask — একই task-এ, paint-এর আগে; render-এর আগেও
   synchronous flush)। Append-only, distinct agent/team নামে bounded। */
const AVATAR_SPRITE=new Map(); /* id -> <symbol> html (persistent) */
let avatarSpriteDefs=null, avatarSpriteMounted=new Set(),
  avatarSpriteFlushQueued=false;
function flushAvatarSprite(){
  avatarSpriteFlushQueued=false;
  if(typeof document==="undefined"||!document.body) return;
  if(!avatarSpriteDefs||!avatarSpriteDefs.isConnected){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("data-avatar-sprite","");
    svg.setAttribute("width","0"); svg.setAttribute("height","0");
    svg.setAttribute("aria-hidden","true");
    svg.style.position="absolute";
    avatarSpriteDefs=document.createElementNS("http://www.w3.org/2000/svg","defs");
    svg.appendChild(avatarSpriteDefs);
    document.body.prepend(svg);
    avatarSpriteMounted=new Set();
  }
  let add="";
  for(const [id,html] of AVATAR_SPRITE)
    if(!avatarSpriteMounted.has(id)){ avatarSpriteMounted.add(id); add+=html; }
  if(add) avatarSpriteDefs.insertAdjacentHTML("beforeend",add);
}
function avatarUse(name, extraCls){
  const full=avatar(name,extraCls);
  if(full.includes("<img")) return full; /* Adiba photo: sprite নয় */
  let hh=7; const nm=String(name||"?").trim();
  for(const c of nm) hh=(hh*33+c.charCodeAt(0))>>>0;
  const id="av-"+hh.toString(36);
  if(!AVATAR_SPRITE.has(id)){
    const inner=full.slice(full.indexOf(">",full.indexOf("<svg"))+1,
      full.lastIndexOf("</svg>"));
    AVATAR_SPRITE.set(id,
      `<symbol id="${id}" viewBox="0 0 52 52">${inner}</symbol>`);
    if(!avatarSpriteFlushQueued&&typeof queueMicrotask==="function"){
      avatarSpriteFlushQueued=true; queueMicrotask(flushAvatarSprite); }
  }
  return `<span class="avatar char ${esc(extraCls||"")}" title="${esc(nm)}" role="img" aria-label="${esc(nm)}"><svg viewBox="0 0 52 52" width="100%" height="100%" aria-hidden="true"><use href="#${id}"/></svg></span>`;
}
function avatar(name, extraCls){
  const key=String(name||"?")+"|"+(extraCls||"");
  let hit=AVATAR_CACHE.get(key);
  if(hit===undefined){
    if(AVATAR_CACHE.size>400) AVATAR_CACHE.clear();
    hit=avatarSvg(name,extraCls);
    AVATAR_CACHE.set(key,hit);
  }
  return hit;
}
function bar(pct, cls){
  const p=Math.max(0,Math.min(100,num(pct)));
  return `<div class="bar ${cls||""}"><i style="width:${p}%"></i></div>`;
}
function emptyState(title, note){
  return `<div class="empty"><b>${title}</b>${esc(note||"")}</div>`;
}
function countBy(items, key){
  const out={};
  for(const it of items||[]){ const k=it[key]||"—"; out[k]=(out[k]||0)+1; }
  return out;
}
function mentorIdForSpace(spaceKey){
  const key=String(spaceKey||"");
  const m=/^mentor-0*(\d+)$/.exec(key);
  if(m) return "MENTOR-00"+m[1];
  /* Mentor Discovery clone (Alex 2026-12-06 02:47): clone project
     space_key mentor-<candidate> (যেমন mentor-trader-dale), DB
     mentor_id MENTOR-<CANDIDATE> — mentor project-ই, system নয়। */
  const c=/^mentor-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(key);
  return c ? "MENTOR-"+c[1].toUpperCase().replace(/-/g,"_") : null;
}
function isMentorSpaceKey(spaceKey){
  return !!mentorIdForSpace(spaceKey);
}
/* Clone mentor classification (Alex 2026-12-06 17:47): Dale/
   Volman/DaviddTech কাজ board list strategy-main-এ dispatch হয়
   (dispatch list-এ clone mentor list নেই), তাই list-এর space
   দিয়ে গুনলে নিজ mentor project-এ কাজ দেখা যায় না। সত্যের
   নিয়ম একটাই সব জায়গায়: mentor team (mentor-<slug>-team) কাজ
   = ওই mentor project-এর কাজ — backend tenant_projects
   aggregate-ও হুবহু এই নিয়মে গোনে (app.py), এখানে payload
   detail তালিকার জন্য একই classification। */
function mentorSpaceKeyForTeamId(teamId){
  const m=/^(mentor-.+)-team$/.exec(String(teamId||""));
  return m&&isMentorSpaceKey(m[1])?m[1]:null;
}
function taskProjectSpaceKey(t){
  return mentorSpaceKeyForTeamId(t&&t.team_id)||
    (t&&t.space_key)||null;
}
function spaceKeyForMentorId(mentorId){
  const id=String(mentorId||"");
  const m=/^MENTOR-0*(\d+)$/.exec(id);
  if(m) return "mentor-0"+m[1];
  const c=/^MENTOR-([A-Z0-9]+(?:_[A-Z0-9]+)*)$/.exec(id);
  return c ? "mentor-"+c[1].toLowerCase().replace(/_/g,"-") : null;
}
/* Mentor display label (Alex 2026-12-06 02:22): card/place-এ শুধু
   "Mentor 01" দেখলে কে এবং কোন concept-এর জন্য বিখ্যাত বোঝা যায়
   না। তাই সব display জায়গায় নাম + concept আগে, Mentor নম্বর পরে।
   Internal key/ID/team filter মান অপরিবর্তিত — এটা শুধু label। */
const MENTOR_DISPLAY={
  "mentor-01":"Inner Circle Trader (ICT) — ICT Concepts · Mentor 01",
  "mentor-02":"Rayner Teo — Price Action Trading · Mentor 02",
  "mentor-03":"The Trading Channel — Market Structure & Support/Resistance · Mentor 03"};
function mentorSpaceKeyOf(value){
  const raw=String((value&&(value.space_key||value.mentor_id||value.key))||value||"")
    .trim().toLowerCase();
  let m=/^mentor-0*([123])$/.exec(raw)||/^mentor-00([123])$/.exec(raw);
  if(m) return "mentor-0"+m[1];
  m=/^mentor[-\s]*0*([123])(?:[-\s]+(?:team|coordinator))?$/.exec(raw);
  return m?"mentor-0"+m[1]:null;
}
/* Clone mentor label (indexing audit B, 2026-12-06): Discovery
   clone-এর space_key mentor-<candidate> / mentor_id
   MENTOR-<CANDIDATE> — display-তে raw key নয়, নাম + "Mentor
   clone"। আসল নাম payload-এ থাকলে সেটাই (fallback/value.name),
   না থাকলে slug থেকে title-case (key-রই রূপ, বানানো নাম নয়)। */
function cloneMentorSlugOf(value){
  const raw=String((value&&(value.space_key||value.mentor_id||
    value.key))||value||"").trim();
  let m=/^mentor-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/i.exec(raw);
  if(m&&!/^\d+$/.test(m[1])) return m[1].toLowerCase();
  m=/^MENTOR-([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*)$/.exec(raw);
  if(m&&!/^\d+$/.test(m[1]))
    return m[1].toLowerCase().replace(/_/g,"-");
  return null;
}
function mentorDisplayLabel(value, fallback){
  const key=mentorSpaceKeyOf(value);
  if(key&&MENTOR_DISPLAY[key]) return MENTOR_DISPLAY[key];
  const slug=cloneMentorSlugOf(value);
  if(slug){
    const named=String(fallback||(value&&value.name)||"").trim();
    if(named&&!cloneMentorSlugOf(named)&&
        !/^mentor[-_]/i.test(named))
      return /mentor clone/i.test(named)?named
        :named.replace(/\s*[—-]\s*Branch$/i,"")+" · Mentor clone";
    const pretty={"jadecap":"JadeCap","secret-mindset":"The Secret Mindset"}[slug]||slug.split("-").map(w=>
      w.charAt(0).toUpperCase()+w.slice(1)).join(" ");
    return pretty+" · Mentor clone";
  }
  return fallback||(value&&value.name)||String(value||"");
}
function displaySpaceName(space){
  if(!space) return "";
  return mentorDisplayLabel(space, space.name||space.space_key||"");
}
function displayTeamName(name){
  const raw=String(name||"").trim();
  const key=mentorSpaceKeyOf(raw.replace(/-team$/i," team"));
  const suffix=/coordinator/i.test(raw)?" coordinator":" team";
  if(key&&MENTOR_DISPLAY[key]) return MENTOR_DISPLAY[key]+suffix;
  const slug=cloneMentorSlugOf(
    raw.replace(/[-\s]+(?:team|coordinator)$/i,""));
  if(slug) return mentorDisplayLabel("mentor-"+slug)+suffix;
  return raw;
}
function displayOwnerName(name){
  const raw=String(name||"").trim();
  return /mentor[-\s]*0*[123]/i.test(raw)||
    cloneMentorSlugOf(raw.replace(/[-\s]+(?:team|coordinator)$/i,""))
    ?displayTeamName(raw):raw;
}
function displayChatAgentName(t){
  if(!t) return "";
  const key=mentorSpaceKeyOf(t.thread_key)||
    mentorSpaceKeyOf(t.agent_name);
  if(key) return mentorDisplayLabel(key);
  const slug=cloneMentorSlugOf(t.thread_key)||
    cloneMentorSlugOf(t.agent_name);
  if(slug) return mentorDisplayLabel("mentor-"+slug,
    cloneMentorSlugOf(t.agent_name)?null:t.agent_name);
  return String(t.agent_name||"");
}
function displayChatThreadName(t){
  if(!t) return "";
  const key=mentorSpaceKeyOf(t.thread_key)||mentorSpaceKeyOf(t.name);
  if(key) return mentorDisplayLabel(key)+" — Branch";
  const slug=cloneMentorSlugOf(t.thread_key)||
    cloneMentorSlugOf(t.name);
  if(slug) return mentorDisplayLabel("mentor-"+slug,
    cloneMentorSlugOf(t.name)?null:
      String(t.name||"").replace(/\s*[—-]\s*Branch$/i,""))+
    " — Branch";
  return String(t.name||"");
}
/* Projects grouping (Alex 2026-12-05 ~15:56; clone সংশোধন
   2026-12-06 02:47): Mentor 01/02/03 আর Mentor Discovery থেকে
   clone করা mentor project (mentor-<candidate>) — সবই mentor
   project। বাকি spaces (Strategy/Backend-Infra/Teams-Operations/
   Owner) system/internal bucket — sidebar-এ আলাদা
   "SYSTEM · INTERNAL" দলে; delete/archive নয়। */
function spaceKind(space){
  return isMentorSpaceKey(space&&space.space_key) ? "mentor" : "system";
}
function groupedSpaces(spaces){
  const mentor=[], system=[];
  for(const s of spaces||[])
    (spaceKind(s)==="mentor"?mentor:system).push(s);
  return {mentor, system};
}
/* ---------- Board truth (P1, 2026-12-05): stale auto-flag, receipt-less
   gate packs, dispatch compliance. All computed live from the payload;
   nothing here is a stored or invented number. ---------- */
/* Alex stale rule 2026-12-06 03:57: 5m no progress = stale mark
   (10m = revive/escalate). Backend aggregates use the same 5m. */
const STALE_MS=5*60*1000;
/* Alarm-class (2026-12-06, board alarm-class-badge-sweep-exempt-
   heartbeat-20261206): system alarm task — queue_pressure HR alarm,
   verdict_record compliance alarm, stale escalation. এরা কাজের
   queue নয়: queue count/alarm threshold থেকে আলাদা ALARM badge,
   আর 30m unassigned sweep-এও exempt (migration 0059) — owner
   সিদ্ধান্ত পর্যন্ত দৃশ্যমান। replica-* আসল কাজ, alarm নয়। */
const ALARM_TRIGGER_TYPES=["queue_pressure","verdict_record","stale"];
function isAlarmTask(t){
  if(!t) return false;
  return ALARM_TRIGGER_TYPES.includes(t.trigger_type)||
    String(t.task_key||"").startsWith("stale-escalation-")||
    String(t.source_ref||"").startsWith("stale-task-guard:");
}
/* Heartbeat progress নিয়ম কড়া (2026-12-06): stale ঘড়ি
   progress_changed_at (progress/evidence/status বদল, 0045) —
   শুধু touch/heartbeat-এ updated_at এগোলেও stale কাটে না।
   progress_changed_at না থাকলে (পুরনো payload) updated_at fallback। */
function progressClockMs(t){
  const ms=Date.parse((t&&(t.progress_changed_at||t.updated_at))||"");
  return Number.isFinite(ms)?ms:null;
}
function isStaleTask(t, now){
  /* Recurring scheduled work headline running/verification-এ
     নেই — stale-ও তার subset থাকবে, নইলে stale > active হয়। */
  if(isAlarmTask(t)||(t&&t.is_recurring===true)) return false;
  const clock=progressClockMs(t);
  return ["চলছে","verification"].includes(t.status) && clock!==null &&
    ((now||Date.now())-clock)>=STALE_MS;
}
function fmtAge(ms){
  const s=Math.max(0,Math.floor(ms/1000));
  if(s<3600) return Math.floor(s/60)+"m";
  if(s<86400) return Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m";
  return Math.floor(s/86400)+"d "+Math.floor(s%86400/3600)+"h";
}
function staleFlag(t, now){
  if(!isStaleTask(t,now)) return "";
  const age=fmtAge((now||Date.now())-progressClockMs(t));
  const owner=t.assignee_agent||teamNameOf(t);
  return `<span class="pill stale" title="Running/verification with no progress/evidence/status change for 5+ minutes (touch alone does not clear stale) — intervene now, revive/escalate by 10m">${icon("clock")} STALE · no progress ${age} · owner: ${esc(displayOwnerName(owner))}</span>`;
}
/* Spawn-receipt badge (2026-12-06, board pickup-stale-dashboard-
   badge): a Running task with no spawn receipt (chain_events
   handoff 'spawn receipt:%', backend spawn_receipts count) has no
   proven worker — distinct badge, never confused with gate-pack
   receipt-less. Field absent (old payload) = unknown, no badge
   invented. Alarm-class exempt (not worker work). */
function isSpawnLessTask(t){
  if(!t||isAlarmTask(t)||t.is_recurring===true) return false;
  return t.status==="চলছে" && t.spawn_receipts!=null &&
    num(t.spawn_receipts)===0;
}
function spawnFlag(t){
  if(!isSpawnLessTask(t)) return "";
  const owner=t.assignee_agent||teamNameOf(t);
  return `<span class="pill spawn-less" title="Marked Running but no spawn receipt recorded — no proven worker picked this up; spawn a real worker or move it back to the queue">${icon("receipt")} NO SPAWN RECEIPT · owner: ${esc(displayOwnerName(owner))}</span>`;
}
/* Hermes UI proposal (2026-12-06) + Alex stale rule 03:57: a queued
   task at 0% with no pickup for 10+ minutes is visibly flagged, so a
   stuck assignment is distinguishable from work in progress. Ready
   backlog and alarm-class tasks are exempt (not queue work). */
const NO_PICKUP_MS=10*60*1000;
function isNoPickupTask(t, now){
  if(!t||isAlarmTask(t)||isReadyTask(t)) return false;
  if(!["পাওয়া","planning"].includes(t.status)) return false;
  if((t.progress_pct||0)>0) return false;
  const created=Date.parse(t.created_at||"");
  return Number.isFinite(created) &&
    ((now||Date.now())-created)>=NO_PICKUP_MS;
}
function pickupFlag(t, now){
  if(!isNoPickupTask(t,now)) return "";
  const age=fmtAge((now||Date.now())-Date.parse(t.created_at));
  const owner=t.assignee_agent||teamNameOf(t);
  return `<span class="pill stale" title="Queued at 0% with no worker pickup for 10+ minutes — assignment is stuck, revive or escalate">${icon("clock")} NO PICKUP · ${age} · owner: ${esc(displayOwnerName(owner))}</span>`;
}
/* Ready / Waiting age / Recurring (Alex 2026-12-05 23:45, audit
   LONG-RUNNING-WAITING55): Ready backlog is preparation, not queue.
   Since migration 0050 (Alex 2026-12-05 ~23:54) Ready is the
   explicit backend field tasks.is_ready only — the old
   m01/m02/m03-ready-* task_key convention was backfilled into
   is_ready and is no longer read here (a ready-looking key
   without the flag is Waiting queue, honestly). DB trigger
   clears is_ready when a task leaves Waiting statuses.
   Waiting age counts from created_at (touch != progress, audit):
   <1h normal, 1-3h amber, >3h red, owner always visible.
   Recurring weekly: explicit field wins, else weekly in key/title;
   next-run date only if the payload carries one — never invented
   (tasks table has no next_run column today, badge-only is honest). */
const WAITING_STATUSES=["পাওয়া","planning","অনুমোদন-অপেক্ষা"];
function isReadyTask(t){
  return !!t&&WAITING_STATUSES.includes(t.status)&&t.is_ready===true;
}
/* Canonical headline definitions (Alex 2026-12-06 04:32 number
   mismatch — ONE aggregate, ONE definition, every surface):
   Running = চলছে non-recurring; Verification = verification
   non-recurring; Queue = Waiting/Planning (পাওয়া+planning)
   EXCLUDING Ready backlog + alarm-class (Alex 03:59 actionable
   queue — Teams/Live Overview আগে থেকেই এই সংজ্ঞা, Home/Kanban/
   Needs Action alarm পুরনো all-3 গুনত বলে ~২০ অমিল হতো);
   Awaiting approval = অনুমোদন-অপেক্ষা non-Ready non-alarm
   (justified wait, queue নয়, আলাদা label-এ); Ready + Alarm
   আলাদা; Blocked/Parked/Done/Done-today (Dhaka) নিজ নিজ status।
   সংখ্যার উৎস backend headline_counts aggregate (boardTotals);
   payload শুধু detail তালিকা। Queue threshold >3 alarm, >4
   urgent (HR elastic workforce rule) — actionable queue-তেই। */
function isQueueTask(t){
  return !!t&&["পাওয়া","planning"].includes(t.status)&&
    !isReadyTask(t)&&!isAlarmTask(t);
}
function isAwaitingTask(t){
  return !!t&&t.status==="অনুমোদন-অপেক্ষা"&&!isReadyTask(t)&&
    !isAlarmTask(t);
}
function oldestQueueAgeMs(tasks, now){
  let oldest=null;
  for(const t of tasks||[]){
    if(!isQueueTask(t)) continue;
    const created=Date.parse(t.created_at||"");
    if(!Number.isFinite(created)) continue;
    const age=Math.max(0,(now||Date.now())-created);
    if(oldest===null||age>oldest) oldest=age;
  }
  return oldest;
}
function isRecurringTask(t){
  if(!t) return false;
  if(t.is_recurring===true||t.recurring===true||
     (typeof t.recurrence==="string"&&t.recurrence)) return true;
  return /(^|-)weekly(-|$)/.test(String(t.task_key||""))||
    /\bweekly\b/i.test(String(t.title||""));
}
function recurringBadgeHtml(t){
  const next=t&&(t.next_run_at||t.recurring_next_at||t.next_run);
  const ms=Date.parse(next||"");
  const label=Number.isFinite(ms)
    ?"Recurring · next "+fmtDate(new Date(ms).toISOString())
    :"Recurring · weekly";
  const note=Number.isFinite(ms)
    ?"Recurring weekly work — next run date from board data; no stopwatch"
    :"Recurring weekly work — next run date is not recorded in board data yet, so no date is shown; no stopwatch";
  return `<span class="pill recurring" title="${note}">${icon("refresh")} ${esc(label)}</span>`;
}
/* Standing/umbrella badge + parked breakdown (Alex 2026-12-05
   23:52, audit BLOCKED-PARKED-29): parked 36 was mostly not a
   problem — duplicate 15, auto sweep 7, Alex/Tier C deferred 6,
   Mama gate 3, umbrella/standing wrong-status 3, other-agent 1,
   cooldown 1. One "parked" number hid all of that, so every parked
   card now carries its reason and Home/Kanban/Blockers show the
   split. Explicit backend fields win if they ever arrive
   (parked_reason / is_standing / standing / umbrella); until then
   the signal is gate + origin + key/title conventions verified in
   the audit, plus a same-title open sibling for duplicates (the
   canonical site-monitor task stays open, its parked copies are
   the duplicates). The 3 umbrella + 1 cooldown keys below carry
   no field signal today, so the audit-verified keys are named —
   a new umbrella/cooldown task needs an explicit field or a
   key-set update here; anything unmatched stays honest "Other
   parked", never guessed into a nicer bucket. */
const STANDING_TASK_KEYS=new Set(["vm-ram-routing","deep-analysis",
  "live-ingest-proof"]);
const COOLDOWN_TASK_KEYS=new Set(["m01-ready-c10-frame-audio-verify"]);
function isStandingTask(t){
  if(!t) return false;
  if(t.is_standing===true||t.standing===true||t.umbrella===true||
     t.kind==="standing"||t.kind==="umbrella"||
     t.parked_reason==="standing") return true;
  const key=String(t.task_key||"");
  if(STANDING_TASK_KEYS.has(key)) return true;
  /* A task ABOUT the standing badge is not itself standing work. */
  if(/standing-badge|parked-breakdown/.test(key)) return false;
  return /(^|-)(standing|umbrella)(-|$)/.test(key);
}
function standingBadgeHtml(t){
  if(!isStandingTask(t)||t.status==="সম্পন্ন") return "";
  const note=t.status==="parked"
    ?"Standing / umbrella work — ongoing control, not a parked one-off; the parked label is the wrong status, child steps carry the actual work"
    :"Standing / umbrella work — ongoing control; child steps carry the actual work";
  return `<span class="pill standing" title="${note}">${icon("shield")} Standing / umbrella${t.status==="parked"?" · not parked work":""}</span>`;
}
const PARKED_REASONS=[
  {key:"duplicate",label:"Duplicate (merged)",
   note:"copies of an open canonical task — will not reopen, not a problem"},
  {key:"gate",label:"Mama gate",
   note:"correct wait — moves on Mama verdict / condition"},
  {key:"deferred",label:"Deferred · Alex / Tier C",
   note:"correct wait — opens only on Alex's explicit decision; Demo stays LOCKED"},
  {key:"standing",label:"Standing / umbrella",
   note:"wrong status — ongoing control, not parked work"},
  {key:"auto",label:"Auto sweep",
   note:"auto-created, parked unassigned — owner picks it up only if still needed"},
  {key:"cooldown",label:"Cooldown / bot-check",
   note:"lawful-access cooldown — probe after it ends, no bypass"},
  {key:"external",label:"Waiting on other agent",
   note:"opens when the other agent responds"},
  {key:"other",label:"Other parked",
   note:"no recorded reason yet — honest bucket, not guessed"}];
/* Perf (review loop): parkedReason fallback প্রতিটা parked card-এ
   পুরো pool scan + প্রতি sibling-এ lowercase করত — O(parked × n),
   kanban render-এ ~18ms/500 task। এখন pool প্রতি একবার title index;
   index শুধু চলতি synchronous pass-এ বাঁচে (microtask-এ clear),
   তাই in-place delta patch-এ কখনো stale হয় না। */
const normTitle=s=>String(s||"").trim().toLowerCase();
let sameTitleIdx=null;
function sameTitleGroup(pool,title){
  if(!sameTitleIdx||sameTitleIdx.pool!==pool){
    const map=new Map();
    for(const o of pool){
      if(!o) continue;
      const k=normTitle(o.title);
      const g=map.get(k); if(g) g.push(o); else map.set(k,[o]); }
    sameTitleIdx={pool,map};
    queueMicrotask(()=>{ sameTitleIdx=null; }); }
  return sameTitleIdx.map.get(normTitle(title))||[];
}
function parkedReason(t, pool){
  if(!t||t.status!=="parked") return null;
  const explicit=String(t.parked_reason||t.park_reason||"").toLowerCase();
  if(PARKED_REASONS.some(r=>r.key===explicit)) return explicit;
  if(isStandingTask(t)) return "standing";
  const key=String(t.task_key||"");
  const title=String(t.title||"");
  const text=[key,title,t.description,t.waiting_on,t.trigger_reason]
    .filter(Boolean).join(" ").toLowerCase();
  /* Duplicate: explicit merge note, a same-title sibling still open
     (canonical), or a same-title group of 3+ — the canonical
     site-monitor task completed 2026-12-05 23:54 and its 15 parked
     copies must stay duplicates, not fall into Other. Gate/
     deferred/auto are checked before the group rule so repeated
     gate work is never relabelled duplicate. Title word
     "duplicate" alone is not enough — the Brother escalation title
     says "duplicate reminder নয়" and is NOT a duplicate. */
  const mergeText=[t.description,t.waiting_on,t.trigger_reason]
    .filter(Boolean).join(" ").toLowerCase();
  if(/\bduplicate\b|\bmerged\b|canonical/.test(mergeText))
    return "duplicate";
  if(t.gate==="mama"||t.gate==="mama_then_alex") return "gate";
  if(t.gate==="alex_tier_c"||key==="demo-gate"||
     /(^|-)deferred(-|$)/.test(key)||/\bdeferred\b/.test(text)||
     /alex অনুমোদনে parked/.test(text)) return "deferred";
  if(t.origin==="auto"||/^auto-/.test(key)) return "auto";
  /* R5: parked_tasks query same-title হিসাব SQL-এই দেয় —
     pool capped window হলেও duplicate নিয়ম সত্য থাকে। */
  if(t.same_title_open!=null||t.same_title_total!=null){
    if(num(t.same_title_open)>0||num(t.same_title_total)>=3)
      return "duplicate";
  }else{
  const siblings=Array.isArray(pool)?pool
    :(state.data&&state.data.tasks)||[];
  const sameTitle=title?sameTitleGroup(siblings,title):[];
  if(sameTitle.some(o=>o.task_key!==key&&
      o.status!=="parked"&&o.status!=="সম্পন্ন")||sameTitle.length>=3)
    return "duplicate";
  }
  if(COOLDOWN_TASK_KEYS.has(key)||
     /\b429\b|cooldown|bot-check|bot check/.test(text)) return "cooldown";
  if(/^cross-task-esc-/.test(key)||
     /brother|other agent|অন্য agent/.test(text)) return "external";
  return "other";
}
function parkedReasonMeta(reason){
  return PARKED_REASONS.find(r=>r.key===reason)||PARKED_REASONS[7];
}
function parkedReasonBadgeHtml(t, pool){
  const reason=parkedReason(t,pool);
  if(!reason||reason==="standing") return ""; /* standing badge says it */
  const meta=parkedReasonMeta(reason);
  return `<span class="pill parked-reason reason-${reason}" title="Parked reason: ${esc(meta.note)}">${esc(meta.label)}</span>`;
}
function parkedBreakdown(tasks, pool){
  const parked=(tasks||[]).filter(t=>t.status==="parked");
  const counts={};
  for(const t of parked){
    /* Sibling pool is the full board: the canonical duplicate
       target is open, so it is never inside the parked subset. */
    const r=parkedReason(t,pool||tasks);
    counts[r]=(counts[r]||0)+1;
  }
  return {total:parked.length,
    rows:PARKED_REASONS.map(r=>({...r,count:counts[r.key]||0}))
      .filter(r=>r.count>0)};
}
/* R5 (QA recheck): parked breakdown সত্য backend parked_tasks
   (সব parked row) থেকে; না থাকলে capped payload fallback। */
function parkedBreakdownFor(D){
  if(D&&Array.isArray(D.parked_tasks))
    return parkedBreakdown(D.parked_tasks.filter(t=>aggInView(D,t)));
  return parkedBreakdown((D&&D.tasks)||[]);
}
function parkedBreakdownHtml(tasks, cls, pool){
  const b=tasks&&!Array.isArray(tasks)&&Array.isArray(tasks.rows)
    ?tasks:parkedBreakdown(tasks,pool);
  if(!b.total) return "";
  return `<div class="parked-breakdown${cls?" "+cls:""}" role="list"
    aria-label="Parked breakdown: ${b.total} parked tasks by reason">
    <span class="parked-breakdown-head">Parked ${b.total} =</span>
    ${b.rows.map(r=>`<span class="pill parked-reason reason-${r.key}" role="listitem" title="${esc(r.note)}">${esc(r.label)} <b>${r.count}</b></span>`).join("")}
  </div>`;
}
function parkedBreakdownText(tasks){
  const b=tasks&&!Array.isArray(tasks)&&Array.isArray(tasks.rows)
    ?tasks:parkedBreakdown(tasks);
  if(!b.total) return "parked 0";
  return "parked "+b.total+" ("+
    b.rows.map(r=>r.label+" "+r.count).join(", ")+")";
}
function waitingAgeHtml(t, now){
  if(!isQueueTask(t)&&!isAwaitingTask(t)) return "";
  const owner=t.assignee_agent||teamNameOf(t);
  const created=Date.parse(t.created_at||"");
  if(!Number.isFinite(created))
    return `<div class="wait-age age-unknown" title="Waiting since creation; no created_at recorded for this task">`+
      `${icon("clock")} Waiting · Owner: <b>${esc(displayOwnerName(owner))}</b></div>`;
  const age=Math.max(0,(now||Date.now())-created);
  const cls=age>=3*3600*1000?"age-red":age>=3600*1000?"age-amber":"age-fresh";
  const band=cls==="age-red"?"over 3h — needs an owner action"
    :cls==="age-amber"?"1-3h in queue":"under 1h in queue";
  return `<div class="wait-age ${cls}" title="Waiting ${band}, counted from creation (created_at); board touches do not reset this">`+
    `${icon("clock")} Waiting ${fmtAge(age)} · Owner: <b>${esc(displayOwnerName(owner))}</b></div>`;
}
/* Running stopwatch (Alex 2026-12-05 23:30): every running/
   verification task shows a live ticking elapsed clock wherever it
   appears (Kanban, Mama board, Home, Projects, Team, Timeline,
   Org, Devices, Next Steps, hourly list, task drawer). Basis is
   honest: started_at (set when the task first entered Running);
   if that was never recorded, created_at and the tooltip says so.
   It is wall-clock since start, not summed active time — a parked/
   resumed task keeps its first start. Done tasks show static total
   "Took ...". One 1s ticker updates text only (no re-render, so
   scroll/hover/drag state is never disturbed). */
const ACTIVE_STATUSES=["চলছে","verification"];
function taskStartMs(t){
  const started=Date.parse((t&&t.started_at)||"");
  if(Number.isFinite(started)) return {ms:started,basis:"started_at"};
  const created=Date.parse((t&&t.created_at)||"");
  if(Number.isFinite(created)) return {ms:created,basis:"created_at"};
  return {ms:null,basis:null};
}
function fmtStopwatch(ms){
  const s=Math.max(0,Math.floor(num(ms)/1000));
  const pad=n=>String(n).padStart(2,"0");
  const h=Math.floor(s/3600), m=Math.floor(s%3600/60), sec=s%60;
  if(h>=24) return Math.floor(h/24)+"d "+pad(h%24)+":"+pad(m)+":"+pad(sec);
  if(h>=1) return pad(h)+":"+pad(m)+":"+pad(sec);
  return pad(m)+":"+pad(sec);
}
function stopwatchHtml(t, now){
  if(!t) return "";
  /* Blocked clock (Alex 2026-12-05 23:36; blocked_at 23:40): amber
     ticking "Blocked HH:MM:SS" so a stuck task's age is visible at a
     glance. Basis: blocked_at (migration 0041 DB trigger stamps the
     exact moment it entered blocked; later updates never restart
     it). Older payload without blocked_at -> updated_at fallback
     (last board update, tooltip says a later update restarts it),
     then created_at labelled; none -> nothing, never invented.
     Same 1s ticker as running. */
  if(t.status==="blocked"){
    const blk=Date.parse(t.blocked_at||"");
    const upd=Date.parse(t.updated_at||"");
    const cre=Date.parse(t.created_at||"");
    const since=Number.isFinite(blk)?blk
      :Number.isFinite(upd)?upd:Number.isFinite(cre)?cre:null;
    if(since===null) return "";
    const note=Number.isFinite(blk)
      ?"since the exact moment it was set blocked (blocked_at) — board updates do not restart this clock"
      :Number.isFinite(upd)
      ?"since the last board update (updated_at) — normally when it was set blocked; a later update restarts this clock"
      :"since creation — no updated_at was recorded for this task";
    return `<span class="stopwatch is-blocked" data-stopwatch-start="${since}"`+
      ` title="Blocked for this long, counted ${note}; ticks live"`+
      ` aria-label="Blocked elapsed time">${icon("ban")} Blocked `+
      `<span data-stopwatch-time>${fmtStopwatch((now||Date.now())-since)}</span></span>`;
  }
  /* Standing/umbrella: badge, never a paused/running clock — the
     % is a control level, not one-off elapsed work. */
  if(isStandingTask(t)&&t.status!=="সম্পন্ন")
    return standingBadgeHtml(t);
  if(isRecurringTask(t)&&t.status!=="সম্পন্ন")
    return recurringBadgeHtml(t);
  const start=taskStartMs(t);
  if(start.ms===null) return "";
  const basisNote=start.basis==="started_at"
    ?"since the task first entered Running (started_at)"
    :"since creation — no started_at was recorded for this task";
  if(ACTIVE_STATUSES.includes(t.status)){
    const label=t.status==="verification"?"In verification":"Running";
    const at=now||Date.now();
    const upd=Date.parse(t.updated_at||"");
    const updAge=Number.isFinite(upd)?at-upd:null;
    const staleCls=updAge===null?""
      :updAge>=60*60*1000?" is-stale-2"
      :updAge>=STALE_MS?" is-stale-1":"";
    const staleNote=staleCls===" is-stale-2"
      ?"; no dashboard update for 60m+ (stale L2)"
      :staleCls===" is-stale-1"
      ?"; no progress for 5m+ (stale L1)":"";
    return `<span class="stopwatch is-live${staleCls}" data-stopwatch-start="${start.ms}"`+
      (Number.isFinite(upd)?` data-stopwatch-updated="${upd}"`:"")+
      ` title="${label} elapsed ${basisNote}; wall-clock, ticks live${staleNote}"`+
      ` aria-label="${label} elapsed time">${icon("clock")}`+
      `<span data-stopwatch-time>${fmtStopwatch(at-start.ms)}</span></span>`;
  }
  if(t.status==="সম্পন্ন"){
    const doneMs=Date.parse(t.completed_at||"");
    if(!Number.isFinite(doneMs)||doneMs<start.ms) return "";
    return `<span class="stopwatch is-done"`+
      ` title="Total time ${basisNote} until completion">`+
      `${icon("clock")} Took ${fmtStopwatch(doneMs-start.ms)}</span>`;
  }
  if(t.status==="parked"){
    const upd=Date.parse(t.updated_at||"");
    if(!Number.isFinite(upd)||upd<start.ms) return "";
    return `<span class="stopwatch is-paused"`+
      ` title="Paused — elapsed ${basisNote}, frozen at the last board update (updated_at) when it was parked; does not tick">`+
      `${icon("pause")} Paused ${fmtStopwatch(upd-start.ms)}</span>`;
  }
  return "";
}
function tickStopwatches(now){
  if(typeof document==="undefined") return 0;
  const at=now||Date.now(); let n=0;
  /* Perf (2026-12-06 superfast): read/write phase আলাদা — আগে
     getClientRects (layout read) আর textContent/classList (write)
     একই loop-এ মেশানো ছিল, প্রতি element-এ forced reflow হতে
     পারত। এখন সব read আগে, তারপর সব write। */
  const jobs=[];
  document.querySelectorAll("[data-stopwatch-start]").forEach(el=>{
    if(el.getClientRects&&el.getClientRects().length===0) return;
    const start=Number(el.getAttribute("data-stopwatch-start"));
    const timeEl=el.querySelector("[data-stopwatch-time]");
    if(!Number.isFinite(start)||!timeEl) return;
    jobs.push({el,timeEl,text:fmtStopwatch(at-start),
      upd:Number(el.getAttribute("data-stopwatch-updated"))});
  });
  for(const {el,timeEl,text,upd} of jobs){
    if(timeEl.textContent!==text) timeEl.textContent=text;
    if(Number.isFinite(upd)&&upd>0&&el.classList){
      const age=at-upd;
      el.classList.toggle("is-stale-1",age>=STALE_MS&&age<60*60*1000);
      el.classList.toggle("is-stale-2",age>=60*60*1000);
    }
    n++;
  }
  return n;
}
/* R1: attention detail capped window-এর বাইরে থেকেও আসে —
   backend attention_tasks merge (একই task-এ attention row-র
   field জেতে, বাকি payload field থাকে)। */
function attentionTasks(D){
  const byKey=new Map();
  const key=t=>String(t.tenant_id??"")+"|"+t.task_key;
  for(const t of (D&&D.tasks)||[]) if(t&&t.task_key) byKey.set(key(t),t);
  for(const t of (D&&D.attention_tasks)||[])
    if(t&&t.task_key)
      byKey.set(key(t),{...(byKey.get(key(t))||{}),...t});
  return [...byKey.values()];
}
function boardTruth(D, now){
  now=now||Date.now();
  const tasks=attentionTasks(D);
  const stale=tasks.filter(t=>isStaleTask(t,now))
    .sort((a,b)=>new Date(a.updated_at)-new Date(b.updated_at));
  const receiptLess=tasks.filter(t=>
    ["mama","alex_tier_c","mama_then_alex"].includes(t.gate) &&
    ["অনুমোদন-অপেক্ষা","verification"].includes(t.status) &&
    num(t.receipts)===0);
  const spawnLess=tasks.filter(t=>isSpawnLessTask(t));
  const done=(D.tasks||[]).filter(t=>t.status==="সম্পন্ন");
  const doneEvidence=done.filter(t=>String(t.evidence_link||"").trim()).length;
  /* R1: সংখ্যা board_truth aggregate (cap-proof); list detail
     মাত্র। Aggregate না থাকলে payload fallback (partial)। */
  const rows=(D.board_truth||[]).filter(r=>aggInView(D,r));
  const sum=key=>rows.length&&rows.some(r=>r[key]!=null)
    ?rows.reduce((a,r)=>a+(Number(r[key])||0),0):null;
  const staleCount=sum("stale_count"), receiptLessCount=sum("receipt_less_count");
  const spawnLessCount=sum("spawn_less_count");
  const doneTotal=sum("done_total"), doneEv=sum("done_evidence");
  const total=doneTotal!==null?doneTotal:done.length;
  const ev=doneEv!==null?doneEv:doneEvidence;
  return {stale, staleCount:staleCount!==null?staleCount:stale.length,
    receiptLess,
    receiptLessCount:receiptLessCount!==null?receiptLessCount:receiptLess.length,
    spawnLess,
    spawnLessCount:spawnLessCount!==null?spawnLessCount:spawnLess.length,
    doneTotal:total, doneEvidence:ev, hasAggregate:rows.length>0,
    compliancePct:total?Math.round(ev/total*100):null};
}
/* Decision pending age + SLA colour: <24h ok, 24h+ yellow, 72h+ red. */
function decisionAge(r, now){
  now=now||Date.now();
  const t=r.created_at?new Date(r.created_at).getTime():NaN;
  if(isNaN(t)) return {ms:0,hours:0,level:"ok",label:"age unknown"};
  const ms=Math.max(0,now-t), hours=ms/3600000;
  const level=hours>=72?"bad":hours>=24?"warn":"ok";
  return {ms,hours,level,label:"pending "+fmtAge(ms)};
}
/* Mentor gate (P0-3): live from payload mentor_gates (P0-2 tracker).
   Static MENTOR_DEEP removed — a missing row or null fidelity is an
   honest UNKNOWN, never an invented number. */
function mentorGateFor(D, mentorId){
  if(!mentorId) return null;
  const rows=(D.mentor_gates||[]).filter(g=>g.mentor_id===mentorId)
    .sort((a,b)=>new Date(b.updated_at||0)-new Date(a.updated_at||0));
  return rows[0]||null;
}
function gateVerdictPill(v){
  if(!v) return `<span class="pill parked">UNKNOWN</span>`;
  const cls=/^(PASS|APPROVED|ACCEPTED)$/.test(v)?"done"
    :/CONDITION/.test(v)?"wait":/FAIL|REJECT|BLOCK|LOCKED/.test(v)?"blocked":"verify";
  return `<span class="pill ${cls}">${esc(String(v).replace(/_/g," "))}</span>`;
}
/* Risk unit/pill (anti-slop batch2 finding 7, 2026-12-06):
   risk_pct DB-তে fraction (0.02=2%, schema CHECK) — round নয়,
   1.5% যেন 2% না দেখায়। kill_switch/max_drawdown unit schema-তে
   অনির্ধারিত (NULL=UNAPPROVED), তাই interpreted % এর পাশে raw DB
   মানও দেখানো হয় — 0.5 আর 50 দুটোই 50%, কিন্তু raw লুকানো নয়। */
function fmtPctFraction(v){
  const p=num(v)*100;
  return parseFloat(p.toFixed(2))+"%";
}
function fmtRiskLimit(v){
  if(v==null||v==="") return "—";
  const n=num(v);
  const pct=n>0&&n<=1?fmtPctFraction(n)
    :parseFloat(n.toFixed(2))+"%";
  return pct+' <span class="small muted">(raw '+esc(v)+')</span>';
}
/* Status pill map: APPROVED-ই শুধু সবুজ; UNAPPROVED/DECLINED লাল,
   DRAFT/PENDING হলুদ, অজানা নিরপেক্ষ — আগে সবই সবুজ ছিল। */
function riskStatusPill(status){
  const v=String(status||"UNKNOWN").toUpperCase();
  const cls=v==="APPROVED"?"done"
    :/^(UNAPPROVED|DECLINED|REJECTED|BLOCKED|FAIL)/.test(v)?"blocked"
    :/^(DRAFT|PENDING|WAIT)/.test(v)?"wait":"verify";
  return `<span class="pill ${cls}">${esc(status||"UNKNOWN")}</span>`;
}
/* Table data-label (finding 8): header থেকে প্রতিটা cell-এ label,
   mobile-এ td::before দেখায়। হাতে ৮৮টা td না বসিয়ে render-এর
   পর একবার — নতুন table-ও নিজে থেকে labelled হবে। */
function labelTableCells(root){
  (root||document).querySelectorAll("table").forEach(table=>{
    const heads=[...table.querySelectorAll("thead th")]
      .map(th=>th.textContent.trim()||"Action");
    if(!heads.length) return;
    table.querySelectorAll("tbody tr").forEach(tr=>{
      [...tr.querySelectorAll("td")].forEach((td,i)=>{
        if(!td.dataset.label&&heads[i]) td.dataset.label=heads[i];
      });
    });
  });
}
function fidelityText(g){
  if(!g||g.fidelity_value==null||g.fidelity_value==="")
    return "UNKNOWN — not measured yet (honest gap, not 0%)";
  return `${esc(g.fidelity_metric||"fidelity")} = ${esc(g.fidelity_value)}`+
    (g.fidelity_n?` · n=${esc(g.fidelity_n)}`:"");
}
function mentorGateSection(spaceKey, P, D){
  const g=mentorGateFor(D,P.mentorId);
  const gateTasks=P.tasks.filter(t=>t.gate&&t.gate!=="none"&&
    OPEN_STATUSES.includes(t.status));
  const receiptLess=gateTasks.filter(t=>
    ["অনুমোদন-অপেক্ষা","verification"].includes(t.status)&&num(t.receipts)===0);
  const stale=P.tasks.filter(t=>isStaleTask(t));
  const item=(label,value)=>`<div class="deep-item"><div class="lbl">${label}</div>
    <div>${value}</div></div>`;
  const live=item("Live board gate tasks in this project",
    `${gateTasks.length} open at a gate · ${receiptLess.length} receipt-less · `+
    `${stale.length} stale (running/verification, no progress 5m+)`);
  const demo=(D.project_milestones||[]).find(m=>m.milestone_key==="demo-gate");
  const demoItem=demo?item("Demo Gate (milestone, live)",
    `${gateVerdictPill(demo.verdict)} ${esc(demo.title||"")}`+
    (demo.next_action?`<br><span class="small muted">${esc(demo.next_action)}</span>`:"")):"";
  if(!g) return `<div class="card deep-card" style="margin-bottom:16px">
    <h2>${icon("teacher")} Mentor gate
      <span class="hint">live from mentor_gates payload</span></h2>
    <p class="small muted">No mentor_gates row for ${esc(P.mentorId||spaceKey)} yet —
    gate state UNKNOWN, not invented. The gate tracker (P0-2) fills this in.</p>
    <div class="deep-grid">${live}${demoItem}</div></div>`;
  const overdue=g.due_at&&new Date(g.due_at).getTime()<Date.now();
  return `<div class="card deep-card" style="margin-bottom:16px">
    <h2>${icon("teacher")} Mentor gate
      <span class="hint">live · updated ${ago(g.updated_at)}${g.updated_by?" by "+esc(g.updated_by):""} · source hash ${esc(String(g.source_hash||"—").slice(0,12))}…</span></h2>
    <div class="deep-grid">
      ${item("Stage / gate",`<b>${esc(g.stage||"UNKNOWN")}</b> · ${esc(g.gate||"UNKNOWN")}<br>${gateVerdictPill(g.verdict)}`)}
      ${item("Fidelity (extraction agreement)",esc(fidelityText(g)))}
      ${item("Conditions",g.conditions?esc(g.conditions)+
        (g.condition_progress?`<br><span class="small muted">Progress: ${esc(g.condition_progress)}</span>`:"")
        :"UNKNOWN — no conditions recorded")}
      ${item("Candidate / spec state",
        `Candidate: ${esc(g.candidate_state||"UNKNOWN")}<br>Spec: ${esc(g.spec_state||"UNKNOWN")}<br>`+
        `<b>READY_FOR_TEST: ${g.ready_for_test==null?"UNKNOWN":esc(g.ready_for_test)}</b>`)}
      ${item("Next action",`<b>${esc(g.next_action||"UNKNOWN — set next action in gate tracker")}</b>`+
        `<br>Owner: ${esc(displayOwnerName(g.owner_team||g.owner_team_key||"UNKNOWN"))}`+
        (g.due_at?`<br>Due: ${fmtDate(g.due_at)}${overdue?' <span class="pill stale">OVERDUE</span>':""}`:"<br>Due: UNKNOWN"))}
      ${live}
      ${item("Evidence",g.evidence_ref?`<code class="deep-path">${esc(g.evidence_ref)}</code>`
        :"UNKNOWN — no evidence reference recorded")}
      ${demoItem}
    </div></div>`;
}
/* Project Management (Alex 2026-12-05 ~16:11): প্রতিটা Mentor clone
   Engine-এর roadmap + task list + % complete + automated সুপারিশ।
   সব হিসাব live payload থেকে — বানানো সংখ্যা নয়। Roadmap % =
   সম্পন্ন ধাপ/৯ (বর্তমান ধাপ চলমান, সম্পন্ন নয়); Task % =
   সম্পন্ন task/মোট task (ওই Mentor space)। Gate row না থাকলে
   stage UNKNOWN, roadmap % দেখানো হয় না।
   Planning: teams/planning/PROJECT-MANAGEMENT-PAGE-PLANNING-2026-12-05.md */
const ROADMAP_STAGES=[
  {key:"intake",label:"Intake & resource map",match:/intake|resource/},
  {key:"transcript",label:"Transcript & evidence",match:/transcript|batch|caption/},
  {key:"extraction",label:"Rule extraction & candidate register",match:/extraction|register|pilot|rule/},
  {key:"spec",label:"Strategy spec",match:/spec/},
  {key:"prereg",label:"Pre-registration",match:/pre-?reg|registration/},
  {key:"backtest",label:"Backtest",match:/backtest/},
  {key:"shadow",label:"Shadow",match:/shadow/},
  {key:"demo",label:"Demo forward test (Tier C · Alex)",match:/demo|forward/},
  {key:"portfolio",label:"Portfolio / live (future)",match:/portfolio|live/}];
function roadmapStageIndex(gate){
  if(!gate) return -1;
  const s=String(gate.stage||gate.gate||"").toLowerCase();
  if(!s) return -1;
  /* demo/shadow/backtest আগে — "demo-forward-path"-এর মতো stage-এ
     আগের ধাপের keyword থাকলেও পরের ধাপই সত্যি অবস্থান। */
  const order=[8,7,6,5,4,3,2,1,0];
  for(const i of order) if(ROADMAP_STAGES[i].match.test(s)) return i;
  return -1;
}
function mentorProjectSummary(D, space, now){
  const mentorId=mentorIdForSpace(space&&space.space_key);
  const gate=mentorGateFor(D,mentorId);
  const mentor=(D.mentors||[]).find(m=>m.mentor_id===mentorId)||null;
  const tasks=(D.tasks||[]).filter(t=>t.space_key===(space&&space.space_key));
  const done=tasks.filter(t=>t.status==="সম্পন্ন");
  const remaining=tasks.filter(t=>t.status!=="সম্পন্ন");
  const byStatus={};
  for(const t of tasks) byStatus[t.status]=(byStatus[t.status]||0)+1;
  const stageIdx=roadmapStageIndex(gate);
  const strategies=(D.strategies||[]).filter(s=>s.mentor_id===mentorId);
  const engines=(D.engines||[]).filter(e=>e.mentor_id===mentorId);
  const backtests=(D.backtest_runs||[]).filter(b=>b.mentor_id===mentorId);
  /* R7: সংখ্যা projectAggFor aggregate (tenant_projects,
     cap-proof); task list detail capped payload-ই। Aggregate
     না থাকলে payload হিসাব fallback। */
  const agg=projectAggFor(D,space&&space.space_key);
  const pick=(a,b)=>a!==null&&a!==undefined?a:b;
  const totalCount=pick(agg&&agg.total,tasks.length);
  const doneCount=pick(agg&&agg.done,done.length);
  const blocked=remaining.filter(t=>t.status==="blocked");
  const stale=remaining.filter(t=>isStaleTask(t,now));
  const receiptLess=remaining.filter(t=>t.gate&&t.gate!=="none"&&
    ["অনুমোদন-অপেক্ষা","verification"].includes(t.status)&&num(t.receipts)===0);
  const mamaWaiting=remaining.filter(t=>t.gate&&t.gate!=="none"&&
    ["অনুমোদন-অপেক্ষা","verification"].includes(t.status)&&num(t.receipts)>0);
  return {space,mentorId,mentor,gate,tasks,done,remaining,byStatus,
    stageIdx,totalCount,doneCount,
    remainingCount:Math.max(0,totalCount-doneCount),
    hasAggregate:!!agg,
    roadmapPct:stageIdx<0?null:Math.round(stageIdx/ROADMAP_STAGES.length*100),
    roadmapRemaining:stageIdx<0?[]:ROADMAP_STAGES.slice(stageIdx),
    taskPct:totalCount?Math.round(doneCount/totalCount*100):null,
    strategies,engines,backtests,blocked,stale,receiptLess,mamaWaiting,
    blockedCount:pick(agg&&agg.blocked,blocked.length),
    staleCount:pick(agg&&agg.stale,stale.length),
    receiptLessCount:pick(agg&&agg.receiptLess,receiptLess.length),
    mamaWaitingCount:pick(agg&&agg.mamaWaiting,mamaWaiting.length),
    runningCount:pick(agg&&agg.running,
      remaining.filter(t=>t.status==="চলছে").length),
    running:remaining.filter(t=>t.status==="চলছে")};
}
/* Total roadmap visibility (Alex 2026-12-06, pm0846): ONE truth
   for Projects, Home, right overview, Founder Mentor toggle,
   Adiba Kanban and the Kanban board. Every mentor project shows
   current stage, destination, gate and at least 3 next works —
   never just one. Next works come first from live board tasks in
   the project space (running/verification → Ready → queue →
   gate-wait → blocked/parked), then the gate tracker's next
   action, then remaining roadmap steps labelled honestly as
   preparation whose board task is not created yet (a visible
   binding gap, never a fake task). Destination is the roadmap
   document's destination (TOTAL-PROJECT-ROADMAP-2026-12-06);
   READY_FOR_TEST/Demo state stays live from the gate row. */
const ROADMAP_DESTINATION="Proven profitable strategy portfolio — "+
  "evidence → Mama-gated spec freeze → pre-registration lock → "+
  "backtest + untouched holdout → shadow → Demo (Alex Tier C) → "+
  "live (separate Alex approval)";
function roadmapNextWorks(sum){
  const rank=t=>t.status==="চলছে"?0:t.status==="verification"?1
    :isReadyTask(t)?2:["পাওয়া","planning"].includes(t.status)?3
    :t.status==="অনুমোদন-অপেক্ষা"?4:t.status==="blocked"?5:6;
  const open=(sum.remaining||[])
    .filter(t=>!isRecurringTask(t)).slice()
    .sort((a,b)=>rank(a)-rank(b)||
      String(b.updated_at||"").localeCompare(String(a.updated_at||"")));
  const works=open.slice(0,4).map(t=>({title:t.title,source:"board",
    status:(STATUS_META[t.status]||{}).label||t.status,
    taskKey:t.task_key||"",gate:t.gate||"none",
    owner:t.assignee_agent||displayTeamName(teamNameOf(t))}));
  if(works.length<3&&sum.gate&&sum.gate.next_action&&
      !works.some(w=>w.title===sum.gate.next_action))
    works.push({title:sum.gate.next_action,source:"gate tracker",
      status:"gate next action",taskKey:"",gate:"mama",
      owner:displayOwnerName(sum.gate.owner_team||
        sum.gate.owner_team_key||"UNKNOWN")});
  const steps=sum.roadmapRemaining&&sum.roadmapRemaining.length
    ?sum.roadmapRemaining:ROADMAP_STAGES;
  for(const s of steps){
    if(works.length>=3) break;
    works.push({title:"Prepare roadmap step: "+s.label,
      source:"roadmap step — board task not created yet",
      status:"preparation",taskKey:"",gate:"none",owner:""});
  }
  return works;
}
function roadmapVisibility(D){
  return groupedSpaces((D&&D.spaces)||[]).mentor.map(space=>{
    const sum=mentorProjectSummary(D,space);
    const g=sum.gate;
    return {spaceKey:space.space_key,name:displaySpaceName(space),
      stage:sum.stageIdx>=0?ROADMAP_STAGES[sum.stageIdx].label
        :"UNKNOWN — gate stage not recorded",
      stageIdx:sum.stageIdx,stageTotal:ROADMAP_STAGES.length,
      destination:ROADMAP_DESTINATION,
      gate:g?String(g.gate||g.stage||"gate")+" · "+
        String(g.verdict||"UNKNOWN").replace(/_/g," ")
        :"UNKNOWN — no gate row recorded",
      ready:g?num(g.ready_for_test):null,
      nextWorks:roadmapNextWorks(sum),sum};
  });
}
function roadmapVisibilityHtml(e,opts){
  const compact=opts&&opts.compact;
  const gap=e.nextWorks.some(w=>w.source!=="board");
  const works=e.nextWorks.map((w,i)=>`<li data-rmv-next="${i+1}">
      <b>${esc(w.title)}</b>
      <span class="rmv-meta">${esc(w.status)} · ${esc(w.source)}${
        w.owner?" · "+esc(w.owner):""}${
        w.gate&&w.gate!=="none"
          ?" · "+(w.gate==="mama"?"Mama gate":"Tier C · Alex"):""}${
        w.taskKey?" · "+esc(w.taskKey):""}</span></li>`).join("");
  return `<div class="rmv${compact?" rmv-compact":""}"
      data-rmv-project="${esc(e.spaceKey)}">
    <p class="rmv-line"><span class="rmv-k">Stage</span>
      <b>${esc(e.stage)}</b>${e.stageIdx>=0
        ?` <span class="muted">(${e.stageIdx+1}/${e.stageTotal})</span>`:""}
      · <span class="rmv-k">Gate</span> ${esc(e.gate)}
      · READY_FOR_TEST ${e.ready==null?"UNKNOWN":e.ready}
      · Demo Gate LOCKED</p>
    <p class="rmv-line"><span class="rmv-k">Destination</span>
      ${esc(e.destination)}</p>
    <p class="rmv-line"><span class="rmv-k">Next works (${e.nextWorks.length})</span></p>
    <ol class="rmv-next">${works}</ol>
    ${gap?`<p class="rmv-gap">Board next-work binding gap: fewer than 3 live board tasks in this project space — gate/roadmap preparation shown above until the board binding lands. No task is invented.</p>`:""}
  </div>`;
}
function roadmapVisibilityStripHtml(D,surface,opts){
  const entries=roadmapVisibility(D);
  if(!entries.length) return "";
  const gateWaiting=entries.filter(e=>/CONDITION|UNKNOWN|BLOCK/.test(e.gate)).length;
  /* Home roadmap minimized (Alex 2026-12-06 20:05): শুধু home
     surface-এ default collapsed — header hint live থাকে, পুরো
     grid এক click-এ। অন্য surface আগের মতোই পুরো খোলা। */
  const collapsible=surface==="home";
  const open=!collapsible||(opts&&opts.open!==undefined
    ?!!opts.open:!!state.homeRoadmapOpen);
  const head=`<div class="rmv-head"><h2>${icon("compass")} Mentor roadmap — one truth everywhere
      <span class="hint">${entries.length} mentor projects · ${gateWaiting} at a gate/condition · READY_FOR_TEST 0 · Demo Gate LOCKED</span></h2>${
    collapsible?`<button type="button" class="rmv-toggle"
      data-home-roadmap-toggle="1" aria-expanded="${open}"${
      open?' aria-controls="home-roadmap-body"':""}
      title="${open?"Minimize the home roadmap":"Show the full mentor roadmap"}">${
      open?"Hide roadmap":"Show roadmap"} ${
      icon(open?"chevronUp":"chevronDown")}</button>`:""}</div>`;
  return `<section class="card rmv-strip${collapsible&&!open?" is-min":""}" data-rmv-surface="${esc(surface||"")}"
      aria-label="Mentor roadmap — stage, destination, gate and next works">
    ${head}
    ${open?`<div${collapsible?' id="home-roadmap-body"':""}>
    <p class="small muted">Same stage, destination, gate and next works as Projects, Home, Live overview, Founder Mentor toggle, Adiba Kanban and the board — live from board tasks + gate tracker.</p>
    <div class="grid cols-3 rmv-grid">${entries.map(e=>
      `<div class="card rmv-card"><h3>${icon("teacher")} ${esc(e.name)}</h3>${
        roadmapVisibilityHtml(e,{compact:true})}</div>`).join("")}</div>
    </div>`:""}
  </section>`;
}
/* Running work + team avatars (Alex 2026-12-05 23:06): প্রতিটা
   project card-এ এক নজরে — এখন কাজ চলছে কিনা আর কোন team করছে।
   সত্য board task থেকেই: চলছে/verification = সক্রিয় কাজ (blocked/
   পাওয়া/অনুমোদন-অপেক্ষা নয়); team = canonical/assignee team,
   avatar existing character system। কোনো project hardcode নয় —
   sum যে space-এরই হোক (ভবিষ্যৎ Mentor-সহ) একই হিসাব। SSE
   re-render-এ payload বদলালেই অবস্থা নিজে বদলায়। */
function projectRunningTeams(sum){
  const active=(sum.tasks||[]).filter(t=>
    ["চলছে","verification"].includes(t.status));
  const byTeam=new Map();
  for(const t of active){
    const team=teamNameOf(t);
    if(!byTeam.has(team)) byTeam.set(team,{team,tasks:[]});
    byTeam.get(team).tasks.push(t);
  }
  return {active,
    running:active.filter(t=>t.status==="চলছে").length,
    verification:active.filter(t=>t.status==="verification").length,
    teams:[...byTeam.values()].sort((a,b)=>
      b.tasks.length-a.tasks.length||a.team.localeCompare(b.team))};
}
function projectRunningHtml(sum, now){
  const r=projectRunningTeams(sum);
  if(!r.active.length)
    return `<div class="pm-running is-idle">
      <span class="pm-run-dot idle" aria-hidden="true"></span>
      <b>No running work</b>
      <span class="small muted">No team is working on this project right now</span>
    </div>`;
  const shown=r.teams.slice(0,4), extra=r.teams.length-shown.length;
  const stale=r.active.filter(t=>isStaleTask(t,now)).length;
  const label=r.running
    ?`Running now · ${r.active.length} task${r.active.length>1?"s":""}`+
      (r.verification?` (${r.running} running · ${r.verification} verification)`:"")
    :`In verification now · ${r.verification} task${r.verification>1?"s":""}`;
  const longest=r.active.slice().sort((a,b)=>
    (taskStartMs(a).ms??Infinity)-(taskStartMs(b).ms??Infinity))[0];
  const detail=r.teams.map(e=>displayTeamName(e.team)+": "+
    e.tasks.map(t=>t.title+" ("+
      (STATUS_META[t.status]?STATUS_META[t.status].label:t.status)+")")
      .join(", ")).join(" · ");
  return `<div class="pm-running${stale?" is-stale":""}" title="${esc(detail)}">
    <span class="pm-run-dot" aria-hidden="true"></span>
    <span class="pm-run-label"><b>${esc(label)}</b>${stale?
      ` <span class="small muted">· ${stale} stale (no progress 5m+)</span>`:""}${
      longest?` <span class="small muted">· longest ${stopwatchHtml(longest,now)}</span>`:""}</span>
    <span class="pm-run-stack" role="img"
      aria-label="Working teams: ${esc(r.teams.map(e=>displayTeamName(e.team)).join(", "))}">${
      shown.map(e=>avatarUse(displayTeamName(e.team),"pm-run-avatar")).join("")}${
      extra?`<span class="pm-run-more" title="${esc(r.teams.slice(4)
        .map(e=>displayTeamName(e.team)).join(", "))}">+${extra}</span>`:""}</span>
    <span class="pm-run-teams small">${r.teams.map(e=>
      esc(displayTeamName(e.team))+(e.tasks.length>1?` (${e.tasks.length})`:""))
      .join(" · ")}</span>
  </div>`;
}
/* Running now by team (Alex 2026-12-05 23:41; queue depth + alarm
   23:48): Home strip answering "who is working right now" per team —
   avatar + name, running count, verification counted separately, the
   team's longest-running task as a live stopwatch (central
   stopwatchHtml, same 1s ticker, started_at basis), stale (>5m no
   update) amber. Queue depth = Waiting/Planning/Awaiting Approval
   EXCLUDING Ready backlog (isReadyTask) — exactly the Kanban
   "Waiting / Planning" column; Ready is shown separately, never in
   the alarm count. Queue >3 amber ALARM, >4 red URGENT (HR elastic
   workforce rule). A queue-alarm team gets a tile even with nothing
   running, so the alarm can never hide on Home; calm queue-only
   teams stay off the strip (no clutter). Truth is the board payload
   only. Tile click opens Kanban filtered to the team; the queue
   chip opens Kanban filtered to team + queue. */
function queueLevelOf(queue){ return queue>4?2:queue>3?1:0; }
function runningByTeam(D, now){
  const all=(D&&D.tasks)||[];
  /* Scheduled split (Alex 2026-12-06 00:19): recurring/scheduled
     work is NOT running now — it lives in the Scheduled section
     below with its next date, never as a Running tile/stopwatch. */
  const active=all.filter(t=>ACTIVE_STATUSES.includes(t.status)&&
    !isRecurringTask(t));
  /* Work stats (Alex 2026-12-06 00:11; Quality Gate condition 1+2):
     backend D.team_work_stats rows merged by canonical_team —
     current work title/project, queue, total tasks, delivered
     today, running/verification counts, current_started_at. The
     payload's real tenant field is D.tenant_view (slug or "all";
     there is no top-level D.tenant_id): a slug view takes only
     that tenant's stats rows, "all" sums every tenant row of the
     same canonical_team (queue/total/delivered/running/
     verification) with current = the row whose
     current_started_at is oldest. Stats counts are DB aggregates,
     so they stay true beyond the tasks payload's 500-per-tenant
     cap; a field the backend did not send falls back to counting
     payload tasks. No stats row = honest fallback (queue from
     tasks, total/delivered unknown "—", current title from the
     longest task); never invented. */
  const statNum=v=>{ const n=Number(v);
    return v!=null&&v!==""&&Number.isFinite(n)&&n>=0?n:null; };
  const tenantView=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const statsByTeam=new Map();
  for(const s of (D&&D.team_work_stats)||[]){
    if(!s||!s.canonical_team) continue;
    if(tenantView&&tenantView!=="all"&&
      String(s.tenant_id??"")!==tenantView) continue;
    let agg=statsByTeam.get(s.canonical_team);
    if(!agg){
      agg={canonical_team:s.canonical_team,queue_tasks:null,
        actionable_queue_tasks:null,justified_wait_tasks:null,
        total_tasks:null,delivered_today:null,running_count:null,
        verification_count:null,alarm_tasks:null,current_task_key:null,
        current_title:null,current_project:null,current_status:null,
        current_started_at:null};
      statsByTeam.set(s.canonical_team,agg);
    }
    for(const f of ["queue_tasks","actionable_queue_tasks",
        "justified_wait_tasks","total_tasks","delivered_today",
        "running_count","verification_count","alarm_tasks"]){
      const n=statNum(s[f]);
      if(n!==null) agg[f]=(agg[f]??0)+n;
    }
    if(s.current_title){
      const ms=Date.parse(s.current_started_at||"");
      const curMs=Date.parse(agg.current_started_at||"");
      const take=!agg.current_title||
        (Number.isFinite(ms)&&(!Number.isFinite(curMs)||ms<curMs||
          (ms===curMs&&String(s.current_task_key||"")<
            String(agg.current_task_key||""))));
      if(take){
        agg.current_task_key=s.current_task_key||null;
        agg.current_title=s.current_title;
        agg.current_project=s.current_project||null;
        agg.current_status=s.current_status||null;
        agg.current_started_at=s.current_started_at||null;
      }
    }
  }
  const byTeam=new Map();
  const entry=team=>{
    if(!byTeam.has(team)) byTeam.set(team,{team,tasks:[],queue:0,ready:0,alarm:0,queueTasks:[]});
    return byTeam.get(team);
  };
  for(const t of active) entry(teamNameOf(t)).tasks.push(t);
  for(const t of all){
    if(isRecurringTask(t)||isAlarmTask(t)||isReadyTask(t)){
      if(WAITING_STATUSES.includes(t.status)&&!isRecurringTask(t)){
        if(isAlarmTask(t)) entry(teamNameOf(t)).alarm++;
        else if(isReadyTask(t)) entry(teamNameOf(t)).ready++;
      }
      continue;
    }
    if(t.status==="পাওয়া"||t.status==="planning"){
      const e=entry(teamNameOf(t)); e.queue++; e.queueTasks.push(t);
    } else if(["অনুমোদন-অপেক্ষা","blocked","parked"].includes(t.status)){
      entry(teamNameOf(t)).justifiedWait=(entry(teamNameOf(t)).justifiedWait||0)+1;
    }
  }
  for(const team of statsByTeam.keys()) entry(team);
  const queueOf=e=>{ const st=statsByTeam.get(e.team)||{};
    const q=statNum(st.actionable_queue_tasks);
    return q==null?e.queue:q; };
  const justifiedOf=e=>{ const st=statsByTeam.get(e.team)||{};
    const q=statNum(st.justified_wait_tasks);
    return q==null?(e.justifiedWait||0):q; };
  const entries=[...byTeam.values()].map(e=>{
      const timed=e.tasks.filter(t=>taskStartMs(t).ms!==null)
        .sort((a,b)=>taskStartMs(a).ms-taskStartMs(b).ms);
      const st=statsByTeam.get(e.team)||null;
      const queue=queueOf(e), longest=timed[0]||null;
      /* Tile counts from the aggregate when the backend sent them
         (true beyond the 500 cap), else payload-task fallback. */
      const running=st&&st.running_count!==null?st.running_count
        :e.tasks.filter(t=>t.status==="চলছে").length;
      const verification=st&&st.verification_count!==null
        ?st.verification_count
        :e.tasks.filter(t=>t.status==="verification").length;
      const currentStartedMs=st
        ?Date.parse(st.current_started_at||""):NaN;
      const alarmStat=statNum(st&&st.alarm_tasks);
      return {team:e.team,tasks:e.tasks,queue,justifiedWait:justifiedOf(e),ready:e.ready,
        alarm:alarmStat==null?e.alarm:alarmStat,
        oldestQueueAgeMs:oldestQueueAgeMs(e.queueTasks,now),
        queueLevel:queueLevelOf(queue),
        running,verification,
        stale:e.tasks.filter(t=>isStaleTask(t,now)).length,
        longest,stats:st,
        /* Longest clock: stats current_started_at is the oldest
           running/verification start in the DB (cap-proof); the
           payload's longest task is only the fallback. Minimal
           pseudo-task: stopwatchHtml needs status + start only. */
        clockTask:Number.isFinite(currentStartedMs)
          ?{status:st.current_status||"চলছে",
            started_at:st.current_started_at}
          :longest,
        currentStartedAt:Number.isFinite(currentStartedMs)
          ?st.current_started_at:null,
        totalTasks:st?st.total_tasks:null,
        deliveredToday:st?st.delivered_today:null,
        currentTitle:(st&&st.current_title)||
          (longest&&longest.title)||
          (e.tasks[0]&&e.tasks[0].title)||null,
        currentProject:(st&&st.current_project)||null,
        currentTaskKey:(st&&st.current_task_key)||
          (longest&&longest.task_key)||null,
        currentStatus:(st&&st.current_status)||
          (longest&&longest.status)||null};
    });
  const teams=entries
    .filter(e=>e.tasks.length||e.running+e.verification>0||
      e.queueLevel>0||e.alarm>0||!!(e.stats&&e.stats.current_title))
    .sort((a,b)=>b.queueLevel-a.queueLevel||b.stale-a.stale||
      b.queue-a.queue||
      (b.running+b.verification)-(a.running+a.verification)||
      a.team.localeCompare(b.team));
  /* Header totals = per-team tile counts summed (aggregate where
     sent, fallback where not), never the capped payload alone. */
  return {active,teams,
    running:entries.reduce((n,e)=>n+e.running,0),
    verification:entries.reduce((n,e)=>n+e.verification,0),
    stale:active.filter(t=>isStaleTask(t,now)).length,
    queueAlarm:teams.filter(e=>e.queueLevel===1).length,
    queueUrgent:teams.filter(e=>e.queueLevel===2).length};
}
function runningByTeamHtml(D, now){
  const r=runningByTeam(D,now);
  const alarmHint=(r.queueUrgent
      ?` · QUEUE URGENT: ${r.queueUrgent} team${r.queueUrgent>1?"s":""} (>4)`:"")+
    (r.queueAlarm
      ?` · QUEUE ALARM: ${r.queueAlarm} team${r.queueAlarm>1?"s":""} (>3)`:"");
  const head=`<div class="rbt-head"><h2>${icon("play")} Running now by team</h2>`+
    `<span class="hint">${r.teams.length
      ? `${r.running} running · ${r.verification} verification · `+
        `${r.teams.length} team${r.teams.length>1?"s":""}`+
        (r.stale?` · ${r.stale} stale (no progress 5m+)`:"")+alarmHint+
        ` · click a team to open its Kanban`
      : "live from the board"}</span></div>`+
    `<p class="small muted rbt-note">Queue = Waiting / Planning only · `+
    `justified wait = Awaiting Approval / Blocked / Parked · Ready + alarm-class excluded · queue &gt;3 alarm, `+
    `&gt;4 urgent · click a queue chip to open that team's queue</p>`;
  if(!r.teams.length)
    return `<section class="card runbyteam" aria-label="Running now by team">${head}
      <div class="pm-running is-idle">
        <span class="pm-run-dot idle" aria-hidden="true"></span>
        <b>No running work</b>
        <span class="small muted">No team is running or verifying work right now, and no team is in queue alarm</span>
      </div></section>`;
  return `<section class="card runbyteam" aria-label="Running now by team">${head}
    <div class="rbt-grid">${r.teams.map(e=>{
      const detail=e.tasks.map(t=>t.title+" ("+
        (STATUS_META[t.status]?STATUS_META[t.status].label:t.status)+")")
        .join(", ")||(e.currentTitle
          ?e.currentTitle+" ("+(STATUS_META[e.currentStatus]
            ?STATUS_META[e.currentStatus].label:e.currentStatus)+")"
          :"");
      const counts=`${e.running} running`+
        (e.verification?` · ${e.verification} verification`:"");
      const qAge=e.queue>0&&e.oldestQueueAgeMs!=null
        ?` · oldest ${fmtAge(e.oldestQueueAgeMs)}`:"";
      const qLabel=(e.queueLevel===2
        ?`${icon("siren")} QUEUE ${e.queue} · URGENT (&gt;4)`
        :e.queueLevel===1
        ?`${icon("alert")} QUEUE ${e.queue} · ALARM (&gt;3)`
        :`Queue ${e.queue} · justified wait ${e.justifiedWait||0}`)+qAge;
      const qCls="rbt-queue"+(e.queueLevel===2?" is-urgent"
        :e.queueLevel===1?" is-alarm":" is-calm");
      const queueRow=(e.queue>0
        ?`<button type="button" class="${qCls}"
            data-run-queue-team="${esc(e.team)}"
            title="Open Kanban filtered to ${esc(displayTeamName(e.team))} queue (Waiting/Planning/Awaiting Approval, Ready backlog excluded)${e.oldestQueueAgeMs!=null
              ?`; oldest queue task waiting ${fmtAge(e.oldestQueueAgeMs)} since creation`:""}"
            aria-label="${esc(displayTeamName(e.team))} queue ${e.queue}${e.queueLevel===2
              ?", urgent, over 4":e.queueLevel===1?", alarm, over 3":""}${e.oldestQueueAgeMs!=null
              ?`, oldest waiting ${fmtAge(e.oldestQueueAgeMs)}`:""}.
              Open Kanban filtered to this team and queue"><span class="rbt-queue-label">${qLabel}</span></button>`
        :`<span class="${qCls}"><span class="rbt-queue-label">${qLabel}</span></span>`)+
        (e.ready?`<span class="rbt-ready" title="Ready backlog is prepared work, not queue; it is not counted in the queue alarm">Ready ${e.ready} · not queue</span>`:"")+
        (e.alarm?`<span class="rbt-ready" title="Alarm-class system tasks (queue pressure / verdict record / stale escalation) — separate from the work queue, sweep-exempt until the owner decides">${icon("siren")} ALARM ${e.alarm} · not queue</span>`:"");
      const currentText=e.currentTitle
        ?(e.currentProject
          ?`Project: ${mentorDisplayLabel(e.currentProject,e.currentProject)} · ${e.currentTitle}`
          :e.currentTitle)
        :"No current task";
      const statsText=`Queue ${e.queue} · justified wait ${e.justifiedWait||0} · Total `+
        `${e.totalTasks==null?"—":e.totalTasks} · Delivered today `+
        `${e.deliveredToday==null?"—":e.deliveredToday}`;
      return `<div class="rbt-team${e.stale?" is-stale":""}${
        e.queueLevel===2?" is-queue-urgent"
        :e.queueLevel===1?" is-queue-alarm":""}">
        <button type="button" class="rbt-open"
        data-run-team="${esc(e.team)}"
        title="${esc(displayTeamName(e.team)+(detail?": "+detail:": nothing running"))}"
        aria-label="${esc(displayTeamName(e.team))} — ${esc(counts)}${e.stale?
          `, ${e.stale} stale with no progress for 5+ minutes`:""}, ${
          e.currentTitle?`current work ${esc(currentText)}`
            :"no current task"}, ${esc(statsText)}.
          Open Kanban filtered to this team">
        ${avatarUse(displayTeamName(e.team),"rbt-avatar")}
        <span class="rbt-main"><b class="rbt-name" title="${esc(displayTeamName(e.team))}">${esc(displayTeamName(e.team))}</b>
          <span class="small muted rbt-counts" title="${esc(counts)}">${esc(counts)}</span>
          ${e.stale?`<span class="rbt-stale">${icon("clock")} STALE ${e.stale} · no progress 5m+</span>`:""}
        </span>
        <span class="rbt-current${e.currentTitle?"":" is-none"}" title="${esc(currentText)}">${esc(currentText)}</span>
        <span class="rbt-clock"><span class="small muted">longest</span>
          ${e.clockTask?stopwatchHtml(e.clockTask,now)
            :`<span class="small muted">${e.running+e.verification>0
              ?"start not recorded":"not running"}</span>`}</span>
        <span class="rbt-stats" title="${esc(statsText)}">${esc(statsText)}</span>
        </button>
        <div class="rbt-queue-row">${queueRow}</div>
      </div>`;}).join("")}
    </div></section>`;
}
/* Scheduled work (Alex 2026-12-06 00:19): recurring/scheduled
   tasks in their own Home section BELOW Running — which team has
   what scheduled work and its next date. Source: backend
   D.scheduled_tasks (cap-proof query) merged with recurring tasks
   already in the payload (weekly convention), deduped by
   tenant+task_key, tenant-view filtered, done excluded. Equal
   cards, one-line ellipsis, full title in tooltip; task click
   opens the task detail modal, team click opens team Kanban.
   No next date recorded = honest "next date not recorded". */
function scheduledByTeam(D, now){
  const tenantView=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const seen=new Map();
  const add=t=>{
    if(!t||!t.task_key||t.status==="সম্পন্ন") return;
    if(tenantView&&tenantView!=="all"&&t.tenant_id!=null&&
      String(t.tenant_id)!==tenantView) return;
    const key=String(t.tenant_id??tenantView??"")+"|"+t.task_key;
    if(!seen.has(key)) seen.set(key,t);
  };
  for(const t of (D&&D.scheduled_tasks)||[]) add(t);
  for(const t of (D&&D.tasks)||[]) if(isRecurringTask(t)) add(t);
  const byTeam=new Map();
  for(const t of seen.values()){
    const team=teamNameOf(t);
    if(!byTeam.has(team)) byTeam.set(team,{team,tasks:[]});
    byTeam.get(team).tasks.push(t);
  }
  const nextMs=t=>{ const ms=Date.parse(
    t.next_run_at||t.recurring_next_at||t.next_run||t.due_at||"");
    return Number.isFinite(ms)?ms:null; };
  const teams=[...byTeam.values()].map(e=>{
    e.tasks.sort((a,b)=>{
      const am=nextMs(a),bm=nextMs(b);
      if(am===null&&bm===null)
        return String(a.title||"").localeCompare(String(b.title||""));
      if(am===null) return 1;
      if(bm===null) return -1;
      return am-bm||String(a.title||"").localeCompare(String(b.title||""));
    });
    e.nextMs=e.tasks.length?nextMs(e.tasks[0]):null;
    return e;
  }).sort((a,b)=>{
    if(a.nextMs===null&&b.nextMs===null)
      return a.team.localeCompare(b.team);
    if(a.nextMs===null) return 1;
    if(b.nextMs===null) return -1;
    return a.nextMs-b.nextMs||a.team.localeCompare(b.team);
  });
  return {teams,total:seen.size};
}
function scheduledHtml(D, now){
  const r=scheduledByTeam(D,now);
  const head=`<div class="rbt-head"><h2>${icon("calendar")} Scheduled work</h2>`+
    `<span class="hint">${r.total
      ? `${r.total} scheduled · ${r.teams.length} team${r.teams.length>1?"s":""} · click a task for detail, a team for its Kanban`
      : "recurring / scheduled work, separate from Running"}</span></div>`+
    `<p class="small muted rbt-note">Recurring and scheduled work only — `+
    `not running now, so no stopwatch; next date from board data</p>`;
  if(!r.teams.length)
    return `<section class="card scheduledwork" aria-label="Scheduled work">${head}
      <div class="pm-running is-idle">
        <span class="pm-run-dot idle" aria-hidden="true"></span>
        <b>No scheduled work</b>
        <span class="small muted">No recurring or scheduled task is recorded on the board</span>
      </div></section>`;
  return `<section class="card scheduledwork" aria-label="Scheduled work">${head}
    <div class="sched-grid">${r.teams.map(e=>{
      const shown=e.tasks.slice(0,3), extra=e.tasks.length-shown.length;
      return `<div class="sched-team">
        <button type="button" class="sched-team-open"
          data-run-team="${esc(e.team)}"
          title="${esc(displayTeamName(e.team))}: ${esc(e.tasks.map(t=>t.title).join(", "))}"
          aria-label="${esc(displayTeamName(e.team))} — ${e.tasks.length} scheduled task${e.tasks.length>1?"s":""}. Open Kanban filtered to this team">
          ${avatarUse(displayTeamName(e.team),"rbt-avatar")}
          <span class="sched-main"><b class="sched-name" title="${esc(displayTeamName(e.team))}">${esc(displayTeamName(e.team))}</b>
          <span class="small muted sched-counts">${e.tasks.length} scheduled</span></span>
        </button>
        <div class="sched-list">${shown.map(t=>{
          const next=t.next_run_at||t.recurring_next_at||t.next_run||t.due_at;
          const ms=Date.parse(next||"");
          const nextText=Number.isFinite(ms)
            ?`Next ${fmtDate(new Date(ms).toISOString())}`+
              (t.recurrence?` · ${t.recurrence}`:"")
            :"Next date not recorded"+(t.recurrence?` · ${t.recurrence}`:"");
          const proj=t.project||t.space||null;
          const full=(proj?`Project: ${mentorDisplayLabel(proj,proj)} · `:"")+String(t.title||"");
          return `<a href="#" class="sched-task" data-task="${esc(t.task_key)}" title="${esc(full)}">${esc(full)}</a>`+
            `<span class="sched-next" title="${esc(nextText)}">${icon("calendar")} ${esc(nextText)}</span>`;
        }).join("")}${extra>0
          ?`<span class="sched-more" title="${esc(e.tasks.slice(3).map(t=>t.title).join(", "))}">+${extra} more scheduled</span>`:""}
        </div>
      </div>`;}).join("")}
    </div></section>`;
}
/* Right-side live overview panel (Alex 2026-12-06 01:29): chat
   panel-এর মতো ডানদিকে, minimize/open, সব page-এ। উপরে project
   card, নিচে team card — ছোট, ২ column। Realtime SSE payload
   থেকেই (নতুন fetch নয়): team হিসাব backend team_work_stats
   aggregate (500-cap-এর বাইরেও সত্য), project হিসাব
   tenant_projects aggregate; payload task শুধু detail তালিকার
   জন্য। Worker = distinct assignee_agent; last instruction =
   project-এ সবশেষ তৈরি task; work/delivery time শুধু
   started_at-ওয়ালা আজকের delivered task থেকে — না থাকলে "—",
   বানানো সংখ্যা নয়। Card click = panel-এর ভিতরেই expand,
   অন্য page-এ shift নয়। */
/* Canonical team count (Alex 2026-12-06 04:20, team-count truth):
   team = canonical registry active row (standing/mentor,
   is_standing). Advisory/owner/project rows, NOT-A-TEAM/alias/role
   folders and tenants are NOT teams — every surface (Live
   Overview, Teams page, Org, Office, idle_scan, guideline gate)
   reads this one definition; shared/canonical-teams.json is the
   registry snapshot. */
function canonicalTeams(D){
  const view=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const seen=new Set(), out=[];
  for(const t of (D&&D.teams)||[]){
    if(!t||!t.is_standing) continue;
    if(view&&view!=="all"&&String(t.tenant_id??"")!==view) continue;
    const key=String(t.team_key||t.name||"");
    if(!key||seen.has(key)) continue;
    seen.add(key); out.push(t);
  }
  return out;
}
function ovNum(v){ const n=Number(v);
  return v!=null&&v!==""&&Number.isFinite(n)&&n>=0?n:null; }
function ovDur(sec){
  const s=ovNum(sec); if(s===null) return "—";
  if(s<60) return Math.round(s)+"s";
  if(s<3600) return Math.floor(s/60)+"m";
  return Math.floor(s/3600)+"h "+Math.floor(s%3600/60)+"m";
}
/* Perf (lag fix 2026-12-06): Intl formatter তৈরি দামি, প্রতি task-এ
   নতুন নয় — FMT_DATE precedent-এর মতো module-level cache, output হুবহু। */
const OV_DHAKA_FMT=(()=>{ try{ return new Intl.DateTimeFormat("en-CA",
  {timeZone:"Asia/Dhaka",year:"numeric",month:"2-digit",
   day:"2-digit"}); }catch(e){ return null; } })();
function ovDhakaDay(iso){
  const ms=Date.parse(iso||""); if(!Number.isFinite(ms)) return null;
  try{ return OV_DHAKA_FMT?OV_DHAKA_FMT.format(new Date(ms)):null; }
  catch(e){ return null; }
}
/* Single idle/working definition (2026-12-06, Alex 40 idle vs
   idle_scan 4 mismatch; waiting label follow-up): four states,
   identical to idle_scan.team_work_state. working =
   running+verification >= 1; queued-not-working = nothing active
   but actionable queue >= 1 (the pickup problem);
   waiting-not-idle = active 0, queue 0, justified wait >= 1
   (awaiting approval/blocked/parked — justified record, never
   idle); idle-empty = active, queue and justified wait all 0.
   Headline idle = queued-not-working + idle-empty, exactly
   idle_scan's idle_total; waiting-not-idle is shown separately
   and is NOT inside headline idle. Queue here is actionable
   queue (Ready + alarm excluded); idle_scan counts raw
   received+planning, so a Ready/alarm-only team can read queued
   there and waiting/empty here — the totals label says so. */
function teamWorkState(active, queue, justifiedWait){
  if(active>0) return "working";
  if(queue>0) return "queued-not-working";
  return justifiedWait>0?"waiting-not-idle":"idle-empty";
}
function overviewTeams(D, now){
  now=now||Date.now();
  const tenantView=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const inView=r=>!tenantView||tenantView==="all"||
    String((r&&r.tenant_id)??"")===tenantView;
  const byTeam=new Map();
  const entry=team=>{
    if(!byTeam.has(team)) byTeam.set(team,{team,running:null,
      verification:null,blocked:null,scheduled:null,queue:null,justifiedWait:null,alarm:null,
      ready:null,payloadReady:0,workers:null,workersNamedTasks:null,total:null,
      deliveredToday:null,
      incomingToday:null,workSecondsToday:null,
      avgDeliverySecondsToday:null,verificationOldestAgeSeconds:null,
      verificationP50AgeSeconds:null,verificationP95AgeSeconds:null,
      currentTitle:null,
      currentProject:null,currentStartedAt:null,currentStatus:null,
      runningTasks:[],deliveredList:[],workerNames:new Set()});
    return byTeam.get(team);
  };
  /* Team-count truth: seed every canonical active team (count is
     the registry count even with zero tasks) and ignore
     non-team buckets (owner/advisory/project/Unassigned) here —
     their tasks stay visible on Kanban/Decisions, they are not
     teams. Registry payload absent -> old bucket behaviour. */
  const canon=canonicalTeams(D);
  const canonNames=canon.length?new Set(canon.map(t=>t.name)):null;
  if(canonNames) for(const t of canon) entry(t.name);
  for(const s of (D&&D.team_work_stats)||[]){
    if(!s||!s.canonical_team||!inView(s)) continue;
    if(canonNames&&!canonNames.has(s.canonical_team)) continue;
    const e=entry(s.canonical_team);
    const add=(field,key)=>{ const n=ovNum(s[key]);
      if(n!==null) e[field]=(e[field]??0)+n; };
    add("running","running_count"); add("verification","verification_count");
    add("blocked","blocked_count"); add("scheduled","scheduled_count");
    if(ovNum(s.actionable_queue_tasks)!==null)
      add("queue","actionable_queue_tasks");
    else add("queue","queue_tasks");
    add("justifiedWait","justified_wait_tasks");
    add("alarm","alarm_tasks");
    add("ready","ready_count");
    add("workers","workers_running");
    add("workersNamedTasks","active_with_agent");
    add("total","total_tasks"); add("deliveredToday","delivered_today");
    add("incomingToday","incoming_today");
    /* Verification age KPI (2026-12-06): team প্রতি oldest/p50/p95
       backend aggregate; all-view-তে oldest = max (যোগ নয়),
       p50/p95 এক tenant-এ হুবহু, একাধিকে সবচেয়ে বড়টা সতর্ক
       হিসেবে (সঠিক merged percentile backend headline-এ)। */
    for(const [f,k] of [["verificationOldestAgeSeconds",
        "verification_oldest_age_seconds"],
        ["verificationP50AgeSeconds","verification_p50_age_seconds"],
        ["verificationP95AgeSeconds","verification_p95_age_seconds"]]){
      const n=ovNum(s[k]);
      if(n!==null) e[f]=e[f]===null?n:Math.max(e[f],n);
    }
    add("workSecondsToday","work_seconds_today");
    /* avg delivery: all-view-তে delivered সংখ্যা দিয়ে weighted —
       সরাসরি যোগ করলে ভুল; এক tenant-এ হুবহু backend মান। */
    const avg=ovNum(s.avg_delivery_seconds_today);
    const del=ovNum(s.delivered_today);
    if(avg!==null&&del) e._avgWeighted=(e._avgWeighted||0)+avg*del,
      e._avgWeight=(e._avgWeight||0)+del;
    if(s.current_title){
      const ms=Date.parse(s.current_started_at||"");
      const cur=Date.parse(e.currentStartedAt||"");
      if(!e.currentTitle||(Number.isFinite(ms)&&
          (!Number.isFinite(cur)||ms<cur))){
        e.currentTitle=s.current_title;
        e.currentProject=s.current_project||null;
        e.currentStartedAt=s.current_started_at||null;
        e.currentStatus=s.current_status||null;
      }
    }
  }
  const today=ovDhakaDay(new Date(now).toISOString());
  for(const t of (D&&D.tasks)||[]){
    if(!inView(t)) continue;
    if(canonNames&&!canonNames.has(teamNameOf(t))) continue;
    const e=entry(teamNameOf(t));
    if(ACTIVE_STATUSES.includes(t.status)&&!isRecurringTask(t)){
      e.runningTasks.push(t);
      if(t.assignee_agent) e.workerNames.add(t.assignee_agent);
    }
    if(isReadyTask(t)) e.payloadReady++;
    if(t.status==="সম্পন্ন"&&today&&
        ovDhakaDay(t.completed_at)===today)
      e.deliveredList.push(t);
  }
  const teams=[...byTeam.values()].map(e=>{
    /* Aggregate না এলে payload fallback; তাও না থাকলে 0 নয় —
       running-এর বেলায় payload-ই যথেষ্ট সত্য। */
    if(e.running===null)
      e.running=e.runningTasks.filter(t=>t.status==="চলছে").length;
    if(e.verification===null)
      e.verification=e.runningTasks.filter(
        t=>t.status==="verification").length;
    if(e.blocked===null) e.blocked=0;
    if(e.scheduled===null) e.scheduled=0;
    if(e.queue===null) e.queue=0;
    if(e.justifiedWait===null) e.justifiedWait=0;
    if(e.alarm===null) e.alarm=0;
    if(e.ready===null) e.ready=e.payloadReady;
    if(e.workers===null) e.workers=e.workerNames.size||null;
    if(e.workersNamedTasks===null)
      e.workersNamedTasks=e.runningTasks.filter(
        t=>t.assignee_agent).length;
    e.avgDeliverySecondsToday=e._avgWeight
      ?Math.round(e._avgWeighted/e._avgWeight):null;
    delete e._avgWeighted; delete e._avgWeight;
    e.active=e.running+e.verification;
    e.state=teamWorkState(e.active,e.queue,e.justifiedWait);
    e.idle=e.state==="queued-not-working"||e.state==="idle-empty";
    e.runningTasks.sort((a,b)=>
      (taskStartMs(a).ms??Infinity)-(taskStartMs(b).ms??Infinity));
    e.deliveredList.sort((a,b)=>
      String(b.completed_at||"").localeCompare(
        String(a.completed_at||"")));
    return e;
  }).sort((a,b)=>b.active-a.active||b.blocked-a.blocked||
    b.queue-a.queue||a.team.localeCompare(b.team));
  const runningTeams=teams.filter(e=>e.state==="working").length;
  const queuedNotWorkingTeams=teams.filter(
    e=>e.state==="queued-not-working").length;
  const idleEmptyTeams=teams.filter(
    e=>e.state==="idle-empty").length;
  const waitingNotIdleTeams=teams.filter(
    e=>e.state==="waiting-not-idle").length;
  return {teams,
    totalTeams:teams.length,
    runningTeams,
    queuedNotWorkingTeams,
    idleEmptyTeams,
    waitingNotIdleTeams,
    /* Alex 2026-12-06 02:10: idle team হিসাব totals-এও —
       total 44, working 24 হলে idle 20 চোখে দেখা যাবে।
       idle = queued-not-working + idle-empty (idle_scan
       idle_total-এর হুবহু); waiting-not-idle এর বাইরে, আলাদা
       label-এ — idle 38 বনাম 8 বিভ্রান্তি আর নয়। */
    idleTeams:queuedNotWorkingTeams+idleEmptyTeams,
    runningTasks:teams.reduce((n,e)=>n+e.active,0),
    /* Running count definition (Alex 2026-12-06 04:24): "running"
       = status চলছে only, everywhere. runningTasks above is
       active = running + verification and must never be labelled
       just "running" (Today said 11, Live said 68 = 11+57). */
    runningOnly:teams.reduce((n,e)=>n+e.running,0),
    verificationTasks:teams.reduce((n,e)=>n+e.verification,0),
    /* Verification age KPI totals: oldest = team max; trigger
       queue>10/oldest>15m = 1 replica, >20/>30m = 2 (heartbeat
       check 28, verification_age_check.py)। */
    verificationOldestAgeSeconds:teams.reduce((m,e)=>
      e.verificationOldestAgeSeconds===null?m
      :Math.max(m??0,e.verificationOldestAgeSeconds),null),
    /* R6: মোট worker distinct aggregate (একই agent একাধিক
       team-এ দুবার নয়); না থাকলে team-যোগ fallback। */
    workers:(()=>{const c=(D&&D.counts||[])[0];
      return c&&c.workers_running_total!=null
        ?Number(c.workers_running_total)||0
        :teams.reduce((n,e)=>n+(e.workers||0),0);})(),
    workersNamedTasks:teams.reduce(
      (n,e)=>n+(e.workersNamedTasks||0),0),
    blocked:teams.reduce((n,e)=>n+e.blocked,0),
    queue:teams.reduce((n,e)=>n+e.queue,0),
    justifiedWait:teams.reduce((n,e)=>n+(e.justifiedWait||0),0),
    alarm:teams.reduce((n,e)=>n+e.alarm,0)};
}
function overviewProjects(D, now){
  now=now||Date.now();
  const tenantView=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const inView=r=>!tenantView||tenantView==="all"||
    String((r&&r.tenant_id)??"")===tenantView;
  const byKey=new Map();
  for(const p of (D&&D.tenant_projects)||[]){
    /* Alex 2026-12-06 01:38 + 02:47: Projects = Mentor 01/02/03
       আর Discovery clone mentor project। Backend/Infrastructure/
       Owner project নয় — inside কাজ, Teams-এই দেখা যাবে। */
    if(!p||!inView(p)||!isMentorSpaceKey(p.space_key)) continue;
    let e=byKey.get(p.space_key);
    if(!e){ e={key:p.space_key,name:mentorDisplayLabel(p.space_key,p.name||p.space_key),total:0,
      done:0,running:0,verification:0,ready:0,blocked:0,queue:0,workers:0,teams:0,
      deliveredToday:0,incomingToday:0,lastInstructionAt:null,
      oldestRunningStartedAt:null,runningTasks:[]};
      byKey.set(p.space_key,e); }
    e.total+=ovNum(p.tasks_total)||0; e.done+=ovNum(p.tasks_done)||0;
    e.running+=ovNum(p.tasks_running)||0;
    /* Verification-ও live কাজ (Alex 17:47): backend aggregate-এ
       tasks_verification আগেই ছিল, overview ফেলে দিত বলে
       verification-এ থাকা mentor project Idle দেখাত। Running
       আর verification আলাদা সংখ্যায়ই থাকবে, active = যোগ। */
    e.verification+=ovNum(p.tasks_verification)||0;
    e.ready+=ovNum(p.tasks_ready)||0;
    e.blocked+=ovNum(p.tasks_blocked)||0;
    e.queue+=ovNum(p.tasks_queue)||0;
    e.workers+=ovNum(p.workers_running)||0;
    e.teams+=ovNum(p.teams_running)||0;
    e.deliveredToday+=ovNum(p.delivered_today)||0;
    e.incomingToday+=ovNum(p.incoming_today)||0;
    if(p.last_instruction_at&&(!e.lastInstructionAt||
        p.last_instruction_at>e.lastInstructionAt))
      e.lastInstructionAt=p.last_instruction_at;
    if(p.oldest_running_started_at&&(!e.oldestRunningStartedAt||
        p.oldest_running_started_at<e.oldestRunningStartedAt))
      e.oldestRunningStartedAt=p.oldest_running_started_at;
  }
  /* FE-BE 1905: zeroProject শুধু payload-এ entry না থাকলেই তৈরি
     হয় (payload loop আগে, derived task + core fallback পরে) —
     aggregateMissing flag দিয়ে card/detail সৎ লাইন দেখায়,
     বানানো "0/0 done"/aggregate শূন্য নয়। */
  const zeroProject=k=>({key:k,name:mentorDisplayLabel(k),total:0,
    done:0,running:0,verification:0,ready:0,blocked:0,queue:0,
    workers:0,teams:0,deliveredToday:0,incomingToday:0,
    aggregateMissing:true,
    lastInstructionAt:null,oldestRunningStartedAt:null,runningTasks:[]});
  /* FE-BE 1805 hardening: clone mentor active task থাকলেও project
     payload-এ ওই mentor space না থাকলে (নতুন clone/আংশিক data)
     byKey.get undefined হয়ে task নীরবে হারাত, card-ই থাকত না।
     Mentor key হলে core mentor-এর মতো zero-entry তৈরি করে task
     দেখাও; aggregate অজানা বলে total সৎ শূন্য, কিন্তু running/
     verification এই taskগুলো থেকেই গোনা যাতে active সঠিক থাকে।
     Non-mentor অজানা key-র আচরণ অপরিবর্তিত — card তৈরি নয়। */
  const derivedKeys=new Set();
  for(const t of (D&&D.tasks)||[]){
    if(!inView(t)||!ACTIVE_STATUSES.includes(t.status)||
        isRecurringTask(t)) continue;
    const key=taskProjectSpaceKey(t);
    let e=byKey.get(key);
    if(!e&&isMentorSpaceKey(key)){
      e=zeroProject(key); byKey.set(key,e); derivedKeys.add(key); }
    if(!e) continue;
    e.runningTasks.push(t);
    if(derivedKeys.has(key)){
      if(t.status==="চলছে") e.running+=1;
      else if(t.status==="verification") e.verification+=1; }
  }
  /* তিন mentor সবসময়, ক্রম 01→02→03; তারপর Discovery clone
     mentor project payload ক্রমে; data না এলে সৎ শূন্য card। */
  for(const k of ["mentor-01","mentor-02","mentor-03",
      "mentor-jadecap","mentor-secret-mindset"])
    if(!byKey.has(k)) byKey.set(k,zeroProject(k));
  const core=["mentor-01","mentor-02","mentor-03"];
  /* Roadmap visibility (pm0846): right overview shows the same
     stage/destination/gate/next-works truth as every surface. */
  const rmvByKey={};
  for(const r of roadmapVisibility(D)) rmvByKey[r.spaceKey]=r;
  /* Uniform mentor cards (Alex 2026-12-06 22:13): core একই
     ক্রমে আগে; parked mentor core থেকে আলাদা শেষে,
     "Parked — decision pending" চিহ্নিত; নিজে থেকে
     সরানো/চালু নয়, শুধু presentation grouping।
     Bob Volman archive/hold-ই থাকবে (Alex 2026-12-07 02:18,
     02:23-এ নিশ্চিত; 02:22-এর unarchive নির্দেশ বাতিল) —
     card/file মুছে ফেলা নয়, parkedKeys-এ archived অবস্থায়;
     Alex ফেরাতে না বললে নতুন Volman কাজ নয়
     (mentors/mentor-bob-volman/ARCHIVE-HOLD-2026-12-07.md)। */
  /* Brad Goh unparked (Alex 2026-12-07 02:32): clone chain
     শুরু, core/active group-এ; Kevin Davey parked অপরিবর্তিত। */
  const coreSix=core.concat(["mentor-trader-dale",
    "mentor-daviddtech","mentor-jadecap","mentor-brad-goh",
    "mentor-secret-mindset"]);
  const parkedKeys=["mentor-kevin-davey","mentor-bob-volman"];
  const rest=[...byKey.keys()].filter(k=>
    !coreSix.includes(k)&&!parkedKeys.includes(k));
  const ordered=coreSix.filter(k=>byKey.has(k)).concat(rest,
    parkedKeys.filter(k=>byKey.has(k)));
  return ordered
    .map(k=>byKey.get(k))
    .map(e=>{ e.name=mentorDisplayLabel(e.key,e.name);
      e.parked=parkedKeys.includes(e.key);
      e.active=(e.running||0)+(e.verification||0);
      e.rmv=rmvByKey[e.key]||null;
      e.pct=e.total?Math.round(e.done/e.total*100):null;
      e.runningTasks.sort((a,b)=>
        (taskStartMs(a).ms??Infinity)-(taskStartMs(b).ms??Infinity));
      return e; });
}
/* Graphical card উপাদান (Alex 2026-12-06 01:38; compact card
   20:05): segment/worker-dot — সব আসল হিসাব থেকে, বানানো নয়।
   Motion শুধু panel open-এর মুহূর্তে একবার (.ov-enter), SSE
   re-render-এ replay নয়; infinite শুধু আগের opacity live dot। */
function ovSegBar(e){
  const parts=[["run",e.active||0,"active (running + verification)"],["queue",e.queue||0,"queue"],
    ["blocked",e.blocked||0,"blocked"],["alarm",e.alarm||0,"alarm"]];
  const total=parts.reduce((n,p)=>n+p[1],0);
  if(!total) return `<span class="ov-segbar is-empty" aria-hidden="true"><i></i></span>`;
  return `<span class="ov-segbar" role="img" aria-label="`+
    parts.filter(p=>p[1]).map(p=>p[1]+" "+p[2]).join(", ")+`">`+
    parts.filter(p=>p[1]).map(p=>
      `<i class="seg-${p[0]}" style="width:${(p[1]/total*100).toFixed(1)}%"></i>`
    ).join("")+`</span>`;
}
function ovWorkerDots(n){
  if(!n) return "";
  const dots=Math.min(n,5);
  return `<span class="ov-wdots" title="${n} named worker${n>1?"s":""} recorded on running work">`+
    "<i></i>".repeat(dots)+(n>5?`<b>+${n-5}</b>`:"")+`</span>`;
}
function ovStat(label,value,title){
  return `<span class="ov-stat" title="${esc(title||label)}">`+
    `<b>${esc(value)}</b><small>${esc(label)}</small></span>`;
}
function ovTeamDetailHtml(e, now){
  const clock=e.currentStartedAt
    ?stopwatchHtml({status:e.currentStatus||"চলছে",
        started_at:e.currentStartedAt},now):"";
  const workers=[...e.workerNames];
  const runList=e.runningTasks.slice(0,6).map(t=>
    `<li><button type="button" class="ov-task" data-task="${esc(t.task_key)}"
      title="${esc(t.title)}">${esc(t.title)}</button>
      <span class="ov-task-meta">${esc(mentorDisplayLabel(t.space,t.space||""))}${t.assignee_agent
        ?" · "+esc(t.assignee_agent):""} · ${stopwatchHtml(t,now)}</span></li>`
    ).join("");
  const delList=e.deliveredList.slice(0,6).map(t=>
    `<li><button type="button" class="ov-task" data-task="${esc(t.task_key)}"
      title="${esc(t.title)}">✓ ${esc(t.title)}</button>
      <span class="ov-task-meta">${esc(fmtDate(t.completed_at))}</span></li>`
    ).join("");
  return `<div class="ov-detail" aria-label="${esc(displayTeamName(e.team))} details">
    <div class="ov-detail-head">${avatarUse(displayTeamName(e.team),"ov-avatar")}
      <b>${esc(displayTeamName(e.team))}</b>
      <span class="ov-live ${e.active?"is-live":"is-idle"}">${e.active
        ?"● Live working":"○ Idle"}</span></div>
    <div class="ov-detail-actions">
      <button type="button" class="ov-shortcut"
        data-overview-kanban-team="${esc(e.team)}"
        title="Open Kanban filtered to ${esc(displayTeamName(e.team))}">Open Kanban →</button>
    </div>
    ${e.currentTitle?`<p class="ov-current" title="${esc(e.currentTitle)}">
      <small>Current work${e.currentProject
        ?" · Project: "+esc(e.currentProject):""}</small>
      ${esc(e.currentTitle)} ${clock}</p>`
      :`<p class="ov-current"><small>Current work</small>Nothing running now</p>`}
    <div class="ov-stats">
      ${ovStat("running",e.running)}${ovStat("verification",e.verification)}
      ${e.verification?ovStat("verification oldest age",
        ovDur(e.verificationOldestAgeSeconds),
        "Oldest verification age (p50 "+ovDur(e.verificationP50AgeSeconds)
        +" · p95 "+ovDur(e.verificationP95AgeSeconds)
        +") — queue>10 or oldest>15m spawns 1 checker replica, "
        +"queue>20 or oldest>30m spawns 2"):""}
      ${ovStat("named workers",e.workers==null?"—":e.workers,"Distinct agent names recorded on running work — unnamed tasks show no worker")}
      ${ovStat("queue",e.queue)}${ovStat("justified wait",e.justifiedWait||0)}${e.alarm?ovStat("alarm",e.alarm,"Alarm-class system tasks — not work queue"):""}${ovStat("blocked",e.blocked)}
      ${ovStat("scheduled",e.scheduled)}${ovStat("ready",e.ready)}
    </div>
    <h4>Today</h4>
    <div class="ov-stats">
      ${ovStat("incoming",e.incomingToday==null?"—":e.incomingToday)}
      ${ovStat("delivered",e.deliveredToday==null?"—":e.deliveredToday)}
      ${ovStat("work time",ovDur(e.workSecondsToday),"Sum of started→completed for today's delivered work")}
      ${ovStat("avg delivery",ovDur(e.avgDeliverySecondsToday),"Average started→completed for today's delivered work")}
      ${ovStat("total tasks",e.total==null?"—":e.total)}
    </div>
    ${workers.length?`<p class="ov-workers"><small>Workers now</small> ${esc(workers.join(" · "))}</p>`:""}
    ${runList?`<h4>Running now</h4><ul class="ov-list">${runList}</ul>`:""}
    ${delList?`<h4>Delivered today</h4><ul class="ov-list">${delList}</ul>`
      :`<p class="small muted">Nothing delivered today yet.</p>`}
  </div>`;
}
function ovProjectDetailHtml(e, now){
  const clock=e.oldestRunningStartedAt
    ?stopwatchHtml({status:"চলছে",
        started_at:e.oldestRunningStartedAt},now):"";
  const runList=e.runningTasks.slice(0,6).map(t=>
    `<li><button type="button" class="ov-task" data-task="${esc(t.task_key)}"
      title="${esc(t.title)}">${esc(t.title)}</button>
      <span class="ov-task-meta">${esc(displayTeamName(teamNameOf(t)))}${t.assignee_agent
        ?" · "+esc(t.assignee_agent):""}${t.status==="verification"
        ?" · verification":""} · ${stopwatchHtml(t,now)}</span></li>`
    ).join("");
  return `<div class="ov-detail" aria-label="${esc(e.name)} details">
    <div class="ov-detail-head">${avatarUse(e.name,"ov-avatar")}
      <b>${esc(e.name)}</b>
      <span class="ov-live ${e.active?"is-live":"is-idle"}">${e.running
        ?"● Live working":e.verification
        ?"● Live · in verification":"○ Idle"}</span></div>
    <div class="ov-detail-actions">
      <a class="ov-shortcut" href="#/project/${esc(encodeURIComponent(e.key))}/overview"
        title="Open the ${esc(e.name)} project page">Open project page →</a>
    </div>
    <div class="ov-progress" role="progressbar"${e.pct==null
      ?` aria-label="Project progress unavailable"`
      :` aria-valuenow="${e.pct}" aria-valuemin="0"
      aria-valuemax="100" aria-label="Project progress"`}>
      <i style="width:${e.pct==null?0:e.pct}%"></i></div>
    <p class="ov-current"><small>Progress</small>${e.aggregateMissing
      ?"Live tasks only · totals not in payload"
      :e.done+"/"+e.total+" done"+(e.pct==null?"":" · "+e.pct+"%")}${
      clock?" · longest running "+clock:""}</p>
    <div class="ov-stats">
      ${ovStat("running",e.running)}${ovStat("verification",e.verification||0)}
      ${ovStat("named workers",e.aggregateMissing?"—":e.workers,"Distinct agent names recorded on running work")}
      ${ovStat("teams",e.aggregateMissing?"—":e.teams)}${ovStat("queue",e.aggregateMissing?"—":e.queue)}
      ${ovStat("ready",e.aggregateMissing?"—":e.ready||0,"Ready backlog — prepared work, not queue")}
      ${ovStat("blocked",e.aggregateMissing?"—":e.blocked)}
    </div>
    <h4>Today</h4>
    <div class="ov-stats">
      ${ovStat("incoming",e.aggregateMissing?"—":e.incomingToday)}
      ${ovStat("delivered",e.aggregateMissing?"—":e.deliveredToday)}
    </div>
    <p class="ov-workers"><small>Last instruction</small> ${
      e.lastInstructionAt
        ?esc(fmtDate(e.lastInstructionAt))+" ("+esc(ago(e.lastInstructionAt,now))+")"
        :"not recorded"}</p>
    ${runList?`<h4>Active now — running + verification</h4><ul class="ov-list">${runList}</ul>`
      :`<p class="small muted">Nothing running or in verification in this project now.</p>`}
    ${e.rmv?`<h4>Roadmap — stage, destination, gate, next works</h4>${
      roadmapVisibilityHtml(e.rmv,{compact:true})}`:""}
  </div>`;
}
/* Resize handle (Alex 2026-12-06): panel-এর ভিতরের কিনারায়
   সরু drag strip; keyboard-এও চলে (arrow), double-click-এ
   default width। Mobile-এ CSS লুকিয়ে রাখে (drawer/fullscreen
   layout অপরিবর্তিত)। */
function panelResizeHandleHtml(which){
  const cfg=PANEL_WIDTHS[which];
  const cur=which==="side"?state.sidePanelWidth
    :state.overviewPanelWidth;
  const label=which==="side"?"Resize left sidebar"
    :"Resize live overview panel";
  return `<div class="panel-resize-handle is-${which}"
    data-panel-resize="${which}" role="separator"
    aria-orientation="vertical" tabindex="0"
    aria-label="${label} — drag, or use arrow keys; double-click resets"
    aria-valuemin="${cfg.min}" aria-valuemax="${cfg.max}"
    aria-valuenow="${cur||cfg.def}"
    title="Drag to resize · double-click resets"></div>`; }
/* Perf (lag fix 2026-12-06): panel closed থাকলে edge button-এর
   count-এর জন্য শুধু হালকা aggregate — overviewTeams/Projects-এর
   পুরো হিসাব (delivered list, sort, ovDhakaDay প্রতি done task)
   skip। সংখ্যার সংজ্ঞা overviewTeams-এর হুবহু: canonical seed,
   stats aggregate, না থাকলে task fallback, workers distinct
   aggregate না থাকলে team-যোগ। */
function overviewEdgeCounts(D){
  const tenantView=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const inView=r=>!tenantView||tenantView==="all"||
    String((r&&r.tenant_id)??"")===tenantView;
  const canon=canonicalTeams(D);
  const canonNames=canon.length?new Set(canon.map(t=>t.name)):null;
  const byTeam=new Map();
  const entry=team=>{
    if(!byTeam.has(team)) byTeam.set(team,{running:null,
      verification:null,queue:null,justifiedWait:null,workers:null,fbRunning:0,fbVerification:0,
      workerNames:new Set()});
    return byTeam.get(team);
  };
  if(canonNames) for(const t of canon) entry(t.name);
  for(const st of (D&&D.team_work_stats)||[]){
    if(!st||!st.canonical_team||!inView(st)) continue;
    if(canonNames&&!canonNames.has(st.canonical_team)) continue;
    const e=entry(st.canonical_team);
    const add=(field,key)=>{ const n=ovNum(st[key]);
      if(n!==null) e[field]=(e[field]??0)+n; };
    add("running","running_count");
    add("verification","verification_count");
    if(ovNum(st.actionable_queue_tasks)!==null)
      add("queue","actionable_queue_tasks");
    else add("queue","queue_tasks");
    add("justifiedWait","justified_wait_tasks");
    add("workers","workers_running");
  }
  for(const t of (D&&D.tasks)||[]){
    if(!inView(t)) continue;
    if(canonNames&&!canonNames.has(teamNameOf(t))) continue;
    const e=entry(teamNameOf(t));
    if(ACTIVE_STATUSES.includes(t.status)&&!isRecurringTask(t)){
      if(t.status==="চলছে") e.fbRunning++;
      else if(t.status==="verification") e.fbVerification++;
      if(t.assignee_agent) e.workerNames.add(t.assignee_agent);
    }
  }
  let runningOnly=0,verificationTasks=0,runningTeams=0,workersSum=0;
  let queuedNotWorkingTeams=0,idleEmptyTeams=0,waitingNotIdleTeams=0;
  for(const e of byTeam.values()){
    const running=e.running===null?e.fbRunning:e.running;
    const verification=e.verification===null
      ?e.fbVerification:e.verification;
    const workers=e.workers===null?(e.workerNames.size||null):e.workers;
    runningOnly+=running; verificationTasks+=verification;
    /* Same teamWorkState definition as overviewTeams. */
    const st=teamWorkState(running+verification,e.queue||0,
      e.justifiedWait||0);
    if(st==="working") runningTeams++;
    else if(st==="queued-not-working") queuedNotWorkingTeams++;
    else if(st==="waiting-not-idle") waitingNotIdleTeams++;
    else idleEmptyTeams++;
    workersSum+=(workers||0);
  }
  const c=(D&&D.counts||[])[0];
  return {runningOnly,verificationTasks,
    runningTasks:runningOnly+verificationTasks,
    runningTeams,queuedNotWorkingTeams,idleEmptyTeams,
    waitingNotIdleTeams,
    idleTeams:queuedNotWorkingTeams+idleEmptyTeams,
    workers:c&&c.workers_running_total!=null
      ?Number(c.workers_running_total)||0:workersSum};
}
function overviewPanelHtml(D, now, opts){
  now=now||Date.now();
  const open=opts&&opts.open!==undefined?opts.open:state.overviewOpen;
  const expand=opts&&opts.expand!==undefined?opts.expand:state.overviewExpand;
  const t=open?overviewTeams(D,now):overviewEdgeCounts(D);
  const projects=open?overviewProjects(D,now):[];
  /* Same aggregate + definition as Home Today/Focus (kpis ->
     boardTotals over team_work_stats): running = চলছে only,
     verification shown separately, never merged into "running". */
  const agg=boardTotals(D);
  const runCount=agg&&agg.running!=null?agg.running:t.runningOnly;
  const verCount=agg&&agg.verify!=null?agg.verify:t.verificationTasks;
  if(!open){
    const pos=typeof state!=="undefined"&&state.overviewEdgePos;
    return `<button type="button" class="ov-edge" data-overview-toggle="1"
      data-overview-edge="1"${pos?` style="left:${pos.x}px;top:${pos.y}px;right:auto;transform:none"`:""}
      aria-label="Open live overview panel" aria-expanded="false"
      title="Live overview — ${runCount} running tasks, ${verCount} in verification, ${t.runningTeams} teams working, ${t.queuedNotWorkingTeams} queued not working, ${t.idleEmptyTeams} idle-empty, ${t.workers} named workers · drag to move">
      <span class="ov-dot ${t.runningTasks?"is-live":"is-idle"}"></span>
      <span class="ov-edge-text">Live · ${runCount} running</span></button>`; }
  const teamCards=t.teams.map(e=>{
    const isOpen=expand&&expand.type==="team"&&expand.key===e.team;
    return `<button type="button" class="ov-card${e.active?" is-live":""}${e.blocked?" is-blocked":""}${isOpen?" is-open":""}"
      data-overview-team="${esc(e.team)}" aria-expanded="${!!isOpen}"
      title="${esc(displayTeamName(e.team))} — click for details inside this panel">
      <span class="ov-card-head">${avatarUse(displayTeamName(e.team),"ov-avatar")}
        <b title="${esc(displayTeamName(e.team))}">${esc(displayTeamName(e.team))}</b>
        <span class="ov-dot ${e.active?"is-live":"is-idle"}"></span></span>
      <span class="ov-card-line">${e.active
        ?`${e.running} running${e.verification?" · "+e.verification+" verif.":""}`
        :e.state==="queued-not-working"
          ?"Queued · not working — Q "+e.queue
          :e.state==="waiting-not-idle"
            ?"Waiting · not idle — justified wait "+(e.justifiedWait||0)
            :e.scheduled?"Idle · empty · scheduled":"Idle · empty"}</span>
      ${ovSegBar(e)}
      <span class="ov-card-line muted">Q ${e.queue} · wait ${e.justifiedWait||0}${e.blocked
        ?" · blocked "+e.blocked:""}${e.alarm?" · alarm "+e.alarm:""}</span>
      ${ovWorkerDots(e.workers)}
      ${e.currentTitle?`<span class="ov-card-current" title="${esc(e.currentTitle)}">${esc(e.currentTitle)}</span>`:""}
    </button>${isOpen?ovTeamDetailHtml(e,now):""}`;
  }).join("");
  /* Uniform mentor card (Alex 2026-12-06 22:13; compact 20:05
     superseded): সব mentor card একই আকার/উচ্চতা/grid, একই
     তথ্য-কাঠামো — নাম (2-line fixed slot), stage, progress,
     status, Q/ready/blocked। Variable/irrelevant উপাদান
     (segment bar, worker dots, শর্তসাপেক্ষ blocked) কার্ড থেকে
     বাদ; পুরো detail click-এ ovProjectDetailHtml-এ থাকে।
     Parked (Brad Goh/Kevin Davey) core ছয় থেকে আলাদা section,
     একই card আকার, muted + "Parked — decision pending"।
     Count truth অপরিবর্তিত, শুধু presentation। */
  const mentorCardHtml=e=>{
    const isOpen=expand&&expand.type==="project"&&expand.key===e.key;
    const stage=e.parked?"Parked — decision pending"
      :e.rmv?e.rmv.stage+(e.rmv.stageIdx>=0
        ?" ("+(e.rmv.stageIdx+1)+"/"+e.rmv.stageTotal+")":"")
      :"Stage not recorded";
    const progress=e.aggregateMissing?"Progress — totals not in payload"
      :e.pct==null?"0% · 0/0 done":e.pct+"% · "+e.done+"/"+e.total+" done";
    /* Card-এ short name (concept suffix-ই উচ্চতা অসমান করত);
       পুরো নাম+concept title ও click-detail-এ অটুট। */
    const shortName=e.name.split(" — ")[0]
      .replace(/\s*·\s*Mentor (clone|0\d)$/,"");
    return `<button type="button" class="ov-card ov-proj-card ov-mentor-card${e.parked?" is-parked":""}${e.active?" is-live":""}${e.blocked?" is-blocked":""}${isOpen?" is-open":""}"
      data-overview-project="${esc(e.key)}" aria-expanded="${!!isOpen}"
      title="${esc(e.name)} — click for details inside this panel">
      <span class="ov-mentor-head">${avatarUse(e.name,"ov-avatar")}
        <b class="ov-mentor-name" title="${esc(e.name)}">${esc(shortName)}</b>
        <span class="ov-dot ${e.active?"is-live":"is-idle"}"></span></span>
      <span class="ov-mentor-stage${e.parked?" is-parked-badge":""}"
        title="${esc(e.parked?"Parked — decision pending"
          +(e.rmv?" · Stage: "+e.rmv.stage:""):stage)}">${esc(stage)}</span>
      <span class="ov-mentor-progress">
        <span class="ov-progress" aria-hidden="true"><i style="width:${e.pct==null?0:e.pct}%"></i></span>
        <span class="ov-mentor-progress-text">${esc(progress)}</span></span>
      <span class="ov-card-line ov-mentor-status">${e.running} running · ${e.verification||0} verification</span>
      <span class="ov-card-line muted ov-mentor-meta">${e.aggregateMissing
        ?"Q — · ready — · blocked —"
        :"Q "+e.queue+" · ready "+(e.ready||0)+" · blocked "+(e.blocked||0)}</span>
    </button>${isOpen?ovProjectDetailHtml(e,now):""}`;
  };
  const projectCards=projects.filter(e=>!e.parked)
    .map(mentorCardHtml).join("");
  const parkedCards=projects.filter(e=>e.parked)
    .map(mentorCardHtml).join("");
  return `<aside class="overview-panel" aria-label="Live overview">
    ${panelResizeHandleHtml("overview")}
    <div class="ov-head">
      <b>${icon("chart")} Live overview</b>
      <span class="ov-head-live"><span class="ov-dot ${t.runningTasks?"is-live":"is-idle"}"></span>${runCount} running tasks · ${verCount} verification${verCount&&t.verificationOldestAgeSeconds!==null?" · oldest "+ovDur(t.verificationOldestAgeSeconds):""}</span>
      <button type="button" class="ov-min" data-overview-toggle="1"
        aria-label="Minimize live overview panel" aria-expanded="true"
        title="Minimize">${icon("x")}</button>
    </div>
    <div class="ov-totals">
      ${ovStat("teams",t.totalTeams)}
      ${ovStat("teams working",t.runningTeams)}
      ${ovStat("teams idle",t.idleTeams,"Queued-not-working plus idle-empty only — exactly idle_scan idle_total; waiting-not-idle teams are NOT counted here")}
      ${ovStat("queued, not working",t.queuedNotWorkingTeams,"Nothing active but actionable queue waiting (Ready + alarm excluded; idle_scan raw queue may differ) — pickup target")}
      ${ovStat("waiting, not idle",t.waitingNotIdleTeams||0,"Nothing active or queued, but justified wait (awaiting approval/blocked/parked) — justified record, not idle, no wake")}
      ${ovStat("idle-empty teams",t.idleEmptyTeams,"Nothing running, in verification, queued, or justified-waiting")}
      ${ovStat("named workers",t.workers,"Distinct agent names recorded on running work — tasks without an agent name show no worker")}
      ${ovStat("queue",agg&&agg.waiting!=null?agg.waiting:t.queue,
        "Actionable queue — Waiting/Planning, Ready + alarm excluded; same number as Home, Kanban and Teams")}
      ${ovStat("awaiting approval",
        agg&&agg.awaiting!=null?agg.awaiting:(t.justifiedWait||0),
        "Justified wait — not queue")}
      ${((agg&&agg.alarm!=null?agg.alarm:t.alarm))?
        ovStat("alarm",agg&&agg.alarm!=null?agg.alarm:t.alarm,
          "Alarm-class — not queue"):""}
      ${ovStat("blocked",agg&&agg.blocked!=null?agg.blocked:t.blocked)}
      ${verCount?ovStat("verification oldest age",
        ovDur(t.verificationOldestAgeSeconds),
        "Verification queue age KPI — queue>10 or oldest>15m: "
        +"1 checker replica; queue>20 or oldest>30m: 2 replicas "
        +"(heartbeat check 28)"):""}
    </div>
    ${t.runningTasks&&t.workersNamedTasks<t.runningTasks
      ?`<p class="ov-note">Named workers counts recorded agent names only: ${t.workersNamedTasks} of ${t.runningTasks} active tasks (running + verification) have an agent name — the rest are working without a named worker.</p>`:""}
    <details class="ov-mentor-fold"${state.ovMentorOpen?" open":""}>
    <summary class="ov-sec ov-mentor-summary">Mentor projects
      <span class="hint">(${projects.length}) — open to see live overview</span></summary>
    <div class="ov-grid ov-mentor-grid">${projectCards||
      `<p class="small muted ov-empty">No project data yet.</p>`}</div>
    ${parkedCards?`<h3 class="ov-sec ov-parked-sec">Parked mentors</h3>
    <div class="ov-grid ov-mentor-grid ov-parked-grid">${parkedCards}</div>`:""}
    </details>
    <h3 class="ov-sec">Teams</h3>
    <div class="ov-grid">${teamCards||
      `<p class="small muted ov-empty">No team data yet.</p>`}</div>
    <p class="ov-note">Live from the board · click a card for detail here</p>
  </aside>`;
}
/* Automated monitoring সুপারিশ — নিয়মভিত্তিক, live data থেকে।
   ক্রম: blocked → receipt-less → stale → Mama-অপেক্ষা → gate next action।
   READY_FOR_TEST ০ থাকলে Demo নয়, validation পথ — সবসময় মনে করিয়ে। */
function projectRecommendation(sum){
  const recs=[];
  const names=ts=>ts.slice(0,3).map(t=>"“"+t.title+"”").join(", ")+
    (ts.length>3?" +"+(ts.length-3)+" more":"");
  if(sum.blocked.length) recs.push({level:"bad",
    text:"Unblock first: "+names(sum.blocked)+
      " — owner "+displayTeamName(teamNameOf(sum.blocked[0]))+
      ", assign an alternative route, owner and deadline now."});
  if(sum.receiptLess.length) recs.push({level:"warn",
    text:"Send the gate pack and record the receipt: "+names(sum.receiptLess)+
      " — never claim it was sent without a receipt."});
  if(sum.stale.length) recs.push({level:"warn",
    text:"Get an owner update on stale work: "+names(sum.stale)+
      " — no progress for 5+ minutes; intervene, revive/escalate by 10m."});
  if(sum.mamaWaiting.length) recs.push({level:"info",
    text:"Awaiting Mama verdict: "+names(sum.mamaWaiting)+
      " — keep parallel preparation moving inside the SLA; do not park the work."});
  if(sum.gate&&sum.gate.next_action) recs.push({level:"info",
    text:"Gate next action: "+sum.gate.next_action+
      " (owner: "+displayOwnerName(sum.gate.owner_team||sum.gate.owner_team_key||"UNKNOWN")+")"});
  if(!recs.length) recs.push({level:"ok",
    text:sum.remaining.length
      ? "No blockers or stale work — finish what is running and prepare the next roadmap step."
      : "All board tasks for this Mentor are done — create the next roadmap-step task."});
  const ready=sum.gate?num(sum.gate.ready_for_test):0;
  if(!ready) recs.push({level:"info",
    text:"READY_FOR_TEST is 0 — no Demo forward test yet; evidence → spec → "+
      "pre-registration → backtest → shadow comes first. Demo Gate: LOCKED."});
  return recs;
}
/* Unified Attention Queue (P0-3): ONE Needs Action list feeding Home,
   the notification bell and the Needs Action page. Every item carries
   severity + age + owner + next action + link; an item without owner
   or next action never leaves this function. One task = one item —
   its reasons (stale / receipt-less / Mama SLA / blocked) merge.
   Thresholds: stale >=5m (L1, Alex 03:57), >=60m high (L2), >=120m critical (L3); Mama SLA risk >=9h, breach >=12h (medium),
   >=24h (large); Alex decision >=24h high, >=72h/tier_c critical;
   queue >3 alarm, >4 urgent; device check stale >3min. */
const SEV_RANK={critical:0,high:1,medium:2};
const KIND_LABEL={"alex-decision":"Alex decision","mama-sla":"Mama SLA",
  "tier-c-wait":"Tier C wait","stale":"Stale","receipt-less":"Receipt-less",
  "spawn-less":"No spawn receipt",
  "blocked":"Blocked task","blocker-overdue":"Blocker overdue",
  "blocker-no-deadline":"Blocker: no deadline","queue":"Queue alarm",
  "decision-unack":"Decision unack","device-offline":"Device offline",
  "device-stale":"Device stale","device-unknown":"Device UNKNOWN",
  "mentor-gate-overdue":"Mentor gate overdue"};
function teamNameOf(t){
  return (t&&(t.canonical_team||t.assignee_team))||"Unassigned team";
}
function attentionQueue(D, now, opts){
  now=now||Date.now();
  const includeSnoozed=!!(opts&&opts.includeSnoozed);
  const includeAcknowledged=!!(opts&&opts.includeAcknowledged);
  const items=[], seen=new Set();
  const push=it=>{
    if(!it.owner||!it.nextAction||seen.has(it.id)) return;
    seen.add(it.id); items.push(it);
  };
  const ageOf=iso=>{ const t=iso?new Date(iso).getTime():NaN;
    return isNaN(t)?null:Math.max(0,now-t); };
  const tasks=attentionTasks(D);
  const receiptAt={};
  for(const r of D.receipts||[])
    if(r.task_key&&r.submitted_at&&
       (!receiptAt[r.task_key]||r.submitted_at>receiptAt[r.task_key]))
      receiptAt[r.task_key]=r.submitted_at;
  /* Per-task merged reasons */
  for(const t of tasks){
    if(!OPEN_STATUSES.includes(t.status)) continue;
    const reasons=[]; let sev=null,kind=null,owner=null,nextAction=null,ageMs=null;
    const bump=(s,k,reason,own,act,age)=>{
      reasons.push(reason);
      if(age!=null) ageMs=Math.max(ageMs||0,age);
      if(sev===null||SEV_RANK[s]<SEV_RANK[sev]){
        sev=s;kind=k;owner=own;nextAction=act;
      }
    };
    const teamOwner=t.assignee_agent||displayTeamName(teamNameOf(t));
    if(isStaleTask(t,now)){
      const clock=progressClockMs(t);
      const age=clock===null?ageOf(t.updated_at):Math.max(0,now-clock);
      const staleLevel=age>=120*60*1000?3:age>=60*60*1000?2:1;
      bump(staleLevel===3?"critical":staleLevel===2?"high":"medium","stale",
        `STALE L${staleLevel} — no progress ${fmtAge(age)} (running/verification)`,
        staleLevel===3?"Blocker-Solver/Adiba":staleLevel===2?"Monitoring/Adiba":teamOwner,
        "Update progress/status/evidence now, or park/block with owner + deadline",age);
    }
    if(isSpawnLessTask(t))
      bump("high","spawn-less",
        "Running without a spawn receipt — no proven worker pickup",
        teamOwner,
        "Spawn a real worker and record the receipt, or move it back to the queue",
        ageOf(t.updated_at));
    if(["mama","alex_tier_c","mama_then_alex"].includes(t.gate)&&
       ["অনুমোদন-অপেক্ষা","verification"].includes(t.status)&&
       num(t.receipts)===0)
      bump("high","receipt-less","Gate pack without receipt — “sent” is not proven",
        teamOwner,"Send the pack and record the receipt (board_dispatch receipt)",
        ageOf(t.updated_at));
    if(["mama","mama_then_alex"].includes(t.gate)&&t.status!=="parked"){
      const base=receiptAt[t.task_key]||t.created_at;
      const age=ageOf(base), hrs=age==null?0:age/3600000;
      if(hrs>=9)
        bump(hrs>=24?"critical":hrs>=12?"high":"medium","mama-sla",
          `Mama SLA ${hrs>=24?"breached (large 24h)":hrs>=12?"breached (medium 12h)":"at risk"} — waiting ${fmtAge(age)}`,
          "Mama","Mama verdict, or Adiba triage/escalation (SLA medium 12h / large 24h)",age);
    }
    if(["alex_tier_c","mama_then_alex"].includes(t.gate)&&
       t.status==="অনুমোদন-অপেক্ষা"){
      const age=ageOf(t.created_at);
      bump(age>24*3600*1000?"high":"medium","tier-c-wait",
        "Tier C task awaiting Alex approval","Alex",
        "Alex explicit approval or rejection — silence is not approval",age);
    }
    if(t.status==="blocked")
      bump("high","blocked","Task blocked",teamOwner,
        "Unblock, or escalate via Blocker-Solver with owner + deadline",
        ageOf(t.updated_at));
    if(t.trigger_type==="dev_mode_comment"&&
       ["পাওয়া","planning"].includes(t.status)){
      /* Developer Mode Slice 3 attention pickup: Alex-এর
         comment dispatch হলে সঙ্গে সঙ্গে Needs Action item;
         ৫মি pickup না হলে high, ১০মি critical (spawn-actuator
         ৫মি SLA breach + heartbeat check 46 একই ঘড়ি)। Pickup
         মানে status চলছে — তখন item নিজে সরে যায়। Tier C
         comment অনুমোদন-অপেক্ষায় থাকে, এই rule-এ নয়। */
      const age=ageOf(t.created_at), mins=(age||0)/60000;
      bump(mins>=10?"critical":mins>=5?"high":"medium",
        "dev-comment-pickup",
        "Developer comment awaiting pickup — dispatched "
          +fmtAge(age||0)+" ago",
        "Adiba/Jamal",
        "Adiba plan + Jamal route to Frontend Team now; "
          +"pickup overdue at 10m",age);
    }
    if(reasons.length)
      push({id:"task:"+(t.tenant_id&&t.tenant_id!=="adiba"?t.tenant_id+":":"")+t.task_key,
        tenant_id:t.tenant_id||null,kind,severity:sev,title:t.title,
        detail:reasons.join(" · "),owner,nextAction,ageMs,
        dueAt:t.due_at||null,taskKey:t.task_key});
  }
  /* Alex decisions */
  for(const r of D.decision_requests||[]){
    if(!["pending","deferred"].includes(r.status)) continue;
    const age=ageOf(r.created_at), hrs=age==null?0:age/3600000;
    const deferredFuture=r.status==="deferred"&&r.deferred_until&&
      new Date(r.deferred_until).getTime()>now;
    push({id:"decision:"+(r.tenant_id&&r.tenant_id!=="adiba"?r.tenant_id+":":"")+r.request_key,
      tenant_id:r.tenant_id||null,kind:"alex-decision",
      severity:r.tier==="tier_c"||hrs>=72?"critical":hrs>=24?"high":"medium",
      title:r.title,
      detail:(r.tier==="tier_c"?"Tier C · ":"")+
        (deferredFuture?"Deferred — review "+fmtDate(r.deferred_until)
          :"Pending "+fmtAge(age||0)),
      owner:"Alex",nextAction:"Decide in Decision Inbox (approve / reject / note / defer)",
      ageMs:age,dueAt:r.due_at||r.deferred_until||null,href:"#/decisions"});
  }
  /* Blockers */
  for(const b of D.blockers||[]){
    if(b.status!=="OPEN") continue;
    const due=b.next_action_at?new Date(b.next_action_at).getTime():NaN;
    if(!isNaN(due)&&due<now){
      const over=now-due;
      push({id:"blocker:"+(b.tenant_id&&b.tenant_id!=="adiba"?b.tenant_id+":":"")+b.blocker_key,
        tenant_id:b.tenant_id||null,kind:"blocker-overdue",
        severity:over>24*3600*1000?"critical":"high",title:b.title,
        detail:`Next action overdue by ${fmtAge(over)}`+
          (b.escalation_step?" · escalation: "+b.escalation_step:""),
        owner:b.owner||"Adiba",
        nextAction:b.next_action||"Set next action + deadline (never-give-up record)",
        ageMs:ageOf(b.opened_at),dueAt:b.next_action_at,
        taskKey:b.task_key||null,href:"#/blockers"});
    }else if(isNaN(due)){
      push({id:"blocker:"+(b.tenant_id&&b.tenant_id!=="adiba"?b.tenant_id+":":"")+b.blocker_key,
        tenant_id:b.tenant_id||null,kind:"blocker-no-deadline",
        severity:"medium",title:b.title,
        detail:"Open blocker without a next-action deadline — overdue cannot be judged",
        owner:b.owner||"Adiba",
        nextAction:b.next_action||"Set next action + deadline (never-give-up record)",
        ageMs:ageOf(b.opened_at),dueAt:null,
        taskKey:b.task_key||null,href:"#/blockers"});
    }
  }
  /* Canonical team queue >3: actionable queue (Waiting/Planning,
     Ready+alarm excluded; Awaiting Approval justified wait —
     queue alarm ফোলায় না) — Home/Teams/Live Overview-এর হুবহু
     একই সংজ্ঞা (Alex 03:59 + 04:32)। Aggregate
     actionable_queue_tasks দিয়ে, capped window নয়। */
  const queueByTeam={};
  const statRows=(D.team_work_stats||[]).filter(r=>
    r&&r.canonical_team&&r.actionable_queue_tasks!=null&&
    aggInView(D,r));
  if(statRows.length){
    for(const r of statRows){
      const key=r.team_id||("name:"+r.canonical_team);
      const g=queueByTeam[key]=queueByTeam[key]||
        {name:r.canonical_team,tasks:[],count:0,oldestCreated:null};
      g.count+=Number(r.actionable_queue_tasks)||0;
      const ms=Date.parse(
        r.oldest_actionable_queue_created_at||"");
      if(Number.isFinite(ms)&&(g.oldestCreated===null||ms<g.oldestCreated))
        g.oldestCreated=ms;
    }
    for(const t of tasks) if(isQueueTask(t)){
      const g=queueByTeam[t.team_id||("name:"+teamNameOf(t))];
      if(g) g.tasks.push(t);
    }
  }else for(const t of tasks){
    if(!isQueueTask(t)) continue;
    const key=t.team_id||("name:"+teamNameOf(t));
    queueByTeam[key]=queueByTeam[key]||{name:teamNameOf(t),tasks:[]};
    queueByTeam[key].tasks.push(t);
  }
  for(const [key,g] of Object.entries(queueByTeam)){
    const n=g.count!=null?g.count:g.tasks.length;
    if(n<=3) continue;
    const oldest=g.oldestCreated!=null
      ?Math.max(0,now-g.oldestCreated)
      :oldestQueueAgeMs(g.tasks,now);
    push({id:"queue:"+key,kind:"queue",
      severity:n>4?"critical":"high",
      title:`${displayTeamName(g.name)}: queue ${n} waiting/planning`,
      detail:(n>4?"Urgent alarm (>4)":"Alarm (>3) — Routing v2")+
        " · Ready backlog excluded"+
        (oldest!=null?" · oldest waiting "+fmtAge(oldest):""),
      owner:key==="alex-owner"?"Adiba":"HR Coordination",
      nextAction:key==="alex-owner"
        ?"Triage Alex decisions so the owner queue returns to ≤3"
        :"Replica/acknowledge or re-route — queue must return to ≤3",
      ageMs:oldest==null?null:oldest,dueAt:null,href:"#/team"});
  }
  /* Decision acknowledgement */
  const reqByKey={};
  for(const r of D.decision_requests||[]) reqByKey[r.request_key]=r;
  for(const r of D.decision_responses||[]){
    if(r.acknowledged_at) continue;
    const req=reqByKey[r.request_key];
    push({id:"unack:"+r.request_key,kind:"decision-unack",severity:"high",
      title:"Decision not yet acknowledged: "+((req&&req.title)||r.request_key),
      detail:"Verdict: "+(r.verdict||"—")+" — dispatch may be waiting on this",
      owner:"Adiba",nextAction:"Acknowledge + dispatch the decision",
      ageMs:ageOf(r.decided_at),dueAt:null,href:"#/decisions"});
  }
  /* Devices offline / stale / unknown */
  if(Array.isArray(D.device_metrics)){
    if(!D.device_metrics.length)
      push({id:"device:unknown",kind:"device-unknown",severity:"medium",
        title:"Device metrics UNKNOWN — collector has not reported",
        detail:"Offline/stale cannot be judged without metrics",
        owner:"Monitoring",nextAction:"Check the device metrics collector",
        ageMs:null,dueAt:null,href:"#/devices"});
    for(const m of D.device_metrics){
      const age=ageOf(m.checked_at);
      if(!m.online)
        push({id:"device:"+m.device_key,kind:"device-offline",
          severity:m.device_key==="new_vps"?"critical":
            m.device_key==="pc"?"medium":"high",
          title:`${m.label||m.device_key} offline`,
          detail:(m.note?m.note+" · ":"")+"last check "+(age==null?"UNKNOWN":fmtAge(age)+" ago"),
          owner:"DevOps & Infrastructure",
          nextAction:m.device_key==="pc"
            ?"Check PC/tunnel — work re-routes to VPS meanwhile (PC is not critical path)"
            :"Check device + re-route work to a healthy device",
          ageMs:age,dueAt:null,href:"#/devices"});
      else if(age!=null&&age>180000)
        push({id:"device:"+m.device_key,kind:"device-stale",
          severity:age>3600000?"high":"medium",
          title:`${m.label||m.device_key} metrics stale`,
          detail:"Last check "+fmtAge(age)+" ago (collector runs every minute)",
          owner:"DevOps & Infrastructure",
          nextAction:"Check the collector on this device",
          ageMs:age,dueAt:null,href:"#/devices"});
    }
  }
  /* Mentor gate due date passed (latest row per mentor only) */
  const mentorIds=[...new Set((D.mentor_gates||[]).map(g=>g.mentor_id))];
  for(const mid of mentorIds){
    const g=mentorGateFor(D,mid);
    if(!g||!g.due_at||new Date(g.due_at).getTime()>=now) continue;
    const sk=spaceKeyForMentorId(mid);
    push({id:"mentor-gate:"+mid,kind:"mentor-gate-overdue",
      severity:now-new Date(g.due_at).getTime()>24*3600*1000?"high":"medium",
      title:`${mentorDisplayLabel(mid,g.mentor_name||mid)} gate overdue: ${g.gate||g.stage||"gate"}`,
      detail:"Verdict: "+String(g.verdict||"UNKNOWN").replace(/_/g," "),
      owner:displayOwnerName(g.owner_team||g.owner_team_key||"Mama"),
      nextAction:g.next_action||"Update the mentor gate record with next action",
      ageMs:ageOf(g.updated_at),dueAt:g.due_at,
      href:sk?"#/project/"+sk+"/overview":"#/alerts"});
  }
  /* Lifecycle state (migration 0010; Alex 2026-12-05 18:15 fix):
     acknowledged item active count/bell/Home থেকে বেরিয়ে যায়
     (আগে ack হলেও count কমত না — সেটাই bug ছিল), কিন্তু
     মুছে যায় না: Needs Action page-এর Acknowledged section-এ
     Undo ackসহ থাকে। Snoozed মেয়াদ পর্যন্ত বাদ, মেয়াদ শেষে
     নিজে ফেরত। Critical snooze UI দেয় না। */
  const stateById={};
  for(const a of D.attention_actions||[]) stateById[a.item_id]=a;
  for(const it of items){
    const a=stateById[it.id];
    it.acknowledgedAt=a&&a.acknowledged_at||null;
    it.acknowledgedBy=a&&a.acknowledged_by||null;
    it.snoozedUntil=a&&a.snoozed_until||null;
    it.snoozed=!!(it.snoozedUntil&&
      new Date(it.snoozedUntil).getTime()>now);
  }
  items.sort((a,b)=>SEV_RANK[a.severity]-SEV_RANK[b.severity]||
    (b.ageMs||0)-(a.ageMs||0));
  return items.filter(it=>
    (includeSnoozed||!it.snoozed)&&
    (includeAcknowledged||!it.acknowledgedAt||it.snoozed));
}
function snoozedAttention(D, now){
  return attentionQueue(D,now,
    {includeSnoozed:true,includeAcknowledged:true})
    .filter(it=>it.snoozed);
}
function acknowledgedAttention(D, now){
  return attentionQueue(D,now,{includeAcknowledged:true})
    .filter(it=>it.acknowledgedAt&&!it.snoozed);
}
/* Back-compat wrapper: daily report / alignment read the same queue. */
function computeAlerts(D, now){
  return attentionQueue(D,now).map(it=>({
    level:it.severity==="medium"?"warn":"bad",kind:it.kind,
    text:`${it.title} — owner: ${it.owner}; next: ${it.nextAction}`}));
}
/* Count truth (Alex 2026-12-06 02:29 + 04:32): headline count
   কখনো capped tasks payload (per-tenant 500) থেকে নয়, আর সব
   surface একই এক aggregate থেকে — backend headline_counts
   (tenant প্রতি এক row, cap-proof, Dhaka তারিখ)। team_work_stats
   per-team detail-এর জন্য; headline না থাকলে (fixture/পুরনো
   payload) team_work_stats যোগ, তাও না থাকলে payload fallback।
   waiting = actionable queue (পাওয়া+planning); awaiting =
   অনুমোদন-অপেক্ষা justified wait — দুটো কখনো এক label-এ নয়। */
/* WIP cap (Alex 2026-12-06 04:49 utilization allocation):
   transitional 40, স্থিতিশীল লক্ষ্য 24। exports block-এর আগে
   সংজ্ঞা — const TDZ এড়াতে। */
const WIP_CAP_TRANSITIONAL=40, WIP_CAP_TARGET=24;
function boardTotals(D){
  const view=D&&D.tenant_view!=null?String(D.tenant_view):null;
  const inView=r=>!view||view==="all"||
    String((r&&r.tenant_id)??"")===view;
  const sumOf=rows=>key=>{ let t=0,seen=false;
    for(const r of rows){ if(!r||!inView(r)) continue;
      const n=Number(r[key]);
      if(r[key]!=null&&Number.isFinite(n)){ t+=n; seen=true; } }
    return seen?t:null; };
  const head=(D&&D.headline_counts)||[];
  const team=(D&&D.team_work_stats)||[];
  const hs=sumOf(head), ts=sumOf(team);
  /* Age = max, যোগ নয় (all-view-তেও oldest হুবহু সত্য)। */
  const maxOf=rows=>key=>{ let m=null;
    for(const r of rows){ if(!r||!inView(r)) continue;
      const n=Number(r[key]);
      if(r[key]!=null&&Number.isFinite(n)&&(m===null||n>m)) m=n; }
    return m; };
  const hm=maxOf(head), tm=maxOf(team);
  /* Percentile merge সতর্কতা (2026-12-06 boardTotals p50/p95):
     p50/p95 যোগ/max-merge করলে সঠিক merged percentile হয় না।
     headline_counts tenant-স্তরের সঠিক percentile_disc মান —
     in-view-তে ঠিক একটা non-null row থাকলেই সেটা হুবহু মোট
     percentile (বাকি tenant/team-এ verification ০); একাধিক
     non-null হলে merged মান aggregate থেকে জানা যায় না =
     null/UNKNOWN, max সাজিয়ে সত্য বলা নয়। headline না
     থাকলে team_work_stats-এও একই এক-row নিয়ম fallback। */
  const pctOf=rows=>key=>{
    const vals=[];
    for(const r of rows){ if(!r||!inView(r)) continue;
      const n=Number(r[key]);
      if(r[key]!=null&&Number.isFinite(n)) vals.push(n); }
    return vals.length===1?vals[0]:null; };
  const hp=pctOf(head), tp=pctOf(team);
  /* headline-এ column থাকলে headline-ই authoritative (multi-
     tenant-এ null মানেই UNKNOWN, team fallback দিয়ে ভরাট নয়);
     column-ই না থাকলে (পুরনো payload) তবেই team fallback। */
  const pctPick=key=>head.some(r=>r&&inView(r)&&key in r)
    ?hp(key):tp(key);
  const pick=(a,b)=>a!==null&&a!==undefined?a:b;
  const total=pick(hs("total_tasks"),ts("total_tasks"));
  if(total===null) return null;
  const waiting=pick(hs("actionable_queue_tasks"),
    ts("actionable_queue_tasks"));
  const queueAll=pick(hs("queue_tasks"),ts("queue_tasks"));
  return {total,
    running:pick(hs("running_count"),ts("running_count")),
    verify:pick(hs("verification_count"),ts("verification_count")),
    done:pick(hs("done_count"),ts("done_count")),
    doneToday:pick(hs("done_today"),ts("delivered_today")),
    incomingToday:pick(hs("incoming_today"),
      ts("incoming_today")),
    blocked:pick(hs("blocked_count"),ts("blocked_count")),
    parked:pick(hs("parked_count"),ts("parked_count")),
    ready:pick(hs("ready_count"),ts("ready_count")),
    mentorReady:pick(hs("mentor_ready_count"),
      ts("mentor_ready_count")),
    alarm:pick(hs("alarm_tasks"),ts("alarm_tasks")),
    waiting,
    awaiting:(waiting!==null&&queueAll!==null)
      ?queueAll-waiting:null,
    justifiedWait:pick(hs("justified_wait_tasks"),
      ts("justified_wait_tasks")),
    mamaOpen:pick(hs("mama_open_count"),ts("mama_open_count")),
    recurringActive:pick(hs("recurring_active_count"),
      ts("recurring_active_count")),
    /* Utilization KPI headline (Alex 2026-12-06 04:49): verification
       oldest age headline_counts aggregate থেকেই (verification_
       age_check.py-র একই সংজ্ঞা); না থাকলে team aggregate max,
       তাও না থাকলে null = UNKNOWN, বানানো নয়। */
    verificationOldestAgeSeconds:pick(
      hm("verification_oldest_age_seconds"),
      tm("verification_oldest_age_seconds")),
    verificationP50AgeSeconds:
      pctPick("verification_p50_age_seconds"),
    verificationP95AgeSeconds:
      pctPick("verification_p95_age_seconds")};
}
/* Aggregate row tenant-view অনুযায়ী (indexing audit B): একই
   in-view নিয়ম সব surface-এ — slug view-তে শুধু ওই tenant,
   all view-তে যোগ। */
function aggInView(D,r){
  const view=D&&D.tenant_view!=null?String(D.tenant_view):null;
  return !view||view==="all"||
    String((r&&r.tenant_id)??"")===view;
}
function projectAggFor(D,spaceKey){
  const rows=(D.tenant_projects||[]).filter(p=>
    p.space_key===spaceKey&&aggInView(D,p)&&p.tasks_total!=null);
  if(!rows.length) return null;
  const sum=key=>rows.some(p=>p[key]!=null)
    ?rows.reduce((a,p)=>a+(Number(p[key])||0),0):null;
  return {total:sum("tasks_total"),done:sum("tasks_done"),
    running:sum("tasks_running"),blocked:sum("tasks_blocked"),
    queue:sum("tasks_queue"),open:sum("tasks_open"),
    verification:sum("tasks_verification"),
    parked:sum("tasks_parked"),stale:sum("tasks_stale"),
    receiptLess:sum("tasks_receipt_less"),
    mamaWaiting:sum("tasks_mama_waiting")};
}
/* Perf (review loop): kpis(D) এক render-এ ~17 বার (shell badge +
   page section) পুরো task list scan করত। nowMs ছাড়া call একই
   synchronous pass-এ একই D-র জন্য একবারই হিসাব — microtask-এ
   memo clear, তাই live data/দিন বদলে কখনো stale নয়। Caller-রা
   result mutate করে না (audit: কোনো k.x= assignment নেই)। */
let kpisMemo=null;
function kpis(D,nowMs){
  if(nowMs!==undefined||!D) return kpisCompute(D,nowMs);
  if(kpisMemo&&kpisMemo.D===D) return kpisMemo.v;
  const v=kpisCompute(D);
  if(!kpisMemo) queueMicrotask(()=>{ kpisMemo=null; });
  kpisMemo={D,v};
  return v;
}
function kpisCompute(D,nowMs){
  const tasks=D.tasks||[];
  const by=countBy(tasks,"status");
  /* Ready (is_ready, 0050) is prepared backlog, not queue:
     waiting excludes it everywhere (Home pipeline, chips, hero)
     and ready carries its own count — same split as Kanban. */
  const ready=tasks.filter(isReadyTask).length;
  const agg=boardTotals(D);
  const pick=(a,b)=>a!==null&&a!==undefined?a:b;
  const todayDhaka=typeof ovDhakaDay==="function"
    ?ovDhakaDay(new Date(nowMs||Date.now()).toISOString()):null;
  const doneTodayPayload=tasks.filter(t=>t.status==="সম্পন্ন"&&
    t.completed_at&&todayDhaka&&
    ovDhakaDay(t.completed_at)===todayDhaka).length;
  const incomingTodayPayload=tasks.filter(t=>t.created_at&&
    todayDhaka&&ovDhakaDay(t.created_at)===todayDhaka).length;
  return {total:pick(agg&&agg.total,tasks.length), by,
    running:pick(agg&&agg.running,by["চলছে"]||0),
    verify:pick(agg&&agg.verify,by["verification"]||0),
    done:pick(agg&&agg.done,by["সম্পন্ন"]||0),
    doneToday:pick(agg&&agg.doneToday,doneTodayPayload),
    incomingToday:pick(agg&&agg.incomingToday,
      incomingTodayPayload),
    /* Mama gate সংজ্ঞা একটাই সব surface-এ (indexing audit B):
       gate mama + mama_then_alex, open status — backend
       mama_open_count একই সংজ্ঞা, payload fallback-ও তাই। */
    mamaOpen:pick(agg&&agg.mamaOpen,
      tasks.filter(t=>["mama","mama_then_alex"].includes(t.gate)&&
        OPEN_STATUSES.includes(t.status)).length),
    alarm:pick(agg&&agg.alarm,
      tasks.filter(t=>WAITING_STATUSES.includes(t.status)&&
        isAlarmTask(t)).length),
    hasAggregate:!!agg,
    blocked:pick(agg&&agg.blocked,by["blocked"]||0),
    parked:pick(agg&&agg.parked,by["parked"]||0),
    ready:pick(agg&&agg.ready,ready),
    /* Mentor-ready (idle1054 backend equivalence): aggregate-
       only, payload fallback বানানো নয় — না থাকলে null =
       UNKNOWN surface-এ সৎভাবে। */
    mentorReady:agg?agg.mentorReady:null,
    waiting:pick(agg&&agg.waiting,
      tasks.filter(isQueueTask).length), /* actionable queue */
    awaiting:pick(agg&&agg.awaiting,
      tasks.filter(isAwaitingTask).length),
    justifiedWait:pick(agg&&agg.justifiedWait,
      tasks.filter(t=>["অনুমোদন-অপেক্ষা","blocked","parked"]
        .includes(t.status)&&!isReadyTask(t)&&
        !isAlarmTask(t)).length),
    recurringActive:agg?agg.recurringActive:null,
    /* R10: decisions/blockers aggregate count (capped list নয়) */
    decisionsPending:pick((D.counts||[])[0]&&
      (D.counts[0].decisions_pending!=null
        ?Number(D.counts[0].decisions_pending):null),
      (D.decision_requests||[])
        .filter(r=>["pending","deferred"].includes(r.status)).length),
    openBlockers:pick((D.counts||[])[0]&&
      (D.counts[0].open_blockers!=null
        ?Number(D.counts[0].open_blockers):null),
      (D.blockers||[]).filter(b=>b.status==="OPEN").length)};
}
/* Ready vs Mentor-ready (2026-12-06): Ready = সব prepared
   backlog (is_ready); Mentor-ready = শুধু Mentor 01/02/03
   chain auto-permitted (gate none, allowlisted prep, Tier C/
   Mama hold নয় — backend mentor_ready_count, chain classify
   equivalence idle1054)। তফাত = non-mentor Ready অথবা held
   mentor কাজ; এক surface-এ কারণসহ compact English note। */
function mentorReadyNote(k){
  const m=k?k.mentorReady:null, r=k?num(k.ready):0;
  if(m===null||m===undefined) return "Mentor-ready UNKNOWN";
  if(m===r) return "Mentor-ready "+m+" (all Ready)";
  if(m<r) return "Mentor-ready "+m+" of "+r+" Ready \u00b7 "
    +(r-m)+" non-mentor/held";
  return "Mentor-ready "+m+" \u00b7 Ready "+r
    +" (chain-only "+(m-r)+")";
}
function mentorReadySpan(k){
  return `<span title="Ready = all prepared backlog (is_ready). `
    +`Mentor-ready = Mentor 01/02/03 chain auto-permitted only `
    +`(gate none, allowlisted prep, no Tier C/Mama hold). `
    +`Difference = non-mentor Ready or held mentor work.">`
    +esc(mentorReadyNote(k))+"</span>";
}
function donutSVG(parts, size){
  size=size||150;
  const total=parts.reduce((a,p)=>a+p.value,0);
  const r=54, c=2*Math.PI*r;
  if(!total) return `<svg width="${size}" height="${size}" viewBox="0 0 140 140">
    <circle cx="70" cy="70" r="${r}" fill="none" stroke="#eef0f6" stroke-width="18"/>
    <text x="70" y="76" text-anchor="middle" font-size="15" font-weight="800">0</text></svg>`;
  let off=0, segs="";
  for(const p of parts){
    if(!p.value) continue;
    const len=c*p.value/total;
    segs+=`<circle cx="70" cy="70" r="${r}" fill="none" stroke="${p.color}"
      stroke-width="18" stroke-dasharray="${len} ${c-len}"
      stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"/>`;
    off+=len;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 140 140">${segs}
    <text x="70" y="68" text-anchor="middle" font-size="22" font-weight="800">${total}</text>
    <text x="70" y="88" text-anchor="middle" font-size="11" fill="#7a8499">total tasks</text></svg>`;
}
function dailyReportText(D){
  const k=kpis(D), alerts=computeAlerts(D);
  const lines=[];
  lines.push("Adiba Daily Board draft — "+new Date().toLocaleDateString("en-GB",
    {timeZone:"Asia/Dhaka",day:"numeric",month:"long",year:"numeric"}));
  lines.push(`Total tasks ${k.total} | running ${k.running} | verification ${k.verify} | done ${k.done} | blocked ${k.blocked} | ${parkedBreakdownText(parkedBreakdownFor(D))}`);
  lines.push(`Alex decisions pending: ${k.decisionsPending} | open blockers: ${k.openBlockers}`);
  lines.push("");
  lines.push("Running tasks:");
  for(const t of (D.tasks||[]).filter(t=>t.status==="চলছে"))
    lines.push(`- ${t.title} (${displayTeamName(teamNameOf(t))}, ${t.device||"?"}, ${t.progress_pct}%)`);
  lines.push("");
  lines.push("Pending decision:");
  for(const r of (D.decision_requests||[]).filter(r=>["pending","deferred"].includes(r.status)))
    lines.push(`- ${r.title} [${r.status}]`);
  lines.push("");
  lines.push("Alerts:");
  if(!alerts.length) lines.push("- none");
  for(const a of alerts) lines.push("- "+a.text);
  const agg=(D.journal_agg||[])[0]||{};
  lines.push("");
  lines.push(`Trading journal: ${agg.trades||0} trade, net ${fmtMoney(agg.net_pnl||0)} (Demo profit is not real income)`);
  return lines.join("\n");
}
/* Done columns (Alex 2026-12-05 18:17): recent 10 only, older work
   behind Show more. Kanban and Mama Queue share this exact behaviour;
   total count stays in the column badge, expansion survives SSE. */
const DONE_PAGE_SIZE=10;
function doneTaskTime(t){
  for(const field of ["completed_at","updated_at","created_at"]){
    const ms=Date.parse(t&&t[field]||"");
    if(Number.isFinite(ms)) return ms;
  }
  return 0;
}
function sortDoneTasks(tasks){
  return [...(tasks||[])].sort((a,b)=>
    doneTaskTime(b)-doneTaskTime(a)||
    String(a.task_key||"").localeCompare(String(b.task_key||"")));
}
function nextDoneVisibleCount(current,total){
  const shown=Math.max(DONE_PAGE_SIZE,num(current)||DONE_PAGE_SIZE);
  return shown>=num(total)?DONE_PAGE_SIZE
    :Math.max(DONE_PAGE_SIZE,Math.min(num(total),shown+DONE_PAGE_SIZE));
}
function doneContextKey(board){
  if(board!=="kanban") return JSON.stringify(["mama",state.tenantView]);
  const f=state.kanbanFilter;
  return JSON.stringify(
    ["kanban",state.tenantView,f.project,f.team,f.device,f.gate]);
}
/* Perf O1 (review loop 2026-12-07): বড় column (Running 84,
   Blocked 166 card) পুরোটা render-এ kanban 8.5k DOM node, route
   বদলে ~100ms। Done column-এর একই pattern: প্রথম KCOL_PAGE_SIZE
   card (payload order = সর্বশেষ update আগে), তারপর "Show N more";
   badge সংখ্যা আগের মতোই পুরো total। Expansion per column+filter
   state-এ থাকে, তাই live re-render-এ খোলা column বন্ধ হয় না। */
const KCOL_PAGE_SIZE=40;
function nextKcolVisibleCount(current,total){
  const shown=Math.max(KCOL_PAGE_SIZE,num(current)||KCOL_PAGE_SIZE);
  return shown>=num(total)?KCOL_PAGE_SIZE
    :Math.min(num(total),shown+KCOL_PAGE_SIZE*2);
}
function kanbanColumnCardsHtml(col,items,pool){
  const total=items.length;
  const context=JSON.stringify([col,doneContextKey("kanban")]);
  if(total<=KCOL_PAGE_SIZE)
    return items.map(t=>taskCard(t,pool)).join("");
  const visible=Math.min(total,Math.max(KCOL_PAGE_SIZE,
    num(state.kcolVisible[context])||KCOL_PAGE_SIZE));
  const remaining=total-visible;
  const nextCount=Math.min(KCOL_PAGE_SIZE*2,remaining);
  const label=remaining?`Show ${nextCount} more`:"Show less";
  const detail=remaining?`${remaining} hidden`:`first ${KCOL_PAGE_SIZE} only`;
  const id=`kcol-cards-${col}`;
  return `<div class="kcol-cards" id="${id}">${items.slice(0,visible)
      .map(t=>taskCard(t,pool)).join("")}</div>
    <div class="done-more kcol-more" data-kcol-total="${total}">
      <div class="done-more-meta" aria-live="polite">Showing ${visible} of ${total} · latest first</div>
      <button type="button" class="done-more-btn"
        data-kcol-more="${esc(col)}" data-kcol-context="${esc(context)}"
        data-kcol-total="${total}" aria-expanded="${visible>KCOL_PAGE_SIZE}"
        aria-controls="${id}"
        aria-label="${label} tasks, ${detail}. Showing ${visible} of ${total}">
        <span>${label}</span><span class="done-more-older">${detail}</span>
        ${icon(remaining?"chevronDown":"chevronUp")}
      </button>
    </div>`;
}
function doneColumnHtml(board,items){
  const sorted=sortDoneTasks(items);
  const total=sorted.length;
  const context=doneContextKey(board);
  const requested=Math.max(DONE_PAGE_SIZE,
    num(state.doneVisible[context])||DONE_PAGE_SIZE);
  const visible=Math.min(total,requested);
  const cards=sorted.slice(0,visible).map(taskCard).join("");
  if(!total) return '<p class="muted small done-empty">No done tasks yet.</p>';
  if(total<=DONE_PAGE_SIZE)
    return `<div class="done-cards" id="done-cards-${board}">${cards}</div>`;
  const remaining=total-visible;
  const expanded=visible>DONE_PAGE_SIZE;
  const nextCount=Math.min(DONE_PAGE_SIZE,remaining);
  const label=remaining?`Show ${nextCount} more`:"Show less";
  const detail=remaining?`${remaining} older`:"recent 10 only";
  return `<div class="done-cards" id="done-cards-${board}">${cards}</div>
    <div class="done-more" data-done-total="${total}">
      <div class="done-more-meta" aria-live="polite">Showing ${visible} of ${total} · recent first</div>
      <button type="button" id="done-more-${board}" class="done-more-btn"
        data-done-more="${board}"
        data-done-context="${esc(context)}" data-done-total="${total}"
        aria-expanded="${expanded}" aria-controls="done-cards-${board}"
        aria-label="${label} done tasks, ${detail}. Showing ${visible} of ${total} done tasks">
        <span>${label}</span><span class="done-more-older">${detail}</span>
        ${icon(remaining?"chevronDown":"chevronUp")}
      </button>
    </div>`;
}
if(typeof module!=="undefined" && module.exports){
  module.exports={regionUnchanged,markDirtyRegions,avatarUse,flushAvatarSprite,AVATAR_SPRITE,wheelZoom,bindWheelZooms,fmtWith,intlFmt,pageTimeline,nextTimelineVisible,kanbanColumnCardsHtml,nextKcolVisibleCount,KCOL_PAGE_SIZE,esc,num,fmtMoney,ago,computeAlerts,kpis,donutSVG,
    dailyReportText,mentorIdForSpace,isMentorSpaceKey,spaceKeyForMentorId,mentorDisplayLabel,displaySpaceName,displayTeamName,displayOwnerName,displayChatAgentName,displayChatThreadName,spaceKind,groupedSpaces,countBy,STATUS_META,OPEN_STATUSES,
    isStaleTask,isNoPickupTask,pickupFlag,isSpawnLessTask,spawnFlag,boardTruth,boardTruthCard,decisionAge,fmtAge,attentionQueue,snoozedAttention,
    acknowledgedAttention,
    mentorGateFor,teamNameOf,attentionRow,pageSettings,pageAlerts,
    attentionListHtml,attentionVisibleCount,nextAttentionVisible,
    hourlyNewTasks,hourlyNewTasksCard,hourlyLabel,pageHome,homeAnalytics,
    kpiAnalyticsHtml,statusFunnelHtml,flowHealthHtml,teamThroughputRows,teamThroughputHtml,hourlyPeakData,hourlyPeakHtml,mentorAnalyticsRows,mentorProgressHtml,
    utilizationKpiHeadlineHtml,WIP_CAP_TRANSITIONAL,WIP_CAP_TARGET,
    hourlyCompletedTasks,hourlyCompletedCard,hourlyDurationHtml,
    pageTrading,pfOf,winRateOf,equityCurve,todayStrip,paletteItems,taskModal,
    currentAgent,agentSwitcherHtml,tenantLabel,tenantAdminHtml,notifBellHtml,chatStripHtml,isReadOnlyView,
    tenantWork,tenantPanelHtml,tenantScopeNoteHtml,pageAgents,
    decisionSlideItems,decisionSlideHtml,
    pageEvidence,performanceCardHtml,evidenceStateForTest,
    pageKpi,kpiStateForTest,kpiDur,kpiPct,
    ROADMAP_STAGES,roadmapStageIndex,mentorProjectSummary,
    ROADMAP_DESTINATION,roadmapNextWorks,roadmapVisibility,
    roadmapVisibilityHtml,roadmapVisibilityStripHtml,
    pageNextMoves,nextMovesStateForTest,pageAdibaKanban,
    adibaKanbanStateForTest,
    projectRecommendation,projectRunningTeams,projectRunningHtml,
    runningByTeam,runningByTeamHtml,queueLevelOf,scheduledByTeam,scheduledHtml,
    overviewTeams,overviewProjects,overviewPanelHtml,ovDur,taskProjectSpaceKey,mentorSpaceKeyForTeamId,canonicalTeams,teamWorkState,overviewOpenForViewport,
    clampPanelWidth,panelResizeHandleHtml,
    pageProjects,pageKanban,pageOrg,pageMama,mamaBreakdown,pageDevices,devicePcts,
    DONE_PAGE_SIZE,sortDoneTasks,nextDoneVisibleCount,doneColumnHtml,
    doneContextKey,state,ACTIVE_STATUSES,taskStartMs,fmtStopwatch,
    stopwatchHtml,tickStopwatches,taskCard,taskTable,
    WAITING_STATUSES,isReadyTask,isQueueTask,isAwaitingTask,isAlarmTask,progressClockMs,oldestQueueAgeMs,pageTeam,boardTotals,mobileAppHead,mentorReadyNote,mentorReadySpan,kpis,
    isRecurringTask,recurringBadgeHtml,
    waitingAgeHtml,isStandingTask,standingBadgeHtml,PARKED_REASONS,
    parkedReason,parkedReasonBadgeHtml,parkedBreakdown,
    parkedBreakdownFor,parkedBreakdownHtml,parkedBreakdownText,
    pageBlockers,donutParts,attentionTasks,
    kanbanModeToggleHtml,kanbanCanvasWidth};
}

/* ---------- shared render bits ---------- */
function taskTags(t, pool){
  let h="";
  h+=tenantBadge(t);
  if(t.space) h+=`<span class="pill team" title="${esc(mentorDisplayLabel(t.space,t.space))}">${esc(mentorDisplayLabel(t.space,t.space))}</span>`;
  if(t.canonical_team||t.assignee_team) h+=`<span class="pill team" title="${esc(displayTeamName(teamNameOf(t)))}">${esc(displayTeamName(teamNameOf(t)))}</span>`;
  if(t.device) h+=`<span class="pill device">${esc(DEVICE_LABEL[t.device]||t.device)}</span>`;
  if(t.gate && t.gate!=="none")
    h+=`<span class="pill gate">${t.gate==="mama"?"Mama gate":t.gate==="alex_tier_c"?"Tier C · Alex":"Mama→Alex"}</span>`;
  if(t.priority==="urgent") h+=`<span class="pill urgent">URGENT</span>`;
  else if(t.priority==="high") h+=`<span class="pill high">High</span>`;
  if(num(t.open_blockers)>0) h+=`<span class="pill blocked">${icon("ban")} ${t.open_blockers} blocker</span>`;
  if(num(t.receipts)>0) h+=`<span class="pill verify">${icon("receipt")} receipt ${t.receipts}</span>`;
  if(isAlarmTask(t)) h+=`<span class="pill blocked" title="Alarm-class system task (${esc(t.trigger_type||"stale escalation")}) — not counted in the work queue; sweep-exempt until the owner decides">${icon("siren")} ALARM · not queue</span>`;
  if(isReadyTask(t)) h+=`<span class="pill ready" title="Ready backlog — prepared work, not queue; dispatch when a driver is assigned">${icon("check")} Ready (প্রস্তুত)</span>`;
  /* Standing badge renders once via stopwatchHtml (clock row);
     here only the parked-reason badge, to avoid a double badge. */
  h+=parkedReasonBadgeHtml(t,pool);
  h+=originBadgeHtml(t);
  return `<div class="tagrow">${h}</div>`;
}

/* ---------- Kanban two modes (Alex 2026-12-06) ----------
   Normal = large canvas, unlimited down + left/right scroll.
   Interactive = Organization-Tree/n8n viewport: drag pan,
   wheel/pinch/button/keyboard zoom, Fit/Reset. One column/card
   renderer for both; view state lives outside render() so SSE
   updates never reset Alex's pan/zoom position. */
const kanbanView={x:16,y:16,k:0.58,init:false};
let kanbanDragMovedAt=0;
function kanbanCanvasWidth(cols){
  const comfy=state.kanbanDensity==="comfortable";
  if(!cols) return comfy?2248:1992; /* main Kanban width অপরিবর্তিত */
  /* Adiba Kanban: ৭ column × density width (320/360) + gap (12/16)
     + canvas padding — Fit zoom যেন পুরো board ধরে। */
  return cols*(comfy?360:320)+(cols-1)*(comfy?16:12)+4;
}
function kanbanApplyView(){
  const c=document.querySelector(".kanban-canvas");
  if(c) c.style.transform=
    `translate(${kanbanView.x}px,${kanbanView.y}px) scale(${kanbanView.k})`;
  const lbl=document.querySelector("[data-kanban-zoom-label]");
  if(lbl) lbl.textContent=Math.round(kanbanView.k*100)+"%";
}
function kanbanZoomAt(cx,cy,factor){
  const k2=Math.min(1.6,Math.max(0.12,kanbanView.k*factor));
  const scale=k2/kanbanView.k;
  kanbanView.x=cx-(cx-kanbanView.x)*scale;
  kanbanView.y=cy-(cy-kanbanView.y)*scale;
  kanbanView.k=k2; kanbanView.init=true; kanbanApplyView();
}
function kanbanFitView(){
  const vp=document.querySelector(".kanban-viewport");
  const c=document.querySelector(".kanban-canvas");
  if(!vp||!c) return;
  const w=c.offsetWidth||kanbanCanvasWidth();
  /* Columns are naturally very tall; fitting full height would
     shrink to the zoom floor and centre mid-board. Fit width and
     start at the top — pan down for the rest, like n8n. */
  const k=Math.min(1.6,Math.max(0.12,(vp.clientWidth-24)/w));
  kanbanView.k=k;
  kanbanView.x=Math.round((vp.clientWidth-w*k)/2);
  kanbanView.y=16;
  kanbanView.init=true; kanbanApplyView();
}
function kanbanModeToggleHtml(){
  const cur=state.kanbanMode==="interactive"?"interactive":"normal";
  const btn=(v,label)=>`<button type="button" class="density-btn${cur===v?" active":""}"
    data-kanban-mode="${v}" aria-pressed="${cur===v}">${label}</button>`;
  return `<span class="density-toggle" role="group" aria-label="Kanban board mode">
    <span class="density-label">Board</span>${btn("normal","Normal")}${btn("interactive","Interactive")}</span>`;
}
function taskCard(t, pool){
  const stale=isStaleTask(t);
  return `<div class="kcard${stale?" stale-card":""}${isReadyTask(t)?" ready-card":""}${isStandingTask(t)?" standing-card":""}" data-task="${esc(t.task_key)}" role="button" tabindex="0">
    <div class="t">${esc(t.title)}</div>
    ${stale?`<div class="tagrow">${staleFlag(t)}</div>`:""}
    ${isSpawnLessTask(t)?`<div class="tagrow">${spawnFlag(t)}</div>`:""}
    ${isNoPickupTask(t)?`<div class="tagrow">${pickupFlag(t)}</div>`:""}
    ${waitingAgeHtml(t)}
    <div class="small muted card-who">${avatarUse(t.assignee_agent||displayTeamName(teamNameOf(t)),"card-avatar")}<span class="card-who-name" title="${esc(t.assignee_agent||displayTeamName(teamNameOf(t)))}">${esc(t.assignee_agent||displayTeamName(teamNameOf(t)))}</span><span class="card-who-upd">· updated ${ago(t.updated_at)}</span></div>
    ${bar(t.progress_pct, t.status==="blocked"?"red":t.status==="সম্পন্ন"?"green":"")}
    <div class="small muted sw-row"><span>${t.progress_pct||0}%</span>${stopwatchHtml(t)}</div>${taskTags(t,pool)}</div>`;
}
function taskTable(tasks){
  if(!tasks.length) return emptyState("No tasks","Nothing in this list right now.");
  return `<div class="table-scroll"><table class="task-table"><thead><tr><th>Task</th><th>Status</th><th>Team / Device</th>
    <th>Progress</th><th>Updated</th></tr></thead><tbody>${
    tasks.map(t=>`<tr${isStaleTask(t)?' class="stale-row"':""}><td data-label="Task"><a href="#" data-task="${esc(t.task_key)}"><b>${esc(t.title)}</b></a>
      ${isStaleTask(t)?`<div class="tagrow">${staleFlag(t)}</div>`:""}
      ${isSpawnLessTask(t)?`<div class="tagrow">${spawnFlag(t)}</div>`:""}
      ${isNoPickupTask(t)?`<div class="tagrow">${pickupFlag(t)}</div>`:""}
      ${taskTags(t)}</td><td data-label="Status">${statusPill(t.status)}</td>
      <td data-label="Team / Device">${esc(displayTeamName(teamNameOf(t)))}<br><span class="muted small">${esc(DEVICE_LABEL[t.device]||t.device||"—")}</span></td>
      <td data-label="Progress" style="min-width:110px">${bar(t.progress_pct)}<span class="small muted">${t.progress_pct||0}%</span></td>
      <td data-label="Updated" class="small">${ago(t.updated_at)}${stopwatchHtml(t)?`<div>${stopwatchHtml(t)}</div>`:""}</td></tr>`).join("")}</tbody></table></div>`;
}
/* Perf (review loop): repeated list avatar inline SVG (~75 node,
   ৪KB; একই নামের duplicate gradient id) — chain feed 60 event-এ
   4.7k node। avatarUse: shared <symbol> sprite + <use> (Kanban-এর
   একই পথ), প্রতি row 3 node। */
function chainFeed(events, limit){
  const ev=(events||[]).slice(0,limit||30);
  if(!ev.length) return emptyState("No activity yet","Dispatches and handoffs will appear here in real time.");
  const evIcon={dispatch:""+icon("arrow")+"",handoff:""+icon("users")+"",submit:""+icon("send")+"",verify:""+icon("search")+"",report:""+icon("clipboard")+"",
    decision:""+icon("scale")+"",status_change:""+icon("refresh")+""};
  return `<ul class="feed">${ev.map(e=>`<li>
    <div class="rowflex">${avatarUse(e.from_actor)}<div>
      <b>${esc(e.from_actor)}</b> ${evIcon[e.event_type]||"•"} <b>${esc(e.to_actor)}</b>
      <span class="pill team">${esc(e.event_type)}</span>
      <div class="small muted">${esc(e.task_key)}${e.note?" · "+esc(e.note):""}</div>
      <div class="when">${fmtDate(e.occurred_at)} · ${ago(e.occurred_at)}</div>
    </div></div></li>`).join("")}</ul>`;
}
function decisionCard(r, D){
  const draft=state.drafts[r.request_key]||"";
  const opts=Array.isArray(r.options)?r.options:[];
  const busy=state.submitting[r.request_key];
  const age=decisionAge(r);
  const slaNote=age.level==="bad"?" · SLA 72h exceeded":age.level==="warn"?" · SLA 24h exceeded":"";
  return `<div class="card decision-card ${r.tier==="tier_c"?"urgent":""} sla-${age.level}" style="margin-bottom:16px">
    <div class="rowflex" style="justify-content:space-between;flex-wrap:wrap">
      <h2 style="margin:0">${esc(r.title)} ${tenantBadge(r)}</h2>
      <span>
        ${r.tier==="tier_c"?'<span class="pill urgent">Tier C</span>':""}
        <span class="pill sla-${age.level}" title="Pending age — yellow at 24h, red at 72h">${icon("clock")} ${esc(age.label)}${slaNote}</span>
        <span class="pill ${r.status==="deferred"?"wait":"plan"}">${r.status==="deferred"?"Deferred":"Pending"}</span>
      </span></div>
    <p class="small muted">Requested by ${esc(r.requested_by||"Adiba")} · ${ago(r.created_at)} · ${fmtDate(r.created_at)}
      ${r.task_key?` · Task: <a href="#" data-task="${esc(r.task_key)}">${esc(r.task_key)}</a>`:""}
      ${r.deferred_until&&r.status==="deferred"?` · Review again: ${fmtDate(r.deferred_until)}`:""}</p>
    ${r.context?`<p>${esc(r.context)}</p>`:""}
    ${opts.length?`<div class="optbox"><b>Option:</b><ul style="margin:6px 0;padding-left:20px">${
      opts.map(o=>`<li><b>${esc(o.key||"")}</b> ${esc(o.label||o)}</li>`).join("")}</ul></div>`:""}
    ${r.recommendation?`<div class="reco"><b>Adiba's recommendation:</b> ${esc(r.recommendation)}</div>`:""}
    ${r.risk_note?`<div class="risk"><b>Risk:</b> ${esc(r.risk_note)}</div>`:""}
    <label class="small" style="font-weight:700" for="note-${esc(r.request_key)}">Your decision / note (Boss)</label>
    <textarea id="note-${esc(r.request_key)}" data-draft="${esc(r.request_key)}"
      placeholder="Write your decision — for example: approve option A, scope limited to this task…">${esc(draft)}</textarea>
    <div class="btnrow">
      <button class="btn approve" data-decide="approve" data-key="${esc(r.request_key)}" ${busy?"disabled":""}>${icon("check")} Approve</button>
      <button class="btn reject" data-decide="reject" data-key="${esc(r.request_key)}" ${busy?"disabled":""}>${icon("x")} Reject</button>
      <button class="btn note" data-decide="note" data-key="${esc(r.request_key)}" ${busy?"disabled":""}>${icon("mail")} Send note only</button>
      <button class="btn defer" data-decide="defer" data-key="${esc(r.request_key)}" ${busy?"disabled":""}>${icon("clock")} Later</button>
    </div>
    <p class="small muted" style="margin-bottom:0">Sending moves pending → decision-given, with record, audit and a notification to Adiba.
    Approve does not mean trade — execution still passes the Tier C gate.</p>
  </div>`;
}

/* ---------- global pages ---------- */
/* Board Truth (P1): is the board itself telling the truth?
   Stale running/verification, gate packs without a receipt, and how
   many done tasks actually carry evidence. Live payload only. */
/* Needs Action (P0-3): the one list — Home card, bell and full page
   all render attentionQueue() rows, so they can never disagree. */
function attentionRow(it){
  const title=it.taskKey
    ?`<a href="#" data-task="${esc(it.taskKey)}"><b>${esc(it.title)}</b></a>`
    :`<a href="${esc(it.href||"#/alerts")}"><b>${esc(it.title)}</b></a>`;
  const acked=!!it.acknowledgedAt;
  const actions=it.snoozed
    ?`<button class="btn note att-btn" data-attention="clear"
        data-item="${esc(it.id)}">${icon("bell")} Unsnooze</button>`
    :`${acked
        ?`<button class="btn note att-btn" data-attention="clear"
            data-item="${esc(it.id)}">Undo ack</button>`
        :`<button class="btn note att-btn" data-attention="acknowledge"
            data-item="${esc(it.id)}">${icon("check")} Acknowledge</button>`}
      ${it.severity!=="critical"
        ?`<button class="btn defer att-btn" data-attention="snooze"
            data-hours="4" data-item="${esc(it.id)}">${icon("clock")} Snooze 4h</button>
          <button class="btn defer att-btn" data-attention="snooze"
            data-hours="24" data-item="${esc(it.id)}">${icon("clock")} Snooze 24h</button>`
        :`<span class="small muted" title="Critical items cannot be snoozed">no snooze (critical)</span>`}`;
  return `<div class="att-row sev-${it.severity}${acked?" att-acked":""}${it.snoozed?" att-snoozed":""}">
    <span class="pill sev-${it.severity}">${it.severity.toUpperCase()}</span>
    <div class="att-main"><div>${title}
      <span class="pill team">${esc(KIND_LABEL[it.kind]||it.kind)}</span>${tenantBadge(it)}
      ${acked?`<span class="pill verify">${icon("check")} Acknowledged${it.acknowledgedBy?" by "+esc(it.acknowledgedBy):""}</span>`:""}
      ${it.snoozed?`<span class="pill device">${icon("clock")} Snoozed until ${fmtDate(it.snoozedUntil)}</span>`:""}</div>
    ${it.detail?`<div class="small">${esc(it.detail)}</div>`:""}
    <div class="small muted">Owner: <b>${esc(displayOwnerName(it.owner))}</b> · Next: ${esc(it.nextAction)}
    ${it.ageMs!=null?` · age ${fmtAge(it.ageMs)}`:""}${it.dueAt?` · due ${fmtDate(it.dueAt)}`:""}</div>
    <div class="att-actions">${actions}</div>
    </div></div>`;
}
/* Needs Action paging (Claude review loop R30): Alerts page একসাথে
   195 row × 2-3 icon button = main-এ 4.1k node। প্রথম 40টা দেখানো
   হয়, কিন্তু critical কখনো লুকানো হয় না (queue severity-first, তাই
   critical সবসময় prefix)। বাকিগুলো "Show more" দিয়ে +80 করে। */
const ATT_PAGE_SIZE=40;
function attentionVisibleCount(items,requested){
  const total=items.length;
  let crit=0; while(crit<total&&items[crit].severity==="critical") crit++;
  return Math.min(total,Math.max(ATT_PAGE_SIZE,crit,num(requested)||0));
}
function nextAttentionVisible(current,total){
  const shown=Math.max(ATT_PAGE_SIZE,num(current)||ATT_PAGE_SIZE);
  return shown>=num(total)?ATT_PAGE_SIZE
    :Math.min(num(total),shown+ATT_PAGE_SIZE*2);
}
function attentionListHtml(items,key){
  const total=items.length;
  const visible=attentionVisibleCount(items,state.attVisible[key]);
  const rows=items.slice(0,visible).map(attentionRow).join("");
  if(total<=ATT_PAGE_SIZE) return rows;
  const remaining=total-visible;
  const label=remaining?`Show ${Math.min(ATT_PAGE_SIZE*2,remaining)} more`:"Show less";
  const detail=remaining?`${remaining} hidden`:`first ${ATT_PAGE_SIZE} only`;
  const id=`att-list-${key}`;
  return `<div class="att-list" id="${id}">${rows}</div>
    <div class="done-more att-more">
      <div class="done-more-meta" aria-live="polite">Showing ${visible} of ${total} · severity first</div>
      <button type="button" class="done-more-btn" data-att-more="${esc(key)}"
        data-att-total="${total}" data-att-shown="${visible}"
        aria-expanded="${!remaining}" aria-controls="${id}"
        aria-label="${label} items, ${detail}. Showing ${visible} of ${total}">
        <span>${label}</span><span class="done-more-older">${detail}</span>
        ${icon(remaining?"chevronDown":"chevronUp")}
      </button>
    </div>`;
}
function attentionCounts(q){
  const c={critical:0,high:0,medium:0};
  for(const it of q) c[it.severity]++;
  return c;
}
/* New tasks by hour (Boss Alex, 2026-12-05): Home-এ Needs Action-এর
   উপরে — প্রতি ঘণ্টায় নতুন কী কী কাজ তৈরি হয়েছে। Dhaka clock hour
   অনুযায়ী group (UTC+6, DST নেই), শেষ 6 ঘণ্টা, নতুন ঘণ্টা আগে।
   Data: backend hourly_new_tasks (শেষ 24h created); পুরনো payload-এ
   key না থাকলে D.tasks fallback (তখন 24h মোট দেখানো হয় না — ভুল
   সংখ্যা নয়)। */
const DHAKA_OFFSET_MS=6*3600e3;
function dhakaHourStart(ms){
  return Math.floor((ms+DHAKA_OFFSET_MS)/3600e3)*3600e3-DHAKA_OFFSET_MS;
}
function hourlyBuckets(source, field, now, hours){
  const currentStart=dhakaHourStart(now);
  const buckets=[];
  for(let i=0;i<hours;i++){
    const start=currentStart-i*3600e3;
    buckets.push({start:start,end:start+3600e3,isCurrent:i===0,tasks:[]});
  }
  const windowStart=buckets[buckets.length-1].start;
  let total24=0;
  for(const t of source){
    const at=new Date(t[field]||0).getTime();
    if(isNaN(at)||at>now) continue;
    if(at>now-24*3600e3) total24++;
    if(at<windowStart) continue;
    const b=buckets[(currentStart-dhakaHourStart(at))/3600e3];
    if(b) b.tasks.push(t);
  }
  for(const b of buckets)
    b.tasks.sort((a,c)=>new Date(c[field])-new Date(a[field]));
  return {buckets:buckets,total24:total24};
}
function hourlyNewTasks(D, now, hours){
  now=now||Date.now(); hours=hours||6;
  const exact=Array.isArray(D.hourly_new_tasks);
  const source=exact?D.hourly_new_tasks:(D.tasks||[]);
  const r=hourlyBuckets(source,"created_at",now,hours);
  const tot=Array.isArray(D.hourly_totals)&&D.hourly_totals[0];
  return {buckets:r.buckets,total24:tot?num(tot.new24):r.total24,exact:exact};
}
/* Completed by hour (Boss Alex, 2026-12-05 23:31): New tasks by
   hour-এর পাশে — প্রতি ঘণ্টায় কোন কাজ সম্পন্ন হলো। completed_at
   trigger-বসানো সত্যিকারের timestamp; backend hourly_completed_tasks
   (শেষ 24h), পুরনো payload-এ D.tasks-এর সম্পন্ন task fallback
   (তখন 24h মোট দেখানো হয় না)। */
function hourlyCompletedTasks(D, now, hours){
  now=now||Date.now(); hours=hours||6;
  const exact=Array.isArray(D.hourly_completed_tasks);
  const source=exact?D.hourly_completed_tasks
    :(D.tasks||[]).filter(t=>t.status==="সম্পন্ন"&&t.completed_at);
  const r=hourlyBuckets(source,"completed_at",now,hours);
  const tot=Array.isArray(D.hourly_totals)&&D.hourly_totals[0];
  return {buckets:r.buckets,total24:tot?num(tot.done24):r.total24,exact:exact};
}
function hourlyDurationHtml(t, now){
  if(typeof stopwatchHtml==="function"){
    const sw=stopwatchHtml(t,now);
    if(sw) return sw;
  }
  const done=Date.parse(t.completed_at||"");
  const started=Date.parse(t.started_at||"");
  const created=Date.parse(t.created_at||"");
  const from=Number.isFinite(started)?started:created;
  if(!Number.isFinite(done)||!Number.isFinite(from)||done<from) return "";
  const basis=Number.isFinite(started)
    ?"since the task first entered Running (started_at)"
    :"since creation — no started_at was recorded for this task";
  return `<span class="pill device" title="Total time ${basis} until completion">${icon("clock")} Took ${fmtAge(done-from)}</span>`;
}
function hourlyLabel(bucket, now){
  const fmt=ms=>fmtWith(DHAKA_HM,ms);
  const day=ms=>fmtWith(DHAKA_DM,ms);
  const range=fmt(bucket.start)+"–"+fmt(bucket.end);
  if(bucket.isCurrent) return "This hour · "+range;
  return (day(bucket.start)!==day(now)?day(bucket.start)+" · ":"")+range;
}
function hourlyNewTasksCard(D, now){
  now=now||Date.now();
  const {buckets,total24,exact}=hourlyNewTasks(D,now,6);
  const rows=buckets.map(b=>{
    const shown=b.tasks.slice(0,5);
    const items=shown.map(t=>`<li class="hourly-item">
      <a href="#" data-task="${esc(t.task_key)}"><b>${esc(t.title)}</b></a>
      ${tenantBadge(t)}
      <span class="small muted" title="${esc(displayTeamName(teamNameOf(t)))}">${esc(displayTeamName(teamNameOf(t)))} ·
        ${fmtWith(DHAKA_HM,Date.parse(t.created_at))}</span>
      ${statusPill(t.status)} ${stopwatchHtml(t,now)}</li>`).join("");
    return `<div class="hourly-row">
      <div class="hourly-head"><span class="hourly-label">${esc(hourlyLabel(b,now))}</span>
        <span class="pill ${b.tasks.length?"verify":"parked"}">${b.tasks.length} new</span></div>
      ${b.tasks.length?`<ul class="hourly-list">${items}</ul>
        ${b.tasks.length>shown.length?`<p class="small muted hourly-more">
          +${b.tasks.length-shown.length} more created in this hour</p>`:""}`
        :`<p class="small muted hourly-empty">No new tasks created in this hour.</p>`}
    </div>`;
  }).join("");
  return `<div class="card hourly-card">
    <h2>${icon("clock")} New tasks by hour <span class="hint">tasks created in
    each of the last 6 hours · Dhaka time${exact?
      " · "+total24+" created in the last 24 hours":""}</span></h2>
    ${rows}
  </div>`;
}
function hourlyCompletedCard(D, now){
  now=now||Date.now();
  const {buckets,total24,exact}=hourlyCompletedTasks(D,now,6);
  const rows=buckets.map(b=>{
    const shown=b.tasks.slice(0,5);
    const items=shown.map(t=>`<li class="hourly-item">
      <a href="#" data-task="${esc(t.task_key)}"><b>${esc(t.title)}</b></a>
      ${tenantBadge(t)}
      <span class="small muted" title="${esc(displayTeamName(teamNameOf(t)))}">${esc(displayTeamName(teamNameOf(t)))} ·
        ${fmtWith(DHAKA_HM,Date.parse(t.completed_at))}</span>
      ${hourlyDurationHtml(t,now)}</li>`).join("");
    return `<div class="hourly-row">
      <div class="hourly-head"><span class="hourly-label">${esc(hourlyLabel(b,now))}</span>
        <span class="pill ${b.tasks.length?"verify":"parked"}">${b.tasks.length} done</span></div>
      ${b.tasks.length?`<ul class="hourly-list">${items}</ul>
        ${b.tasks.length>shown.length?`<p class="small muted hourly-more">
          +${b.tasks.length-shown.length} more completed in this hour</p>`:""}`
        :`<p class="small muted hourly-empty">No tasks completed in this hour.</p>`}
    </div>`;
  }).join("");
  return `<div class="card hourly-card hourly-done-card">
    <h2>${icon("check")} Completed by hour <span class="hint">tasks completed in
    each of the last 6 hours · Dhaka time${exact?
      " · "+total24+" completed in the last 24 hours":""}</span></h2>
    ${rows}
  </div>`;
}
function needsActionCard(D, limit){
  const q=attentionQueue(D), c=attentionCounts(q);
  const ackedN=acknowledgedAttention(D).length;
  const shown=limit?q.slice(0,limit):q;
  return `<div class="card needs-card">
    <h2>${icon("bell")} Needs Action <span class="hint">(${q.length}) severity first · oldest first</span></h2>
    ${q.length?`<p class="small" style="margin:0 0 8px">
      <span class="pill sev-critical">${c.critical} critical</span>
      <span class="pill sev-high">${c.high} high</span>
      <span class="pill sev-medium">${c.medium} medium</span>${ackedN?`
      <a href="#/alerts"><span class="pill verify">${icon("check")} ${ackedN} acknowledged</span></a>`:""}</p>
      ${shown.map(attentionRow).join("")}
      ${limit&&q.length>limit?`<p class="small" style="margin:10px 0 0">
        <a href="#/alerts">All ${q.length} Needs Action items →</a></p>`:""}`
      :`<div class="home-empty">${icon("check")}<b>All clear</b>
        <span>No decision, blocker, stale task or device problem needs action right now.</span></div>`}
  </div>`;
}
/* Notification dropdown (Alex 2026-12-05 ~15:46): bell click-এ
   অন্য page নয় — সেখানেই ছোট card-এ notification (normal
   toggle-এর মতো)। Full Needs Action page (#/alerts) আগের মতোই
   থাকে, panel-এর footer থেকে যাওয়া যায়। একই attentionQueue —
   bell/Home/page কখনো disagree করবে না। */
function notifBellHtml(D, badgeCount, open){
  const isOpen=open!==undefined?open:state.notifOpen;
  const q=D?attentionQueue(D):[], c=attentionCounts(q);
  const shown=q.slice(0,6);
  const panel=isOpen?`<div class="notif-panel" role="dialog"
      aria-label="Notifications">
      <div class="notif-head"><b>${icon("bell")} Notifications</b>
        <span class="pill sev-critical">${c.critical} critical</span>
        <span class="pill sev-high">${c.high} high</span>
        <span class="pill sev-medium">${c.medium} medium</span></div>
      <div class="notif-list">
      ${q.length?shown.map(attentionRow).join("")
        :`<p class="small notif-empty">${icon("check")} Nothing needs
          action right now, Boss — no pending decision, SLA risk,
          blocker, stale task or device problem.</p>`}
      </div>
      <button class="notif-all" data-nav="alerts">See all ${q.length} notification${q.length===1?"":"s"} →</button>
    </div>`:"";
  return `<span class="notif-wrap">
    <button class="top-btn" data-notif-toggle="1"
      title="Notifications" aria-label="Notifications"
      aria-haspopup="dialog" aria-expanded="${isOpen}">${icon("bell")}${badgeCount?`<span class="n-badge" title="${badgeCount}">${badgeCount>99?"99+":badgeCount}</span>`:""}</button>${panel}</span>`;
}
/* Decision slide corner (Alex 2026-12-05 ~16:09): যেসব decision
   Alex এখনো দেননি সেগুলো উপরে right corner-এ slide হতে থাকবে,
   ছোট Adiba avatar যেন live বলছে "বস, আপনার acknowledgement
   দরকার"। Card click → Decision Inbox; card-এই Approve +
   Acknowledge button। বিরক্তিকর নয়: dismiss/snooze আছে,
   critical (Tier C / 72h+) আলাদা — snooze নেই, dismiss শুধু
   ৩০ মিনিট। Acknowledged/snoozed decision slide-এ আসে না
   (একই attention lifecycle), deferred ভবিষ্যতেরটাও নয়। */
function decisionSlideItems(D, now, dismissed){
  now=now||Date.now(); dismissed=dismissed||{};
  const att={};
  for(const it of attentionQueue(D,now,
    {includeSnoozed:true,includeAcknowledged:true}))
    if(it.kind==="alex-decision") att[it.id]=it;
  return (D.decision_requests||[])
    .filter(r=>r.status==="pending"||
      (r.status==="deferred"&&r.deferred_until&&
       new Date(r.deferred_until).getTime()<=now))
    .map(r=>{
      const id="decision:"+(r.tenant_id&&r.tenant_id!=="adiba"
        ?r.tenant_id+":":"")+r.request_key;
      const a=att[id]||{};
      return {r,id,severity:a.severity||
        (r.tier==="tier_c"?"critical":"medium"),
        acknowledged:!!a.acknowledgedAt,snoozed:!!a.snoozed};
    })
    .filter(x=>!x.acknowledged&&!x.snoozed&&
      !(dismissed[x.r.request_key]>now))
    .sort((a,b)=>(SEV_RANK[a.severity]-SEV_RANK[b.severity])||
      String(a.r.created_at||"").localeCompare(
        String(b.r.created_at||"")));
}
function decisionSlideHtml(D, opts){
  opts=opts||{};
  if(opts.hide) return "";
  const now=opts.now||Date.now();
  const items=decisionSlideItems(D,now,
    opts.dismissed!==undefined?opts.dismissed
      :state.decisionSlideDismissed);
  if(!items.length) return "";
  const idx=((opts.idx!==undefined?opts.idx:state.decisionSlideIdx)
    %items.length+items.length)%items.length;
  const {r,id,severity}=items[idx];
  const critical=severity==="critical";
  const busy=state.submitting[r.request_key];
  const age=decisionAge(r,now);
  /* ছোট ও শান্ত (Alex ~16:14): enter motion শুধু নতুন item-এ
     একবার — SSE re-render-এ বারবার slide-in নয়। ২০s পর ছোট
     pill-এ minimize, always বড় card নয়; pill click-এ আবার খোলে। */
  const minimized=opts.minimized!==undefined?opts.minimized
    :state.decisionSlideMinimized;
  if(minimized){
    return `<button class="decision-pill sev-${severity}"
        data-decision-slide="expand"
        title="Pending decision — click to open"
        aria-label="${items.length} pending decision">
      <span class="ds-avatar ds-avatar-sm adiba-live"><img src="/adiba-avatar.webp?v=20261205v4"
        alt="" width="512" height="512"><span class="ds-live"></span></span>
      <span>${items.length} decisions waiting</span></button>`;
  }
  const enter=opts.enter!==undefined?opts.enter
    :state.decisionSlideSeenKey!==r.request_key;
  if(enter){ state.decisionSlideSeenKey=r.request_key;
    state.decisionSlideShownAt=now; }
  return `<aside class="decision-slide sev-${severity}${enter?" ds-enter":""}"
      role="alert" aria-label="Pending decision for Alex">
    <div class="ds-head">
      <span class="ds-avatar adiba-live"><img src="/adiba-avatar.webp?v=20261205v4" alt=""
        width="512" height="512"><span class="ds-live"></span></span>
      <p class="ds-speech">Boss, a decision is waiting.</p>
      <span class="ds-count">${idx+1}/${items.length}</span>
      <button class="ds-x" data-decision-slide="dismiss"
        data-key="${esc(r.request_key)}" data-critical="${critical?1:0}"
        title="${critical?"Dismiss for 30 minutes (critical)"
          :"Dismiss for 4 hours"}"
        aria-label="Dismiss">${icon("x")}</button>
    </div>
    <a class="ds-title" href="#/decisions"><b>${esc(r.title)}</b></a>
    <p class="ds-meta">
      ${r.tier==="tier_c"?'<span class="pill urgent">Tier C</span>':""}
      <span class="pill sev-${severity}">${severity.toUpperCase()}</span>
      <span class="pill sla-${age.level}">${icon("clock")} ${esc(age.label)}</span>
      ${tenantBadge(r)}</p>
    ${r.recommendation?`<p class="ds-reco"><b>Adiba:</b> ${
      esc(String(r.recommendation).slice(0,90))}</p>`:""}
    <div class="ds-actions">
      <button class="btn approve ds-btn" data-decide="approve"
        data-key="${esc(r.request_key)}" ${busy?"disabled":""}>
        ${icon("check")} Approve</button>
      <button class="btn note ds-btn" data-attention="acknowledge"
        data-item="${esc(id)}">${icon("eye")} Ack</button>
      ${critical?""
        :`<button class="btn defer ds-btn" data-decision-slide="snooze"
            data-key="${esc(r.request_key)}" title="Snooze 4h">
            ${icon("clock")} 4h</button>`}
      ${items.length>1?`<button class="btn defer ds-btn"
          data-decision-slide="next" title="Next pending decision">
          Next →</button>`:""}
    </div>
  </aside>`;
}
function boardTruthCard(D){
  const bt=boardTruth(D);
  const metric=(label,value,sub,cls)=>`<div class="truth-metric ${cls}">
    <div class="lbl">${label}</div><div class="num">${value}</div>
    <div class="small muted">${sub}</div></div>`;
  return `<div class="card truth-card" style="margin-bottom:18px">
    <h2>${icon("compass")} Board Truth
      <span class="hint">live from board data · target: stale 0 · receipt-less 0 · compliance 100%</span></h2>
    <div class="truth-grid">
      ${metric(icon("clock")+" Stale tasks",bt.staleCount,
        "running/verification, no progress for 5m+",bt.staleCount?"bad":"ok")}
      ${metric(icon("receipt")+" Running, no spawn receipt",bt.spawnLessCount,
        "marked Running with no proven worker pickup",
        bt.spawnLessCount?"bad":"ok")}
      ${metric(icon("receipt")+" Receipt-less gate packs",bt.receiptLessCount,
        "Mama/Alex gate, awaiting/verification, no receipt recorded",
        bt.receiptLessCount?"bad":"ok")}
      ${metric(icon("check")+" Dispatch compliance",
        bt.compliancePct===null?"—":bt.compliancePct+"%",
        bt.doneTotal?`${bt.doneEvidence} of ${bt.doneTotal} done tasks carry evidence`
          :"no done tasks yet — nothing to measure",
        bt.compliancePct===null?"":bt.compliancePct>=100?"ok":bt.compliancePct>=80?"warn":"bad")}
    </div>
    ${bt.compliancePct!==null?bar(bt.compliancePct,bt.compliancePct>=100?"green":bt.compliancePct>=80?"orange":"red"):""}
    <p class="small muted" style="margin:10px 0 0">Stale and receipt-less
    items live in the <a href="#/alerts">Needs Action queue</a> — one list,
    no duplicates.</p>
  </div>`;
}

/* ===== P0 features (2026-12-05): Today/Focus strip, Ctrl+K command
   palette, task detail drawer. Plan: DASHBOARD-FEATURES-PLAN-2026-12-05.
   Performance budget: no new request, palette index built on open from
   the live payload only, drawer reuses taskModal data. ===== */
function todayStrip(D, now){
  now=now||Date.now();
  const tasks=D.tasks||[];
  const pending=(D.decision_requests||[])
    .filter(r=>["pending","deferred"].includes(r.status))
    .sort((a,b)=>new Date(a.created_at||0)-new Date(b.created_at||0));
  const q=attentionQueue(D,now), c=attentionCounts(q);
  const mama=tasks.filter(t=>t.gate==="mama"&&OPEN_STATUSES.includes(t.status));
  const running=tasks.filter(t=>t.status==="চলছে");
  /* Count truth: সংখ্যা aggregate থেকে (kpis), capped payload
     থেকে নয়; payload শুধু নমুনা title-এর জন্য। */
  const k=kpis(D);
  const mamaCount=k.mamaOpen, runningCount=k.running,
    doneTodayCount=k.doneToday;
  const chip=(nav,label,value,sub,cls)=>`<button class="today-chip ${cls||""}"
    data-nav="${nav}"><span class="today-chip-lbl">${label}</span>
    <span class="today-chip-num">${value}</span>
    <span class="today-chip-sub">${sub}</span></button>`;
  return `<section class="today-strip" aria-label="Today focus">
    <div class="today-strip-head">${icon("target")} <b>Today / Focus</b>
      <span class="muted small">— today's priorities in 10 seconds · press Ctrl+K to find anything</span></div>
    <div class="today-chips">
    ${chip("decisions",icon("scale")+" Decisions for Alex",
      k.decisionsPending,
      k.decisionsPending&&pending.length
        ?"oldest "+esc(decisionAge(pending[0],now).label)
        :"none pending",
      k.decisionsPending?"is-alert":"is-ok")}
    ${chip("alerts",icon("bell")+" Needs Action",q.length,
      c.critical?c.critical+" critical":"no critical",c.critical?"is-alert":"")}
    ${chip("mama",icon("teacher")+" Mama gate",mamaCount,
      mamaCount>3?"over target ≤3":"target ≤3",mamaCount>3?"is-warn":"is-ok")}
    ${chip("kanban",icon("play")+" Running tasks",runningCount,
      running.length?esc(running[0].title).slice(0,42):"nothing running","")}
    ${chip("kanban",icon("check")+" Done today",doneTodayCount,
      "with evidence on the board","is-ok")}
    </div></section>`;
}
/* Command palette: tasks, decisions, pages, projects, chats.
   Index built on open (<100ms target); Enter/click acts. */
function paletteItems(D,q){
  q=String(q||"").trim().toLowerCase();
  const items=[];
  const push=(kind,title,sub,act)=>items.push({kind,title,sub,act});
  for(const n of NAV) push("Page",n.label.replace(/<[^>]+>/g,"").trim(),
    "Go to page",{type:"nav",key:n.key});
  for(const s of D.spaces||[]) push(
    spaceKind(s)==="mentor"?"Mentor project":"System",displaySpaceName(s),
    spaceKind(s)==="mentor"?"Open mentor project":"Open system area (internal)",
    {type:"nav",key:"project/"+s.space_key+"/overview"});
  for(const r of (D.decision_requests||[]).filter(r=>r.status==="pending"))
    push("Decision",r.title,"Pending for Alex · "+decisionAge(r).label,
      {type:"nav",key:"decisions"});
  for(const t of D.tasks||[]) push("Task",t.title,
    (STATUS_META[t.status]?STATUS_META[t.status].label:t.status)+" · "+
    displayTeamName(teamNameOf(t)),{type:"task",key:t.task_key});
  for(const th of D.chat_threads||[]) push("Chat",displayChatThreadName({thread_key:th.thread_key,name:th.title||th.thread_key,agent_name:th.agent_name}),
    "Open chat panel",{type:"chat",key:th.thread_key});
  if(!q) return items.slice(0,12);
  return items.filter(i=>(i.kind+" "+i.title+" "+i.sub).toLowerCase()
    .includes(q)).slice(0,12);
}
let paletteRoot=null, paletteSel=0, paletteList=[];
function closePalette(){ if(paletteRoot){ paletteRoot.remove(); paletteRoot=null; } }
function paletteAct(it){
  if(!it) return; closePalette();
  if(it.act.type==="nav"){ location.hash="#/"+it.act.key; render(); }
  else if(it.act.type==="task"){ state.modalTask=it.act.key; render(); }
  else if(it.act.type==="chat"){ setChatPanel(it.act.key); render(); }
}
function renderPaletteList(){
  const box=paletteRoot&&paletteRoot.querySelector(".palette-list");
  if(!box) return;
  const input=paletteRoot.querySelector("input");
  paletteList=paletteItems(state.data||{},input.value);
  paletteSel=Math.min(paletteSel,Math.max(0,paletteList.length-1));
  box.innerHTML=paletteList.length?paletteList.map((it,i)=>
    `<button class="palette-item${i===paletteSel?" sel":""}" data-pal="${i}">
     <span class="pill team">${esc(it.kind)}</span>
     <span class="palette-title">${esc(it.title)}</span>
     <span class="small muted">${esc(it.sub)}</span></button>`).join("")
    :`<p class="small muted" style="padding:12px">No match — try a task, team or page name.</p>`;
}
function openPalette(){
  if(paletteRoot||!state.authed) return;
  paletteSel=0;
  paletteRoot=document.createElement("div");
  paletteRoot.className="palette-back";
  paletteRoot.innerHTML=`<div class="palette" role="dialog" aria-label="Command palette">
    <label class="palette-search">${icon("search")}
    <input type="search" placeholder="Task, decision, page, project, chat…"
      aria-label="Command palette search"><kbd>Esc</kbd></label>
    <div class="palette-list"></div></div>`;
  paletteRoot.addEventListener("click",e=>{
    if(e.target===paletteRoot){ closePalette(); return; }
    const b=e.target.closest("[data-pal]");
    if(b) paletteAct(paletteList[Number(b.dataset.pal)]);
  });
  paletteRoot.querySelector("input").addEventListener("input",()=>{
    paletteSel=0; renderPaletteList(); });
  document.body.appendChild(paletteRoot);
  renderPaletteList();
  paletteRoot.querySelector("input").focus();
}

/* Dashboard automation step 1+2 (Alex 2026-12-05; planning
   DASHBOARD-AUTOMATION-PLANNING-2026-12-05.md, migration 0030):
   trigger engine creates board tasks with a written reason; Tier C
   never auto-executes (decision card only). Quick dispatch box on
   Home + Projects with an immediate receipt; pause kill-switch for
   the auto loop (manual dispatch keeps working). State lives
   outside the DOM so SSE re-renders keep drafts and receipts. */
const automationState={busy:false,pausing:false,receipt:null,error:"",
  draftTitle:"",draftDetail:"",draftTeam:"",draftPriority:"normal"};
function automationStateForTest(patch){
  Object.assign(automationState,patch||{}); return automationState; }
const TRIGGER_LABEL={gate_change:"Gate change",stale:"Stale",
  queue_pressure:"Queue pressure",schedule:"Schedule",
  quality_fail:"Quality FAIL",quick_dispatch:"Quick dispatch",
  team_idle:"Team idle",backlog_low:"Backlog low",
  pause:"Pause"};
function originBadgeHtml(t){
  if(t&&t.origin==="auto")
    return `<span class="pill auto" title="${esc(t.trigger_reason||"Auto-created by the trigger engine")}">Auto · ${esc(TRIGGER_LABEL[t.trigger_type]||t.trigger_type||"trigger")}</span>`;
  if(t&&t.origin==="alex_dispatch")
    return `<span class="pill owner-dispatch" title="${esc(t.trigger_reason||"Dispatched by Alex")}">Owner dispatch</span>`;
  return "";
}
function automationSettingsOf(D){
  const rows=(D&&D.automation_settings)||[];
  return rows.find(r=>r.tenant_id==="adiba")||rows[0]||null;
}
function automationStripHtml(D){
  const settings=automationSettingsOf(D);
  const counts=((D&&D.automation_counts)||[])[0]||{};
  const events=((D&&D.automation_events)||[]).slice(0,3);
  const paused=!!(settings&&settings.paused);
  const locked=isReadOnlyView()||!settings||
    (D&&D.principal_kind&&D.principal_kind!=="owner");
  const stat=(label,value)=>`<div class="auto-stat"><div class="lbl">${label}</div><div class="num">${num(value)}</div></div>`;
  return `<div class="card automation-card">
    <div class="auto-head"><h2>${icon("refresh")} Automation loop
      <span class="hint">trigger engine · every auto task carries its reason</span></h2>
      <span class="pill ${paused?"blocked":"done"}">${!settings?"Not configured in this view":paused?"Paused":"Running"}</span>
      <button class="btn goal-btn auto-pause-btn" data-automation-pause="${paused?"resume":"pause"}"
        ${locked||automationState.pausing?"disabled":""}
        title="${locked?"Owner session only":paused?"Resume automatic task creation":"Pause automatic task creation (manual dispatch keeps working)"}">
        ${icon(paused?"play":"ban")} ${automationState.pausing?"Working…":paused?"Resume automation":"Pause automation"}</button></div>
    ${paused?`<p class="small auto-paused-note">${icon("alert")} Automation is paused${settings.paused_by?` by ${esc(settings.paused_by)}`:""}${settings.pause_reason?` — ${esc(settings.pause_reason)}`:""}. No auto tasks are being created; your manual dispatch below still works.</p>`:""}
    <div class="auto-stats">
      ${stat("Auto-created today",counts.auto_created_today)}
      ${stat("Dispatched by Alex today",counts.alex_dispatched_today)}
      ${stat("Auto tasks open",counts.auto_open)}
      ${stat("In verification",counts.in_verification)}
      ${stat("Waiting for Alex decision",counts.decisions_pending)}
    </div>
    ${events.length?`<ul class="auto-events">${events.map(e=>
      `<li><span class="pill auto">${esc(TRIGGER_LABEL[e.trigger_type]||e.trigger_type)}</span>
       <span>${esc(e.reason||e.outcome||"")}</span>
       <span class="small muted">${ago(e.created_at)}</span></li>`).join("")}</ul>`
      :`<p class="small muted">No automation events yet — the trigger engine runs every 5 minutes (gate change, stale, queue pressure, schedule, quality FAIL, team idle, backlog low). Tier C never auto-executes; it becomes a decision card for Alex.</p>`}
  </div>`;
}
function quickDispatchHtml(D,context){
  const ctx=context||"home";
  const locked=isReadOnlyView()||
    (D&&D.principal_kind&&D.principal_kind!=="owner");
  const teams=((D&&D.teams)||[]).filter(t=>t.is_standing);
  const receipt=automationState.receipt;
  return `<div class="card quick-dispatch-card">
    <h2>${icon("send")} Quick dispatch
      <span class="hint">write the work — Adiba routes it to the right team, receipt immediately</span></h2>
    <div class="qd-grid">
      <label class="sr-only" for="qd-title-${ctx}">Quick dispatch title</label>
      <input class="qd-input qd-title" id="qd-title-${ctx}" data-qd-title="${ctx}" type="text"
        maxlength="200" placeholder="Work title — one clear line"
        value="${esc(automationState.draftTitle)}" ${locked?"disabled":""}
        aria-label="Quick dispatch title">
      <label class="sr-only" for="qd-team-${ctx}">Team (auto-route if not chosen)</label>
      <select class="qd-input" id="qd-team-${ctx}" data-qd-team="${ctx}" ${locked?"disabled":""}
        aria-label="Team (auto-route if not chosen)">
        <option value="">Auto-route (Adiba decides)</option>
        ${teams.map(t=>`<option value="${esc(t.team_key)}"${automationState.draftTeam===t.team_key?" selected":""}>${esc(displayTeamName(t.name))}</option>`).join("")}
      </select>
      <label class="sr-only" for="qd-priority-${ctx}">Priority</label>
      <select class="qd-input" id="qd-priority-${ctx}" data-qd-priority="${ctx}" ${locked?"disabled":""}
        aria-label="Priority">
        ${["low","normal","high","urgent"].map(pr=>
          `<option value="${pr}"${automationState.draftPriority===pr?" selected":""}>${pr[0].toUpperCase()+pr.slice(1)}</option>`).join("")}
      </select>
      <button class="btn primary goal-btn qd-submit" data-qd-submit="${ctx}"
        ${locked||automationState.busy?"disabled":""}
        title="${locked?"Owner session only":"Send this work to Adiba"}">
        ${icon("send")} ${automationState.busy?"Dispatching…":"Dispatch"}</button>
    </div>
    <label class="sr-only" for="qd-detail-${ctx}">Quick dispatch detail</label>
    <textarea class="qd-input qd-detail" id="qd-detail-${ctx}" data-qd-detail="${ctx}" rows="2"
      maxlength="2000" placeholder="Detail (optional) — context, evidence, deadline"
      ${locked?"disabled":""} aria-label="Quick dispatch detail">${esc(automationState.draftDetail)}</textarea>
    ${receipt?`<p class="qd-receipt" role="status">${icon("check")} <b>Receipt:</b>
      ${esc(receipt.receipt||"Received by Adiba")} · board task
      <code>${esc(receipt.board_task_key||"")}</code>${receipt.tier_c
        ?` · <b>Tier C gate</b> — decision card created, nothing executes until you approve`:""}</p>`:""}
    ${automationState.error?`<p class="qd-error" role="alert">${icon("alert")} ${esc(automationState.error)}</p>`:""}
    <p class="small muted qd-note">Dispatch is recorded on the board with the full chain (Alex → Adiba → team). Tier C work waits for your explicit approval — dispatch alone is not Tier C approval. Demo Gate stays LOCKED.</p>
  </div>`;
}
/* Flow metrics + Operations Health (Alex 2026-12-05, Mama order;
   automation step 4, Alex 23:31): server-aggregated
   payload.flow_metrics / ops_health; honest unknown, no invented
   numbers, every duration shows its denominator n. Period state
   lives outside the DOM so SSE re-renders keep the selection. */
const flowState={period:"today"};
function flowStateForTest(patch){
  Object.assign(flowState,patch||{}); return flowState; }
function fmtDurS(s){ if(s===null||s===undefined) return "—";
  s=Math.round(s); if(s<60) return s+"s"; if(s<3600) return Math.round(s/60)+"m";
  if(s<86400) return (s/3600).toFixed(1)+"h"; return (s/86400).toFixed(1)+"d"; }
function opsFlowCard(D){
  const f=D.flow_metrics, o=D.ops_health;
  /* Snapshot headline সংখ্যা একই aggregate (kpis) থেকে — flow
     sample (capped payload) শুধু duration/age-এর জন্য। */
  const k=kpis(D);
  if(!f&&!o) return "";
  const pill=c=>`<span class="pill" style="background:var(--${c==="green"?"green":c==="red"?"red":c==="amber"?"orange":"muted"})">${esc(c)}</span>`;
  const checks=o?(o.checks||[]).map(c=>
    `<span class="pill team" title="${esc((c.reason_bn||"")+(c.detail?" · "+c.detail:"")+(c.age_seconds!=null?" · "+fmtDurS(c.age_seconds):""))}">${esc(c.label_bn)}: ${esc(c.status_label_bn)}</span>`).join(" "):"";
  const ps=D.presence_sla;
  const presenceLine=ps?`<p class="small" style="margin-top:8px"><b>Agent presence:</b> ${(ps.agents||[]).map(a=>
    `<span class="pill team" title="${esc((a.heartbeat_age_bn||"")+" · SLA: "+(a.sla_label_bn||""))}">${esc(a.name||a.slug)}: ${esc(a.presence_label_bn||a.presence_status)}${a.sla_applicable&&a.sla_level&&a.sla_level!=="ok"?" · SLA "+esc(a.sla_label_bn):""}</span>`).join(" ")}</p>`:"";
  const line=(a,b)=>`<div class="rowflex flow-line"><span>${a}</span><b>${b}</b></div>`;
  const dur=(s)=>s?fmtDurS(s.median_seconds)+" / "+fmtDurS(s.p90_seconds)
    +" (n="+num(s.count)+")":"—";
  const periods=[["today","Today"],["week","7 days"],["month","30 days"]];
  const period=periods.some(([k])=>k===flowState.period)
    ?flowState.period:"today";
  const p=f&&f.periods?f.periods[period]:null;
  const origin=p?(p.origin||{}):{};
  const triggers=p?Object.entries(p.by_trigger||{})
    .sort((a,b)=>b[1]-a[1]):[];
  const wip=f?(f.wip||{}):{}, mama=f?(f.mama||{}):{};
  const gateBy=f?Object.entries((f.gate_wait||{}).by_gate||{})
    .map(([g,n])=>esc(g)+" "+num(n)).join(" · "):"";
  const flowBody=!f?'<p class="small muted">Flow data unavailable.</p>'
    :!p?line("Done last 24h / 7d",esc((f.throughput||{}).done_last_24h??"—")+" / "+esc((f.throughput||{}).done_last_7d??"—"))
      +line("Lead time median / p90",dur(f.lead_time))
    :`<div class="flow-periods" role="group" aria-label="Flow period">
        ${periods.map(([k,label])=>`<button class="btn goal-btn flow-period-btn${k===period?" is-active":""}"
          data-flow-period="${k}" aria-pressed="${k===period}">${label}</button>`).join("")}
        <span class="small muted">${period==="today"?"Dhaka calendar day":"rolling window"} · elapsed ${esc(p.elapsed_hours??"—")}h</span></div>`
      +line("Created / done",num(p.created)+" / "+num(p.done))
      +line("Throughput",esc(p.throughput_per_day??"—")+"/day · "
        +esc(p.throughput_per_hour??"—")+"/hour")
      +line("Lead time median / p90",dur(p.lead_time))
      +line("Cycle time median / p90",dur(p.cycle_time))
      +line("Created → started median / p90",dur(p.created_to_started))
      +line("Auto / Owner / Manual created",
        num(origin.auto)+" / "+num(origin.alex_dispatch)+" / "
        +num(origin.manual)+(p.auto_share_pct==null?""
          :" · auto "+esc(p.auto_share_pct)+"% of "+num(p.created)))
      +(triggers.length?`<p class="flow-triggers">${triggers.map(([t,n])=>
        `<span class="pill auto">${esc(TRIGGER_LABEL[t]||t)} ${num(n)}</span>`).join(" ")}</p>`:"")
      +`<p class="small muted flow-snapshot-label">Right now</p>`
      +line("Work in progress",(k.running+k.verify)+" (running "
        +k.running+" · verification "+k.verify+")")
      +line("Queue (waiting/planning)",k.waiting
        +" · awaiting approval "+(k.awaiting||0)
        +" · queue median age (sample) "
        +fmtDurS(wip.queue_median_age_seconds)+" · oldest (sample) "
        +fmtDurS(wip.queue_oldest_age_seconds))
      +line("Stale running >"+num((f.stale||{}).threshold_minutes||30)+"m",
        num((f.stale||{}).count))
      +line("Gate wait",num((f.gate_wait||{}).count)+" · oldest "
        +fmtDurS((f.gate_wait||{}).oldest_age_seconds)
        +(gateBy?" · "+gateBy:""))
      +line("Mama waiting",num(mama.waiting_count)+" · oldest "
        +fmtDurS(mama.oldest_wait_seconds)
        +(mama.receipt_wait_count?" · since submission "
          +fmtDurS(mama.oldest_receipt_wait_seconds)
          +" (n="+num(mama.receipt_wait_count)+")":""))
      +line("Mama verdict latency median / p90",
        mama.verdict_latency&&num(mama.verdict_latency.count)>0
          ?dur(mama.verdict_latency)
            +((mama.verdict_sla||{}).within_12h_pct!=null
              ?" · ≤12h "+esc(mama.verdict_sla.within_12h_pct)
                +"% · ≤24h "+esc(mama.verdict_sla.within_24h_pct)+"%":"")
          :"unknown — no verdict timestamp recorded yet")
      +(()=>{const bc=mama.verdict_by_pack_class||{};
        const part=(cls,label)=>{const s=bc[cls]||{};
          return s.latency&&num(s.latency.count)>0
            ?label+" "+dur(s.latency)
              +(s.within_sla_pct!=null
                ?" · SLA "+esc(s.sla_hours)+"h "
                  +esc(s.within_sla_pct)+"%":"")
            :null;};
        const parts=[part("medium","medium"),part("large","large"),
          part("unknown","pack unknown")].filter(Boolean);
        return parts.length
          ?line("Verdict latency by pack class",parts.join(" · ")):"";})()
      +(()=>{const lag=mama.verdict_record_lag||{};
        const bits=[];
        if(num(lag.count)>0)bits.push("median "+fmtDurS(lag.median_seconds)
          +" (n="+num(lag.count)+")"
          +(lag.within_1h_pct!=null
            ?" · ≤1h "+esc(lag.within_1h_pct)+"%":""));
        if(num(mama.unrecorded_moved_count)>0)
          bits.push(num(mama.unrecorded_moved_count)
            +" moved on without verdict record");
        if(num(mama.overdue_waiting_count)>0)
          bits.push(num(mama.overdue_waiting_count)
            +" waiting past pack SLA");
        return bits.length
          ?line("Verdict record lag (1h rule)",bits.join(" · ")):"";})()
      +line("Open blockers",k.openBlockers
        +" · blocked tasks "+k.blocked+" · oldest (sample) "
        +fmtDurS((f.blockers||{}).oldest_age_seconds))
      +`<p class="small muted">Sample n=${num(f.total_tasks)} tasks in this view (board payload cap 500/tenant). Cycle time counts only tasks with a recorded start. ${mama.verdict_latency&&num(mama.verdict_latency.count)>0
        ?"Mama verdict latency = submission → verdict timestamp on receipts (n="+num(mama.verdict_latency.count)+"); older receipts without a verdict timestamp stay unknown and are not counted."
        :"Mama verdict latency is not recorded yet — no verdict timestamp in the database, so it is not invented here."}</p>`;
  return `<div class="grid cols2" style="margin-bottom:16px">
    <div class="card flow-card"><h2>${icon("chart")} Flow metrics
      <span class="hint">lead / cycle · gate wait · auto vs manual</span></h2>
      ${flowBody}
    </div>
    <div class="card"><h2>${icon("monitor")} Operations Health ${o?pill(o.pill):""}</h2>
      ${o?`<p class="small">${esc(o.summary_bn||"")}</p><p>${checks}</p>`
        :'<p class="small muted">Health data unavailable.</p>'}${presenceLine}
    </div></div>`;
}
/* Donut count-truth (indexing audit B + QA recheck R9):
   aggregate থাকলে donut-ও aggregate; headline running/
   verification recurring বাদ দেয় বলে recurring active
   আলাদা slice — যোগ সবসময় মোটের সমান। */
function donutParts(D,k){
  k=k||kpis(D);
  if(!k.hasAggregate)
    return Object.entries(STATUS_META).map(([st,m])=>
      ({label:m.label,value:k.by[st]||0,color:m.color}));
  const parts=[
    {label:"Waiting / Planning / Awaiting",
     value:k.waiting+(k.awaiting||0)+k.ready+k.alarm,
     color:STATUS_META["পাওয়া"].color},
    {label:"Running",value:k.running,color:STATUS_META["চলছে"].color},
    {label:"Verification",value:k.verify,
     color:STATUS_META.verification.color},
    {label:"Done",value:k.done,color:STATUS_META["সম্পন্ন"].color},
    {label:"Blocked",value:k.blocked,color:STATUS_META.blocked.color},
    {label:"Parked",value:k.parked,color:STATUS_META.parked.color}];
  const rest=k.total-parts.reduce((a,p)=>a+p.value,0);
  if(rest>0) parts.push({label:"Running / verification · recurring (scheduled)",
    value:rest,color:"#7c8db5"});
  return parts;
}
/* Utilization KPI headline (Alex অনুমোদন 2026-12-06 04:49 +06,
   utilization allocation): Home-এর সবার উপরে চারটা headline KPI —
   READY_FOR_TEST, Mama verdict latency, WIP/cap, verification age
   (oldest)। সব সংখ্যা বিদ্যমান aggregate থেকে: WIP+verification age
   headline_counts (boardTotals), READY_FOR_TEST mentor_gates-এর
   সর্বশেষ row/mentor, Mama latency flow_metrics receipts
   (submission→verdict)। Data না থাকলে সৎ UNKNOWN — বানানো নয়।
   "সব team busy %" headline-এ নেই/থাকবে না (busy-দেখানো লক্ষ্য
   নয়; allocation-এর লক্ষ্য throughput/gate)। WIP = চলছে+
   verification (non-recurring, headline সংজ্ঞা); cap transitional
   40, স্থিতিশীল লক্ষ্য 24 (শর্ত policy-তে)। */
function utilizationKpiHeadlineHtml(D,k){
  k=k||kpis(D);
  const agg=boardTotals(D);
  /* READY_FOR_TEST: in-view mentor প্রতি সর্বশেষ gate row-এর যোগ;
     কোনো row-তে null থাকলে আংশিক যোগকে মোট সাজানো নয়। */
  const latest=new Map();
  for(const g of (D&&D.mentor_gates)||[]){
    if(!g||!aggInView(D,g)) continue;
    const key=String(g.tenant_id??"")+"|"+String(g.mentor_id??"");
    const prev=latest.get(key);
    if(!prev||new Date(g.updated_at||0)>new Date(prev.updated_at||0))
      latest.set(key,g);
  }
  const gateRows=[...latest.values()];
  const readyKnown=gateRows.length>0&&
    gateRows.every(g=>g.ready_for_test!=null&&
      Number.isFinite(Number(g.ready_for_test)));
  const readyTotal=readyKnown
    ?gateRows.reduce((n,g)=>n+Number(g.ready_for_test),0):null;
  const lat=D&&D.flow_metrics&&D.flow_metrics.mama
    ?D.flow_metrics.mama.verdict_latency:null;
  const latKnown=!!lat&&num(lat.count)>0&&lat.median_seconds!=null;
  const wip=(k.running||0)+(k.verify||0);
  const wipCls=wip>WIP_CAP_TRANSITIONAL?"var(--red)"
    :wip>WIP_CAP_TARGET?"var(--orange)":"var(--green)";
  const age=agg?agg.verificationOldestAgeSeconds:null;
  const ageP50=agg?agg.verificationP50AgeSeconds:null;
  const ageP95=agg?agg.verificationP95AgeSeconds:null;
  const card=(key,label,value,sub,color)=>`<div class="card kpi util-kpi"
      data-util-kpi="${key}"><div class="lbl">${label}</div>
      <div class="num"${color?` style="color:${color}"`:""}>${value}</div>
      <div class="delta muted">${sub}</div></div>`;
  return `<section class="util-kpi-strip" data-utilization-kpi-headline="1"
      aria-label="Utilization KPI headline">
    ${card("ready-for-test",icon("check")+" READY_FOR_TEST",
      readyKnown?readyTotal:"UNKNOWN",
      readyKnown?gateRows.length+" mentor gate record(s) · Demo Gate LOCKED"
        :"mentor gate record unavailable — not invented",
      readyKnown&&readyTotal>0?"var(--green)":null)}
    ${card("mama-verdict-latency",icon("teacher")+" Mama verdict latency",
      latKnown?fmtDurS(lat.median_seconds)+" median":"UNKNOWN",
      latKnown?"p90 "+fmtDurS(lat.p90_seconds)+" · n="+num(lat.count)
        +" · submission → verdict"
        :"no verdict timestamp recorded yet — not invented",null)}
    ${card("wip-cap",icon("chart")+" WIP / cap",
      wip+" / "+WIP_CAP_TRANSITIONAL,
      "target "+WIP_CAP_TARGET+" · running "+(k.running||0)
        +" + verification "+(k.verify||0)
        +(k.hasAggregate?" · headline_counts aggregate"
          :" · partial — aggregate unavailable"),wipCls)}
    ${card("verification-age",icon("clock")+" Verification age (oldest)",
      !(k.verify>0)?"—":age!=null?fmtDurS(age):"UNKNOWN",
      !(k.verify>0)?"verification queue 0"
        :age!=null?"oldest of "+k.verify+" in verification"
          +(ageP50!=null&&ageP95!=null
            ?" · p50 "+fmtDurS(ageP50)+" · p95 "+fmtDurS(ageP95)
            :" · p50/p95 UNKNOWN — merged percentile unavailable")
          +" · headline_counts aggregate"
          :"age unavailable for "+k.verify+" in verification — not invented",
      age!=null&&age>1800?"var(--red)":age!=null&&age>900
        ?"var(--orange)":null)}
  </section>`;
}
/* Analytics bars (Alex 2026-12-06 05:33, spacing+analytics
   planning): KPI board + Home bottom text-এর বদলে chart/bar।
   সংখ্যার উৎস বিদ্যমান aggregate-ই — headline_counts/team_work_
   stats (kpis/boardTotals), tenant_projects (projectAggFor),
   hourly_task_counts (Dhaka-hour aggregate)। Aggregate না থাকলে
   capped payload fallback + সৎ partial label; বানানো সংখ্যা নয়,
   নতুন backend নয়, CSS নয় (বিদ্যমান .bar/.card/.rowflex reuse)। */
function analyticsSourcePill(exact, exactLabel){
  return exact
    ?` <span class="pill done" title="Cap-proof backend aggregate">${esc(exactLabel||"aggregate")}</span>`
    :` <span class="pill wait" title="Aggregate unavailable — counts from the capped tasks payload only">partial · capped payload</span>`;
}
function analyticsBarRow(label, value, max, sub, cls){
  const shown=value===null||value===undefined?"—":value;
  const pct=max>0&&typeof value==="number"?value/max*100:0;
  return `<div style="margin:7px 0">
    <div class="rowflex" style="justify-content:space-between;gap:8px">
      <span class="small" style="min-width:0;overflow-wrap:anywhere">${label}</span>
      <b>${shown}</b></div>
    ${bar(pct,cls||"")}
    ${sub?`<div class="small muted">${sub}</div>`:""}</div>`;
}
function statusFunnelHtml(D, k){
  k=k||kpis(D);
  const rows=[
    ["Queue · waiting/planning",k.waiting,""],
    ["Awaiting approval (excl. Ready + alarm)",k.awaiting||0,""],
    ["Ready backlog (is_ready, all waiting statuses)",k.ready,"",mentorReadyNote(k)],
    ["Running",k.running,""],
    ["Verification",k.verify,"orange"],
    ["Done",k.done,"green"],
    ["Blocked",k.blocked,"red"],
    ["Parked",k.parked,"orange"],
    ["Alarm · not queue",k.alarm,"red"]];
  const max=Math.max(1,...rows.map(r=>num(r[1])));
  const pctOf=v=>k.total?Math.round(num(v)/k.total*100)+"% of "+k.total+" total":"—";
  return `<div class="card"><h2>${icon("chart")} Status funnel${
    analyticsSourcePill(k.hasAggregate,"headline aggregate")}</h2>
    ${rows.map(([label,v,cls,sub])=>
      analyticsBarRow(esc(label),num(v),max,
        esc(pctOf(v)+(sub?" \u00b7 "+sub:"")),cls)).join("")}
    <p class="small muted">Queue excludes Ready + alarm-class
    (canonical headline definition, same as Home/Kanban). Counts cover the
    current tenant view only.</p></div>`;
}
function teamThroughputRows(D){
  const statRows=(D.team_work_stats||[]).filter(s=>
    s&&s.canonical_team&&aggInView(D,s));
  const fields={deliveredToday:"delivered_today",done:"done_count",
    running:"running_count",verification:"verification_count",
    queue:"actionable_queue_tasks",blocked:"blocked_count",
    total:"total_tasks",incomingToday:"incoming_today"};
  if(statRows.length){
    const byTeam=new Map();
    for(const s of statRows){
      if(!byTeam.has(s.canonical_team)){
        const row={team:s.canonical_team};
        for(const key of Object.keys(fields)) row[key]=null;
        byTeam.set(s.canonical_team,row);
      }
      const row=byTeam.get(s.canonical_team);
      for(const [key,field] of Object.entries(fields)){
        if(s[field]!=null&&Number.isFinite(Number(s[field])))
          row[key]=(row[key]||0)+Number(s[field]);
      }
    }
    return {exact:true,rows:[...byTeam.values()].sort((a,b)=>
      num(b.deliveredToday)-num(a.deliveredToday)||
      num(b.done)-num(a.done)||
      String(a.team).localeCompare(String(b.team)))};
  }
  const today=ovDhakaDay(new Date().toISOString());
  const byTeam=new Map();
  for(const t of D.tasks||[]){
    const team=teamNameOf(t);
    if(!byTeam.has(team)) byTeam.set(team,{team,deliveredToday:0,
      done:0,running:0,verification:0,queue:0,blocked:0,total:0,
      incomingToday:0});
    const row=byTeam.get(team); row.total++;
    if(t.status==="সম্পন্ন"){ row.done++;
      if(t.completed_at&&today&&ovDhakaDay(t.completed_at)===today)
        row.deliveredToday++; }
    if(t.status==="চলছে") row.running++;
    if(t.status==="verification") row.verification++;
    if(isQueueTask(t)) row.queue++;
    if(t.status==="blocked") row.blocked++;
    if(t.created_at&&today&&ovDhakaDay(t.created_at)===today)
      row.incomingToday++;
  }
  return {exact:false,rows:[...byTeam.values()].sort((a,b)=>
    b.deliveredToday-a.deliveredToday||b.done-a.done||
    String(a.team).localeCompare(String(b.team)))};
}
function teamThroughputHtml(D, limit){
  const {exact,rows}=teamThroughputRows(D);
  const shown=rows.slice(0,limit||6);
  const max=Math.max(1,...shown.map(r=>num(r.deliveredToday)));
  const sub=r=>`${r.total===null?"":r.total+" tasks · "}done ${r.done===null?"—":r.done} · running ${
    r.running===null?"—":r.running} · verification ${
    r.verification===null?"—":r.verification} · queue ${
    r.queue===null?"—":r.queue} · blocked ${
    r.blocked===null?"—":r.blocked}`;
  return `<div class="card"><h2>${icon("users")} Team throughput · delivered today${
    analyticsSourcePill(exact,"team aggregate")}</h2>
    ${shown.length?shown.map(r=>analyticsBarRow(
      esc(displayTeamName(r.team)),r.deliveredToday,max,
      esc(sub(r)),"green")).join("")
      :`<p class="small muted">No team activity recorded yet.</p>`}
    ${rows.length>shown.length?`<p class="small muted">Top ${
      shown.length} of ${rows.length} teams by delivered today.
      <a href="#/team">All teams →</a></p>`
      :`<p class="small"><a href="#/team">Teams page →</a></p>`}</div>`;
}
function hourlyPeakData(D, now){
  now=now||Date.now();
  const currentStart=dhakaHourStart(now);
  const buckets=[];
  for(let i=23;i>=0;i--)
    buckets.push({start:currentStart-i*3600e3,done:0,newCount:0,
      isCurrent:i===0});
  const keyOf=start=>
    new Date(start+DHAKA_OFFSET_MS).toISOString().slice(0,13);
  const byKey=new Map(buckets.map(b=>[keyOf(b.start),b]));
  let source, exact;
  if(Array.isArray(D.hourly_task_counts)){
    /* Cap-proof Dhaka-hour aggregate (backend hourly_task_counts);
       hour_start Dhaka wall time, offset থাকলে instant ধরে মেলানো। */
    exact=true; source="hourly aggregate · last 24h · Dhaka";
    for(const r of D.hourly_task_counts){
      if(!r||!aggInView(D,r)) continue;
      const raw=String(r.hour_start||"");
      let key;
      if(/Z$|[+-]\d\d:?\d\d$/.test(raw)){
        const ms=Date.parse(raw);
        if(!Number.isFinite(ms)) continue;
        key=keyOf(dhakaHourStart(ms));
      }else key=raw.replace(" ","T").slice(0,13);
      const b=byKey.get(key); if(!b) continue;
      b.done+=num(r.done_count); b.newCount+=num(r.new_count);
    }
  }else{
    const r=hourlyCompletedTasks(D,now,24);
    exact=false;
    source=r.exact
      ?"hourly detail list (cap 5,000/24h) · aggregate unavailable"
      :"partial · capped tasks payload · aggregate unavailable";
    for(const hb of r.buckets){
      const b=byKey.get(keyOf(hb.start));
      if(b) b.done=hb.tasks.length;
    }
    if(Array.isArray(D.hourly_new_tasks))
      for(const hb of hourlyNewTasks(D,now,24).buckets){
        const b=byKey.get(keyOf(hb.start));
        if(b) b.newCount=hb.tasks.length;
      }
  }
  const total24=buckets.reduce((a,b)=>a+b.done,0);
  const new24=buckets.reduce((a,b)=>a+b.newCount,0);
  let peak=null;
  for(const b of buckets)
    if(b.done>0&&(!peak||b.done>peak.done)) peak=b;
  return {buckets,peak,total24,new24,source,exact};
}
function hourlyPeakHtml(D, now){
  now=now||Date.now();
  const {buckets,peak,total24,new24,source,exact}=
    hourlyPeakData(D,now);
  const hourFmt=ms=>fmtWith(DHAKA_H,ms);
  const dayFmt=ms=>fmtWith(DHAKA_DM,ms);
  const label=b=>(dayFmt(b.start)!==dayFmt(now)
    ?dayFmt(b.start)+" · ":"")+hourFmt(b.start)+
    (b.isCurrent?" · this hour":"");
  const max=Math.max(1,...buckets.map(b=>b.done));
  const cols=buckets.map(b=>`<div title="${esc(label(b))} — ${
      b.done} done${b.newCount?" · "+b.newCount+" new":""}"
      style="flex:1;display:flex;align-items:flex-end;height:56px;min-width:0">
      <div style="width:100%;border-radius:3px 3px 0 0;height:${
        Math.max(3,Math.round(b.done/max*100))}%;background:${
        peak&&b.start===peak.start?"var(--orange)":"var(--green)"}"></div></div>`).join("");
  const top=buckets.filter(b=>b.done>0)
    .sort((a,b)=>b.done-a.done||b.start-a.start).slice(0,4);
  return `<div class="card"><h2>${icon("clock")} Hourly completion peak${
    analyticsSourcePill(exact,"hourly aggregate")}</h2>
    ${peak?`<p style="margin:4px 0"><b style="font-size:1.35rem">${
        esc(label(peak))}</b> <span class="muted">peak · ${
        peak.done} done in that hour</span></p>`
      :`<p class="small muted">No completions in the last 24 hours.</p>`}
    <div style="display:flex;gap:2px;align-items:flex-end"
      role="img" aria-label="Completed tasks per hour, last 24 hours, Dhaka time">${cols}</div>
    <div class="rowflex small muted" style="justify-content:space-between">
      <span>${esc(hourFmt(buckets[0].start))} −23h</span>
      <span>${total24} done / 24h${new24?" · "+new24+" new":""}</span>
      <span>now</span></div>
    ${top.map(b=>analyticsBarRow(esc(label(b)),b.done,max,
      b.newCount?esc(b.newCount+" new tasks that hour"):"","green")).join("")}
    <p class="small muted">Source: ${esc(source)}.</p></div>`;
}
/* Daily Analytics (Alex 2026-12-06): আজকের মোট
   (headline done_today/incoming_today) + শেষ 31 Dhaka date-এর
   work curve (backend daily_task_counts aggregate, hourly
   ধাঁচে cap-proof)। Aggregate payload-এ না থাকলে curve
   বানানো নয় — সৎ unavailable, আজকের সংখ্যা headline/
   partial labelসহ। Fixed-height chart: realtime re-render-এ
   scroll jump নয়। */
function dailyAnalyticsData(D,now,k){
  now=now||Date.now();
  const todayStr=ovDhakaDay(new Date(now).toISOString());
  const buckets=[];
  if(todayStr){
    const [yy,mm,dd]=todayStr.split("-").map(Number);
    for(let i=30;i>=0;i--){
      const d=new Date(Date.UTC(yy,mm-1,dd-i));
      buckets.push({day:d.toISOString().slice(0,10),
        done:0,newCount:0,isToday:i===0}); }
  }
  const exact=Array.isArray(D&&D.daily_task_counts);
  if(exact){
    const byDay=new Map(buckets.map(b=>[b.day,b]));
    for(const r of D.daily_task_counts){
      if(!r||!aggInView(D,r)) continue;
      const b=byDay.get(String(r.day||"").slice(0,10));
      if(!b) continue;
      b.done+=num(r.done_count); b.newCount+=num(r.new_count); }
  }
  const todayBucket=buckets[buckets.length-1]||null;
  const pickToday=(fromK,fromBucket)=>
    fromK!==null&&fromK!==undefined?fromK
      :exact&&todayBucket?fromBucket:null;
  return {buckets,exact,
    doneToday:pickToday(k?k.doneToday:null,
      todayBucket?todayBucket.done:null),
    incomingToday:pickToday(k?k.incomingToday:null,
      todayBucket?todayBucket.newCount:null),
    done31:exact?buckets.reduce((a,b)=>a+b.done,0):null,
    new31:exact?buckets.reduce((a,b)=>a+b.newCount,0):null,
    peak:exact?buckets.reduce((best,b)=>
      !best||b.done>best.done?b:best,null):null}; }
function dailyAnalyticsHtml(D,k,now){
  const data=dailyAnalyticsData(D,now,k);
  const {buckets,exact}=data;
  const fmtDay=day=>{
    return fmtWith(UTC_DM,Date.parse(day+"T12:00:00Z")); };
  const stat=(label,value,sub)=>`<div class="daily-stat">
      <span class="lbl">${label}</span>
      <b>${value===null||value===undefined?"—":value}</b>
      <small>${sub}</small></div>`;
  let chart;
  if(!exact){
    chart=`<div class="daily-chart daily-chart-empty" role="img"
      aria-label="Month work curve unavailable">
      <p class="small muted">Month curve unavailable — the
      daily aggregate is not in this payload yet. No curve is
      invented from capped data.</p></div>`;
  }else{
    const W=640,H=190,padL=38,padR=14,padT=16,padB=30;
    const max=Math.max(1,...buckets.map(b=>
      Math.max(b.done,b.newCount)));
    const x=i=>padL+(W-padL-padR)*(buckets.length<2?0
      :i/(buckets.length-1));
    const y=v=>padT+(H-padT-padB)*(1-v/max);
    const line=key=>buckets.map((b,i)=>
      (i?"L":"M")+x(i).toFixed(1)+" "+y(b[key]).toFixed(1))
      .join(" ");
    const area=line("done")+" L"+x(buckets.length-1).toFixed(1)
      +" "+y(0)+" L"+x(0).toFixed(1)+" "+y(0)+" Z";
    const grid=[0,0.5,1].map(f=>{
      const v=Math.round(max*f);
      return `<line x1="${padL}" x2="${W-padR}" y1="${y(v)}"
        y2="${y(v)}" class="daily-grid"/>
        <text x="${padL-6}" y="${y(v)+4}" text-anchor="end"
        class="daily-axis">${v}</text>`; }).join("");
    const dots=(key,cls)=>buckets.map((b,i)=>
      `<circle cx="${x(i).toFixed(1)}" cy="${y(b[key]).toFixed(1)}"
        r="${b.isToday?4:2.2}" class="daily-dot ${cls}">
        <title>${esc(fmtDay(b.day))} — ${b.done} done · ${
        b.newCount} new</title></circle>`).join("");
    const first=buckets[0],mid=buckets[15],
      last=buckets[buckets.length-1];
    chart=`<div class="daily-chart">
      <svg viewBox="0 0 ${W} ${H}" role="img"
        aria-label="Work curve, last 31 days in Dhaka time: ${
        data.done31} done and ${data.new31} new tasks">
        ${grid}
        <path d="${area}" class="daily-area"/>
        <path d="${line("newCount")}" class="daily-line is-new"/>
        <path d="${line("done")}" class="daily-line is-done"/>
        ${dots("newCount","is-new")}${dots("done","is-done")}
        <text x="${x(0)}" y="${H-8}" class="daily-axis">${
          first?esc(fmtDay(first.day)):""}</text>
        <text x="${x(15)}" y="${H-8}" text-anchor="middle"
          class="daily-axis">${mid?esc(fmtDay(mid.day)):""}</text>
        <text x="${x(buckets.length-1)}" y="${H-8}"
          text-anchor="end" class="daily-axis">Today${
          last?" · "+esc(fmtDay(last.day)):""}</text>
      </svg></div>
      <div class="daily-legend">
        <span><i class="daily-swatch is-done"></i>Done per day</span>
        <span><i class="daily-swatch is-new"></i>New per day</span>
        ${data.peak&&data.peak.done?`<span class="muted">Peak ${
          data.peak.done} done · ${esc(fmtDay(data.peak.day))}</span>`:""}
      </div>`;
  }
  return `<section class="card daily-analytics"
      aria-label="Daily analytics">
    <h2>${icon("chart")} Daily analytics${
      analyticsSourcePill(exact,"daily aggregate")}</h2>
    <p class="sub daily-sub">Today in Dhaka time, and the work
      curve for the last 31 days.</p>
    <div class="daily-stats">
      ${stat("Done today",data.doneToday,"completed · Dhaka date")}
      ${stat("New today",data.incomingToday,"created · Dhaka date")}
      ${stat("Done · 31 days",data.done31,
        exact?"avg "+(data.done31/31).toFixed(1)+" per day"
          :"aggregate unavailable")}
      ${stat("New · 31 days",data.new31,
        exact?"net "+(data.done31-data.new31>=0?"+":"")
          +(data.done31-data.new31)+" vs new"
          :"aggregate unavailable")}
    </div>
    ${chart}
    <p class="small muted daily-foot">Source: ${
      exact?"daily_task_counts aggregate (31 Dhaka dates) · "
        +"today from headline done_today / incoming_today"
        :"headline today totals; daily aggregate pending"
        +(k&&k.hasAggregate?"":" · today counts partial, capped payload")
      }.</p>
  </section>`;
}
function flowHealthHtml(D, k){
  k=k||kpis(D);
  const agg=boardTotals(D);
  const verifyAge=agg?agg.verificationOldestAgeSeconds:null;
  const verifyP50=agg?agg.verificationP50AgeSeconds:null;
  const verifyP95=agg?agg.verificationP95AgeSeconds:null;
  let queueAgeMs=null, queueExact=false;
  for(const s of D.team_work_stats||[]){
    if(!s||!aggInView(D,s)) continue;
    const at=Date.parse(s.oldest_actionable_queue_created_at||"");
    if(Number.isFinite(at)){ queueExact=true;
      const age=Math.max(0,Date.now()-at);
      if(queueAgeMs===null||age>queueAgeMs) queueAgeMs=age; }
  }
  if(queueAgeMs===null)
    queueAgeMs=oldestQueueAgeMs(D.tasks||[],Date.now());
  const rows=[
    ["Verification",k.verify,"orange",
      k.verify?(verifyAge!=null
        ?"oldest "+fmtDurS(verifyAge)+" in verification"
          +(verifyP50!=null&&verifyP95!=null
            ?" · p50 "+fmtDurS(verifyP50)
              +" · p95 "+fmtDurS(verifyP95)
            :" · p50/p95 UNKNOWN")
        :"oldest age UNKNOWN — aggregate unavailable")
        :"verification queue empty"],
    ["Queue · actionable",k.waiting,"",
      k.waiting?(queueAgeMs!=null
        ?"oldest waiting "+fmtAge(queueAgeMs)+
          (queueExact?" · team aggregate":" · capped payload")
        :"oldest age UNKNOWN")
        :"queue empty"],
    ["Blocked tasks",k.blocked,"red",
      "open blockers "+k.openBlockers],
    ["Parked",k.parked,"orange","justified wait "+k.justifiedWait],
    ["Mama gate open",k.mamaOpen,"",
      k.mamaOpen>3?"over target ≤3":"target ≤3"]];
  const max=Math.max(1,...rows.map(r=>num(r[1])));
  return `<div class="card"><h2>${icon("search")} Verification / queue / blocked${
    analyticsSourcePill(k.hasAggregate,"headline aggregate")}</h2>
    ${rows.map(([label,v,cls,sub])=>
      analyticsBarRow(esc(label),num(v),max,esc(sub),cls)).join("")}
    <p class="small muted">WIP (running + verification) ${
      num(k.running)+num(k.verify)} · awaiting approval ${
      k.awaiting||0} · Ready ${k.ready} (${mentorReadySpan(k)}) · alarm ${k.alarm}.</p></div>`;
}
function mentorAnalyticsRows(D){
  const tasks=D.tasks||[];
  return (D.mentors||[]).map(m=>{
    const sk=spaceKeyForMentorId(m.mentor_id);
    const agg=sk?projectAggFor(D,sk):null;
    const mine=sk?tasks.filter(t=>t.space_key===sk):[];
    const pick=(a,b)=>a!==null&&a!==undefined?a:b;
    const total=pick(agg&&agg.total,mine.length);
    const done=pick(agg&&agg.done,
      mine.filter(t=>t.status==="সম্পন্ন").length);
    const active=mine.filter(t=>
      ["চলছে","verification"].includes(t.status));
    return {mentor:m,spaceKey:sk,gate:mentorGateFor(D,m.mentor_id),
      exact:!!agg,total,done,
      running:pick(agg&&agg.running,
        mine.filter(t=>t.status==="চলছে").length),
      verification:pick(agg&&agg.verification,
        mine.filter(t=>t.status==="verification").length),
      queue:pick(agg&&agg.queue,mine.filter(isQueueTask).length),
      blocked:pick(agg&&agg.blocked,
        mine.filter(t=>t.status==="blocked").length),
      pct:total?Math.round(done/total*100):null,
      activeTitles:active.slice(0,2).map(t=>t.title),
      activeTeams:[...new Set(active.map(t=>teamNameOf(t)))]};
  });
}
function mentorProgressHtml(D, showWork){
  const rows=mentorAnalyticsRows(D);
  if(!rows.length)
    return `<div class="card"><h2>${icon("teacher")} Mentor progress</h2>
      <p class="small muted">No mentor projects in this view yet.</p></div>`;
  const body=rows.map(r=>{
    const g=r.gate;
    const label=r.spaceKey
      ?`<a href="#/project/${esc(r.spaceKey)}">${esc(
          mentorDisplayLabel(r.mentor,r.mentor.name))}</a>`
      :esc(mentorDisplayLabel(r.mentor,r.mentor.name));
    const sub=`${r.done}/${r.total} done · run ${r.running} · `+
      `ver ${r.verification} · queue ${r.queue} · blk ${r.blocked}`+
      (g?` · ${g.gate||g.stage||"UNKNOWN"} · ${
        String(g.verdict||"UNKNOWN").replace(/_/g," ")} · `+
        `READY ${g.ready_for_test!=null?g.ready_for_test:"UNKNOWN"}`
        :" · gate UNKNOWN")+
      (r.exact?"":" · partial");
    const work=showWork?(r.activeTitles.length
      ?`<div class="small muted home-now-line" title="${
          esc(r.activeTitles.join(" · "))}">Now: ${
          esc(r.activeTitles[0])}${
          r.activeTeams.length?" — "+esc(r.activeTeams
            .map(t=>displayTeamName(t)).join(", ")):""}</div>`
      :`<div class="small muted" style="margin:2px 0 8px">No running work right now.</div>`):"";
    return analyticsBarRow(label,
      r.pct===null?"—":r.pct+"%",100,esc(sub),
      r.blocked?"orange":"green")+work;
  }).join("");
  return `<div class="card"><h2>${icon("teacher")} ${
    showWork?"Project / mentor activity":"Mentor progress"}${
    analyticsSourcePill(rows.every(r=>r.exact),"project aggregate")}</h2>
    ${body}
    <p class="small muted">Bar = done share of project tasks.
    Demo Gate LOCKED · <a href="#/projects">Projects →</a></p></div>`;
}
function kpiAnalyticsHtml(D){
  const k=kpis(D);
  return `<h2 style="font-size:1.15rem;margin:22px 0 4px">${
    icon("chart")} Board analytics · live now</h2>
  <p class="sub">Whole-board snapshot from existing aggregates —
  independent of the KPI period above. Capped fallbacks are
  labelled partial, never presented as totals.</p>
  <div class="grid cols2eq" style="margin-bottom:18px">
    ${statusFunnelHtml(D,k)}
    ${flowHealthHtml(D,k)}
  </div>
  <div class="grid cols3" style="margin-bottom:18px">
    ${teamThroughputHtml(D,6)}
    ${hourlyPeakHtml(D)}
    ${mentorProgressHtml(D,false)}
  </div>`;
}
/* Home fold (Alex 2026-12-06 22:23): text-heavy detail section
   minimize — native <details> default closed, summary-তে count।
   Empty body হলে fold-ই render নয়। Owner analytics উপরে visual,
   detail এক click-এ। Closed details body browser layout/paint
   করে না — scroll jank-এর মূল fix।
   Open-state (2026-12-06): stable foldKey থাকলে state.homeFoldOpen
   থেকে open restore হয় — live re-render-এ খোলা fold বন্ধ হয় না।
   Key ছাড়া call আগের মতোই default closed (backward compatible)। */
/* শুধু ভারী list fold lazy (Running now = সব running task-এর
   table, Recent chain); ছোট strip-গুলো আগের মতো সবসময় DOM-এ। */
const HOME_FOLD_LAZY=new Set(["running","chain"]);
function homeFold(title,count,body,foldKey){
  if(!body||!String(body).trim()) return "";
  const open=!!(foldKey&&state.homeFoldOpen
    &&state.homeFoldOpen[foldKey]);
  return `<details class="card home-fold"${
    foldKey?` data-home-fold="${esc(foldKey)}"`:""}${
    open?" open":""}><summary>`
    +`<span class="home-fold-title">${title}</span>`
    +(count!=null?` <span class="hint">(${count})</span>`:"")
    +`<span class="home-fold-chev" aria-hidden="true"></span></summary>`
    /* Perf (review loop): বন্ধ fold-এর body DOM-এ নয় — Running now
       table একাই 2.6k node লুকিয়ে parse/style হতো। খুললে toggle
       handler render() ডাকে, তখন body বসে (state.homeFoldOpen)। */
    +(open||!HOME_FOLD_LAZY.has(foldKey)?`<div class="home-fold-body">${body}</div>`
      :`<div class="home-fold-body" data-fold-lazy></div>`)+`</details>`;
}
function homeFoldStateForTest(patch){
  if(patch) state.homeFoldOpen=Object.assign({},patch);
  return state.homeFoldOpen; }
/* Home fold summary counts (checker শর্ত ১, 2026-12-06): প্রতিটা
   fold-এর summary count body-র একই helper/aggregate থেকে —
   summary আর body কখনো disagree নয়, সংখ্যা বানানো নয়।
   Capped/fallback উৎসে সৎ "partial" label: hourly backend
   24h list না থাকলে capped tasks, running-by-team view-এর
   tenant-এর stats row না থাকলে capped tasks (অন্য tenant-এর
   row partial মোছে না — runningByTeam-এর একই tenant filter),
   scheduled backend cap 200, board
   truth aggregate না থাকলে capped tasks, WIP aggregate না
   থাকলে capped tasks। Automation counts row না থাকলে
   সংখ্যার বদলে "counts unavailable"। */
function homeFoldCounts(D,k,now){
  now=now||Date.now(); k=k||kpis(D);
  const pl=(n,w)=>n+" "+w+(n===1?"":"s");
  const hn=hourlyNewTasks(D,now,6), hc=hourlyCompletedTasks(D,now,6);
  const sum6=r=>r.buckets.reduce((n,b)=>n+b.tasks.length,0);
  const hourly=sum6(hn)+" new · "+sum6(hc)+" done · last 6h"
    +(hn.exact&&hc.exact?"":" · partial");
  const checks=D&&D.ops_health&&Array.isArray(D.ops_health.checks)
    ?D.ops_health.checks.length:null;
  const flow=(k.running+k.verify)+" WIP"
    +(checks!=null?" · "+pl(checks,"health check"):"")
    +(k.hasAggregate?"":" · partial");
  const rbt=runningByTeam(D,now);
  const runningByTeamCount=pl(rbt.teams.length,"team")+" · "
    +rbt.running+" running · "+rbt.verification+" verification"
    +((D.team_work_stats||[]).some(s=>s&&s.canonical_team&&
      aggInView(D,s))?"":" · partial");
  const sched=scheduledByTeam(D,now);
  const scheduled=sched.total+" scheduled · "
    +pl(sched.teams.length,"team")
    +(sched.total>=200?" · partial":"");
  const ac=((D&&D.automation_counts)||[])[0];
  const automation=ac
    ?num(ac.auto_open)+" auto open · "
      +num(ac.auto_created_today)+" created today"
    :"counts unavailable";
  const entries=roadmapVisibility(D);
  const gateWaiting=entries.filter(e=>
    /CONDITION|UNKNOWN|BLOCK/.test(e.gate)).length;
  const roadmap=pl(entries.length,"mentor project")+" · "
    +gateWaiting+" at a gate/condition";
  const bt=boardTruth(D,now);
  const boardTruthCount=bt.staleCount+" stale · "
    +bt.receiptLessCount+" receipt-less · "
    +bt.spawnLessCount+" no spawn receipt"
    +(bt.hasAggregate?"":" · partial");
  const standing=((D&&D.teams)||[]).filter(t=>t.is_standing).length;
  const quickDispatch=pl(standing,"standing team")+" · auto-route";
  return {hourly,flow,runningByTeam:runningByTeamCount,scheduled,
    automation,roadmap,boardTruth:boardTruthCount,quickDispatch};
}

/* Mentor stage pipeline cards (Alex 2026-12-06 23:39+23:40):
   Home-এর প্রথম section — প্রতিটা mentor-এর graphical 12-stage
   pipeline, data-driven (mentor add হলে card বাড়বে, hardcoded
   ছয় নয়; Brad/Kevin parked আলাদা)। Tick/% আসল data থেকে:
   payload mentor_resource_ledger row (DB, ingest-counted;
   hardcoded snapshot নেই — row না থাকলে UNKNOWN),
   mentor_gates verdict/spec/candidate/
   ready, tenant_projects aggregate (board done/total, running),
   strategies/engines/backtest_runs payload। Denominator
   UNKNOWN হলে % নয়, UNKNOWN লেখা। READY 0/Demo হয়নি বলে
   Stage 11/12 tick কখনো নয় এখন। Stage list data-driven —
   ধাপ যোগ/বদল এই তালিকায়। */
const MENTOR_STAGE_DEFS=[
  {key:"selected",label:"Selected for cloning"},
  {key:"collect",label:"Resources collect"},
  {key:"res-analysis",label:"Resources analysis"},
  {key:"research",label:"Research & analysis"},
  {key:"strategy",label:"Strategy build"},
  {key:"gate",label:"Gate / Validation"},
  {key:"prereg",label:"Pre-registration lock"},
  {key:"backtest",label:"Backtesting"},
  {key:"holdout",label:"Holdout"},
  {key:"shadow",label:"Shadow"},
  {key:"demo",label:"Demo"},
  {key:"live",label:"Live"}];
/* Resource ledger: payload D.mentor_resource_ledger row-ই একমাত্র
   উৎস (Backend contract 2026-12-07)। Hardcoded snapshot/fallback
   নেই — row না থাকলে UNKNOWN, stale সংখ্যা সত্য সাজানো নয়।
   total/target NULL মানে denominator UNKNOWN — % বানানো নয়।
   Row বদলালে board_notify→SSE refetch-এ card reload ছাড়া
   হালনাগাদ হয় (বিদ্যমান পথ, নতুন channel নয়)। */
function mentorLedgerNum(v){
  if(v==null||v==="") return null;
  const n=Number(v);
  return Number.isFinite(n)&&n>=0?n:null; }
function mentorLedgerFor(D,mentorKey){
  const rows=((D&&D.mentor_resource_ledger)||[]).filter(r=>r&&
    r.mentor_key===mentorKey&&aggInView(D,r));
  if(!rows.length) return null;
  rows.sort((a,b)=>new Date(b.updated_at||b.counted_at||0)
    -new Date(a.updated_at||a.counted_at||0));
  const r=rows[0];
  return {tenant_id:r.tenant_id,mentor_key:r.mentor_key,
    total:mentorLedgerNum(r.total),
    transcriptDone:mentorLedgerNum(r.transcript_done),
    blocked:mentorLedgerNum(r.blocked),
    targetTotal:mentorLedgerNum(r.target_total),
    targetDone:mentorLedgerNum(r.target_done),
    analysisDone:mentorLedgerNum(r.analysis_done),
    analysisTotal:mentorLedgerNum(r.analysis_total),
    inventoryState:String(r.inventory_state||"unknown"),
    inventoryNote:r.inventory_note?String(r.inventory_note):"",
    captionAccuracy:String(r.caption_accuracy||"UNKNOWN"),
    source:r.source?String(r.source):"",
    provenance:r.provenance||null,
    countedAt:r.counted_at||null,
    updatedBy:r.updated_by?String(r.updated_by):"",
    updatedAt:r.updated_at||null}; }
function mentorLedgerAge(countedAt){
  const t=countedAt?new Date(countedAt).getTime():NaN;
  if(!Number.isFinite(t)) return "counted UNKNOWN";
  const mins=Math.max(0,Math.floor((Date.now()-t)/60000));
  if(mins<1) return "counted just now";
  if(mins<60) return "counted "+mins+"m ago";
  const hrs=Math.floor(mins/60);
  if(hrs<48) return "counted "+hrs+"h ago";
  return "counted "+Math.floor(hrs/24)+"d ago"; }
/* আসল ছবি (Alex 2026-12-06 23:50): placeholder/avatar/initial
   নয় — প্রতিটা mentor-এর নিজের official channel/site ছবি,
   self-hosted square crop। Source তালিকা report-এ
   (HOME-RESUME-DRAG-ANALYTICS-REPORT-2026-12-06.md §visual):
   M01 official channel portrait (stylized, তাঁর public
   identity), M02 official about page photo, M03 Steven Hart
   official channel video thumbnail crop, Dale trader-dale.com,
   Volman book cover (public মুখের ছবি নেই — সৎ label),
   Davidd channel banner মুখ crop, Brad public portrait,
   Kevin kjtradingsystems.com। অন্যের ছবি নয়। */
const MENTOR_STAGE_PHOTOS={
  "mentor-01":{src:"/mentor-01.webp",
    kind:"Official channel portrait"},
  "mentor-02":{src:"/mentor-02.webp",
    kind:"Photo · tradingwithrayner.com"},
  "mentor-03":{src:"/mentor-03.webp",
    kind:"Photo · Steven Hart, official channel"},
  "mentor-trader-dale":{src:"/mentor-trader-dale-stage.webp",
    kind:"Photo · trader-dale.com"},
  "mentor-bob-volman":{src:"/mentor-bob-volman-stage.webp",
    kind:"Book cover · no public face photo"},
  "mentor-daviddtech":{src:"/mentor-daviddtech-stage.webp",
    kind:"Photo · official channel banner"},
  "mentor-brad-goh":{src:"/mentor-brad-goh-stage.webp",
    kind:"Photo · Brad Goh"},
  "mentor-kevin-davey":{src:"/mentor-kevin-davey-stage.webp",
    kind:"Photo · kjtradingsystems.com"},
  "mentor-jadecap":{src:"/mentor-jadecap-stage.webp",
    kind:"Photo · official channel avatar (@JadeCap)"},
  "mentor-secret-mindset":{src:"/mentor-secret-mindset-stage.webp",
    kind:"Official channel avatar · no public face photo"}};
/* READY_FOR_TEST একটাই উৎস (checker শর্ত ৩, 2026-12-06):
   Demo stage detail আর card footer দুটোই এই মান পড়ে — gate
   row না থাকলে দুটোতেই UNKNOWN, একটায় 0 আরেকটায় UNKNOWN নয়। */
function mentorStageReady(D,e){
  const gate=mentorGateFor(D,mentorIdForSpace(e.key));
  return gate&&gate.ready_for_test!=null
    ?num(gate.ready_for_test):null; }
/* Glow শুধু আসল live frontier stage-এ (checker শর্ত ২ +
   Alex 23:50: blink নয়, theme-রঙের lighting glow):
   running/verification কাজ (e.active) না থাকলে কোনো stage-এই
   glow নয় — idle mentor-এর চলমান stage-গুলো স্থির থাকে।
   Live কাজ থাকলে pipeline ক্রমে প্রথম active stage-টাই
   frontier, একটাই glow। Parked mentor-এ glow নয়। */
function mentorStageFrontierKey(stages,active,parked){
  if(parked||!(active>0)) return null;
  const frontier=(stages||[]).find(s=>s.state==="active");
  return frontier?frontier.key:null; }
/* Connected wire (Alex 23:50): উপর থেকে complete অংশ পর্যন্ত
   wire জ্বলবে — প্রথম অসম্পূর্ণ stage-এর dot পর্যন্ত ভগ্নাংশ
   (0..1)। সব done হলে 1, প্রথমটাই অসম্পূর্ণ হলে 0। */
function mentorStageWireFraction(stages){
  const list=stages||[];
  if(list.length<2) return list.length&&list[0].state==="done"?1:0;
  const firstOpen=list.findIndex(s=>s.state!=="done");
  if(firstOpen<0) return 1;
  return firstOpen/(list.length-1); }
function mentorStageStates(D,e){
  const gate=mentorGateFor(D,mentorIdForSpace(e.key));
  const led=mentorLedgerFor(D,e.key);
  const mentorId=mentorIdForSpace(e.key);
  const strategies=(D.strategies||[]).filter(x=>x.mentor_id===mentorId);
  const engines=(D.engines||[]).filter(x=>x.mentor_id===mentorId);
  const backtests=(D.backtest_runs||[]).filter(x=>x.mentor_id===mentorId);
  const verdict=String((gate&&gate.verdict)||"").toUpperCase();
  const gateText=((gate&&gate.stage)||"")+" "+((gate&&gate.gate)||"")
    +" "+((gate&&gate.spec_state)||"")+" "
    +((gate&&gate.candidate_state)||"");
  const ready=mentorStageReady(D,e);
  const st=(state,detail,pct)=>({state,detail:detail||"",
    pct:pct==null?null:pct});
  /* Target % শুধু target_total+target_done দুটোই আসল সংখ্যা
     হলে; একটা NULL হলেই target UNKNOWN, কোনো % নয়। */
  const targetKnown=!!(led&&led.targetTotal>0
    &&led.targetDone!=null);
  const targetPct=targetKnown
    ?Math.round(led.targetDone/led.targetTotal*1000)/10:null;
  const ledNote=led?[led.blocked?" · "+led.blocked+" blocked":"",
    led.inventoryNote?" · "+led.inventoryNote:"",
    " · "+mentorLedgerAge(led.countedAt),
    " · captions "+led.captionAccuracy].join(""):"";
  /* Stage semantics (Alex 2026-12-07 13:01): Stage 2 collect =
     total mapped + transcript library + target; Stage 3 analysis =
     আসল extraction/numeric-audit coverage (analysis_done/total),
     transcript coverage নয়। Stage 4 research = board task
     progress, per-resource analysis নয়। counted age দুটোতেই —
     stale হলে চোখে পড়বে। */
  const ageNote=led?" · "+mentorLedgerAge(led.countedAt):"";
  const libraryNote=led&&led.total!=null&&led.transcriptDone!=null
    ?" · "+led.transcriptDone+"/"+led.total+" transcripts"
    :led&&led.transcriptDone!=null
      ?" · "+led.transcriptDone
        +" transcripts · denominator UNKNOWN"
      :" · transcript count UNKNOWN";
  const targetNote=targetKnown
    ?" · "+led.targetDone+"/"+led.targetTotal+" target"
    :" · target UNKNOWN";
  const collectStage=!led
    ?st("unknown","resource ledger not recorded yet"
      +" · transcript target UNKNOWN")
    :led.inventoryState==="complete"&&led.total!=null
      ?st(targetKnown&&led.targetDone>=led.targetTotal
          ?"done":"active",
        led.total+" resources mapped"+libraryNote+targetNote
        +(led.blocked?" · "+led.blocked+" blocked":"")+ageNote,
        targetPct)
      :led.inventoryState==="not_recorded"&&!targetKnown
        ?st("unknown","resource ledger not recorded yet"
          +" · transcript target UNKNOWN")
        :st("active",(led.inventoryNote
          ||("inventory "+led.inventoryState.replace(/_/g," ")
            +" — denominator UNKNOWN"))
          +libraryNote+targetNote+ageNote,targetPct);
  const analysisKnown=!!(led&&led.analysisTotal>0
    &&led.analysisDone!=null);
  const analysisPct=analysisKnown
    ?Math.round(led.analysisDone/led.analysisTotal*1000)/10:null;
  const analysisStage=!led
    ?st("unknown","analysis coverage UNKNOWN · target UNKNOWN")
    :analysisKnown
      ?st(led.analysisDone>=led.analysisTotal?"done":"active",
        analysisPct+"% · "+led.analysisDone+"/"+led.analysisTotal
        +" analyzed (extraction/numeric-audit coverage)"
        +targetNote+ageNote
        +" · captions "+led.captionAccuracy,analysisPct)
      :st("unknown","analysis coverage UNKNOWN"
        +targetNote+ageNote
        +" · captions "+led.captionAccuracy);
  const researchPct=e.total?Math.round(e.done/e.total*100):null;
  const shadow=engines.some(x=>/shadow|paper/i.test(
    String(x.execution_mode||"")+" "+String(x.lifecycle_state||"")));
  const liveEng=engines.some(x=>/live/i.test(
    String(x.execution_mode||"")));
  const states={
    selected:st("done",e.parked?"Parked — decision pending":"final"),
    collect:collectStage,
    "res-analysis":analysisStage,
    research:st(e.active>0?"active":researchPct>=100?"done":"active",
      e.aggregateMissing?"board totals not in payload"
        :(researchPct!=null?researchPct+"% · ":"")
          +e.done+"/"+e.total+" board tasks done"
          +(e.active?" · "+e.active+" running now":""),
      researchPct),
    strategy:st(strategies.length||gate?"active":"todo",
      strategies.length?strategies.length+" strateg"
        +(strategies.length>1?"ies":"y")+" recorded"
        :gate?"spec: "+(gate.spec_state||"UNKNOWN")
          +" · candidate: "+(gate.candidate_state||"UNKNOWN")
          :"no strategy/spec record yet"),
    gate:!gate?st("unknown","no gate row recorded")
      :/^(PASS|APPROVED|ACCEPTED)$/.test(verdict)
        ?st("done",verdict)
        :st("active",((gate.gate||gate.stage||"gate")+" · "
          +(verdict||"UNKNOWN").replace(/_/g," "))),
    prereg:/pre-?reg|lock|freeze/i.test(gateText)
      ?st("active","mentioned in gate record — lock not proven")
      :st("todo","not locked yet"),
    backtest:backtests.length
      ?st(backtests.some(b=>/complete|done|pass/i.test(
          String(b.status||"")))?"done":"active",
        backtests.length+" backtest run(s) recorded")
      :st("todo","no backtest run recorded"),
    holdout:st("todo","no holdout result recorded"),
    shadow:shadow?st("active","shadow/paper engine recorded")
      :st("todo","not started"),
    demo:st("todo","READY_FOR_TEST "
      +(ready==null?"UNKNOWN":ready)+" · Demo Gate LOCKED"),
    live:liveEng?st("active","live engine recorded")
      :st("todo","not started — separate Alex approval")};
  return MENTOR_STAGE_DEFS.map(d=>({key:d.key,label:d.label,
    ...states[d.key]}));
}
function mentorStageCardsHtml(D){
  const projects=overviewProjects(D);
  if(!projects.length) return "";
  const core=projects.filter(e=>!e.parked);
  const parked=projects.filter(e=>e.parked);
  const card=(e,i)=>{
    const stages=mentorStageStates(D,e);
    const numMatch=/^mentor-0*(\d+)$/.exec(e.key);
    const numLabel=numMatch?"Mentor "+String(numMatch[1]).padStart(2,"0")
      :"Mentor clone · #"+(i+1);
    const photo=MENTOR_STAGE_PHOTOS[e.key];
    const shortName=e.name.split(" — ")[0]
      .replace(/\s*·\s*Mentor (clone|0\d)$/,"");
    const frontierKey=mentorStageFrontierKey(stages,e.active,
      e.parked);
    const wire=mentorStageWireFraction(stages);
    const ready=mentorStageReady(D,e);
    const steps=stages.map((s,j)=>`<li class="ms-step is-${s.state}${
        s.key===frontierKey?" is-frontier":""}"
        title="${esc(s.label+" — "+s.detail)}">
        <span class="ms-dot">${s.state==="done"?icon("check"):j+1}</span>
        <span class="ms-step-label">${esc(s.label)}</span>
        ${s.pct!=null?`<span class="ms-bar" aria-hidden="true"><i style="width:${Math.max(0,Math.min(100,s.pct))}%"></i></span>`:""}
        <span class="ms-step-detail">${esc(s.detail)}</span></li>`).join("");
    return `<article class="card ms-card${e.parked?" is-parked":""}"
      data-mentor-stage="${esc(e.key)}">
      <header class="ms-head">
        ${photo?`<img class="ms-photo" src="${esc(photo.src)}"
          alt="${esc(shortName)}" title="${esc(photo.kind)}"
          width="56" height="56" loading="lazy">`
          :avatarUse(e.name,"ms-avatar")}
        <div class="ms-title"><b title="${esc(e.name)}">${esc(shortName)}</b>
        <small>${esc(numLabel)}${e.parked?" · Parked — decision pending":""}</small>
        ${photo?`<small class="ms-photo-kind">${esc(photo.kind)}</small>`:""}</div>
        <span class="ms-live${e.active&&!e.parked?" is-live":""}"
          title="${e.active?e.active+" running/verification now":"nothing running now"}"></span>
      </header>
      <div class="ms-steps-wrap${frontierKey?" is-live-wire":""}"
        style="--ms-wire:${wire.toFixed(3)}">
        <span class="ms-wire-flow" aria-hidden="true"><i></i></span>
        <ol class="ms-steps">${steps}</ol>
      </div>
      <p class="small ms-foot"><a href="#/project/${esc(e.key)}/overview">Open project →</a>
      <span class="muted">READY_FOR_TEST ${ready==null?"UNKNOWN":ready} · Demo LOCKED</span></p>
    </article>`; };
  return `<section class="ms-section" aria-label="Mentor stage pipeline">
    <div class="ms-section-head"><h2>${icon("teacher")} Mentor stage pipeline</h2>
    <span class="hint">${core.length} mentors · tick = proven complete · glowing stage + sliding wire = live work now · steady blue = stage in progress · % from real data, UNKNOWN stays UNKNOWN</span></div>
    <div class="grid ms-grid">${core.map(card).join("")}</div>
    ${parked.length?`<h3 class="ms-parked-head">Parked mentors</h3>
    <div class="grid ms-grid ms-parked-grid">${parked.map(card).join("")}</div>`:""}
  </section>`;
}

function pageHome(D){
  const k=kpis(D);
  const now=Date.now();
  const fc=homeFoldCounts(D,k,now);
  const parts=donutParts(D,k);
  const mamaCount=k.mamaOpen;
  const agg=(D.journal_agg||[])[0]||{};
  return `${mentorStageCardsHtml(D)}
  <section class="home-hero" aria-label="Home">
    <div class="home-hero-glow" aria-hidden="true"></div>
    <div class="home-hero-text"><h1>${icon("home")} Home</h1>
    <p>Decisions, blockers, running work and mentor progress —
    detail is minimized below.</p></div>
    <div class="home-hero-stats">
      <span><b>${k.running}</b><small>Running</small></span>
      <span><b>${k.verify}</b><small>Verification</small></span>
      <span><b>${k.doneToday||0}</b><small>Done today</small></span>
      <span class="${k.decisionsPending?"is-alert":""}"><b>${k.decisionsPending}</b><small>Decisions</small></span>
    </div></section>
  ${tenantPanelHtml(D)}
  <div class="home-today-focus">${todayStrip(D)}</div>
  <div class="home-util-compact">${utilizationKpiHeadlineHtml(D,k)}</div>
  <section class="card home-totals" aria-label="Board totals">
    <div class="home-totals-cell"><span class="lbl">Total tasks${k.hasAggregate?"":' <span class="pill wait" title="Aggregate unavailable — counts from the latest 500 tasks per tenant only">partial</span>'}</span>
      <b>${k.total}</b><small>all statuses, one board</small></div>
    <div class="home-totals-cell"><span class="lbl">${icon("clock")} Queue</span>
      <b>${k.waiting}</b><small>waiting/planning · awaiting approval (excl. Ready + alarm) ${k.awaiting||0} · current tenant view only</small></div>
    <div class="home-totals-cell"><span class="lbl">${icon("check")} Ready backlog</span>
      <b>${k.ready}</b><small>is_ready, all waiting statuses · ${mentorReadySpan(k)}</small></div>
    <div class="home-totals-cell"><span class="lbl">${icon("ban")} Open blockers</span>
      <b style="color:${k.openBlockers?"var(--red)":"var(--green)"}">${k.openBlockers}</b>
      <small>blocked tasks ${k.blocked}</small>
      ${parkedBreakdownHtml(parkedBreakdownFor(D),"in-kpi")}</div>
    <div class="home-totals-cell"><span class="lbl">${icon("check")} Done with evidence</span>
      <b>${k.done}</b>${bar(k.total?k.done/k.total*100:0,"green")}
      <small>${k.total?Math.round(k.done/k.total*100):0}% of total</small></div>
  </section>
  ${needsActionCard(D,6)}
  <div class="grid cols2eq home-visuals">
      <div class="card"><h2>Task status</h2><div class="donut-wrap">${donutSVG(parts)}
        <ul class="legend">${parts.filter(p=>p.value).map(p=>
          `<li><span class="sw" style="background:${p.color}"></span>${esc(p.label)} — <b>${p.value}</b></li>`).join("")}</ul></div>
        <p class="small home-card-foot"><a href="#/kanban">Kanban board →</a></p></div>
      <div class="card home-gate-goal"><h2>${icon("teacher")} Mama gate · Goal</h2>
        <div class="home-gate-row"><div class="kpi"><span class="num" style="font-size:1.6rem">${mamaCount}</span>
        <span class="muted">tasks at the Mama gate (target ≤3)</span></div>
        ${bar(Math.min(100,mamaCount/3*100),mamaCount>3?"orange":"green")}
        ${mamaCount>3?'<p class="small" style="color:var(--orange);font-weight:700;margin:6px 0 0">'+icon("alert")+' Over target — review triage needed</p>':""}
        <p class="small" style="margin:6px 0 0"><a href="#/mama">Mama Queue page →</a></p></div>
        <div class="home-goal-row"><p style="margin:0"><b>$500K / 6 months</b> · Engines ${(D.engines||[]).length} ·
        journal trades ${agg.trades||0} · net ${fmtMoney(agg.net_pnl||0)}</p>
        <p class="small muted" style="margin:4px 0 0">Demo profit is not real income · Demo Gate ${icon("lock")} LOCKED.
        <a href="#/goal">Goal page →</a></p></div></div>
  </div>
  <div class="home-below">${homeAnalytics(D,k)}</div>
  <h2 class="home-detail-head">Detail — minimized</h2>
  ${homeFold(icon("play")+" Running now",k.running+" tasks",
    taskTable((D.tasks||[]).filter(t=>t.status==="চলছে")),"running")}
  ${homeFold(icon("link")+" Recent chain — who handed work to whom",
    (D.chain_events||[]).length+" shown",
    chainFeed(D.chain_events,8),"chain")}
  ${homeFold("New tasks by hour · Completed by hour",fc.hourly,
    `<div class="grid cols2eq hourly-pair">${hourlyNewTasksCard(D,now)}${hourlyCompletedCard(D,now)}</div>`,"hourly")}
  ${homeFold("Flow Matrix — ops flow detail",fc.flow,opsFlowCard(D),"flow")}
  ${homeFold("Running by team",fc.runningByTeam,runningByTeamHtml(D),
    "running-by-team")}
  ${homeFold("Scheduled work",fc.scheduled,scheduledHtml(D),"scheduled")}
  ${homeFold("Automation",fc.automation,automationStripHtml(D),"automation")}
  ${homeFold("Roadmap",fc.roadmap,roadmapVisibilityStripHtml(D,"home"),
    "roadmap")}
  ${homeFold("Board truth — detail",fc.boardTruth,boardTruthCard(D),
    "board-truth")}
  ${homeFold("Quick dispatch",fc.quickDispatch,quickDispatchHtml(D,"home"),
    "quick-dispatch")}`;
}

/* Home analytics overview (Alex 2026-12-05): total system at a
   glance, every card clicks through to its page. Real data only;
   empty areas say so honestly. */
function homeAnalytics(D,k){
  /* Bottom analytics (Alex 2026-12-06 05:33): আগের text-heavy
     card সারি (team/device/risk/chain/report/mentor লাইন) বদলে
     bar analytics — কোন project/mentor-এ কী কাজ চলছে, কোন
     hour-এ বেশি done, team activity। সংখ্যা aggregate থেকে,
     capped fallback-এ সৎ partial label (helper-গুলোতেই)। */
  const devices=D.device_metrics||[];
  const devOnline=devices.filter(d=>d.online).length;
  const devOffline=devices.filter(d=>!d.online)
    .map(d=>d.label).filter(Boolean);
  const handoffs=(D.counts||[])[0]&&
    D.counts[0].chain_events_total!=null
    ?Number(D.counts[0].chain_events_total)
    :(D.chain_events||[]).length;
  const handoffsExact=!!((D.counts||[])[0]&&
    D.counts[0].chain_events_total!=null);
  const line=(a,b)=>`<div class="rowflex" style="justify-content:space-between">
    <span>${a}</span><b>${b}</b></div>`;
  return `<h1 class="home-analytics-head">Total overview — analytics</h1>
  <p class="sub home-analytics-sub">Project work, hourly peak and team activity as bars —
  aggregate truth, capped detail labelled partial.</p>
  <div class="grid home-analytics-grid">
    ${mentorProgressHtml(D,true)}
    <div class="home-analytics-side">
      ${hourlyPeakHtml(D)}
      ${teamThroughputHtml(D,6)}
    </div>
  </div>
  ${dailyAnalyticsHtml(D,k)}
  <section class="card home-system" aria-label="System status">
    <div class="home-system-cell"><h2>${icon("link")} Live chain</h2>
      ${line("Handoffs recorded",handoffs)}
      <p class="small muted">Who gave work to whom, live.${
        handoffsExact?"":" Count from capped chain payload — partial."}
      <a href="#/chain">Open page →</a></p></div>
    <div class="home-system-cell"><h2>${icon("monitor")} Devices</h2>
      ${devices.length
        ?line("Online",devOnline+"/"+devices.length)+
          (devOffline.length?`<p class="small muted">Offline: ${
            devOffline.map(x=>esc(x)).join(", ")}</p>`:"")
        :'<p class="small muted">Collector has not reported yet.</p>'}
      <p class="small muted"><a href="#/devices">Open page →</a></p></div>
    <div class="home-system-cell"><h2>${icon("shield")} Risk / Kill-Switch</h2>
      ${line("Per-trade risk","2% of current equity")}
      ${line("Demo Gate",""+icon("lock")+" LOCKED")}
      <p class="small muted">Reports: daily 11:00 · weekly Sat 10:00 · monthly 28th 10:00.
      <a href="#/risk">Open page →</a></p></div>
  </section>`;
}
function pageDecisions(D){
  const pending=(D.decision_requests||[])
    .filter(r=>["pending","deferred"].includes(r.status))
    .sort((a,b)=>new Date(a.created_at||0)-new Date(b.created_at||0));
  const given=(D.decision_requests||[]).filter(r=>r.status==="decision_given");
  const responses=D.decision_responses||[];
  const respFor=key=>responses.filter(r=>r.request_key===key);
  const q=(state.inboxSearch||"").trim().toLowerCase();
  const hit=s=>String(s||"").toLowerCase().includes(q);
  const shown=q?given.filter(r=>{const resp=respFor(r.request_key)[0]||{};
    return hit(r.title)||hit(r.context)||hit(r.request_key)||
      hit(resp.note)||hit(resp.verdict);}):given;
  return `<h1>${icon("scale")} Decision Inbox</h1>
  <p class="sub">Boss, every decision awaiting you, oldest first. The age pill turns
  <b>yellow at 24h</b> and <b>red at 72h</b>. Write a note and send —
  pending becomes decision-given, and Adiba gets the record and notification at once.</p>
  ${pending.length?pending.map(r=>decisionCard(r,D)).join("")
    :`<div class="card">${emptyState(""+icon("party")+" No pending decisions","When a new decision is needed, Adiba will send it here.")}</div>`}
  <div class="card" style="margin-top:16px"><h2>${icon("check")} Decision history
    <span class="hint">(${q?shown.length+" of "+given.length+" match":given.length})</span></h2>
  <label class="inbox-search">${icon("search")}<input id="inbox-search" type="search"
    placeholder="Search history — title, note or verdict…"
    value="${esc(state.inboxSearch||"")}" aria-label="Search decision history"></label>
  ${shown.length?`<table><thead><tr><th>Decision</th><th>Verdict / Note</th><th>When</th><th>Adiba ack</th></tr></thead>
    <tbody>${shown.map(r=>{const resp=respFor(r.request_key)[0]||{};
      return `<tr><td><b>${esc(r.title)}</b><div class="small muted">${esc(r.request_key)}</div></td>
      <td><span class="pill ${resp.verdict==="approve"?"done":resp.verdict==="reject"?"blocked":"verify"}">${esc(resp.verdict||"—")}</span>
      ${resp.note?`<div class="small">${esc(resp.note)}</div>`:""}</td>
      <td class="small">${fmtDate(resp.decided_at)}<br>${ago(resp.decided_at)}</td>
      <td class="small">${resp.acknowledged_at?""+icon("check")+" "+esc(resp.acknowledged_by||"Adiba"):""+icon("clock")+" pending"}</td></tr>`;}).join("")}
    </tbody></table>`
    :q?emptyState("No history matches “"+esc(state.inboxSearch)+"”",
        "Try a different title, note or verdict word.")
      :emptyState("No decisions given yet","Your first decision will start the history here.")}
  </div>`;
}
function densityToggleHtml(){
  const cur=state.kanbanDensity==="comfortable"?"comfortable":"compact";
  const btn=(v,label)=>`<button type="button" class="density-btn${cur===v?" active":""}"
    data-density="${v}" aria-pressed="${cur===v}">${label}</button>`;
  return `<span class="density-toggle" role="group" aria-label="Card density">
    <span class="density-label">Density</span>${btn("compact","Compact")}${btn("comfortable","Comfortable")}</span>`;
}
/* Density DB sync (Alex 2026-12-06, migration 0055): DB is the
   truth across devices; localStorage = instant cache + offline
   fallback. Toggle applies immediately and pushes; a failed push
   stays pending and retries on the next sync/online. On load the
   DB value wins; if the DB has none yet, a local "comfortable"
   migrates up once. SSE ui_preferences events re-fetch live. */
const densitySyncState={syncing:false,lastSyncAt:0,lastLocalAt:0};
function densityPending(){
  try{ const v=localStorage.getItem("adiba-density-pending");
    return v==="comfortable"||v==="compact"?v:null; }
  catch(e){ return null; } }
function densitySetPending(v){
  try{ if(v) localStorage.setItem("adiba-density-pending",v);
    else localStorage.removeItem("adiba-density-pending"); }
  catch(e){} }
function densityApply(v){
  const next=v==="comfortable"?"comfortable":"compact";
  try{ localStorage.setItem("adiba-kanban-density",next); }
  catch(e){}
  if(next!==state.kanbanDensity){ state.kanbanDensity=next;
    render(); } }
async function densityPushToServer(v){
  densitySetPending(v);
  try{
    const r=await fetch("/api/v1/preferences",{method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({key:"kanban_density",value:v})});
    if(!r.ok) throw new Error("density sync "+r.status);
    invalidatePreferencesCache();
    if(densityPending()===v) densitySetPending(null);
  }catch(e){ /* pending থাকে — পরের sync/online-এ আবার চেষ্টা */ } }
/* Sara load fix (2026-12-07): preferences shared cache — একটাই
   in-flight fetch সব reader ভাগ করে, তার উপর TTL cache।
   Non-force reader (loadData-র ৯টা sync, staggered হলেও) 20s
   TTL-তে একটাই fetch; force (SSE ui_preferences/online) 3s
   min-gap-এর মধ্যে cache পায় + trailing re-sync schedule হয়,
   তাই event storm-এও preferences <=~0.33/s আর আসল বদল
   হারায় না। ETag: data একই থাকলে server 304, body parse নয়।
   নিজের POST সফল হলে cache invalidate (stale মানে revert নয়)। */
let preferenceRead=null, preferenceCache=null;
let preferenceCacheAt=0, preferenceEtag=null, prefResyncTimer=null;
/* Review loop: generation guard — own POST invalidate করার সময়
   পুরনো GET in-flight থাকলে সেটা stale data cache-এ লিখত, আর
   pending clear হয়ে যাওয়ায় পরের sync user-এর বাছাই revert করত। */
let preferenceGen=0;
const PREF_CACHE_TTL_MS=20000, PREF_FORCE_MIN_GAP_MS=3000;
function invalidatePreferencesCache(){
  preferenceGen++; preferenceRead=null;
  preferenceCache=null; preferenceCacheAt=0; preferenceEtag=null; }
function schedulePrefResync(wait){
  if(livePaused()||prefResyncTimer) return;
  prefResyncTimer=setTimeout(()=>{ prefResyncTimer=null;
    densitySyncFromServer(true); kanbanModeSyncFromServer(true);
    overviewPanelSyncFromServer(true);
    themeSync.sync(true); themeModeSync.sync(true);
    chatPanelSync.sync(true); restModeSync.sync(true);
    sidePanelWidthSync.sync(true);
    overviewPanelWidthSync.sync(true); },Math.max(1,wait)); }
function readPreferences(force){
  if(preferenceRead) return preferenceRead;
  const age=Date.now()-preferenceCacheAt;
  const ttl=force?PREF_FORCE_MIN_GAP_MS:PREF_CACHE_TTL_MS;
  if(preferenceCache&&age<ttl){
    if(force) schedulePrefResync(ttl-age);
    return Promise.resolve(preferenceCache); }
  const gen=preferenceGen, cached=preferenceCache;
  const opts=preferenceEtag&&cached
    ?{headers:{"If-None-Match":preferenceEtag}}:{};
  const req=fetch("/api/v1/preferences",opts)
    .then(async response=>{
      if(response.status===304&&cached){
        if(gen===preferenceGen) preferenceCacheAt=Date.now();
        return cached; }
      if(!response.ok) throw new Error("preferences "+response.status);
      let etag=null;
      try{ etag=response.headers.get("ETag"); }catch(e){}
      const data=await response.json();
      if(gen===preferenceGen){
        preferenceEtag=etag; preferenceCache=data;
        preferenceCacheAt=Date.now(); }
      return data;
    }).finally(()=>{ if(preferenceRead===req) preferenceRead=null; });
  preferenceRead=req;
  return req;
}
async function densitySyncFromServer(force){
  if(livePaused()||typeof fetch==="undefined"||densitySyncState.syncing) return;
  if(!force&&Date.now()-densitySyncState.lastSyncAt<20000) return;
  densitySyncState.syncing=true;
  try{
    const j=await readPreferences(force);
    const server=j&&j.items?j.items.kanban_density:null;
    const pending=densityPending();
    if(pending){
      /* Offline-এ বাছা মান এখনো DB-তে যায়নি — সেটাই জিতবে। */
      densityApply(pending);
      await densityPushToServer(pending);
    }else if(server==="comfortable"||server==="compact"){
      /* সদ্য নিজে toggle করে থাকলে stale fetch পুরনো মানে ফেরাবে
         না; পরের sync-এ মিলবে। নইলে DB-ই জিতবে। */
      if(Date.now()-densitySyncState.lastLocalAt>=10000
          ||server===state.kanbanDensity)
        densityApply(server);
    }else if(state.kanbanDensity==="comfortable"){
      /* প্রথম migration: DB খালি, local পছন্দ DB-তে উঠবে। */
      await densityPushToServer("comfortable");
    }
  }catch(e){ /* offline/DB fail: localStorage cache-ই চলবে */ }
  finally{
    densitySyncState.lastSyncAt=Date.now();
    densitySyncState.syncing=false; } }
/* Kanban mode DB sync (Alex 2026-12-06, migration 0057): same
   ui_preferences door and rules as density above — DB is the truth
   across devices, localStorage = instant cache + offline fallback,
   failed push stays pending, DB wins on load, a local
   "interactive" migrates up once when the DB has none, SSE
   ui_preferences events re-fetch live. Zoom/pan position itself
   stays per device; only the mode preference syncs. */
const kanbanModeSyncState={syncing:false,lastSyncAt:0,lastLocalAt:0};
function kanbanModePending(){
  try{ const v=localStorage.getItem("adiba-kanban-mode-pending");
    return v==="interactive"||v==="normal"?v:null; }
  catch(e){ return null; } }
function kanbanModeSetPending(v){
  try{ if(v) localStorage.setItem("adiba-kanban-mode-pending",v);
    else localStorage.removeItem("adiba-kanban-mode-pending"); }
  catch(e){} }
function kanbanModeApply(v){
  const next=v==="interactive"?"interactive":"normal";
  try{ localStorage.setItem("adiba-kanban-mode",next); }
  catch(e){}
  if(next!==state.kanbanMode){ state.kanbanMode=next;
    render(); } }
async function kanbanModePushToServer(v){
  kanbanModeSetPending(v);
  try{
    const r=await fetch("/api/v1/preferences",{method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({key:"kanban_mode",value:v})});
    if(!r.ok) throw new Error("kanban mode sync "+r.status);
    invalidatePreferencesCache();
    if(kanbanModePending()===v) kanbanModeSetPending(null);
  }catch(e){ /* pending থাকে — পরের sync/online-এ আবার চেষ্টা */ } }
async function kanbanModeSyncFromServer(force){
  if(livePaused()||typeof fetch==="undefined"||kanbanModeSyncState.syncing) return;
  if(!force&&Date.now()-kanbanModeSyncState.lastSyncAt<20000) return;
  kanbanModeSyncState.syncing=true;
  try{
    const j=await readPreferences(force);
    const server=j&&j.items?j.items.kanban_mode:null;
    const pending=kanbanModePending();
    if(pending){
      /* Offline-এ বাছা মান এখনো DB-তে যায়নি — সেটাই জিতবে। */
      kanbanModeApply(pending);
      await kanbanModePushToServer(pending);
    }else if(server==="interactive"||server==="normal"){
      /* সদ্য নিজে toggle করে থাকলে stale fetch পুরনো মানে ফেরাবে
         না; পরের sync-এ মিলবে। নইলে DB-ই জিতবে। */
      if(Date.now()-kanbanModeSyncState.lastLocalAt>=10000
          ||server===state.kanbanMode)
        kanbanModeApply(server);
    }else if(state.kanbanMode==="interactive"){
      /* প্রথম migration: DB খালি, local পছন্দ DB-তে উঠবে। */
      await kanbanModePushToServer("interactive");
    }
  }catch(e){ /* offline/DB fail: localStorage cache-ই চলবে */ }
  finally{
    kanbanModeSyncState.lastSyncAt=Date.now();
    kanbanModeSyncState.syncing=false; } }
/* Overview panel DB sync (Alex 2026-12-06, migration 0060): same
   ui_preferences door and rules as density/mode above — DB is the
   truth across devices, localStorage = instant cache + offline
   fallback, failed push stays pending, DB wins on load, SSE
   ui_preferences events re-fetch live. Screen-size default stays
   per device until Alex toggles: only an explicit local choice
   (open/min in cache) migrates up when the DB has none, so a
   phone's minimized default never overwrites a desktop choice. */
const overviewPanelSyncState={syncing:false,lastSyncAt:0,lastLocalAt:0};
function overviewLocalPreference(){
  try{ const v=localStorage.getItem("adiba-overview-panel");
    return v==="open"||v==="min"?v:null; }
  catch(e){ return null; } }
function overviewPanelPending(){
  try{ const v=localStorage.getItem("adiba-overview-panel-pending");
    return v==="open"||v==="min"?v:null; }
  catch(e){ return null; } }
function overviewPanelSetPending(v){
  try{ if(v) localStorage.setItem("adiba-overview-panel-pending",v);
    else localStorage.removeItem("adiba-overview-panel-pending"); }
  catch(e){} }
function overviewPanelApply(v, explicitSession){
  const next=v==="min"?"min":"open";
  if(explicitSession) state.overviewSessionChoice=next;
  /* Persisted মান cache-এ থাকে (desktop preference অটুট), কিন্তু
     mobile-এ DB/cache "open" নিজে থেকে panel খোলে না — শুধু
     session-এ নিজে toggle করলেই খোলে (Zara QA fix)। */
  const nextOpen=overviewOpenForViewport(next,
    typeof window==="undefined"?0:window.innerWidth,
    state.overviewSessionChoice);
  try{ localStorage.setItem("adiba-overview-panel",next); }
  catch(e){}
  if(nextOpen!==state.overviewOpen){
    state.overviewOpen=nextOpen;
    render(); } }
async function overviewPanelPushToServer(v){
  overviewPanelSetPending(v);
  try{
    const r=await fetch("/api/v1/preferences",{method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({key:"overview_panel",value:v})});
    if(!r.ok) throw new Error("overview panel sync "+r.status);
    invalidatePreferencesCache();
    if(overviewPanelPending()===v) overviewPanelSetPending(null);
  }catch(e){ /* pending থাকে — পরের sync/online-এ আবার চেষ্টা */ } }
async function overviewPanelSyncFromServer(force){
  if(livePaused()||typeof fetch==="undefined"||overviewPanelSyncState.syncing) return;
  if(!force&&Date.now()-overviewPanelSyncState.lastSyncAt<20000) return;
  overviewPanelSyncState.syncing=true;
  try{
    const j=await readPreferences(force);
    const server=j&&j.items?j.items.overview_panel:null;
    const pending=overviewPanelPending();
    if(pending){
      /* Offline-এ বাছা মান এখনো DB-তে যায়নি — সেটাই জিতবে। */
      overviewPanelApply(pending);
      await overviewPanelPushToServer(pending);
    }else if(server==="open"||server==="min"){
      /* সদ্য নিজে toggle করে থাকলে stale fetch পুরনো মানে ফেরাবে
         না; পরের sync-এ মিলবে। নইলে DB-ই জিতবে। */
      if(Date.now()-overviewPanelSyncState.lastLocalAt>=10000
          ||(server==="open")===state.overviewOpen)
        overviewPanelApply(server);
    }else{
      /* প্রথম migration: DB খালি, explicit local পছন্দ থাকলেই
         DB-তে উঠবে; screen-size default উঠবে না। */
      const local=overviewLocalPreference();
      if(local) await overviewPanelPushToServer(local);
    }
  }catch(e){ /* offline/DB fail: localStorage cache-ই চলবে */ }
  finally{
    overviewPanelSyncState.lastSyncAt=Date.now();
    overviewPanelSyncState.syncing=false; } }
/* Theme + chat panel DB sync (Alex 2026-12-06, migration 0061):
   density/mode/overview-এর একই ui_preferences দরজা ও নিয়ম —
   DB সব device-এর সত্য, localStorage instant cache/offline
   fallback, ব্যর্থ push pending queue-তে থেকে retry, DB খালি
   থাকলে স্পষ্ট local পছন্দ migrate-up, SSE live। তিনটি নতুন
   preference-এর জন্য একটাই ছোট factory (আগের তিনটি অপরিবর্তিত)।
   chat_panel মান = খোলা thread key / "closed"; preference adiba
   tenant-এর বলে অন্য tenant view-তে apply/push নয়। */
function makePrefSync(cfg){
  const st={syncing:false,lastSyncAt:0,lastLocalAt:0};
  const pending=()=>{ try{
      const v=localStorage.getItem(cfg.pendingKey);
      return cfg.valid(v)?v:null; }catch(e){ return null; } };
  const setPending=v=>{ try{
      if(v) localStorage.setItem(cfg.pendingKey,v);
      else localStorage.removeItem(cfg.pendingKey); }catch(e){} };
  const explicitLocal=()=>{ try{
      const v=localStorage.getItem(cfg.cacheKey);
      return cfg.valid(v)?v:null; }catch(e){ return null; } };
  const sync={state:st,
    async push(v){
      setPending(v);
      try{
        const r=await fetch("/api/v1/preferences",{method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({key:cfg.key,value:v})});
        if(!r.ok) throw new Error(cfg.key+" sync "+r.status);
        invalidatePreferencesCache();
        if(pending()===v) setPending(null);
      }catch(e){ /* pending থাকে — পরের sync/online-এ retry */ } },
    /* User নিজে বাছলে: সঙ্গে সঙ্গে apply (caller করে) + push;
       stale fetch যেন পুরনো মানে না ফেরায় তার timestamp। */
    userSet(v){ st.lastLocalAt=Date.now(); sync.push(v); },
    async sync(force){
      if(livePaused()||typeof fetch==="undefined"||st.syncing) return;
      if(!force&&Date.now()-st.lastSyncAt<20000) return;
      st.syncing=true;
      try{
        const j=await readPreferences(force);
        const server=j&&j.items?j.items[cfg.key]:null;
        const pend=pending();
        if(pend){
          /* Offline-এ বাছা মান DB-তে যায়নি — সেটাই জিতবে। */
          cfg.apply(pend);
          await sync.push(pend);
        }else if(cfg.valid(server)){
          if(Date.now()-st.lastLocalAt>=10000
              ||server===cfg.current())
            cfg.apply(server);
        }else{
          /* প্রথম migration: DB খালি, স্পষ্ট local পছন্দ উঠবে। */
          const local=explicitLocal();
          if(local){ cfg.apply(local); await sync.push(local); }
        }
      }catch(e){ /* offline/DB fail: localStorage cache-ই চলবে */ }
      finally{ st.lastSyncAt=Date.now(); st.syncing=false; } } };
  return sync; }
const themeSync=makePrefSync({
  key:"theme", cacheKey:"adiba-theme",
  pendingKey:"adiba-theme-pending",
  valid:v=>THEMES.some(x=>x.key===v),
  current:()=>currentTheme(),
  apply:v=>applyTheme(v)});
const themeModeSync=makePrefSync({
  key:"theme_mode", cacheKey:"adiba-mode",
  pendingKey:"adiba-mode-pending",
  valid:v=>v==="light"||v==="dark",
  current:()=>currentMode(),
  apply:v=>applyMode(v)});
/* Rest mode toggle (Alex 2026-12-06 absence plan, migration 0091):
   topbar button, DB-sync সব device-এ। On থাকলে normal push
   suppressed+logged (backend), high urgency/voice call যাবে। */
function restToggleHtml(){
  const on=state.restMode;
  return `<button type="button" class="top-btn rest-toggle${on?" on":""}"
    data-rest-toggle="1" aria-pressed="${on}"
    aria-label="${on?"Rest mode on — tap to turn off":"Turn rest mode on"}"
    title="${on?"Rest mode ON — only critical alerts will push":"Rest mode — quiet normal notifications"}">${icon("moon")}<span class="rest-label">${on?"Resting":"Rest"}</span></button>`; }
function restModeApply(v){
  const on=v==="on";
  try{ localStorage.setItem("adiba-rest-mode",on?"on":"off"); }catch(e){}
  if(on!==state.restMode){ state.restMode=on; render(); } }
const restModeSync=makePrefSync({
  key:"rest_mode", cacheKey:"adiba-rest-mode",
  pendingKey:"adiba-rest-mode-pending",
  valid:v=>v==="on"||v==="off",
  current:()=>state.restMode?"on":"off",
  apply:v=>restModeApply(v)});
function chatPanelApply(v){
  try{ localStorage.setItem("adiba-chat-panel",v); }catch(e){}
  if(state.tenantView!=="adiba") return;
  const next=v==="closed"?null:v;
  if(next!==state.chatPanel){
    state.chatPanel=next;
    if(next){ state.chatThread=next; state.chatPinBottom=next; }
    render();
    if(next) markChatRead(next); } }
const chatPanelSync=makePrefSync({
  key:"chat_panel", cacheKey:"adiba-chat-panel",
  pendingKey:"adiba-chat-panel-pending",
  valid:v=>v==="closed"
    ||(typeof v==="string"&&/^[a-z][a-z0-9-]{1,60}$/.test(v)),
  current:()=>state.chatPanel||"closed",
  apply:v=>chatPanelApply(v)});
/* User action-এ panel বদল: state + cache + DB push এক জায়গায়।
   Tenant switch-এর null এখানে নয় (view বদল পছন্দ বদল নয়)। */
function setChatPanel(key){
  state.chatPanel=key;
  if(key) state.chatThread=key;
  const v=key||"closed";
  try{ localStorage.setItem("adiba-chat-panel",v); }catch(e){}
  if(state.tenantView==="adiba") chatPanelSync.userSet(v); }
/* Panel width DB sync (Alex 2026-12-06, migration 0063): একই
   makePrefSync factory + ui_preferences দরজা। মান = px সংখ্যা
   string (side 180–360, overview 260–560); DB/app দুই জায়গাতেই
   range যাচাই। Apply-এ full render নয় — shell-এর CSS var সরাসরি
   বদলায়, scroll/layout jump হয় না; shell না থাকলে state-ই
   পরের render-এ inline style বসায়। */
function panelWidthApply(which, v){
  const w=clampPanelWidth(which, v);
  if(w===null) return;
  const key=which==="side"?"sidePanelWidth":"overviewPanelWidth";
  try{ localStorage.setItem(PANEL_WIDTHS[which].cacheKey,
    String(w)); }catch(e){}
  if(state[key]===w) return;
  state[key]=w;
  if(typeof document!=="undefined"){
    const shell=document.querySelector(".shell");
    if(shell) shell.style.setProperty(
      PANEL_WIDTHS[which].cssVar, w+"px");
    const handle=document.querySelector(
      `[data-panel-resize="${which}"]`);
    if(handle) handle.setAttribute("aria-valuenow", String(w)); } }
function makePanelWidthSync(which, prefKey){
  return makePrefSync({
    key:prefKey, cacheKey:PANEL_WIDTHS[which].cacheKey,
    pendingKey:PANEL_WIDTHS[which].cacheKey+"-pending",
    valid:v=>clampPanelWidth(which, v)!==null,
    current:()=>{
      const w=which==="side"?state.sidePanelWidth
        :state.overviewPanelWidth;
      return w===null?null:String(w); },
    apply:v=>panelWidthApply(which, v)}); }
const sidePanelWidthSync=makePanelWidthSync(
  "side", "side_panel_width");
const overviewPanelWidthSync=makePanelWidthSync(
  "overview", "overview_panel_width");
const panelWidthSync={side:sidePanelWidthSync,
  overview:overviewPanelWidthSync};
/* User drag/keyboard শেষে: state+cache সঙ্গে সঙ্গে, DB push
   একবার (drag চলাকালীন প্রতি move-এ নয়)। */
function panelWidthUserSet(which, w){
  panelWidthApply(which, String(w));
  panelWidthSync[which].userSet(String(
    which==="side"?state.sidePanelWidth
      :state.overviewPanelWidth)); }
function pageKanban(D){
  const f=state.kanbanFilter;
  let tasks=D.tasks||[];
  if(f.project) tasks=tasks.filter(t=>t.space_key===f.project);
  if(f.team) tasks=tasks.filter(t=>teamNameOf(t)===f.team);
  if(f.device) tasks=tasks.filter(t=>t.device===f.device);
  if(f.gate) tasks=tasks.filter(t=>t.gate===f.gate);
  /* Queue filter: queue = Waiting/Planning excluding Ready +
     alarm (canonical actionable queue); Awaiting Approval is
     justified wait with its own column — never merged. */
  if(f.queue==="waiting") tasks=tasks.filter(isQueueTask);
  else if(f.queue==="awaiting") tasks=tasks.filter(isAwaitingTask);
  else if(f.queue==="ready") tasks=tasks.filter(t=>isReadyTask(t));
  else if(f.queue==="alarm") tasks=tasks.filter(t=>isAlarmTask(t));
  const cols=[
    {state:"waiting",title:""+icon("inbox")+" Waiting / Planning",
     note:"queue — age: under 1h normal · 1-3h amber · over 3h red",
     sts:WAITING_STATUSES, match:t=>isQueueTask(t)},
    {state:"awaiting",title:""+icon("scale")+" Awaiting Approval",
     note:"justified wait (Mama/Alex gate) — not queue",
     sts:["অনুমোদন-অপেক্ষা"], match:t=>isAwaitingTask(t)},
    {state:"ready",title:""+icon("check")+" Ready (প্রস্তুত)",
     note:"prepared backlog — not queue; dispatch when a driver is assigned",
     sts:WAITING_STATUSES, match:t=>isReadyTask(t)},
    {state:"alarm",title:""+icon("siren")+" Alarm",
     note:"alarm-class system tasks — not work queue, sweep-exempt until owner decides",
     sts:WAITING_STATUSES,
     match:t=>WAITING_STATUSES.includes(t.status)&&isAlarmTask(t)},
    {state:"running",title:""+icon("play")+" Running",
     note:"non-recurring — recurring scheduled work is in the Scheduled strip",
     sts:["চলছে"], match:t=>t.status==="চলছে"&&t.is_recurring!==true},
    {state:"verification",title:""+icon("search")+" Verification",
     note:"non-recurring, checker-owned",
     sts:["verification"],
     match:t=>t.status==="verification"&&t.is_recurring!==true},
    {state:"blocked",title:""+icon("ban")+" Blocked / Parked",
     note:"parked split by reason below — duplicate/gate/deferred are not all problems",
     sts:["blocked","parked"]},
    {state:"done",title:""+icon("check")+" Done", sts:["সম্পন্ন"]}];
  const presentTeams=new Set((D.tasks||[]).map(t=>teamNameOf(t)));
  const registryTeams=(D.teams||[]).map(t=>t.name).filter(n=>presentTeams.has(n));
  const teams=[...registryTeams,
    ...[...presentTeams].filter(n=>!registryTeams.includes(n)).sort()];
  const sel=(name,opts,val)=>`<label class="sr-only" for="kanban-filter-${name}">Filter by ${name}</label><select id="kanban-filter-${name}" data-filter="${name}" aria-label="Filter by ${name}">
    <option value="">${name==="project"?"All projects":name==="team"?"All teams":name==="device"?"All devices":name==="queue"?"All work":"All gates"}</option>
    ${opts.map(o=>`<option value="${esc(o.v)}" ${val===o.v?"selected":""}>${esc(o.l)}</option>`).join("")}</select>`;
  const densityCls=state.kanbanDensity==="comfortable"?" density-comfortable":"";
  /* Column badge count-truth (indexing audit B): filter না থাকলে
     badge aggregate (Home-এর একই সংখ্যা), card capped payload-এর
     detail মাত্র। Filter থাকলে badge = দেখানো card count। */
  const k=kpis(D);
  const unfiltered=!f.project&&!f.team&&!f.device&&!f.gate&&!f.queue;
  const aggBadge={waiting:k.waiting,awaiting:k.awaiting||0,
    ready:k.ready,alarm:k.alarm,
    running:k.running,verification:k.verify,
    blocked:k.blocked+k.parked,done:k.done};
  const colsHtml=cols.map((c,ci)=>{
    const items=tasks.filter(c.match||(t=>c.sts.includes(t.status)));
    const badgeN=unfiltered&&k.hasAggregate
      ?aggBadge[c.state]:items.length;
    const badge=c.state==="done"
      ?`<span class="pill team" data-done-total="${badgeN}" title="${badgeN} done tasks total" aria-label="${badgeN} done tasks total">${badgeN}</span>`
      :`<span class="pill team" title="${badgeN} tasks${unfiltered&&k.hasAggregate?" (board total; cards show the latest updates)":" shown"}">${badgeN}</span>`;
    const body=c.state==="done"?doneColumnHtml("kanban",items)
      :items.length?kanbanColumnCardsHtml(c.state,items,D.tasks)
      :'<p class="muted small" style="text-align:center">Empty</p>';
    return `<div class="kcol" data-col="${ci}" data-state="${c.state}"><h3>${c.title}${badge}</h3>
    ${c.note?`<p class="small muted kcol-note">${esc(c.note)}</p>`:""}
    ${c.state==="blocked"?parkedBreakdownHtml(items,"in-column",D.tasks):""}
    ${body}</div>`;}).join("");
  const boardHtml=state.kanbanMode==="interactive"
    ?`<div class="kanban-viewport" tabindex="0" aria-label="Interactive Kanban board — drag to pan, scroll to zoom">
      <div class="kanban-canvas" style="width:${kanbanCanvasWidth()}px;transform:translate(${kanbanView.x}px,${kanbanView.y}px) scale(${kanbanView.k})">
        <div class="kanban board-interactive${densityCls}">${colsHtml}</div>
      </div>
      <div class="kanban-controls">
        <button class="btn note" data-kanban-zoom="out" aria-label="Zoom out">−</button>
        <span class="kanban-zoom-label" data-kanban-zoom-label>${Math.round(kanbanView.k*100)}%</span>
        <button class="btn note" data-kanban-zoom="in" aria-label="Zoom in">+</button>
        <button class="btn note" data-kanban-zoom="fit">Fit all</button>
        <button class="btn note" data-kanban-zoom="reset">Reset</button>
      </div>
      <div class="kanban-hint">Drag = pan · Scroll = zoom · Click card = details</div>
    </div>`
    :`<div class="kanban board-normal${densityCls}">${colsHtml}</div>`;
  /* Compact board header (Alex 2026-12-06 01:15): no big title/sub —
     board gets maximum area; one toolbar row, hint in title attr. */
  return `<div class="board-toolbar" title="Click a card for detail (subtasks, chain, receipts, blockers, evidence). Updates in real time. Scroll left/right for more columns.">
    <span class="board-title">${icon("kanban")} Kanban</span>
  <div class="filters">
    ${sel("project",(D.spaces||[]).map(s=>({v:s.space_key,l:displaySpaceName(s)})),f.project)}
    ${sel("team",teams.map(t=>({v:t,l:displayTeamName(t)})),f.team)}
    ${sel("device",Object.entries(DEVICE_LABEL).map(([v,l])=>({v,l})),f.device)}
    ${sel("gate",[{v:"none",l:"No gate"},{v:"mama",l:"Mama gate"},
      {v:"alex_tier_c",l:"Tier C · Alex"},{v:"mama_then_alex",l:"Mama→Alex"}],f.gate)}
    ${sel("queue",[{v:"waiting",l:"Queue only (Waiting/Planning)"},
      {v:"awaiting",l:"Awaiting approval (justified wait)"},
      {v:"ready",l:"Ready backlog (not queue)"},
      {v:"alarm",l:"Alarm-class (not queue)"}],f.queue||"")}
    <span class="muted small" style="align-self:center" title="${unfiltered&&k.hasAggregate?"Board total from aggregate; cards show the latest updates":"Tasks shown under the current filter"}">${unfiltered&&k.hasAggregate?k.total:tasks.length} tasks</span>
    ${kanbanModeToggleHtml()}${densityToggleHtml()}
  </div></div>
  ${tenantPanelHtml(D)}
  ${roadmapVisibilityStripHtml(D,"board")}
  ${boardHtml}`;
}
/* Perf O1 (review loop): 500 task-এর সব row (7.2k DOM node)
   একসাথে নয় — সর্বশেষ TL_PAGE_SIZE task (chronological order
   অটুট), উপরে "Show N older"। Bar scale দেখানো row-গুলোর span
   থেকে, তাই কম row-এও bar পড়ার মতো চওড়া। Sort-এ প্রতি compare-এ
   Date parse নয় — একবার parse করা timestamp। */
const TL_PAGE_SIZE=120;
function nextTimelineVisible(current,total){
  const shown=Math.max(TL_PAGE_SIZE,num(current)||TL_PAGE_SIZE);
  return shown>=num(total)?TL_PAGE_SIZE
    :Math.min(num(total),shown+TL_PAGE_SIZE*2);
}
function pageTimeline(D){
  const all=(D.tasks||[]).map(t=>[Date.parse(t.created_at)||0,t])
    .sort((a,b)=>a[0]-b[0]);
  if(!all.length) return `<h1>${icon("calendar")} Timeline</h1>${emptyState("No tasks","Dispatch work and it will appear here on the timeline.")}`;
  const total=all.length;
  const visible=Math.min(total,Math.max(TL_PAGE_SIZE,
    num(state.timelineVisible)||TL_PAGE_SIZE));
  const shown=all.slice(total-visible);
  const tasks=shown.map(x=>x[1]);
  const start=shown[0][0];
  const end=Date.now(), span=Math.max(1,end-start);
  const remaining=total-visible;
  const more=total>TL_PAGE_SIZE?`<div class="tl-more">
    <span class="small muted" aria-live="polite">Showing latest ${visible} of ${total}</span>
    <button type="button" class="btn note" data-tl-more data-tl-total="${total}"
      aria-expanded="${visible>TL_PAGE_SIZE}">${remaining
        ?`Show ${Math.min(TL_PAGE_SIZE*2,remaining)} older`
        :`Show latest ${TL_PAGE_SIZE} only`}</button></div>`:"";
  return `<h1>${icon("calendar")} Timeline</h1>
  <p class="sub">Each task from creation to now/completion; colour = status.</p>
  ${more}<div class="card">${tasks.map(t=>{
    const s=new Date(t.started_at||t.created_at).getTime();
    const e=t.completed_at?new Date(t.completed_at).getTime():end;
    /* Clock skew guard: ভবিষ্যতের created_at-এ left>100 হয়ে
       width negative হতো — bar track-এর ভেতরেই থাকে। */
    /* R34: 0.01% (sub-pixel) precision — full-float positions from
       Date.now() made the HTML differ on every render, so the live
       update could never keep the unchanged Timeline DOM. */
    const left=+Math.min(98.5,Math.max(0,(s-start)/span*100)).toFixed(2),
      width=+Math.max(1.5,(e-s)/span*100).toFixed(2);
    const color=(STATUS_META[t.status]||{}).color||"#9aa3b2";
    return `<div class="timeline-row">
      <div><a href="#" data-task="${esc(t.task_key)}"><b>${esc(t.title)}</b></a>
        <div class="small muted">${esc(displayTeamName(teamNameOf(t)))}</div></div>
      <div class="tl-track"><div class="tl-bar" style="left:${left}%;width:${+Math.min(width,100-left).toFixed(2)}%;background:${color}"></div></div>
      <div>${statusPill(t.status)}<div>${stopwatchHtml(t)}</div></div></div>`;}).join("")}
  <p class="small muted">Start ${fmtDate(new Date(start).toISOString())} → now</p></div>`;
}
function pageTeam(D){
  /* Canonical registry (P0-1) + tasks grouped by team_id; a standing
     team with no tasks shows as idle — honest, not hidden. Tasks
     without a canonical team land in an explicit Unassigned bucket. */
  const buckets={};
  const bucket=(key,name,kind,standing)=>{
    buckets[key]=buckets[key]||{key,name,kind:kind||"",standing:!!standing,tasks:[]};
    return buckets[key];
  };
  for(const tm of D.teams||[])
    bucket(tm.team_key,tm.name,tm.kind,tm.is_standing);
  for(const t of D.tasks||[]){
    if(t.team_id&&buckets[t.team_id]) buckets[t.team_id].tasks.push(t);
    else if(t.team_id) bucket(t.team_id,teamNameOf(t),t.team_kind||"",false).tasks.push(t);
    else bucket("__unassigned","Unassigned (no canonical team)","gap",false).tasks.push(t);
  }
  /* Count-truth (indexing audit B): team_work_stats aggregate
     থাকলে queue/open/running/done/blocked সেখান থেকে — capped
     payload গুনলে queue alarm-ও ভুল হতো। Card detail payload। */
  const statsByTeam={};
  for(const s of D.team_work_stats||[]){
    if(!s.canonical_team||!aggInView(D,s)) continue;
    const e=statsByTeam[s.canonical_team]=
      statsByTeam[s.canonical_team]||{};
    for(const f of ["queue_tasks","actionable_queue_tasks",
        "awaiting_count","justified_wait_tasks","ready_count",
        "alarm_tasks","running_count","verification_count",
        "blocked_count","done_count"])
      if(s[f]!=null) e[f]=(e[f]||0)+(Number(s[f])||0);
  }
  const list=Object.values(buckets).map(b=>{
    const st=statsByTeam[b.name]||null;
    const queueN=st&&st.actionable_queue_tasks!=null
      ?st.actionable_queue_tasks
      :b.tasks.filter(isQueueTask).length;
    const awaitingN=st&&st.awaiting_count!=null
      ?st.awaiting_count
      :b.tasks.filter(isAwaitingTask).length;
    const justifiedN=st&&st.justified_wait_tasks!=null
      ?st.justified_wait_tasks
      :b.tasks.filter(t=>["অনুমোদন-অপেক্ষা","blocked","parked"]
        .includes(t.status)&&!isReadyTask(t)&&!isAlarmTask(t)).length;
    const openN=st?(queueN+awaitingN+(st.ready_count||0)+
        (st.alarm_tasks||0)+(st.running_count||0)+
        (st.verification_count||0)+(st.blocked_count||0))
      :b.tasks.filter(t=>OPEN_STATUSES.includes(t.status)).length;
    return {...b,
    open:b.tasks.filter(t=>OPEN_STATUSES.includes(t.status)),
    openN,
    queue:b.tasks.filter(isQueueTask), queueN, justifiedN,
    ready:st&&st.ready_count!=null?st.ready_count
      :b.tasks.filter(isReadyTask).length,
    oldestQueueAgeMs:oldestQueueAgeMs(b.tasks),
    running:b.tasks.filter(t=>t.status==="চলছে"),
    runningN:st&&st.running_count!=null?st.running_count
      :b.tasks.filter(t=>t.status==="চলছে").length,
    done:st&&st.done_count!=null?st.done_count
      :b.tasks.filter(t=>t.status==="সম্পন্ন").length,
    blocked:st&&st.blocked_count!=null?st.blocked_count
      :b.tasks.filter(t=>t.status==="blocked").length};})
    .sort((a,b)=>queueLevelOf(b.queueN)-queueLevelOf(a.queueN)||
      b.queueN-a.queueN||b.openN-a.openN||
      b.runningN-a.runningN||a.name.localeCompare(b.name));
  const unassigned=(buckets["__unassigned"]||{tasks:[]}).tasks.length;
  const cards=list.map(tm=>{
      const avg=tm.open.length?Math.round(tm.open.reduce((a,t)=>a+num(t.progress_pct),0)/tm.open.length):0;
      const alarm=tm.queueN>4?["red",""+icon("siren")+" queue urgent (>4)"]:
        tm.queueN>3?["orange",""+icon("alert")+" queue alarm (>3)"]:
        tm.openN?["green","queue healthy"]:["green","idle"];
      return `<div class="card team-workload-card">
        <div class="rowflex">${avatarUse(displayTeamName(tm.name))}<div><b title="${esc(displayTeamName(tm.name))}">${esc(displayTeamName(tm.name))}</b>
        ${tm.kind?`<span class="pill team">${esc(tm.kind)}</span>`:""}
        <div class="small muted">queue ${tm.queueN} · justified wait ${tm.justifiedN||0}${tm.queueN&&tm.oldestQueueAgeMs!=null?` · oldest ${fmtAge(tm.oldestQueueAgeMs)}`:""}${tm.ready?` · Ready ${tm.ready} · not queue`:""}</div>
        <div class="small muted">open ${tm.openN} · running ${tm.runningN} · done ${tm.done}${tm.blocked?` · ${icon("ban")} ${tm.blocked}`:""}</div></div>
        <span class="pill team-status-pill ${tm.queueN>4?"blocked":tm.queueN>3?"wait":"done"}" style="margin-left:auto">${alarm[1]}</span></div>
        ${bar(Math.min(100,tm.queueN/5*100),alarm[0])}
        <div class="small muted">Average progress (open tasks) ${avg}%${tm.key&&tm.key!=="__unassigned"?` · <code>${esc(tm.key)}</code>`:""}</div>
        ${tm.running.length?`<p class="small" style="margin:8px 0 0">${icon("play")} Now: ${tm.running.map(t=>
          `<a href="#" data-task="${esc(t.task_key)}">${esc(t.title)}</a> ${stopwatchHtml(t)}`).join(" · ")}</p>`
          :'<p class="small muted" style="margin:8px 0 0">Nothing running right now</p>'}
      </div>`;}).join("");
  return `<h1>${icon("users")} Team Workload</h1>
  <p class="sub">${canonicalTeams(D).length} teams · queue = Waiting/Planning only, alarm above 3, urgent above 4 · Awaiting approval = justified wait, Ready backlog is not queue — same definition as Home, Kanban, Live Overview and Needs Action.${unassigned?` <b>${unassigned} task(s) have no canonical team</b> — shown as Unassigned, not hidden.`:""}</p>
  <div class="grid cols3">${cards||emptyState("No team data","Teams appear here once the board has tasks.")}</div>`;
}
function pageAlignment(D){
  const alerts=computeAlerts(D);
  const adibaTasks=(D.tasks||[]).filter(t=>
    /adiba/i.test(teamNameOf(t))||/adiba/i.test(t.assignee_agent||""));
  const recentDispatch=(D.chain_events||[]).filter(e=>e.event_type==="dispatch").slice(0,10);
  const checks=[
    {ok:!(D.tasks||[]).some(t=>isStaleTask(t)),
     label:"Running/verification tasks with progress within 5 minutes", bad:"Some running/verification tasks are stale (no progress for 5m+)"},
    {ok:!(D.tasks||[]).some(t=>t.status==="blocked"),
     label:"No task is blocked", bad:"Blocked tasks exist — see the Blockers page"},
    {ok:kpis(D).decisionsPending===0,
     label:"No Alex decisions pending", bad:`${kpis(D).decisionsPending} decision(s) awaiting Alex`},
    {ok:!(D.decision_responses||[]).some(r=>!r.acknowledged_at),
     label:"Adiba has acknowledged every decision", bad:"Decision acknowledgements outstanding"},
    {ok:alerts.filter(a=>a.kind.startsWith("queue")).length===0,
     label:"No team is in queue alarm", bad:"Queue alarm active — HR replica/acknowledge needed"},
    {ok:!(D.tasks||[]).some(t=>["mama","alex_tier_c"].includes(t.gate)&&
        ["অনুমোদন-অপেক্ষা","verification"].includes(t.status)&&num(t.receipts)===0),
     label:"Gate packs carry receipts", bad:"Gate packs without receipts exist"}
  ];
  return `<div class="alignment-head">${avatar("Adiba","align-hero")}<div>
  <h1>${icon("compass")} Alignment — what Adiba is doing now</h1>
  <p class="sub">Is the system on track, and who is Adiba handing work to — from the live chain.</p>
  </div></div>
  <div class="grid cols2">
    <div class="grid" style="gap:16px">
      <div class="card"><h2>Alignment check</h2>
      ${checks.map(c=>`<div class="check"><span class="ic ${c.ok?"ok":"warn"}">${c.ok?""+icon("check")+"":"!"}</span>
        <div>${esc(c.ok?c.label:c.bad)}</div></div>`).join("")}</div>
      <div class="card"><h2>Adiba's own tasks <span class="hint">(${adibaTasks.length})</span></h2>
      ${adibaTasks.length?taskTable(adibaTasks)
        :emptyState("No tasks directly under Adiba's name","Adiba dispatches and coordinates — see the chain.")}</div>
    </div>
    <div class="card"><h2>${icon("arrow")} Recent dispatches (who handed work to whom)</h2>
      ${chainFeed(recentDispatch,10)}
      <p class="small"><a href="#/chain">Full live chain →</a></p></div>
  </div>`;
}
function pageChain(D){
  return `<h1>${icon("link")} Live Chain / Activity</h1>
  <p class="sub">Latest dispatch, handoff, submit, verify and decision events.</p>
  <div class="card">${chainFeed(D.chain_events,60)}</div>`;
}
function pageBlockers(D){
  const open=(D.blockers||[]).filter(b=>b.status==="OPEN");
  const resolved=(D.blockers||[]).filter(b=>b.status!=="OPEN");
  const parked=parkedBreakdownFor(D);
  const row=b=>`<tr><td><b>${esc(b.title)}</b><div class="small muted">${esc(b.blocker_key)}${b.task_key?" · "+esc(b.task_key):""}</div>
    <div class="small">${esc(b.reason)}</div></td>
    <td>${esc(b.owner)}<div class="small muted">opened ${ago(b.opened_at)}</div></td>
    <td class="small">${esc(b.next_action)}<br><span class="muted">${b.next_action_at?fmtDate(b.next_action_at):"no deadline"}</span>
    ${b.escalation_step?`<br><span class="pill wait">${esc(b.escalation_step)}</span>`:""}</td>
    <td><span class="pill ${b.status==="OPEN"?"blocked":"done"}">${esc(b.status)}</span></td></tr>`;
  return `<h1>${icon("ban")} Blockers — We never give up</h1>
  <p class="sub">A blocker never means stop: owner, next action, deadline and escalation step — all visible.</p>
  <div class="card"><h2>Open blockers (${kpis(D).openBlockers})</h2>
  ${open.length?`<table><thead><tr><th>Blocker</th><th>Owner</th><th>Next action</th><th>Status</th></tr></thead>
    <tbody>${open.map(row).join("")}</tbody></table>`
    :emptyState(""+icon("party")+" No open blockers","New blockers will appear here with owner and next action.")}</div>
  <div class="card" style="margin-top:16px"><h2>${icon("pause")} Parked breakdown (${parked.total})
    <span class="hint">why each parked task is parked — most are not problems</span></h2>
  ${parked.total?parkedBreakdownHtml(parked,"in-card")+
    `<ul class="parked-legend">${parked.rows.map(r=>
      `<li><span class="pill parked-reason reason-${r.key}">${esc(r.label)} <b>${r.count}</b></span>
       <span class="small muted">${esc(r.note)}</span></li>`).join("")}</ul>`
    :emptyState("No parked tasks","Nothing is parked right now.")}</div>
  ${resolved.length?`<div class="card" style="margin-top:16px"><h2>Resolved (${resolved.length})</h2>
    <table><thead><tr><th>Blocker</th><th>Owner</th><th>Next action</th><th>Status</th></tr></thead>
    <tbody>${resolved.map(row).join("")}</tbody></table></div>`:""}`;
}
/* ---------- Problem & Decision Registry (Alex 2026-12-06 04:06) ----------
   এক নজরে: কোন problem/সিদ্ধান্ত সত্যিই permanently কাজ করছে,
   কোনটা recurred, কোনটা open। Data: GET /api/v1/problem-registry
   {summary, entries[]} — backend slice সমান্তরালে বানাচ্ছে; API
   না থাকলে honest error/empty state, বানানো সংখ্যা কখনো নয়।
   "Fixed" মানে fixed-verified + শেষ re-verify pass প্রমাণসহ। */
const problemState={data:null,error:"",loading:false,at:0,
  attemptAt:0,filter:"all"};
function problemStateForTest(patch){ Object.assign(problemState,patch||{});
  return problemState; }
async function loadProblems(force){
  if(livePaused()||typeof fetch==="undefined"||!state.authed||problemState.loading)
    return;
  const now=Date.now();
  if(!force&&problemState.data&&now-problemState.at<20000) return;
  if(!force&&problemState.error&&now-problemState.attemptAt<20000)
    return;
  problemState.loading=true; problemState.attemptAt=now;
  try{
    const r=await fetch("/api/v1/problem-registry");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    problemState.data=j; problemState.error="";
    problemState.at=Date.now();
  }catch(e){ problemState.error=String(e.message||e); }
  finally{ problemState.loading=false;
    if(typeof location!=="undefined"&&parseRoute().page==="problems")
      render(); }
}
const PROBLEM_STATUS={
  "open":{label:"Open",cls:"prob-st-open"},
  "fixing":{label:"Fixing",cls:"prob-st-fixing"},
  "fixed-verified":{label:"Fixed · Verified",cls:"prob-st-fixed"},
  "recurred":{label:"Recurred",cls:"prob-st-recurred"}};
function problemStatusKey(s){
  return String(s||"").trim().toLowerCase().replace(/_/g,"-"); }
function problemKindKey(e){
  return String((e&&e.kind)||"").trim().toLowerCase(); }
function problemFilterEntries(entries,filter){
  const list=Array.isArray(entries)?entries:[];
  if(filter==="problem")
    return list.filter(e=>problemKindKey(e)==="problem");
  if(filter==="decision")
    return list.filter(e=>problemKindKey(e)==="decision");
  if(filter==="recurred")
    return list.filter(e=>problemStatusKey(e.status)==="recurred");
  return list;
}
function problemSorted(entries){
  const rank={"recurred":0,"open":1,"fixing":2,"fixed-verified":3};
  return entries.map((e,i)=>[e,i]).sort((a,b)=>{
    const ra=rank[problemStatusKey(a[0].status)]??4;
    const rb=rank[problemStatusKey(b[0].status)]??4;
    return ra-rb||a[1]-b[1]; }).map(x=>x[0]);
}
function problemVerifyPill(result){
  const r=String(result||"").trim().toLowerCase();
  if(!r) return '<span class="pill parked">not verified yet</span>';
  const cls=/pass|ok|verified/.test(r)?"done"
    :/fail|recur/.test(r)?"blocked":"wait";
  return `<span class="pill ${cls}">re-verify ${esc(r)}</span>`;
}
function problemField(label,value){
  const v=String(value==null?"":value).trim();
  return `<div class="prob-field"><span class="prob-flabel">${label}</span>
    <p class="${v?"":"muted"}">${v?esc(v):"Not recorded yet"}</p></div>`;
}
function problemEntryHtml(e){
  const st=problemStatusKey(e.status);
  const meta=PROBLEM_STATUS[st]||{label:e.status||"Unknown",
    cls:"prob-st-unknown"};
  const kind=problemKindKey(e);
  const kindLabel=kind==="decision"?"Decision"
    :kind==="problem"?"Problem":(e.kind||"Entry");
  const srcDate=e.created_at||e.reported_at||e.source_date||"";
  const recur=Number(e.recurrence_count)||0;
  return `<article class="card prob-entry ${meta.cls}">
    <div class="prob-entry-head">
      <div class="prob-entry-title"><h2>${esc(e.title||e.key||"Untitled")}</h2>
        <div class="small muted"><code>${esc(e.key||"")}</code></div></div>
      <div class="prob-badges">
        <span class="pill ${kind==="decision"?"gate":"team"}">${esc(kindLabel)}</span>
        <span class="pill prob-badge ${meta.cls}">${esc(meta.label)}</span>
      </div>
    </div>
    ${e.description?`<p class="prob-desc">${esc(e.description)}</p>`:""}
    <div class="prob-meta small">
      <span>${icon("inbox")} Source: <b>${esc(e.source||"not recorded")}</b>${
        srcDate?" · "+esc(fmtDate(srcDate)):""}</span>
      <span>${icon("users")} Owner: <b>${esc(e.owner_team||"not assigned")}</b></span>
      <span class="${recur>0?"prob-recur-hot":""}">${icon("refresh")}
        Recurrences: <b>${recur}</b></span>
      <span>${icon("clock")} Last re-verified: <b>${
        e.last_verified_at?esc(fmtDate(e.last_verified_at))
          +" ("+esc(ago(e.last_verified_at))+")":"never"}</b>
        ${problemVerifyPill(e.last_verify_result)}</span>
      ${e.verify_due_at?`<span>${icon("calendar")} Next check due: <b>${
        esc(fmtDate(e.verify_due_at))}</b></span>`:""}
    </div>
    <div class="prob-fields">
      ${problemField("Root cause",e.root_cause)}
      ${problemField("Permanent fix",e.permanent_fix)}
      ${problemField("Automation proof",e.automation_proof)}
    </div>
  </article>`;
}
function pageProblems(D){
  if(state.authed&&!problemState.data) loadProblems(false);
  const P=problemState.data;
  const entries=(P&&Array.isArray(P.entries))?P.entries:[];
  const S=(P&&P.summary)||{};
  /* Summary field না থাকলে entries থেকে গোনা (আসল data-ই);
     data-ই না থাকলে সংখ্যার বদলে — । */
  const pick=(v,derived)=>Number.isFinite(Number(v))&&v!=null
    ?Number(v):(P?derived:null);
  const cnt=fn=>entries.filter(fn).length;
  const sum={
    total:pick(S.total,entries.length),
    open:pick(S.open,cnt(e=>problemStatusKey(e.status)==="open")),
    fixing:pick(S.fixing,cnt(e=>problemStatusKey(e.status)==="fixing")),
    fixed:pick(S.fixed_verified,
      cnt(e=>problemStatusKey(e.status)==="fixed-verified")),
    recurred:pick(S.recurred,
      cnt(e=>problemStatusKey(e.status)==="recurred")),
    decTotal:pick(S.decisions_total,
      cnt(e=>problemKindKey(e)==="decision")),
    decWorking:pick(S.decisions_working,
      cnt(e=>problemKindKey(e)==="decision"
        &&problemStatusKey(e.status)==="fixed-verified")),
    probTotal:pick(S.problems_total,
      cnt(e=>problemKindKey(e)==="problem")),
    probFixed:pick(S.problems_fixed,
      cnt(e=>problemKindKey(e)==="problem"
        &&problemStatusKey(e.status)==="fixed-verified"))};
  const show=v=>v==null?"—":v;
  const cards=[
    ["Total entries",show(sum.total),
      P?show(sum.probTotal)+" problem"+(sum.probTotal===1?"":"s")
        +" · "+show(sum.decTotal)+" decision"+(sum.decTotal===1?"":"s")
        :"registry not loaded"],
    ["Fixed · Verified",show(sum.fixed),
      P?show(sum.probFixed)+" of "+show(sum.probTotal)+" problems fixed"
        :"—"],
    ["Recurred",show(sum.recurred),
      sum.recurred?"came back after a fix — needs Permanent Fixer"
        :"nothing has come back"],
    ["Open",show(sum.open),"reported, fix not started"],
    ["Fixing",show(sum.fixing),"permanent fix in progress"],
    ["Decisions working",P?show(sum.decWorking)+" / "+show(sum.decTotal):"—",
      "Alex's decisions verified in effect"]];
  const filters=[["all","All",entries.length],
    ["problem","Problems",cnt(e=>problemKindKey(e)==="problem")],
    ["decision","Decisions",cnt(e=>problemKindKey(e)==="decision")],
    ["recurred","Recurred",
      cnt(e=>problemStatusKey(e.status)==="recurred")]];
  const head=`<div class="prob-head">
    <div><h1 class="prob-title">${icon("clipboard")}
      Problem &amp; Decision Registry</h1>
    <p class="sub prob-sub">Fixed means re-verified on schedule —
      anything that comes back shows here as Recurred.</p></div>
    <div class="prob-head-side">
      ${problemState.at?`<span class="small muted">updated ${
        esc(new Date(problemState.at).toLocaleTimeString())}</span>`:""}
      <button class="btn small" data-problem-refresh="1"
        ${problemState.loading?"disabled":""}>${icon("refresh")}
        ${problemState.loading?"Loading…":"Refresh"}</button>
    </div></div>
  <div class="prob-summary">${cards.map(c=>
    `<div class="card prob-stat${c[0]==="Recurred"&&sum.recurred
      ?" prob-stat-alert":""}"><div class="lbl">${c[0]}</div>
      <div class="num">${c[1]}</div>
      <div class="delta muted">${esc(c[2])}</div></div>`).join("")}</div>
  <div class="prob-filters" role="group" aria-label="Filter registry entries">
    ${filters.map(([k,label,n])=>`<button type="button"
      class="prob-filter${problemState.filter===k?" on":""}"
      data-problem-filter="${k}"
      aria-pressed="${problemState.filter===k}">${label}
      <span class="prob-filter-n">${P?n:"—"}</span></button>`).join("")}
  </div>`;
  if(!P) return head+`<div class="card">${problemState.error
    ?emptyState("Registry data unavailable",
      "The problem-registry API did not answer ("+problemState.error
      +"). No numbers are shown until it does — nothing here is estimated.")
    :emptyState("Reading the registry…",
      "Loading problems and decisions with their re-verification status.")}</div>`;
  const shown=problemSorted(
    problemFilterEntries(entries,problemState.filter));
  if(!entries.length) return head+`<div class="card">${
    emptyState("Registry is empty",
      "No problems or decisions are recorded yet. Entries appear here "
      +"with root cause, permanent fix and re-verification proof.")}</div>`;
  if(!shown.length) return head+`<div class="card">${
    emptyState("Nothing in this filter",
      "No entries match the selected filter right now.")}</div>`;
  return head+`<div class="prob-list">${shown.map(problemEntryHtml).join("")}</div>`;
}
/* ---------- Founder Next Moves (Alex 2026-12-06 04:44) ----------
   Overview menubar page: সবসময় 15 active researched card — Alex
   Dispatch click করে কাজ দেন, call-এ বললে tick mark পড়ে, Adiba
   complete করে Completed-এ সরান, pool থেকে refill হয়ে আবার 15।
   API contract (primary): GET /api/next-moves,
   POST /api/next-moves/{id}/dispatch|tick|complete।
   Backend slice parallel চলছে — 404 হলে /api/v1/next-moves variant
   চেষ্টা, তাও না পেলে সৎ labelসহ preview fixture (layout sample,
   live recommendation নয়; button disabled)। Tier C card dispatch
   মানে শুধু decision/প্রস্তুতি — execution Alex explicit ছাড়া নয়। */
const nextMovesState={data:null,error:"",loading:false,at:0,
  attemptAt:0,fixture:false,apiBase:"/api/next-moves",busy:{},
  scope:"founder",dataByScope:{},selected:{},batchBusy:false};
function nextMovesStateForTest(patch){
  Object.assign(nextMovesState,patch||{}); return nextMovesState; }
const NM_FIXTURE_CARDS=[
  ["Close Mentor 01 holdout labeling gap","mentor","none",120],
  ["Freeze Mentor 02 canonical spec pack","mentor","mama",90],
  ["Re-measure Mentor 03 transcript completeness","mentor","none",60],
  ["Rank next scalping mentor candidates","strategy","none",45],
  ["Shortlist automation-ready single strategies","strategy","none",60],
  ["Cost-calibration plan for Raw Spread account","strategy","alex_tier_c",45],
  ["Weekly research refill for the card pool","founder","none",30],
  ["Review dashboard count-truth audit results","system","none",30],
  ["Tighten stale-task pickup under 5 minutes","system","none",60],
  ["Verify tenant dashboards A-to-Z with proof","system","none",90],
  ["Evaluate new agentic coding capability","ai-capability","none",45],
  ["Prototype voice-first decision capture","ai-capability","none",60],
  ["Plan Demo readiness evidence checklist","strategy","mama",60],
  ["Decide next device capacity upgrade","founder","alex_tier_c",30],
  ["Publish weekly founder progress summary","founder","none",30]
].map((c,i)=>({id:"fixture-"+(i+1),title:c[0],category:c[1],
  gate:c[2],expected_minutes:c[3],status:"active",
  owner_team:"Owner Advisory (preview)",
  why_now:"Preview sample — the research team replaces this with a card grounded in your goals, problems and decisions once the API is live.",
  expected_outcome:"Preview only: the real card states the concrete outcome before you dispatch anything."}));
const NM_MENTOR_FIXTURE_CARDS=[
  ["Mentor 02 (Rayner) V1.2 Verdict Follow-Up and Freeze Pack","mentor-02","mama",99],
  ["Mentor 01 (ICT) OP and Freeze Disposition Verdict Follow-Up","mentor-01","mama",98],
  ["Mentor 03 Caption Gate Verdict and Batch C One-Probe Runbook","mentor-03","mama",97],
  ["Bob Volman Lawful-Excerpt Blind Double-Extraction Pilot Launch","mentor-bob-volman","none",96],
  ["Trader Dale Article Completeness and Extraction Sheet Validation","mentor-trader-dale","none",95],
  ["Mentor 02 Holdout Packet Hash and Blind Labeler Distribution","mentor-02","none",94],
  ["Mentor 01 Freeze Candidate V2 Shell and QA Minor Closure","mentor-01","none",93],
  ["Mentor 03 Adjudication V2 Packet Builder Dry Run","mentor-03","none",92],
  ["Mentor 02 UNKNOWN 14 and Core-Only 57 Disposition Triage","mentor-02","none",91],
  ["Mentor 01 Pre-Registration Validator and 24-Trial Allocation Map","mentor-01","mama",90],
  ["Trader Dale OUR_PROXY Confirmation Test Design","mentor-trader-dale","mama",89],
  ["Bob Volman Wave 1 Consistency and Ambiguity Adjudication Prep","mentor-bob-volman","none",88],
  ["Mentor 03 Numeric Audit Sampling and Caption Glossary Check","mentor-03","none",87],
  ["Mentor 02 Cost Sensitivity Design for Backtest Readiness","mentor-02","none",86],
  ["Mentor 01 Outcome-Blind EURUSD Data Window Proposal","mentor-01","mama",85]
].map((c,i)=>({id:"mentor-fixture-"+(i+1),title:c[0],
  category:"mentor",scope:"mentor",mentor_project:c[1],gate:c[2],
  score:c[3],expected_minutes:90,status:"active",
  owner_team:"Mentor workflow (preview)",
  roadmap_stage:"Verified-ready plan (preview)",
  goal_link:"First READY_FOR_TEST toward a proven profitable portfolio.",
  validation_status:"verified_ready",
  validation_basis:"Preview sample — live card shows the checked roadmap, gate and source basis. Verified-ready means plan readiness, not strategy profitability.",
  why_now:"Preview sample — the live mentor plan is grounded in current roadmap state, blockers and gates.",
  expected_outcome:"Preview only: the live card states the concrete forward outcome before dispatch."}));
function nmNormalize(j){
  const root=(j&&typeof j==="object")?j:{};
  const all=Array.isArray(j)?j
    :(root.active||root.items||root.cards||root.moves||root.results||[]);
  const list=Array.isArray(all)?all:[];
  const done=Array.isArray(root.completed)?root.completed
    :list.filter(c=>String(c.status||"").toLowerCase()==="completed");
  const active=list.filter(c=>
    !["completed","archived","pool"].includes(
      String(c.status||"active").toLowerCase()));
  const poolRaw=root.pool_count??root.pool_ready
    ??(root.pool&&typeof root.pool==="object"
      ?(root.pool.count??root.pool.ready??root.pool.total):root.pool)
    ??(root.summary&&(root.summary.pool_count??root.summary.pool));
  const pool=Number.isFinite(Number(poolRaw))&&poolRaw!=null
    ?Number(poolRaw):null;
  return {scope:root.scope||nextMovesState.scope,active,completed:done,
    dispatched:Array.isArray(root.dispatched)?root.dispatched:[],
    pool,target:Number(root.target)||15,
    poolLow:root.pool_low===true,
    refill:root.refill||(root.summary&&root.summary.refill)||null};
}
async function nmFetch(path,opts){
  let r=await fetch(path,opts);
  if(r.status===404&&path.startsWith("/api/next-moves")){
    const alt=path.replace("/api/next-moves","/api/v1/next-moves");
    const r2=await fetch(alt,opts);
    if(r2.status!==404){ nextMovesState.apiBase="/api/v1/next-moves";
      return r2; }
  }
  return r;
}
async function loadNextMoves(force,scopeArg){
  const scope=scopeArg||nextMovesState.scope||"founder";
  if(livePaused()||typeof fetch==="undefined"||!state.authed
      ||nextMovesState.loading) return;
  const now=Date.now();
  if(!force&&nextMovesState.dataByScope[scope]
      &&!nextMovesState.fixture&&now-nextMovesState.at<20000){
    if(scope===nextMovesState.scope)
      nextMovesState.data=nextMovesState.dataByScope[scope];
    return; }
  if(!force&&nextMovesState.fixture
      &&now-nextMovesState.attemptAt<20000) return;
  nextMovesState.loading=true; nextMovesState.attemptAt=now;
  try{
    const r=await nmFetch("/api/next-moves?scope="
      +encodeURIComponent(scope));
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    const data=nmNormalize(j); data.scope=scope;
    nextMovesState.dataByScope[scope]=data;
    if(scope===nextMovesState.scope) nextMovesState.data=data;
    nextMovesState.fixture=false; nextMovesState.error="";
    nextMovesState.at=Date.now();
  }catch(e){
    nextMovesState.error=String(e.message||e);
    nextMovesState.fixture=true;
    const data={scope,active:scope==="mentor"
        ?NM_MENTOR_FIXTURE_CARDS:NM_FIXTURE_CARDS,
      completed:[],dispatched:[],pool:null,target:15,refill:null};
    nextMovesState.dataByScope[scope]=data;
    if(scope===nextMovesState.scope) nextMovesState.data=data;
  }finally{ nextMovesState.loading=false;
    if(typeof location!=="undefined"
        &&parseRoute().page==="next-moves") render(); }
}
function setNextMovesScope(scope){
  if(!["founder","mentor"].includes(scope)) return;
  nextMovesState.scope=scope; nextMovesState.selected={};
  nextMovesState.data=nextMovesState.dataByScope[scope]||null;
  loadNextMoves(false,scope); render();
}
async function nextMovesDispatchSelected(){
  const keys=Object.keys(nextMovesState.selected)
    .filter(k=>nextMovesState.selected[k]);
  if(nextMovesState.fixture){
    toast("Preview fixture — dispatch activates when the API is live.",
      "error","Mentor Projects"); return false; }
  if(!keys.length||nextMovesState.batchBusy) return false;
  nextMovesState.batchBusy=true; render();
  try{
    const r=await nmFetch(nextMovesState.apiBase+"/dispatch-many",
      {method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify({card_keys:keys})});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    const boardKeys=j.board_task_keys||[];
    toast("Dispatched "+keys.length+" mentor plan"
      +(keys.length===1?"":"s")
      +(boardKeys.length?" — "+boardKeys.join(", "):""),
      "success","Mentor Projects");
    nextMovesState.selected={};
    await loadNextMoves(true,nextMovesState.scope);
    return true;
  }catch(e){
    toast(String(e.message||e),"error","Multiple dispatch failed");
    return false;
  }finally{ nextMovesState.batchBusy=false; render(); }
}
async function nextMovesAct(id,action,ticked){
  if(nextMovesState.fixture){
    toast("Preview fixture — dispatch and tick activate when the "
      +"next-moves API is live.","error","Founder Next Moves");
    return false; }
  const key=action+":"+id;
  if(nextMovesState.busy[key]) return false;
  nextMovesState.busy[key]=true; render();
  try{
    /* Backend contract (migration 0074): POST /api/next-moves/
       dispatch|tick|complete {card_key[, ticked]}। 404 হলে task
       contract variant /api/next-moves/{id}/{action} fallback। */
    const payload={card_key:id};
    if(action==="tick") payload.ticked=ticked!==false;
    let r=await nmFetch(nextMovesState.apiBase+"/"+action,
      {method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify(payload)});
    if(r.status===404)
      r=await nmFetch(nextMovesState.apiBase+"/"
        +encodeURIComponent(id)+"/"+action,
        {method:"POST",headers:{"Content-Type":"application/json"},
         body:JSON.stringify(payload)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    const key2=j.board_task_key||j.task_key||"";
    toast(action==="dispatch"
        ?"Dispatched"+(key2?" — board task "+key2:"")
        :action==="tick"?(ticked===false?"Tick removed"
          :"Ticked — Adiba will pick it up")
        :"Moved to Completed — pool refill keeps 15 active",
      "success","Founder Next Moves");
    delete nextMovesState.selected[id];
    await loadNextMoves(true,nextMovesState.scope);
    return true;
  }catch(e){
    toast(String(e.message||e),"error","Next move "+action+" failed");
    return false;
  }finally{ delete nextMovesState.busy[key]; render(); }
}
const NM_CATEGORY={mentor:"Mentor",strategy:"Strategy",
  system:"System","ai-capability":"AI capability",founder:"Founder"};
function nmTime(min){
  const m=Number(min);
  if(!Number.isFinite(m)||m<=0) return "time not set";
  if(m<60) return Math.round(m)+" min";
  const h=Math.floor(m/60), r=Math.round(m%60);
  return r?h+" h "+r+" min":h+" h";
}
function nmGateBadge(gate){
  const g=String(gate||"none").toLowerCase();
  if(g==="mama") return `<span class="pill nm-gate-mama">${
    icon("teacher")} Mama gate</span>`;
  if(g==="alex_tier_c"||g==="tier_c"||g==="alex")
    return `<span class="pill nm-gate-tierc">${icon("lock")} Alex Tier C</span>`;
  return `<span class="pill nm-gate-none">No gate</span>`;
}
function nmCardHtml(c){
  const st=String(c.status||"active").toLowerCase();
  const fixture=nextMovesState.fixture;
  const cid=c.card_key||c.key||c.id;
  const busy=a=>!!nextMovesState.busy[a+":"+cid];
  const ticked=st==="ticked"||st==="dispatched";
  const tierC=["alex_tier_c","tier_c","alex"]
    .includes(String(c.gate||"").toLowerCase());
  const cat=NM_CATEGORY[String(c.category||"").toLowerCase()]
    ||c.category||"Move";
  const mentor=c.scope==="mentor"||nextMovesState.scope==="mentor";
  const projectLabel={"mentor-01":"ICT · Mentor 01",
    "mentor-02":"Rayner Teo · Mentor 02",
    "mentor-03":"The Trading Channel · Mentor 03",
    "mentor-trader-dale":"Trader Dale",
    "mentor-bob-volman":"Bob Volman",
    "mentor-daviddtech":"Trading with DaviddTech",
    "mentor-jadecap":"JadeCap"}[c.mentor_project]
    ||c.mentor_project||"Mentor project";
  const selected=!!nextMovesState.selected[cid];
  return `<article class="card nm-card nm-st-${esc(st)}${selected?" nm-selected":""}">
    <div class="nm-card-top">
      <span class="pill nm-cat nm-cat-${esc(String(c.category||"move")
        .toLowerCase())}">${esc(cat)}</span>
      ${nmGateBadge(c.gate)}
      ${mentor?`<span class="pill nm-project">${esc(projectLabel)}</span>`:""}
      ${mentor&&c.validation_status==="verified_ready"?`<span class="pill nm-verified">${icon("shield")} Verified ready</span>`:""}
      ${c.score!=null?`<span class="nm-score" title="Research score">Score ${esc(c.score)}</span>`:""}
    </div>
    <h2 class="nm-card-title">${esc(c.title||"Untitled move")}</h2>
    <div class="nm-field"><span class="nm-flabel">Why now</span>
      <p>${esc(c.why_now||c.why||"Not recorded yet")}</p></div>
    <div class="nm-field"><span class="nm-flabel">Expected outcome</span>
      <p>${esc(c.expected_outcome||c.outcome||"Not recorded yet")}</p></div>
    ${mentor?`<div class="nm-field nm-validation"><span class="nm-flabel">Roadmap stage · validation basis</span>
      <p><b>${esc(c.roadmap_stage||"Roadmap stage not recorded")}</b> — ${esc(c.validation_basis||"Validation basis not recorded")}</p></div>
    <p class="nm-goal small">${icon("target")} ${esc(c.goal_link||"Goal link not recorded")}</p>`:""}
    <div class="nm-meta small">
      <span>${icon("users")} <b>${esc(c.owner_team||c.team||"team not set")}</b></span>
      <span>${icon("clock")} <b>${esc(nmTime(c.expected_minutes??c.minutes))}</b>${c.difficulty?" · "+esc(c.difficulty):""}</span>
      ${st==="dispatched"?`<span class="pill done">Dispatched${c.board_task_key?" · "+esc(c.board_task_key):""}</span>`
        :st==="ticked"?`<span class="pill wait">Ticked</span>`:""}
    </div>
    ${c.source_basis?`<p class="nm-source small muted">Source: ${esc(c.source_basis)}</p>`:""}
    ${tierC?`<p class="nm-tierc-note small">${icon("lock")} Tier C: dispatch sends this for your approval / preparation only — no trade, Demo, money or account action starts without your explicit approval.</p>`:""}
    <div class="nm-actions">
      ${mentor?`<label class="nm-select${selected?" on":""}">
        <input type="checkbox" data-nm-select="${esc(cid)}"
          ${selected?"checked":""}
          ${fixture||st==="dispatched"?"disabled":""}
          aria-label="Select ${esc(c.title||"this mentor plan")} for multiple dispatch">
        <span>Select</span></label>`:""}
      <button type="button" class="btn primary nm-dispatch"
        data-nm-action="dispatch" data-nm-id="${esc(cid)}"
        ${fixture||busy("dispatch")||st==="dispatched"?"disabled":""}
        ${fixture?'title="Preview fixture — live when the API answers"':""}>
        ${icon("send")} ${busy("dispatch")?"Dispatching…"
          :st==="dispatched"?"Dispatched"
          :tierC?"Dispatch for approval":"Dispatch"}</button>
      <label class="nm-tick${ticked?" on":""}">
        <input type="checkbox" data-nm-tick="${esc(cid)}"
          ${ticked?"checked":""}
          ${fixture||st==="dispatched"||busy("tick")?"disabled":""}
          aria-label="Tick ${esc(c.title||"this move")} — discuss on call">
        <span>Tick</span></label>
      <button type="button" class="btn defer nm-complete"
        data-nm-action="complete" data-nm-id="${esc(cid)}"
        ${fixture||busy("complete")?"disabled":""}
        title="Adiba moves this to Completed; the pool refills to 15">
        ${icon("check")} Complete</button>
    </div>
  </article>`;
}
function pageNextMoves(D){
  if(state.authed&&!nextMovesState.data)
    loadNextMoves(false,nextMovesState.scope);
  const data=nextMovesState.data;
  const active=data?data.active:[];
  const completed=data?data.completed:[];
  const target=data?data.target:15;
  const poolLine=!data?"pool status loading…"
    :nextMovesState.fixture
      ?"pool / refill status unavailable until the API is live"
      :data.pool!=null
        ?"research pool: "+data.pool+" card"+(data.pool===1?"":"s")
          +" ready · refill keeps "+target+" active"
          +((data.poolLow||data.pool<10)
            ?" · pool low — research refill needed":"")
        :"pool status not reported by the API yet · refill target "
          +target+" active";
  const mentorScope=nextMovesState.scope==="mentor";
  const selectedCount=Object.keys(nextMovesState.selected)
    .filter(k=>nextMovesState.selected[k]).length;
  const toggle=`<div class="nm-toggle" role="tablist"
      aria-label="Next moves scope">
    <button type="button" role="tab"
      aria-selected="${mentorScope?"false":"true"}"
      class="nm-toggle-btn${mentorScope?"":" on"}"
      data-nm-scope="founder">${icon("compass")} Founder Moves</button>
    <button type="button" role="tab"
      aria-selected="${mentorScope?"true":"false"}"
      class="nm-toggle-btn${mentorScope?" on":""}"
      data-nm-scope="mentor">${icon("teacher")} Mentor Projects</button>
  </div>`;
  const batchBar=mentorScope?`<div class="nm-batchbar card">
      <b>${selectedCount} selected</b>
      <span class="small muted">Select one or several verified-ready mentor plans, then dispatch them together into the correct mentor workflow.</span>
      <span class="nm-batch-actions">
        <button type="button" class="btn small" data-nm-select-all="1"
          ${nextMovesState.fixture||!active.length?"disabled":""}>Select all</button>
        <button type="button" class="btn small" data-nm-select-clear="1"
          ${selectedCount?"":"disabled"}>Clear</button>
        <button type="button" class="btn primary small"
          data-nm-dispatch-selected="1"
          ${nextMovesState.fixture||!selectedCount
            ||nextMovesState.batchBusy?"disabled":""}>
          ${icon("send")} ${nextMovesState.batchBusy
            ?"Dispatching…":"Dispatch selected ("+selectedCount+")"}</button>
      </span></div>`:"";
  const head=`<div class="nm-head">
    <div><h1 class="nm-title">${icon("compass")} Founder Next Moves</h1>
    <p class="sub nm-sub">${mentorScope
      ?"15 verified-ready mentor project plans, always ready — dispatch one or several together. Verified-ready means the plan, gate and roadmap state are checked; it does not claim a validated or profitable strategy."
      :"15 researched next moves, always ready — dispatch one, or tick it on call with Adiba. A completed move is replaced from the research pool."}</p>
    ${toggle}</div>
    <div class="nm-head-side">
      <span class="nm-count" title="Active cards / target">${data?active.length:"—"} / ${target} active</span>
      ${nextMovesState.at&&!nextMovesState.fixture?`<span class="small muted">updated ${esc(new Date(nextMovesState.at).toLocaleTimeString())}</span>`:""}
      <button class="btn small" data-nm-refresh="1"
        ${nextMovesState.loading?"disabled":""}>${icon("refresh")}
        ${nextMovesState.loading?"Loading…":"Refresh"}</button>
    </div></div>
  <p class="nm-pool small">${icon("inbox")} ${esc(poolLine)}</p>${batchBar}`;
  if(!data) return head+`<div class="card">${emptyState(
    "Reading your next moves…",
    "Loading the 15 active cards from the Founder's Office research pool.")}</div>`;
  const fixtureBanner=nextMovesState.fixture
    ?`<div class="nm-fixture" role="status"><b>Preview fixture — not live recommendations.</b>
      The next-moves API did not answer (${esc(nextMovesState.error||"unavailable")}),
      so these ${active.length} cards are layout samples only. Dispatch, tick and
      complete activate the moment the API is live; nothing here has been sent anywhere.</div>`
    :"";
  const shortNote=!nextMovesState.fixture&&active.length<target
    ?`<div class="nm-short" role="status">Only ${active.length} of ${target} cards are active right now — refill from the research pool is pending. No filler cards are invented to hide the gap.</div>`
    :"";
  const grid=active.length
    ?`<div class="nm-grid">${active.map(nmCardHtml).join("")}</div>`
    :`<div class="card">${emptyState("No active next moves yet",
        "The research pool has not seeded cards yet. Once seeded, 15 active cards stay ready here at all times.")}</div>`;
  const dispatched=(data&&data.dispatched)||[];
  const sentRows=dispatched.length
    ?`<div class="nm-done-list nm-sent-list">${dispatched.map(c=>`
      <div class="nm-done-row nm-sent-row">${icon("send")}
        <div class="nm-done-main"><b>${esc(c.title||"Untitled move")}</b>
          <span class="small muted">Dispatched · ${esc(NM_CATEGORY[String(c.category||"").toLowerCase()]||c.category||"Move")}
          · ${esc(c.owner_team||c.team||"team not set")}${c.board_task_key?" · "+esc(c.board_task_key):""}</span></div>
        <span class="small muted">${c.acted_at?esc(fmtDate(c.acted_at)):""}</span>
      </div>`).join("")}</div>`
    :"";
  const doneRows=completed.length
    ?`<div class="nm-done-list">${completed.map(c=>`
      <div class="nm-done-row">${icon("check")}
        <div class="nm-done-main"><b>${esc(c.title||"Untitled move")}</b>
          <span class="small muted">${esc(NM_CATEGORY[String(c.category||"").toLowerCase()]||c.category||"Move")}
          · ${esc(c.owner_team||c.team||"team not set")}${c.board_task_key?" · "+esc(c.board_task_key):""}</span></div>
        <span class="small muted">${c.completed_at?esc(fmtDate(c.completed_at)):""}</span>
      </div>`).join("")}</div>`
    :`<p class="small muted nm-done-empty">Nothing completed yet — finished moves land here and the pool refills the grid to ${target}.</p>`;
  return head+fixtureBanner+shortNote
    +(mentorScope?roadmapVisibilityStripHtml(D,"founder-mentor"):"")+grid
    +`<section class="nm-completed" aria-label="Completed next moves">
      <h2 class="nm-completed-title">${icon("party")} Completed
        <span class="hint">(${completed.length})</span></h2>${sentRows}${doneRows}</section>`;
}
/* ---------- Adiba Kanban (Alex 2026-12-06 05:15 + 05:17) ----------
   Overview menubar page: Alex call/chat-এ Adiba-কে যে কাজ দেন তা
   live card — Received → Planning → Jamal → Team → Checker →
   Final/Done → Monitoring। নিচে আলাদা Problem section: severity
   (Critical/High/Medium/Low) দিয়ে problem continuous process-এ,
   Problem Registry + Permanent Fixer-এর সঙ্গে sync।
   API contract (planning): GET /api/v1/adiba-kanban,
   POST /api/v1/adiba-kanban/advance, POST .../problems।
   Backend slice parallel — API না পেলে সৎ labelসহ preview fixture
   (layout sample, live নয়; action disabled)। Problems payload-এ
   না থাকলে live Problem Registry (/api/v1/problem-registry)
   থেকে পড়া হয় — severity না থাকলে সৎভাবে "not recorded"।
   Tier C card advance মানে approval/প্রস্তুতি, execution নয়। */
const AK_STAGES=[
  {key:"received",label:"Received",icon:"inbox",
   note:"Alex gave it to Adiba"},
  {key:"planning",label:"Planning",icon:"clipboard",
   note:"compiled into a clean plan"},
  {key:"jamal",label:"Jamal",icon:"send",
   note:"harnessed to the right team"},
  {key:"team",label:"Team",icon:"users",
   note:"team is executing"},
  {key:"checker",label:"Checker",icon:"search",
   note:"independent verification"},
  {key:"final",label:"Final / Done",icon:"check",
   note:"done with evidence"},
  {key:"monitoring",label:"Monitoring",icon:"shield",
   note:"watcher re-verifies it stays done"}];
const AK_STAGE_ALIAS={received:"received",intake:"received",
  planning:"planning",plan:"planning",jamal:"jamal",
  handoff:"jamal",team:"team",executing:"team",running:"team",
  checker:"checker",verification:"checker",verify:"checker",
  final:"final",done:"final","final-done":"final",
  final_done:"final",completed:"final",
  monitoring:"monitoring",watcher:"monitoring",maintained:"monitoring"};
function akStageKey(s){
  const k=String(s||"").trim().toLowerCase()
    .replace(/[\s/]+/g,"-");
  return AK_STAGE_ALIAS[k]||null; }
const AK_SEVERITY={critical:{label:"Critical",rank:0},
  high:{label:"High",rank:1},medium:{label:"Medium",rank:2},
  low:{label:"Low",rank:3}};
function akSeverityKey(p){
  const v=String((p&&(p.severity||p.severity_level||p.level))||"")
    .trim().toLowerCase();
  return AK_SEVERITY[v]?v:null; }
const adibaKanbanState={data:null,error:"",loading:false,at:0,
  attemptAt:0,fixture:false,busy:{},problemFilter:"all",
  problemBusy:false,
  draft:{title:"",severity:"medium",owner:"",description:""}};
function adibaKanbanStateForTest(patch){
  Object.assign(adibaKanbanState,patch||{});
  return adibaKanbanState; }
const AK_FIXTURE_TASKS=[
  {id:"fixture-ak-1",title:"Adiba Kanban Board Creation",
   stage:"team",owner_team:"Frontend Team",gate:"none",
   board_task_key:"adiba-kanban-frontend-20261206",
   alex_instruction:"Overview sidebar-এ Adiba Kanban page — ৭ ধাপ live card, Problem sectionসহ।"},
  {id:"fixture-ak-2",title:"Mentor 01 holdout labeling",
   stage:"checker",owner_team:"Mentor 01 Team",gate:"mama",
   alex_instruction:"Holdout blind double labeling শেষ করে checker-এ দাও।"},
  {id:"fixture-ak-3",title:"Weekly founder progress summary",
   stage:"received",owner_team:"Owner Advisory",gate:"none",
   alex_instruction:"সাপ্তাহিক summary তৈরি করো।"},
  {id:"fixture-ak-4",title:"Dashboard count-truth audit",
   stage:"monitoring",owner_team:"Production Operations",
   gate:"none",evidence:"teams/frontend/DASHBOARD-COUNTS-LIVE-PROOF-2026-12-06.md",
   watcher_status:"maintained",
   alex_instruction:"সব count exact কিনা যাচাই করে maintain করো।"}];
const AK_FIXTURE_PROBLEMS=[
  {key:"fixture-prob-1",kind:"problem",severity:"high",
   title:"Stale task pickup over 5 minutes",
   status:"fixing",owner_team:"Permanent Fixer Team",
   recurrence_count:2,last_verify_result:"fail"},
  {key:"fixture-prob-2",kind:"problem",severity:"medium",
   title:"Dashboard count mismatch on Home",
   status:"fixed-verified",owner_team:"Production Operations",
   recurrence_count:0,last_verify_result:"pass"}];
function akNormalize(j){
  const root=(j&&typeof j==="object")?j:{};
  let tasks=Array.isArray(j)?j
    :(root.tasks||root.items||root.cards||root.results||null);
  if(!Array.isArray(tasks)&&root.columns
      &&typeof root.columns==="object"){
    tasks=[];
    for(const [stage,list] of Object.entries(root.columns))
      if(Array.isArray(list))
        for(const t of list) tasks.push({...t,stage:t.stage||stage});
  }
  if(!Array.isArray(tasks)) tasks=[];
  /* Backend card-এ numeric id + card_key দুটোই আসে; advance
     contract card_key চায় — id-কে card_key বানানো হয় যাতে
     Move button কখনো numeric id না পাঠায় (checker FAIL fix)। */
  tasks=tasks.map(t=>{
    const ck=(t&&(typeof t.card_key==="string"&&t.card_key
      ?t.card_key:(typeof t.key==="string"&&t.key?t.key:null)));
    return ck?{...t,card_key:ck,id:ck}:t; });
  const problems=Array.isArray(root.problems)?root.problems:null;
  return {tasks,problems,
    summary:(root.summary&&typeof root.summary==="object")
      ?root.summary:null};
}
function akProblemsFromRegistry(j){
  const entries=(j&&Array.isArray(j.entries))?j.entries:[];
  return entries.filter(e=>problemKindKey(e)==="problem");
}
async function akFetch(path,opts){
  let r=await fetch(path,opts);
  if(r.status===404&&path.startsWith("/api/v1/adiba-kanban")){
    const alt=path.replace("/api/v1/adiba-kanban",
      "/api/adiba-kanban");
    const r2=await fetch(alt,opts);
    if(r2.status!==404) return r2;
  }
  return r;
}
async function loadAdibaKanban(force){
  if(livePaused()||typeof fetch==="undefined"||!state.authed
      ||adibaKanbanState.loading) return;
  const now=Date.now();
  if(!force&&adibaKanbanState.data&&!adibaKanbanState.fixture
      &&now-adibaKanbanState.at<20000) return;
  if(!force&&adibaKanbanState.fixture
      &&now-adibaKanbanState.attemptAt<20000) return;
  adibaKanbanState.loading=true; adibaKanbanState.attemptAt=now;
  try{
    const r=await akFetch("/api/v1/adiba-kanban");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    const data=akNormalize(j);
    if(!data.problems){
      /* Problem section sync: payload-এ problems না থাকলে live
         Problem Registry থেকে — ব্যর্থ হলে সৎ empty, বানানো নয়। */
      try{
        const pr=await fetch("/api/v1/problem-registry");
        const pj=await pr.json().catch(()=>({}));
        if(pr.ok) data.problems=akProblemsFromRegistry(pj);
      }catch(e){/* registry unavailable — problems stays null */}
    }
    adibaKanbanState.data=data;
    adibaKanbanState.fixture=false; adibaKanbanState.error="";
    adibaKanbanState.at=Date.now();
  }catch(e){
    adibaKanbanState.error=String(e.message||e);
    adibaKanbanState.fixture=true;
    adibaKanbanState.data={tasks:AK_FIXTURE_TASKS,
      problems:AK_FIXTURE_PROBLEMS,summary:null};
  }finally{ adibaKanbanState.loading=false;
    if(typeof location!=="undefined"
        &&parseRoute().page==="adiba-kanban") render(); }
}
async function adibaKanbanAdvance(id,toStage){
  if(adibaKanbanState.fixture){
    toast("Preview fixture — advancing activates when the "
      +"adiba-kanban API is live.","error","Adiba Kanban");
    return false; }
  const key="advance:"+id;
  if(adibaKanbanState.busy[key]) return false;
  let evidence="";
  if(toStage==="final"){
    evidence=(typeof prompt==="function"
      ?prompt("Evidence for Final / Done (file / report / "
        +"board pointer) — required:",""):"")||"";
    if(!evidence.trim()){
      toast("Final / Done needs evidence — nothing was moved.",
        "error","Adiba Kanban");
      return false; }
  }
  adibaKanbanState.busy[key]=true; render();
  try{
    const payload={id,card_key:id,task_id:id,
      to_stage:toStage,stage:toStage};
    if(evidence.trim()) payload.evidence=evidence.trim();
    let r=await akFetch("/api/v1/adiba-kanban/advance",
      {method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify(payload)});
    if(r.status===404)
      r=await akFetch("/api/v1/adiba-kanban/"
        +encodeURIComponent(id)+"/advance",
        {method:"POST",headers:{"Content-Type":"application/json"},
         body:JSON.stringify(payload)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    toast("Moved to "+(AK_STAGES.find(s=>s.key===toStage)||{})
      .label,"success","Adiba Kanban");
    await loadAdibaKanban(true);
    return true;
  }catch(e){
    toast(String(e.message||e),"error","Advance failed");
    return false;
  }finally{ delete adibaKanbanState.busy[key]; render(); }
}
async function adibaKanbanAddProblem(){
  if(adibaKanbanState.fixture){
    toast("Preview fixture — problem intake activates when the "
      +"adiba-kanban API is live.","error","Adiba Kanban");
    return false; }
  const d=adibaKanbanState.draft;
  if(!String(d.title||"").trim()){
    toast("Give the problem a title first.","error",
      "Problem intake");
    return false; }
  if(adibaKanbanState.problemBusy) return false;
  adibaKanbanState.problemBusy=true; render();
  try{
    const payload={title:String(d.title).trim(),
      severity:AK_SEVERITY[d.severity]?d.severity:"medium",
      owner_team:String(d.owner||"").trim()||undefined,
      description:String(d.description||"").trim()||undefined,
      source:"dashboard"};
    let r=await akFetch("/api/v1/adiba-kanban/problems",
      {method:"POST",headers:{"Content-Type":"application/json"},
       body:JSON.stringify(payload)});
    if(r.status===404)
      r=await akFetch("/api/v1/adiba-kanban/problem",
        {method:"POST",headers:{"Content-Type":"application/json"},
         body:JSON.stringify(payload)});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    adibaKanbanState.draft={title:"",severity:"medium",
      owner:"",description:""};
    toast("Problem recorded — severity "
      +AK_SEVERITY[payload.severity].label
      +", tracked until fixed and re-verified.",
      "success","Problem intake");
    await loadAdibaKanban(true);
    return true;
  }catch(e){
    toast(String(e.message||e),"error","Problem intake failed");
    return false;
  }finally{ adibaKanbanState.problemBusy=false; render(); }
}
function akGateBadge(gate){
  const g=String(gate||"none").toLowerCase();
  if(g==="mama") return `<span class="pill nm-gate-mama">${
    icon("teacher")} Mama gate</span>`;
  if(g==="alex_tier_c"||g==="tier_c"||g==="alex")
    return `<span class="pill nm-gate-tierc">${icon("lock")} Alex Tier C</span>`;
  return `<span class="pill nm-gate-none">No gate</span>`;
}
function akWatcherPill(t){
  const w=String(t.watcher_status||"").trim().toLowerCase();
  if(!w&&!t.last_watcher_check_at) return "";
  const cls=/maintain|ok|pass|healthy/.test(w)?"done"
    :/broken|fail|recur/.test(w)?"blocked":"wait";
  const label=w?("watcher: "+w):"watcher checked";
  return `<span class="pill ${cls}">${icon("shield")} ${esc(label)}${
    t.last_watcher_check_at
      ?" · "+esc(ago(t.last_watcher_check_at)):""}</span>`;
}
function akEvidenceHtml(ev){
  const v=String(ev||"").trim();
  if(!v) return "";
  if(/^https?:\/\//i.test(v))
    return `<p class="ak-evidence small">${icon("link")}
      <a href="${esc(v)}" target="_blank" rel="noopener">Evidence</a></p>`;
  return `<p class="ak-evidence small">${icon("receipt")}
    <code>${esc(v)}</code></p>`;
}
function akCardHtml(t){
  const stage=akStageKey(t.stage||t.status)||"received";
  const idx=AK_STAGES.findIndex(s=>s.key===stage);
  const next=AK_STAGES[idx+1]||null;
  const fixture=adibaKanbanState.fixture;
  const cid=t.card_key??t.key??t.id??t.task_id??"";
  const busy=!!adibaKanbanState.busy["advance:"+cid];
  const tierC=["alex_tier_c","tier_c","alex"]
    .includes(String(t.gate||"").toLowerCase());
  const created=t.created_at||t.received_at||"";
  return `<article class="card ak-card ak-st-${esc(stage)}">
    <div class="ak-card-top">${akGateBadge(t.gate)}${akWatcherPill(t)}</div>
    <h3 class="ak-card-title">${esc(t.title||"Untitled task")}</h3>
    ${t.alex_instruction?`<p class="ak-instruction small">“${
      esc(t.alex_instruction)}”</p>`:""}
    <div class="ak-meta small">
      <span>${icon("users")} <b>${esc(t.owner_team||t.team
        ||"team not set")}</b></span>
      ${created?`<span>${icon("clock")} ${esc(ago(created))}</span>`:""}
      ${t.board_task_key?`<span class="ak-board-key"><code>${
        esc(t.board_task_key)}</code></span>`:""}
    </div>
    ${akEvidenceHtml(t.evidence)}
    ${tierC?`<p class="nm-tierc-note small">${icon("lock")} Tier C: advancing means approval / preparation only — no trade, Demo, money or account action without Alex's explicit approval.</p>`:""}
    ${next?`<div class="ak-actions">
      <button type="button" class="btn small ak-advance"
        data-ak-advance="${esc(cid)}" data-ak-to="${esc(next.key)}"
        ${fixture||busy?"disabled":""}
        ${fixture?'title="Preview fixture — live when the API answers"':""}>
        ${icon("send")} ${busy?"Moving…":"Move to "+esc(next.label)}
      </button></div>`:`<p class="ak-monitoring-note small muted">${
      icon("shield")} Watcher keeps re-verifying this stays done.</p>`}
  </article>`;
}
function akSeverityBadge(p){
  const sev=akSeverityKey(p);
  if(!sev) return `<span class="pill ak-sev-unknown"
    title="Severity not recorded in the registry yet">Severity not recorded</span>`;
  return `<span class="pill ak-sev ak-sev-${sev}">${
    icon("alert")} ${AK_SEVERITY[sev].label}</span>`;
}
function akProblemSorted(problems){
  const stRank={"recurred":0,"open":1,"fixing":2,
    "fixed-verified":3};
  return problems.map((p,i)=>[p,i]).sort((a,b)=>{
    const sa=AK_SEVERITY[akSeverityKey(a[0])]?.rank??4;
    const sb=AK_SEVERITY[akSeverityKey(b[0])]?.rank??4;
    const ta=stRank[problemStatusKey(a[0].status)]??4;
    const tb=stRank[problemStatusKey(b[0].status)]??4;
    return sa-sb||ta-tb||a[1]-b[1]; }).map(x=>x[0]);
}
function akProblemHtml(p){
  const st=problemStatusKey(p.status);
  const meta=PROBLEM_STATUS[st]||{label:p.status||"Unknown",
    cls:"prob-st-unknown"};
  const recur=Number(p.recurrence_count)||0;
  return `<article class="card ak-problem ${meta.cls}">
    <div class="ak-problem-head">
      <h3 class="ak-problem-title">${esc(p.title||p.key
        ||"Untitled problem")}</h3>
      <div class="ak-problem-badges">${akSeverityBadge(p)}
        <span class="pill prob-badge ${meta.cls}">${
          esc(meta.label)}</span></div>
    </div>
    ${p.description?`<p class="ak-problem-desc small">${
      esc(p.description)}</p>`:""}
    <div class="ak-meta small">
      <span>${icon("users")} Owner: <b>${esc(p.owner_team
        ||p.owner||"not assigned")}</b></span>
      <span class="${recur>0?"prob-recur-hot":""}">${icon("refresh")}
        Recurrences: <b>${recur}</b></span>
      <span>${icon("clock")} Last re-verified: <b>${
        p.last_verified_at?esc(fmtDate(p.last_verified_at))
          +" ("+esc(ago(p.last_verified_at))+")":"never"}</b>
        ${problemVerifyPill(p.last_verify_result)}</span>
      ${p.verify_due_at?`<span>${icon("calendar")} Next check due:
        <b>${esc(fmtDate(p.verify_due_at))}</b></span>`:""}
      ${p.key?`<span><code>${esc(p.key)}</code></span>`:""}
    </div>
  </article>`;
}
function akProblemSectionHtml(data){
  const fixture=adibaKanbanState.fixture;
  const problems=data?data.problems:null;
  const list=Array.isArray(problems)?problems:[];
  const sevCount=sev=>list.filter(p=>akSeverityKey(p)===sev).length;
  const openN=list.filter(p=>["open","fixing","recurred"]
    .includes(problemStatusKey(p.status))).length;
  const filter=adibaKanbanState.problemFilter;
  const shown=akProblemSorted(filter==="all"?list
    :list.filter(p=>akSeverityKey(p)===filter));
  const d=adibaKanbanState.draft;
  const sevOptions=Object.entries(AK_SEVERITY).map(([k,v])=>
    `<option value="${k}"${d.severity===k?" selected":""}>${
      v.label}</option>`).join("");
  const filters=[["all","All",list.length],
    ["critical","Critical",sevCount("critical")],
    ["high","High",sevCount("high")],
    ["medium","Medium",sevCount("medium")],
    ["low","Low",sevCount("low")]];
  const body=problems==null
    ?`<div class="card">${emptyState("Problem data unavailable",
        "Neither the adiba-kanban API nor the Problem Registry "
        +"answered with problems — nothing is estimated here.")}</div>`
    :shown.length
      ?`<div class="ak-problem-list">${shown.map(akProblemHtml)
          .join("")}</div>`
      :`<div class="card">${emptyState(
          filter==="all"?"No problems recorded"
            :"No "+filter+" problems",
          filter==="all"
            ?"Problems Alex, Adiba or anyone spots land here with a severity level and stay tracked until fixed and re-verified."
            :"Nothing at this severity right now — the full list is under All.")}</div>`;
  return `<section class="ak-problems" aria-label="Problems">
    <div class="ak-problems-head">
      <div><h2 class="ak-problems-title">${icon("alert")} Problems</h2>
      <p class="sub ak-sub">Every problem gets a severity level and
        stays in the continuous process until the solution is
        fixed and re-verified — synced with the Problem Registry
        and Permanent Fixer.</p></div>
      <span class="nm-count" title="Open / fixing / recurred problems">${
        problems==null?"—":openN+" open · "+list.length+" total"}</span>
    </div>
    <div class="prob-filters" role="group"
      aria-label="Filter problems by severity">
      ${filters.map(([k,label,n])=>`<button type="button"
        class="prob-filter${filter===k?" on":""}"
        data-ak-problem-filter="${k}"
        aria-pressed="${filter===k}">${label}
        <span class="prob-filter-n">${problems==null?"—":n}</span>
        </button>`).join("")}
    </div>
    ${body}
    <div class="card ak-problem-form">
      <h3>${icon("inbox")} Report a problem</h3>
      <div class="ak-form-grid">
        <label class="ak-field ak-field-wide"><span>Problem title</span>
          <input type="text" data-ak-draft="title"
            value="${esc(d.title)}" maxlength="240"
            placeholder="What is broken or wrong?"
            ${fixture?"disabled":""}></label>
        <label class="ak-field"><span>Severity</span>
          <select data-ak-draft="severity" ${fixture?"disabled":""}>
            ${sevOptions}</select></label>
        <label class="ak-field"><span>Owner team</span>
          <input type="text" data-ak-draft="owner"
            value="${esc(d.owner)}" maxlength="120"
            placeholder="Permanent Fixer Team"
            ${fixture?"disabled":""}></label>
        <label class="ak-field ak-field-wide"><span>Detail</span>
          <textarea data-ak-draft="description" rows="2"
            maxlength="2000"
            placeholder="Where it happens, evidence, impact…"
            ${fixture?"disabled":""}>${esc(d.description)}</textarea>
        </label>
      </div>
      <div class="ak-actions">
        <button type="button" class="btn primary"
          data-ak-problem-submit="1"
          ${fixture||adibaKanbanState.problemBusy?"disabled":""}
          ${fixture?'title="Preview fixture — live when the API answers"':""}>
          ${icon("send")} ${adibaKanbanState.problemBusy
            ?"Recording…":"Record problem"}</button>
        ${fixture?`<span class="small muted">Preview fixture — intake activates when the API is live.</span>`:""}
      </div>
    </div>
  </section>`;
}
function pageAdibaKanban(D){
  if(state.authed&&!adibaKanbanState.data) loadAdibaKanban(false);
  const data=adibaKanbanState.data;
  const tasks=data?data.tasks:[];
  const byStage={};
  for(const s of AK_STAGES) byStage[s.key]=[];
  let unknownStage=0;
  for(const t of tasks){
    const k=akStageKey(t.stage||t.status);
    if(k) byStage[k].push(t); else unknownStage++;
  }
  const activeN=tasks.length-byStage.monitoring.length;
  const head=`<div class="ak-head">
    <div><h1 class="ak-title">${icon("kanban")} Adiba Kanban</h1>
    <p class="sub ak-sub">Everything Alex gives Adiba, live —
      Received to Monitoring. Done is not the end: the watcher
      keeps re-verifying it stays done.</p></div>
    <div class="ak-head-side">
      <span class="nm-count" title="Cards not yet in Monitoring / all cards">${
        data?activeN+" active · "+tasks.length+" total":"—"}</span>
      ${adibaKanbanState.at&&!adibaKanbanState.fixture
        ?`<span class="small muted">updated ${esc(new Date(
            adibaKanbanState.at).toLocaleTimeString())}</span>`:""}
      ${kanbanModeToggleHtml()}${densityToggleHtml()}
      <button class="btn small" data-ak-refresh="1"
        ${adibaKanbanState.loading?"disabled":""}>${icon("refresh")}
        ${adibaKanbanState.loading?"Loading…":"Refresh"}</button>
    </div></div>`;
  if(!data) return head+`<div class="card">${emptyState(
    "Reading Adiba's board…",
    "Loading your instructions and their live stage.")}</div>`;
  const fixtureBanner=adibaKanbanState.fixture
    ?`<div class="nm-fixture" role="status"><b>Preview fixture — not live cards.</b>
      The adiba-kanban API did not answer (${esc(
        adibaKanbanState.error||"unavailable")}), so these cards and
      problems are layout samples only. Moving cards and problem
      intake activate the moment the API is live; nothing here has
      been sent anywhere.</div>`
    :"";
  const unknownNote=unknownStage
    ?`<div class="nm-short" role="status">${unknownStage} card(s) arrived with an unknown stage and are not shown in a column — no stage is guessed.</div>`
    :"";
  /* Two layers, main Kanban-এর মতোই (Alex 2026-12-06 06:40):
     একই state.kanbanMode preference (দুই board একই পছন্দ মানে,
     DB sync-ও একই), একই viewport/canvas/controls/hint।
     Normal = fixed-width column + স্পষ্ট left/right scroll,
     column ভিতরে vertical scroll; Interactive = drag pan +
     zoom/Fit/Reset, canvas width ৭ column অনুযায়ী। */
  const densityCls=state.kanbanDensity==="comfortable"
    ?" density-comfortable":"";
  const colsHtml=AK_STAGES.map((s,i)=>`<div class="ak-col ak-col-${s.key}"
        data-ak-col="${i}">
      <h2 class="ak-col-title">${icon(s.icon)} ${esc(s.label)}
        <span class="cnt" title="${byStage[s.key].length} cards">${
          byStage[s.key].length}</span></h2>
      <p class="ak-col-note small">${esc(s.note)}</p>
      <div class="ak-col-body">${byStage[s.key].length
        ?byStage[s.key].map(akCardHtml).join("")
        :`<p class="ak-col-empty small">Nothing here right now.</p>`}
      </div></div>`).join("");
  const board=state.kanbanMode==="interactive"
    ?`<div class="kanban-viewport ak-viewport" tabindex="0" role="region"
        aria-label="Interactive Adiba Kanban board — drag to pan, scroll to zoom">
      <div class="kanban-canvas" style="width:${kanbanCanvasWidth(AK_STAGES.length)}px;transform:translate(${kanbanView.x}px,${kanbanView.y}px) scale(${kanbanView.k})">
        <div class="ak-board ak-board-interactive${densityCls}">${colsHtml}</div>
      </div>
      <div class="kanban-controls">
        <button class="btn note" data-kanban-zoom="out" aria-label="Zoom out">−</button>
        <span class="kanban-zoom-label" data-kanban-zoom-label>${Math.round(kanbanView.k*100)}%</span>
        <button class="btn note" data-kanban-zoom="in" aria-label="Zoom in">+</button>
        <button class="btn note" data-kanban-zoom="fit">Fit all</button>
        <button class="btn note" data-kanban-zoom="reset">Reset</button>
      </div>
      <div class="kanban-hint">Drag = pan · Scroll = zoom · Move button = next stage</div>
    </div>`
    :`<div class="ak-board ak-board-normal${densityCls}" role="region"
        aria-label="Adiba Kanban columns — scroll left and right for all stages">${colsHtml}</div>`;
  return head+fixtureBanner+unknownNote
    +roadmapVisibilityStripHtml(D,"adiba-kanban")+board
    +akProblemSectionHtml(data);
}
/* Mama breakdown aggregate (indexing audit B বাকি ২): backend
   mama_breakdown tenant row যোগ (slug view-তে শুধু ওই tenant,
   all view-তে সব)। Aggregate না থাকলে null — caller payload
   হিসাব fallback নেবে (পুরনো payload/fixture)। */
function mamaBreakdown(D){
  const rows=((D&&D.mama_breakdown)||[])
    .filter(r=>r&&r.total_count!=null&&aggInView(D,r));
  if(!rows.length) return null;
  const sum=key=>rows.reduce((a,r)=>a+(Number(r[key])||0),0);
  return {waiting:sum("waiting_count"),working:sum("working_count"),
    delivered:sum("delivered_count"),done:sum("done_count"),
    awaiting:sum("awaiting_count"),open:sum("open_count"),
    withReceipt:sum("with_receipt_count"),total:sum("total_count")};
}
function pageMama(D){
  const mama=(D.tasks||[]).filter(t=>["mama","mama_then_alex"].includes(t.gate));
  /* Count-truth (audit B বাকি ২): column badge/receipt/awaiting/
     total backend mama_breakdown aggregate থেকে — capped 500
     payload গুনলে সংখ্যা কম দেখাত। Card list capped payload
     detail-ই (সাম্প্রতিক update আগে)। Queue open সব surface-এ
     একই k.mamaOpen; breakdown open একই সংজ্ঞা। */
  const mb=mamaBreakdown(D);
  const openN=kpis(D).mamaOpen;
  const cols=[
    {state:"waiting",title:""+icon("inbox")+" In Queue", note:"sent / awaiting Mama", sts:["পাওয়া","planning","অনুমোদন-অপেক্ষা","blocked","parked"], agg:mb&&mb.waiting},
    {state:"running",title:""+icon("teacher")+" Mama Working", note:"Mama is on it now", sts:["চলছে"], agg:mb&&mb.working},
    {state:"verification",title:""+icon("send")+" Delivered", note:"verdict given, in verification", sts:["verification"], agg:mb&&mb.delivered},
    {state:"done",title:""+icon("check")+" Done", note:"closed with evidence", sts:["সম্পন্ন"], agg:mb&&mb.done}];
  const colHtml=cols.map((c,ci)=>{
    const items=mama.filter(t=>c.sts.includes(t.status));
    const badgeN=c.agg!=null?c.agg:items.length;
    const badge=c.state==="done"
      ?`<span class="cnt" data-done-total="${badgeN}" title="${badgeN} done tasks total" aria-label="${badgeN} done tasks total">${badgeN}</span>`
      :`<span class="cnt" title="${badgeN} tasks total — cards show latest updates">${badgeN}</span>`;
    const body=c.state==="done"?doneColumnHtml("mama",items)
      :items.length?items.map(taskCard).join("")
      :'<p class="small" style="color:#c3d9fb">Nothing here right now.</p>';
    return `<div class="kcol" data-col="${ci}" data-state="${c.state}"><h3>${c.title} ${badge}</h3>
      <p class="small" style="color:#c3d9fb;margin:-6px 0 12px">${c.note}</p>
      ${body}</div>`;
  }).join("");
  /* Compact header (Alex 2026-12-06 01:15): inline stat chips
     instead of big KPI cards — board gets maximum area. */
  return `<div class="board-toolbar" title="Mama-gate tasks: in queue → Mama working → delivered → done. SLA medium 12h / large 24h · queue target ≤3 · no receipt, no claim of sent. Scroll left/right for more columns.">
    <span class="board-title">Mama Queue</span>
    <span class="board-stat ${openN>3?"warn":"ok"}">Queue open <b>${openN}</b></span>
    <span class="board-stat">With receipt <b>${mb?mb.withReceipt:mama.filter(t=>num(t.receipts)>0).length}</b></span>
    <span class="board-stat">Awaiting verdict <b>${mb?mb.awaiting:mama.filter(t=>t.status==="অনুমোদন-অপেক্ষা").length}</b></span>
    <span class="board-stat">Total <b>${mb?mb.total:mama.length}</b></span>
    <span style="margin-left:auto">${densityToggleHtml()}</span>
  </div>
  <div class="mama-board${state.kanbanDensity==="comfortable"?" density-comfortable":""}">${colHtml}</div>`;
}
function pageRisk(D){
  const risk=(D.risk_configs||[])[0]||null;
  const demoGate=(D.tasks||[]).find(t=>t.task_key==="demo-gate");
  return `<h1>${icon("shield")} Risk &amp; Kill-Switch</h1>
  <p class="sub">Status only — no control buttons here (Tier C; never without Alex's explicit approval).</p>
  <div class="grid cols3">
    <div class="card kpi"><div class="lbl">Per-trade risk</div>
      <div class="num">${risk?fmtPctFraction(risk.risk_pct):"—"}</div>
      <div class="delta muted">${risk?`config ${esc(risk.status)} · approved by ${esc(risk.approved_by||"—")}`:"no risk config in DB"}</div></div>
    <div class="card kpi"><div class="lbl">Kill-switch threshold</div>
      <div class="num">${risk?fmtRiskLimit(risk.kill_switch_threshold):"—"}</div>
      <div class="delta muted">${risk&&risk.kill_switch_threshold!=null?"triggers on portfolio drawdown":"threshold not set in DB config yet (decided: 50% drawdown — config entry pending)"}</div></div>
    <div class="card kpi"><div class="lbl">Demo Gate</div>
      <div class="num" style="color:var(--red)">${icon("lock")} LOCKED</div>
      <div class="delta muted">${demoGate?esc(demoGate.title)+" · "+esc(demoGate.status):"no demo-gate task on the board"}</div></div>
  </div>
  <div class="grid cols2eq">
    <div class="card"><h2>Risk config (DB)</h2>
    ${(D.risk_configs||[]).length?`<table><thead><tr><th>Risk%</th><th>Kill-switch</th><th>Max DD</th><th>Status</th></tr></thead>
      <tbody>${D.risk_configs.map(r=>`<tr><td>${fmtPctFraction(r.risk_pct)}</td>
        <td>${fmtRiskLimit(r.kill_switch_threshold)}</td>
        <td>${fmtRiskLimit(r.max_drawdown_pct)}</td>
        <td>${riskStatusPill(r.status)}</td></tr>`).join("")}</tbody></table>`
      :emptyState("No risk config","Risk limits appear here once a config is approved.")}</div>
    <div class="card"><h2>Approvals</h2>
    ${(D.approvals||[]).length?`<table><thead><tr><th>Item</th><th>Scope</th><th>Status</th></tr></thead>
      <tbody>${D.approvals.map(a=>`<tr><td><b>${esc(a.approval_id)}</b> ${esc(a.item)}</td>
        <td>${esc(a.scope||"—")}</td>
        <td>${riskStatusPill(a.status)}</td></tr>`).join("")}</tbody></table>`
      :emptyState("No approval records","Approvals will be recorded here as they happen.")}</div>
  </div>
  <p class="small muted" style="margin-top:14px">Engines ${(D.engines||[]).length} · open positions
  ${((D.counts||[])[0]||{}).open_positions||0} · signals ${((D.counts||[])[0]||{}).signals||0} —
  without a validated engine, the Demo/real-money path stays closed.</p>`;
}
function financeCards(agg, label){
  agg=agg||{};
  const trades=num(agg.trades), wins=num(agg.wins);
  return `<div class="grid kpis">
    <div class="card kpi"><div class="lbl">${esc(label)} trade</div><div class="num">${trades}</div></div>
    <div class="card kpi"><div class="lbl">Net P&amp;L</div>
      <div class="num" style="color:${num(agg.net_pnl)>=0?"var(--green)":"var(--red)"}">${fmtMoney(agg.net_pnl)}</div></div>
    <div class="card kpi"><div class="lbl">Win rate</div>
      <div class="num">${trades?Math.round(wins/trades*100)+"%":"—"}</div>
      <div class="delta muted">wins ${wins} · losses ${num(agg.losses)}</div></div>
    <div class="card kpi"><div class="lbl">Average R</div>
      <div class="num">${agg.avg_r==null?"—":num(agg.avg_r).toFixed(2)+"R"}</div>
      <div class="delta muted">Costs: spread ${fmtMoney(agg.spread_cost)} · commission ${fmtMoney(agg.commission_cost)} · slippage ${fmtMoney(agg.slippage_cost)}</div></div>
  </div>`;
}
function journalTable(rows){
  if(!rows.length) return emptyState(""+icon("book")+" Journal is empty for now",
    "Once backtests / Demo forward tests begin, every trade will land here. No invented numbers meanwhile.");
  return `<table><thead><tr><th>Instrument</th><th>Direction</th><th>Entry → Exit</th>
    <th>Net P&amp;L</th><th>R</th><th>Time</th></tr></thead><tbody>
    ${rows.map(j=>`<tr><td><b>${esc(j.instrument)}</b><div class="small muted">${esc(j.mentor_id||j.strategy_id||"")}</div></td>
    <td>${esc(j.direction)}</td><td>${esc(j.entry_price)} → ${esc(j.exit_price??"—")}</td>
    <td style="color:${num(j.net_pnl)>=0?"var(--green)":"var(--red)"};font-weight:800">${fmtMoney(j.net_pnl)}</td>
    <td>${j.r_multiple==null?"—":num(j.r_multiple).toFixed(2)+"R"}</td>
    <td class="small">${fmtDate(j.entry_time)}</td></tr>`).join("")}</tbody></table>`;
}
function pageFinance(D){
  const agg=(D.journal_agg||[])[0]||{};
  return `<h1>${icon("wallet")} Finance — Trading Chapter (global)</h1>
  <p class="sub">Computed from the journal. ${icon("alert")} Demo profit is not real income; real money is a separate Tier C decision.</p>
  ${financeCards(agg,"Total")}
  <div class="grid cols2">
    <div class="card"><h2>Recent journal trades</h2>${journalTable(D.journal_recent||[])}</div>
    <div class="card"><h2>By mentor</h2>
    ${(D.journal_by_mentor||[]).length?`<table><thead><tr><th>Mentor</th><th>Trades</th><th>Net</th><th>Wins</th></tr></thead>
      <tbody>${D.journal_by_mentor.map(m=>`<tr><td>${esc(m.mentor_id||"—")}</td><td>${m.trades}</td>
      <td>${fmtMoney(m.net_pnl)}</td><td>${m.wins}</td></tr>`).join("")}</tbody></table>`
      :emptyState("No mentor finance data","Once engines/journal are live, the per-mentor split will show here.")}
    <p class="small muted">Each project also has its own Finance tab (open a project from the left menu).</p></div>
  </div>`;
}
/* ---------- Goal page (Alex 2026-12-05 18:27 + 18:29) ----------
   Alex operates from this page: target hero, Monthly → Weekly →
   Daily plan (tabs), pre-created needed tasks, roadmap, Founder's
   Office, recommendation feed — every plan/task row carries a
   Dispatch button (POST /api/v1/goal/tasks/dispatch, idempotent;
   dispatch is preparation only, never a trade/Demo/money action).
   Data: GET /api/v1/goal. If it fails or is empty the page degrades
   to the honest hero + monthly targets + empty states — nothing
   fabricated. Dispatched state lives in goalState (not the DOM),
   so SSE re-renders preserve it and render() preserves scroll. */
const goalState={data:null,loading:false,error:"",loadedAt:0,errorAt:0,
  planTab:"today",dispatching:{},dispatched:{}};
function goalStateForTest(patch){ Object.assign(goalState,patch||{});
  return goalState; }
function goalMergeDispatched(payload){
  const plan=(payload&&payload.plan)||{};
  const rows=[...((payload&&payload.tasks)||[]),
    ...(plan.months||[]),...(plan.weeks||[]),...(plan.today||[])];
  for(const r of rows) if(r&&r.key&&(r.board_task_key||
      String(r.status||"").toLowerCase()==="dispatched"))
    goalState.dispatched[r.key]={board_task_key:r.board_task_key||"",
      status:r.status||"dispatched"};
}
async function loadGoal(force){
  if(livePaused()||typeof fetch==="undefined"||!state.authed||goalState.loading) return;
  const now=Date.now();
  if(!force&&goalState.data&&now-goalState.loadedAt<30000) return;
  if(!force&&goalState.error&&now-goalState.errorAt<30000) return;
  goalState.loading=true;
  try{
    const r=await fetch("/api/v1/goal");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    goalState.data=j; goalState.error=""; goalState.loadedAt=Date.now();
    goalMergeDispatched(j);
  }catch(e){ goalState.error=String(e.message||e);
    goalState.errorAt=Date.now(); }
  finally{ goalState.loading=false;
    if(typeof location!=="undefined"&&parseRoute().page==="goal")
      render(); }
}
function goalStatusPill(status){
  const s=String(status||"").trim();
  const k=s.toLowerCase();
  const cls=/done|complete|সম্পন্ন/.test(k)?"done"
    :/running|in.progress|active|চলছে/.test(k)?"run"
    :/dispatched|verification/.test(k)?"verify"
    :/blocked/.test(k)?"blocked"
    :/parked|deferred/.test(k)?"parked"
    :/awaiting|approval|decision/.test(k)?"gate":"wait";
  const label=s?s.replace(/[_-]+/g," ").replace(/\b\w/g,c=>c.toUpperCase())
    :"Planned";
  return `<span class="pill ${cls}">${esc(label)}</span>`;
}
function goalPriorityPill(priority){
  const p=String(priority||"").trim().toLowerCase();
  if(!p) return "";
  const cls=/critical|urgent/.test(p)?"urgent":/high/.test(p)?"high"
    :/medium|normal/.test(p)?"wait":"parked";
  return `<span class="pill ${cls}">${esc(p.replace(/\b\w/g,c=>c.toUpperCase()))} priority</span>`;
}
function goalDispatchHtml(item,D){
  const key=String(item.key||"");
  const local=goalState.dispatched[key];
  const boardKey=(local&&local.board_task_key)||item.board_task_key||"";
  const done=!!local||!!boardKey||
    String(item.status||"").toLowerCase()==="dispatched";
  /* Automation step 3: Dispatch + Discuss on Goal rows too
     (Project next-steps already had both). Discuss only prefills
     a chat draft with context — Alex edits and sends it himself. */
  const discuss=`<button class="btn goal-btn" data-goal-discuss="${esc(key)}"
    data-goal-title="${esc(item.title||key)}"
    title="Discuss this with Adiba first — opens chat with the context filled in">
    ${icon("chat")} Discuss</button>`;
  if(done) return `<span class="goal-dispatch-done">
    <button class="btn goal-btn is-dispatched" disabled
      aria-disabled="true">${icon("check")} Dispatched ✓</button>
    ${boardKey?`<span class="goal-board-key" title="Board task">${esc(boardKey)}</span>`:""}
    </span>${discuss}`;
  const busy=!!goalState.dispatching[key];
  const locked=isReadOnlyView()||
    (D&&D.principal_kind&&D.principal_kind!=="owner");
  return `<button class="btn primary goal-btn" data-goal-dispatch="${esc(key)}"
    data-goal-team="${esc(item.owner_team||"the team")}"
    ${busy||locked?"disabled":""}
    title="${locked?"Owner session only":"Send this to Adiba — she routes it to the team"}">
    ${icon("send")} ${busy?"Dispatching…":"Dispatch"}</button>${discuss}`;
}
function goalPlanRow(item,D,parentTitle){
  return `<article class="goal-row">
    <div class="goal-row-main">
      <div class="goal-row-head"><b>${esc(item.title||item.key||"Untitled")}</b>
        ${goalPriorityPill(item.priority)}${goalStatusPill(item.status)}</div>
      ${item.detail?`<p class="goal-row-detail">${esc(item.detail)}</p>`:""}
      <div class="goal-meta">
        ${item.owner_team?`<span class="pill team" title="${esc(displayOwnerName(item.owner_team))}">${icon("users")} ${esc(displayOwnerName(item.owner_team))}</span>`:""}
        ${item.due_label?`<span class="pill wait">${icon("clock")} ${esc(item.due_label)}</span>`:""}
        ${item.period_label&&item.period_label!==item.due_label?`<span class="pill device">${esc(item.period_label)}</span>`:""}
        ${item.source&&item.source!==item.owner_team?`<span class="pill device" title="${esc(displayOwnerName(item.source))}">${esc(displayOwnerName(item.source))}</span>`:""}
        ${parentTitle?`<span class="goal-parent">From: ${esc(parentTitle)}</span>`:""}
      </div>
    </div>
    <div class="goal-row-action">${goalDispatchHtml(item,D)}</div>
  </article>`;
}
function pageGoal(D){
  if(typeof document!=="undefined") loadGoal();
  const agg=(D.journal_agg||[])[0]||{};
  const P=goalState.data||{};
  const G=P.goal||{};
  /* Backend shape (0024): target_usd / monthly_equivalent_usd /
     dream_monthly_usd / revenue_usd / engines_validated /
     ready_for_test / demo_gate / period_label. Mock-era names
     kept only as fallback so old payloads still render. */
  const total=num(G.target_usd!=null?G.target_usd:G.total)||GOAL.total;
  const monthly=num(G.monthly_equivalent_usd!=null
    ?G.monthly_equivalent_usd:G.monthly)||Math.round(total/6);
  const dream=num(G.dream_monthly_usd!=null
    ?G.dream_monthly_usd:G.dream)||100000;
  const revenue=G.revenue_usd==null
    ?(G.revenue==null?num(agg.net_pnl):num(G.revenue)):num(G.revenue_usd);
  const engines=G.engines_validated==null
    ?(G.engines==null?(D.engines||[]).length:num(G.engines))
    :num(G.engines_validated);
  const readyForTest=G.ready_for_test==null?null:num(G.ready_for_test);
  const demoTrades=G.demo_trades==null?num(agg.trades):num(G.demo_trades);
  const gate=String(G.demo_gate||G.gate||"LOCKED");
  const periodLabel=String(G.period_label||"Dec 2026 – Jun 2027 (6 months)");
  const pct=total?Math.max(0,Math.min(100,revenue/total*100)):0;
  const plan=P.plan||{};
  const planTabs=[
    {key:"today",label:"Today",items:plan.today||[],
      empty:"No daily plan items yet",
      note:"Today's development work appears here from the morning plan. Nothing is invented meanwhile."},
    {key:"week",label:"This Week",items:plan.weeks||[],
      empty:"No weekly plan items yet",
      note:"The one-week view is generated from the monthly plan at the start of the week."},
    {key:"month",label:"This Month",items:plan.months||[],
      empty:"No monthly plan items yet",
      note:"Monthly work is generated from the total goal plan at the start of the month."}];
  const activeTab=planTabs.find(t=>t.key===goalState.planTab)||planTabs[0];
  const parentTitles={};
  for(const t of planTabs) for(const it of t.items)
    if(it.key) parentTitles[it.key]=it.title||it.key;
  let planBody;
  if(!activeTab.items.length)
    planBody=emptyState(icon("calendar")+" "+activeTab.empty,
      goalState.loading?"Loading the goal plan…":activeTab.note);
  else if(activeTab.key==="week"){
    /* One-week view: group by due label (day), order preserved. */
    const groups=[]; const seen={};
    for(const it of activeTab.items){
      const g=it.due_label||"This week";
      if(!seen[g]){ seen[g]={label:g,items:[]}; groups.push(seen[g]); }
      seen[g].items.push(it);
    }
    planBody=groups.map(g=>`<div class="goal-day-group">
      <h3 class="goal-day-label">${esc(g.label)}</h3>
      ${g.items.map(it=>goalPlanRow(it,D,
        parentTitles[it.parent_key])).join("")}</div>`).join("");
  }else planBody=activeTab.items.map(it=>goalPlanRow(it,D,
    parentTitles[it.parent_key])).join("");
  const tasks=P.tasks||[];
  const catMeta=[["needed","Needed work"],
    ["setup","Setup remaining"],
    ["decision-prep","Decision preparation"]];
  const cats=[...catMeta,
    ...[...new Set(tasks.map(t=>t.category).filter(Boolean))]
      .filter(c=>!catMeta.some(m=>m[0]===c))
      .map(c=>[c,String(c).replace(/[_-]+/g," ")
        .replace(/\b\w/g,x=>x.toUpperCase())])];
  const dispatchedN=tasks.filter(t=>goalState.dispatched[t.key]||
    t.board_task_key||
    String(t.status||"").toLowerCase()==="dispatched").length;
  const tasksBody=tasks.length?cats.map(([cat,label])=>{
      const rows=tasks.filter(t=>(t.category||"needed")===cat);
      if(!rows.length) return "";
      return `<div class="goal-day-group">
        <h3 class="goal-day-label">${esc(label)}
          <span class="goal-count">${rows.length}</span></h3>
        ${rows.map(t=>`<article class="goal-row">
          <div class="goal-row-main">
            <div class="goal-row-head"><b>${esc(t.title||t.key)}</b>
              ${goalPriorityPill(t.priority)}${goalStatusPill(t.status)}</div>
            ${t.why?`<p class="goal-row-detail">${esc(t.why)}</p>`:""}
            <div class="goal-meta">
              ${t.owner_team?`<span class="pill team" title="${esc(displayOwnerName(t.owner_team))}">${icon("users")} ${esc(displayOwnerName(t.owner_team))}</span>`:""}
            </div>
          </div>
          <div class="goal-row-action">${goalDispatchHtml(t,D)}</div>
        </article>`).join("")}</div>`;
    }).join("")
    :emptyState(icon("clipboard")+" No pre-created tasks loaded",
      goalState.loading?"Loading needed work…"
      :"Needed work, remaining setup and decision preparation will be listed here, each ready to dispatch.");
  const roadmap=P.roadmap||[];
  const roadmapBody=roadmap.length?`<ol class="goal-roadmap">
    ${roadmap.map((r,i)=>`<li class="goal-step">
      <span class="goal-step-node" aria-hidden="true">${
        /done|complete/i.test(String(r.status||""))?icon("check"):i+1}</span>
      <div class="goal-step-main">
        <div class="goal-row-head">
          ${r.phase?`<span class="goal-phase">${esc(r.phase)}</span>`:""}
          <b>${esc(r.title||r.key||"Step")}</b>${goalStatusPill(r.status)}</div>
        ${(r.description||r.detail)?`<p class="goal-row-detail">${esc(r.description||r.detail)}</p>`:""}
        <div class="goal-meta">
          ${r.owner_team?`<span class="pill team" title="${esc(displayOwnerName(r.owner_team))}">${icon("users")} ${esc(displayOwnerName(r.owner_team))}</span>`:""}
          ${r.evidence?`<span class="goal-evidence">${icon("receipt")} ${esc(r.evidence)}</span>`:""}
          ${r.gate_note?`<span class="pill gate">${icon("lock")} ${esc(r.gate_note)}</span>`:""}
        </div>
      </div></li>`).join("")}</ol>`
    :emptyState(icon("compass")+" Roadmap not loaded yet",
      "The path from mentor evidence to a validated engine will step through here, phase by phase.");
  const founder=P.founder_office||[];
  const founderBody=founder.length?`<div class="grid cols3">
    ${founder.map(f=>{const role=f.role_name||f.role||"Founder's Office";
      const doing=f.doing_now||f.work||"";
      return `<article class="card goal-founder">
      <div class="goal-founder-head">${avatar(role)}
        <div><b>${esc(role)}</b>
        ${f.layer?`<div class="small muted">${esc(f.layer)}</div>`:""}
        <div>${goalStatusPill(f.status)}</div></div></div>
      ${doing?`<p class="goal-founder-work">${esc(doing)}</p>`:""}
      ${f.detail?`<p class="goal-row-detail">${esc(f.detail)}</p>`:""}
      <div class="goal-meta">
        ${f.cadence?`<span class="pill wait">${icon("clock")} ${esc(f.cadence)}</span>`:""}
        ${f.next_output?`<span class="goal-evidence">${icon("receipt")} Next: ${esc(f.next_output)}</span>`:""}
      </div>
    </article>`;}).join("")}</div>`
    :emptyState(icon("building")+" Founder's Office not loaded yet",
      "Who is doing what toward the target will show here, role by role.");
  const recos=P.recommendations||[];
  const recoBody=recos.length?recos.map(r=>`<article class="goal-row">
      <div class="goal-row-main">
        <div class="goal-row-head"><b>${esc(r.title||"Recommendation")}</b>
          ${goalPriorityPill(r.priority)}</div>
        ${(r.detail||r.why)?`<p class="goal-row-detail">${esc(r.detail||r.why)}</p>`:""}
        <div class="goal-meta"><span class="pill device">${
          esc(displayOwnerName(r.source_team||r.source||r.team||"Recommendation"))}</span>
          ${r.evidence?`<span class="goal-evidence">${icon("receipt")} ${esc(r.evidence)}</span>`:""}</div>
      </div></article>`).join("")
    :emptyState(icon("compass")+" No recommendations yet",
      "Research and Founder's Office recommendations will arrive here, labelled by source team.");
  const loadNote=goalState.error&&!goalState.data
    ?`<div class="card goal-load-error" role="status">
        ${icon("alert")} <span>The goal plan could not be loaded
        (${esc(goalState.error)}). Showing the honest target only —
        no plan data is invented.</span>
        <button class="btn goal-btn" data-goal-refresh="1">
          ${icon("refresh")} Retry</button></div>`
    :goalState.loading&&!goalState.data
    ?`<p class="sub" role="status">Loading the goal plan…</p>`:"";
  return `<h1>${icon("target")} Goal — $500K / 6 months</h1>
  <p class="sub">${esc(periodLabel)} · operate from here: plan, dispatch,
  and watch the Founder's Office work toward the target.
  This is a measure, not a promise — real progress comes from the journal.</p>
  ${loadNote}
  <section class="card goal-hero" aria-label="Goal target">
    <div class="goal-hero-main">
      <div class="goal-hero-label">Master goal · 6 months</div>
      <div class="goal-hero-big">${fmtMoney(total)}</div>
      <div class="goal-hero-sub">${fmtMoney(monthly)} / month ·
        dream register ${fmtMoney(dream)}/month revenue</div>
      <div class="goal-hero-progress">
        <div class="rowflex" style="justify-content:space-between;flex-wrap:wrap">
          <span>Journal net so far (demo — not income)</span>
          <b>${fmtMoney(revenue)} <span class="muted">of ${fmtMoney(total)}</span></b></div>
        ${bar(pct,"green")}
      </div>
    </div>
    <div class="goal-hero-stats">
      <div class="goal-stat"><b>${engines}</b><span>${G.engines_validated==null?"Engines (total)":"Engines validated"}</span></div>
      ${readyForTest==null?"":`<div class="goal-stat"><b>${readyForTest}</b><span>Ready for test</span></div>`}
      <div class="goal-stat"><b>${demoTrades}</b><span>Demo trades</span></div>
      
      <div class="goal-stat"><b>${icon("lock")} ${esc(gate)}</b>
        <span>Demo Gate</span></div>
    </div>
    <p class="small muted goal-hero-note">Validated strategy → Demo →
      then the real-money decision. Dispatching work here never starts
      a trade, Demo or money movement — Tier C stays with Alex.</p>
  </section>
  <div class="grid cols3 goal-months">${GOAL.months.map((m,i)=>{
    /* Anti-slop batch2: bar(0) অর্থহীন ছিল। মাস অনুযায়ী journal
       ভাগ নেই, তাই bar নয় — সৎ অবস্থা: current/upcoming, net $0। */
    const now=new Date(), cur=(now.getFullYear()-2026)*12+now.getMonth()-11;
    const st=i<cur?"Past — no journal net recorded":i===cur
      ?"Current month · journal net "+fmtMoney(revenue)+" (demo)"
      :"Upcoming";
    return `<div class="card kpi${i===cur?" goal-month-current":""}">
    <div class="lbl">${esc(m)}${i===cur?' <span class="pill run">current</span>':""}</div>
    <div class="num" style="font-size:1.5rem">${fmtMoney(GOAL.monthly[i])}</div>
    <div class="delta muted">Monthly target · ${esc(st)}</div></div>`;}).join("")}</div>
  <section class="card goal-section" aria-label="Operating plan">
    <div class="goal-section-head">
      <h2>${icon("calendar")} Operating plan</h2>
      <span class="small muted">Monthly → Weekly → Daily</span></div>
    <div class="goal-tabs" role="tablist" aria-label="Plan period">
      ${planTabs.map(t=>`<button class="goal-tab" role="tab"
        data-goal-tab="${t.key}" aria-selected="${t.key===activeTab.key}">
        ${esc(t.label)}<span class="goal-count">${t.items.length}</span>
      </button>`).join("")}
    </div>
    ${planBody}
  </section>
  <section class="card goal-section" aria-label="Needed work">
    <div class="goal-section-head">
      <h2>${icon("clipboard")} Needed work — ready to dispatch</h2>
      <span class="small muted">${tasks.length-dispatchedN} ready ·
        ${dispatchedN} dispatched</span></div>
    <p class="small muted goal-section-note">One click sends the work to
      Adiba; she routes it through the workflow to the owner team.
      Dispatch is idempotent — a second click never duplicates it.</p>
    ${tasksBody}
  </section>
  <section class="card goal-section" aria-label="Roadmap">
    <div class="goal-section-head"><h2>${icon("compass")} Roadmap</h2>
      <span class="small muted">Next steps to the target</span></div>
    ${roadmapBody}
  </section>
  <section class="goal-section-plain" aria-label="Founder's Office">
    <div class="goal-section-head"><h2>${icon("building")} Founder's Office</h2>
      <span class="small muted">Who is doing what, against the target</span></div>
    ${founderBody}
  </section>
  <section class="card goal-section" aria-label="Recommendations">
    <div class="goal-section-head"><h2>${icon("chart")} Recommendations</h2>
      <span class="small muted">Labelled by source team</span></div>
    ${recoBody}
  </section>`;
}
/* ---------- Trading Home (Alex 2026-12-05 ~14:11): every engine,
   every project result and analytics on one real-time page. Honest
   state today: Engine 0, Demo trade 0 — metrics show "—" / empty
   state until journal data exists; nothing is dressed up. Demo
   profit is not real income; no trade control here (Tier C). */
function pfOf(a){
  const gw=num(a&&a.gross_win), gl=Math.abs(num(a&&a.gross_loss));
  if(!gl) return gw>0?"∞":"—";
  return (gw/gl).toFixed(2);
}
function winRateOf(a){
  const t=num(a&&a.trades);
  return t?Math.round(num(a.wins)/t*100)+"%":"—";
}
function rOf(v){ return v==null?"—":num(v).toFixed(2)+"R"; }
function equityCurve(rows){
  const trades=[...(rows||[])].filter(j=>j.entry_time)
    .sort((a,b)=>new Date(a.entry_time)-new Date(b.entry_time));
  if(trades.length<2) return {html:emptyState(""+icon("chart")+
    " No equity curve yet",
    "Once journal trades exist, cumulative net P&L draws here in real time."),
    maxDD:null};
  let cum=0, peak=0, maxDD=0; const pts=[0];
  for(const j of trades){ cum+=num(j.net_pnl); pts.push(cum);
    peak=Math.max(peak,cum); maxDD=Math.max(maxDD,peak-cum); }
  const min=Math.min(...pts,0), max=Math.max(...pts,0), span=(max-min)||1;
  const W=640,H=180,P=10;
  const xy=pts.map((v,i)=>[(P+i/(pts.length-1)*(W-2*P)).toFixed(1),
    (H-P-(v-min)/span*(H-2*P)).toFixed(1)]);
  const zeroY=(H-P-(0-min)/span*(H-2*P)).toFixed(1);
  const line=xy.map(p=>p.join(",")).join(" ");
  const area=`${P},${zeroY} ${line} ${W-P},${zeroY}`;
  return {maxDD, html:`<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto"
    role="img" aria-label="Cumulative journal net P and L">
    <polygon points="${area}" fill="var(--sky,#7cc4ff)" opacity=".25"/>
    <line x1="${P}" x2="${W-P}" y1="${zeroY}" y2="${zeroY}"
      stroke="currentColor" opacity=".3"/>
    <polyline points="${line}" fill="none" stroke="var(--royal,#1e2bd8)"
      stroke-width="2.5" stroke-linejoin="round"/></svg>
    <p class="small muted">${trades.length} journal trades · cumulative
    ${fmtMoney(cum)} · max drawdown ${fmtMoney(maxDD)}</p>`};
}
function pageTrading(D){
  const agg=(D.journal_agg||[])[0]||{};
  const life=(D.journal_periods||[]).find(p=>p.period==="lifetime")||{};
  const engines=D.engines||[], counts=(D.counts||[])[0]||{};
  const curve=equityCurve(D.journal_recent||[]);
  const byEngine={}; for(const e of D.journal_by_engine||[])
    byEngine[e.engine_id||"—"]=e;
  const periodLabel={weekly:"Weekly (7d)",monthly:"Monthly (30d)",
    two_month:"Two-Month (60d)",lifetime:"Lifetime"};
  const kpi=(lbl,val,delta)=>`<div class="card kpi"><div class="lbl">${lbl}</div>
    <div class="num">${val}</div>${delta?`<div class="delta muted">${delta}</div>`:""}</div>`;
  const engineCards=engines.length?`<div class="grid cols3">${engines.map(e=>{
    const a=byEngine[e.engine_id]||{};
    return `<div class="card"><h2>${icon("flask")} ${esc(e.engine_id)}</h2>
    <p class="small muted" style="margin:2px 0">${esc(e.mentor_id?mentorDisplayLabel(e.mentor_id):"—")} ·
      strategy ${esc(e.strategy_version||"—")} · ${esc(e.execution_mode||"—")}</p>
    <p style="margin:4px 0"><span class="pill wait">${esc(e.lifecycle_state||"—")}</span>
      <span class="pill parked">${esc(e.development_status||"—")}</span></p>
    <div class="rowflex" style="justify-content:space-between"><span>Trades</span><b>${num(a.trades)}</b></div>
    <div class="rowflex" style="justify-content:space-between"><span>Win rate</span><b>${winRateOf(a)}</b></div>
    <div class="rowflex" style="justify-content:space-between"><span>Net R</span><b>${num(a.trades)?rOf(a.net_r):"—"}</b></div>
    <div class="rowflex" style="justify-content:space-between"><span>Profit factor</span><b>${pfOf(a)}</b></div>
    <div class="rowflex" style="justify-content:space-between"><span>Net P&amp;L</span><b>${fmtMoney(a.net_pnl)}</b></div>
    </div>`;}).join("")}</div>`
    :`<div class="card">${emptyState(""+icon("flask")+" Engines: 0 — honest zero",
      "No validated engine exists yet. Path: mentor evidence → candidate register → deterministic spec → Mama gate → pre-registration → backtest → validation → shadow → Alex Tier C Demo approval. The first engine card appears here automatically.")}</div>`;
  const mentorCards=(D.mentors||[]).map(m=>{
    const sk=spaceKeyForMentorId(m.mentor_id);
    const tasks=(D.tasks||[]).filter(t=>t.space_key===sk);
    /* Count truth: capped payload নয়, tenant_projects aggregate। */
    const proj=(D.tenant_projects||[]).filter(
      x=>x.space_key===sk&&x.tasks_total!=null);
    const aggSum=key=>proj.length
      ?proj.reduce((a,x)=>a+(Number(x[key])||0),0):null;
    const done=aggSum("tasks_done")??
      tasks.filter(t=>t.status==="সম্পন্ন").length;
    const totalTasks=aggSum("tasks_total")??tasks.length;
    const runningTasks=aggSum("tasks_running")??
      tasks.filter(t=>t.status==="চলছে").length;
    const jm=(D.journal_by_mentor||[]).find(x=>x.mentor_id===m.mentor_id)||{};
    return `<div class="card analytics-card" data-goto="project/${sk}"
      role="button" tabindex="0"><h2>${icon("teacher")} ${esc(mentorDisplayLabel(m,m.name))}</h2>
      <div class="rowflex" style="justify-content:space-between"><span>Status</span><b>${esc(m.status||"—")}</b></div>
      <div class="rowflex" style="justify-content:space-between"><span>Tasks done / total</span><b>${done} / ${totalTasks}</b></div>
      ${bar(totalTasks?done/totalTasks*100:0,"green")}
      <div class="rowflex" style="justify-content:space-between"><span>Running now</span><b>${runningTasks}</b></div>
      <div class="rowflex" style="justify-content:space-between"><span>Engines</span><b>${engines.filter(e=>e.mentor_id===m.mentor_id).length}</b></div>
      <div class="rowflex" style="justify-content:space-between"><span>Journal trades · net</span><b>${num(jm.trades)} · ${fmtMoney(jm.net_pnl)}</b></div>
      <p class="small" style="margin:10px 0 0"><a href="#/project/${sk}">Open project →</a></p></div>`;
  }).join("");
  const runs=D.backtest_runs||[];
  return `<h1>${icon("chart")} Trading Home — engines, results, analytics</h1>
  <p class="sub">Every engine and project result on one page, real-time (SSE).
  ${icon("alert")} Honest state: Engine ${engines.length} · Demo trade ${num(agg.trades)} ·
  Demo Gate ${icon("lock")} LOCKED — Demo profit is not real income.</p>
  <div class="grid kpis">
    ${kpi("Engines",engines.length,"validated "+engines.filter(e=>/valid/i.test(String(e.status||""))).length+" · ready for test "+engines.filter(e=>/ready/i.test(String(e.status||""))).length)}
    ${kpi("Open positions",num(counts.open_positions),
      "signals "+num(counts.signals)+" · orders "+num(counts.orders))}
    ${kpi("Journal trades",num(agg.trades),
      "wins "+num(agg.wins)+" · losses "+num(agg.losses))}
    ${kpi("Net P&L (journal)",fmtMoney(agg.net_pnl),
      "growth measure — not income")}
  </div>
  <h1 style="font-size:1.25rem;margin-top:26px">Performance analytics — lifetime</h1>
  <div class="grid kpis kpis-6">
    ${kpi("Win Rate",winRateOf(life),num(life.trades)?num(life.wins)+"W / "+num(life.losses)+"L":"no trades yet")}
    ${kpi("Net R",num(life.trades)?rOf(life.net_r):"—","sum of R multiples")}
    ${kpi("Net Expectancy",rOf(life.expectancy_r),"average R per trade")}
    ${kpi("Profit Factor",pfOf(life),"gross win / gross loss")}
    ${kpi("Max Drawdown",curve.maxDD==null?"—":fmtMoney(curve.maxDD),
      "peak-to-trough, journal cumulative")}
    ${kpi("Account Growth",fmtMoney(agg.net_pnl),
      "costs: spread "+fmtMoney(agg.spread_cost)+" · commission "+
      fmtMoney(agg.commission_cost)+" · slippage "+fmtMoney(agg.slippage_cost))}
  </div>
  <div class="grid cols2eq">
    <div class="card"><h2>${icon("chart")} Equity curve — cumulative journal net</h2>
      ${curve.html}</div>
    <div class="card"><h2>${icon("calendar")} Results by period</h2>
      <table><thead><tr><th>Period</th><th>Trades</th><th>Win rate</th>
      <th>Net R</th><th>Expectancy</th><th>PF</th><th>Net P&amp;L</th></tr></thead>
      <tbody>${(D.journal_periods||[]).map(p=>`<tr>
        <td><b>${esc(periodLabel[p.period]||p.period)}</b></td>
        <td>${num(p.trades)}</td><td>${winRateOf(p)}</td>
        <td>${num(p.trades)?rOf(p.net_r):"—"}</td><td>${rOf(p.expectancy_r)}</td>
        <td>${pfOf(p)}</td><td>${fmtMoney(p.net_pnl)}</td></tr>`).join("")}
      </tbody></table>
      <p class="small muted">Weekly / Monthly / Two-Month / Lifetime — computed
      live from the journal; empty periods honestly read zero.</p></div>
  </div>
  <h1 style="font-size:1.25rem;margin-top:26px">Engines</h1>
  ${engineCards}
  <h1 style="font-size:1.25rem;margin-top:26px">Mentor projects</h1>
  <div class="grid cols3">${mentorCards||
    emptyState("No mentor projects","")}</div>
  <div class="grid cols2" style="margin-top:18px">
    <div class="card"><h2>${icon("flask")} Backtest runs</h2>
    ${runs.length?`<table><thead><tr><th>Run</th><th>Mentor</th><th>Status</th><th>Started</th></tr></thead>
      <tbody>${runs.slice(0,10).map(r=>`<tr><td><b>${esc(r.run_id)}</b>
        <div class="small muted">${esc(r.strategy_version||"")}</div></td>
        <td>${esc(r.mentor_id?mentorDisplayLabel(r.mentor_id):"—")}</td>
        <td><span class="pill wait">${esc(r.status||"—")}</span></td>
        <td class="small">${fmtDate(r.started_at)}</td></tr>`).join("")}</tbody></table>`
      :emptyState("No backtest runs yet",
        "Pre-registration lock comes first — no tuning on test data, ever.")}</div>
    <div class="card"><h2>${icon("shield")} Risk / Kill-Switch</h2>
      <div class="rowflex" style="justify-content:space-between"><span>Per-trade risk</span><b>2% of current equity</b></div>
      <div class="rowflex" style="justify-content:space-between"><span>Kill-switch</span><b>50% portfolio drawdown</b></div>
      <div class="rowflex" style="justify-content:space-between"><span>Demo Gate</span><b>${icon("lock")} LOCKED (Alex Tier C)</b></div>
      <div class="rowflex" style="justify-content:space-between"><span>Goal</span><b>$500K / 6 months · net ${fmtMoney(agg.net_pnl)}</b></div>
      <p class="small"><a href="#/risk">Risk page →</a> · <a href="#/goal">Goal page →</a> ·
      <a href="#/finance">Finance page →</a></p></div>
  </div>
  <div class="card" style="margin-top:18px"><h2>${icon("book")} Trading journal — recent</h2>
    ${journalTable((D.journal_recent||[]).slice(0,15))}</div>`;
}
/* Devices (Alex 2026-12-06, Frontend Team; correction 00:24 +06):
   calm live monitoring — equal cards, ellipsis, click detail.
   No trend/sparkline/history: performance first, current snapshot
   only (RAM/CPU/storage %, load 1/5/15 in detail). No browser
   sample store, no localStorage history writes. */
function devicePcts(m){
  /* Balloon truth (2026-12-05): effective RAM = total - balloon;
     % against MemTotal showed a false 96% on the VM. */
  const memEff=m&&m.mem_total?Math.max(1,m.mem_total-(m.mem_balloon||0)):0;
  const memPct=memEff&&m.mem_available!=null
    ?Math.max(0,Math.min(100,Math.round((1-m.mem_available/memEff)*100)))
    :null;
  const diskPct=m&&m.disk_total&&m.disk_free!=null
    ?Math.max(0,Math.min(100,Math.round((1-m.disk_free/m.disk_total)*100)))
    :null;
  const cpuPct=m&&m.cpu_pct!=null
    ?Math.max(0,Math.min(100,Math.round(m.cpu_pct)))
    :(m&&m.load1!=null&&m.cpu_count
      ?Math.min(100,Math.round(m.load1/m.cpu_count*100)):null);
  return {memEff,memPct,diskPct,cpuPct};
}
function pageDevices(D){
  const byDevice={};
  for(const t of D.tasks||[]){
    const d=t.device||"unknown";
    byDevice[d]=byDevice[d]||{tasks:[],last:null};
    byDevice[d].tasks.push(t);
    if(t.updated_at&&(!byDevice[d].last||t.updated_at>byDevice[d].last))
      byDevice[d].last=t.updated_at;
  }
  const order=["VM","new_vps","old_vps","pc"];
  const metrics={};
  for(const m of D.device_metrics||[]) metrics[m.device_key]=m;
  const pressure=(pct)=>pct==null?["Unknown","parked"]
    :pct>=85?["High pressure","blocked"]
    :pct>=70?["Busy","wait"]:["Comfortable","done"];
  const barCls=(pct)=>pct==null?"":pct>=85?"red":pct>=70?"orange":"green";
  const routingHint={VM:"Coordination / light only — heavy work re-routes to New VPS.",
    new_vps:"Heavy work lives here (Whisper / OCR / backtest / build).",
    old_vps:"Tunnel / relay + light always-on work.",
    pc:"Backup / vault / Windows-only — never on the critical path."};
  const taskRow=(t)=>`<li class="dev-task">
    <a href="#" data-task="${esc(t.task_key)}" title="${esc(t.title)}">${esc(t.title)}</a>
    <span class="small muted">${t.progress_pct==null?"":t.progress_pct+"%"}</span>
    ${typeof stopwatchHtml==="function"?stopwatchHtml(t):""}</li>`;
  const devCard=(key)=>{
    const m=metrics[key];
    const info=byDevice[key]||{tasks:[],last:null};
    const running=info.tasks.filter(t=>t.status==="চলছে");
    const open=info.tasks.filter(t=>OPEN_STATUSES.includes(t.status));
    const expanded=state.deviceDetail===key;
    const shell=(inner,cls)=>`<article class="card dev-card ${cls||""}${expanded?" dev-open":""}"
      data-device-card="${esc(key)}">${inner}</article>`;
    const moreBtn=`<button type="button" class="dev-more" data-device-toggle="${esc(key)}"
      aria-expanded="${expanded?"true":"false"}"
      aria-label="${esc((m&&m.label)||DEVICE_LABEL[key]||key)} — ${expanded?"hide":"show"} detail">${expanded?"Less":"Detail"}</button>`;
    if(!m) return shell(`<div class="dev-head"><div class="dev-head-main">
      <h2 class="dev-title" title="${esc(DEVICE_LABEL[key]||key)}">${esc(DEVICE_LABEL[key]||key)}</h2>
      <span class="dev-sub">No metrics yet</span></div>
      <span class="pill parked">UNKNOWN</span></div>
      <p class="small muted dev-note">Collector has not reported this
      device yet — no invented numbers. It appears here automatically.</p>
      <div class="dev-foot"><span class="small muted">Board running
      <b>${running.length}</b> · open <b>${open.length}</b></span>
      ${moreBtn}</div>
      ${expanded?`<div class="dev-detail"><p class="small muted">${esc(routingHint[key]||"")}</p></div>`:""}`,
      "dev-unknown");
    const stale=m.checked_at&&(Date.now()-new Date(m.checked_at))>180000;
    const status=m.online?(stale?"STALE":"LIVE"):"OFFLINE";
    const head=`<div class="dev-head">${avatar(m.label)}
      <div class="dev-head-main">
      <h2 class="dev-title" title="${esc(m.label)}">${esc(m.label)}</h2>
      <span class="dev-sub" title="${esc((m.role||"")+(m.hostname?" · "+m.hostname:""))}">${esc(m.role||"")}${m.hostname?" · "+esc(m.hostname):""}</span></div>
      <span class="pill ${m.online&&!stale?"done":"blocked"} dev-status">
      <span class="dev-dot${m.online&&!stale?" on":""}" aria-hidden="true"></span>${status}</span></div>`;
    if(!m.online) return shell(`${head}
      <p class="small dev-note">Device unreachable at last check
      (${ago(m.checked_at)}). ${esc(m.note||"")} — no invented numbers;
      it will reappear here automatically when it is back.</p>
      <div class="dev-foot"><span class="small muted">Board running
      <b>${running.length}</b> · open <b>${open.length}</b></span>
      ${moreBtn}</div>
      ${expanded?`<div class="dev-detail">
        <p class="small muted">${esc(routingHint[key]||"")}</p>
        ${running.length?`<ul class="feed dev-tasks">${running.map(taskRow).join("")}</ul>`
          :`<p class="small muted">Nothing running on this device.</p>`}
        </div>`:""}`,"dev-offline");
    const p=devicePcts(m);
    const peak=(p.memPct==null&&p.cpuPct==null)?null
      :Math.max(p.memPct==null?0:p.memPct,p.cpuPct==null?0:p.cpuPct);
    const [pLabel,pCls]=pressure(peak);
    const metric=(name,pct,detail)=>`<div class="dev-metric">
      <div class="dev-metric-top"><b>${name}</b>
      <span class="dev-pct">${pct==null?"—":pct+"%"}</span></div>
      ${bar(pct==null?0:pct,barCls(pct))}
      <span class="dev-metric-detail" title="${esc(detail)}">${esc(detail)}</span></div>`;
    const peakSub=[p.memPct==null?null:"RAM "+p.memPct+"%",
      p.cpuPct==null?null:"CPU "+p.cpuPct+"%",
      p.diskPct==null?null:"Storage "+p.diskPct+"%"]
      .filter(Boolean).join(" \u00b7 ")||"metrics not reported yet";
    const detail=expanded?`<div class="dev-detail">
      <div class="dev-detail-grid">
        <span>RAM available<b>${fmtBytes(m.mem_available)} / ${fmtBytes(p.memEff)} effective</b></span>
        ${m.mem_balloon?`<span>Host-reclaimed (balloon)<b>${fmtBytes(m.mem_balloon)} of ${fmtBytes(m.mem_total)} — not our processes</b></span>`:""}
        <span>Processor<b>${m.cpu_count||"—"} cores${m.cpu_pct!=null?" · CPU "+Math.round(m.cpu_pct)+"% now":""}</b></span>
        ${m.load1!=null?`<span>Load average<b>1m ${m.load1} · 5m ${m.load5} · 15m ${m.load15}</b></span>`:""}
        <span>Storage free<b>${fmtBytes(m.disk_free)} / ${fmtBytes(m.disk_total)}</b></span>
        <span>Uptime<b>${m.uptime_s?Math.floor(m.uptime_s/3600)+"h "+Math.floor(m.uptime_s%3600/60)+"m":"—"}</b></span>
        <span>Last check<b>${ago(m.checked_at)}${m.checked_at?" · "+fmtDate(m.checked_at):""}</b></span>
      </div>
      <p class="small muted dev-routing">${esc(routingHint[key]||"")}</p>
      ${running.length?`<p class="small dev-running-head">Running now (${running.length})</p>
        <ul class="feed dev-tasks">${running.map(taskRow).join("")}</ul>`
        :`<p class="small muted">Nothing running on this device right now.</p>`}
      </div>`:"";
    return shell(`${head}
      <div class="dev-peak">
        <span class="dev-peak-num">${peak==null?"—":peak+"%"}</span>
        <span class="dev-peak-main">
          <span class="dev-peak-label">peak pressure now</span>
          <span class="dev-peak-sub" title="${esc(peakSub)}">${esc(peakSub)}</span>
        </span>
        <span class="pill ${pCls} dev-peak-pill">${pLabel}</span>
      </div>
      <div class="dev-metrics">
      ${metric("RAM",p.memPct,`available ${fmtBytes(m.mem_available)} / ${fmtBytes(p.memEff)} effective${m.mem_balloon?" · balloon "+fmtBytes(m.mem_balloon):""}`)}
      ${metric("Processor",p.cpuPct,m.cpu_pct!=null
        ?`${m.cpu_count||"—"} cores · CPU load now`
        :m.load1!=null?`${m.cpu_count||"—"} cores · load ${m.load1} / ${m.load5} / ${m.load15}`
        :`${m.cpu_count||"—"} cores · processor load not reported`)}
      ${metric("Storage",p.diskPct,`free ${fmtBytes(m.disk_free)} / ${fmtBytes(m.disk_total)}`)}
      </div>
      ${running.length?`<ul class="feed dev-tasks dev-tasks-preview">${running.slice(0,3).map(taskRow).join("")}</ul>
        ${running.length>3?`<p class="small muted dev-plus">+${running.length-3} more running — open Detail</p>`:""}`:""}
      ${detail}
      <div class="dev-foot"><span class="small muted">Uptime
      ${m.uptime_s?Math.floor(m.uptime_s/3600)+"h "+Math.floor(m.uptime_s%3600/60)+"m":"—"}
      · checked ${ago(m.checked_at)} · running <b>${running.length}</b> / open <b>${open.length}</b></span>
      ${moreBtn}</div>`);
  };
  const online=order.filter(k=>metrics[k]&&metrics[k].online);
  let busiest=null,totalAvail=0,totalRunning=0;
  for(const k of order){
    const m=metrics[k];
    totalRunning+=(byDevice[k]?byDevice[k].tasks.filter(t=>t.status==="চলছে").length:0);
    if(!m||!m.online) continue;
    const p=devicePcts(m);
    const peak=(p.memPct==null&&p.cpuPct==null)?null
      :Math.max(p.memPct==null?0:p.memPct,p.cpuPct==null?0:p.cpuPct);
    if(peak!=null&&(!busiest||peak>busiest.peak))
      busiest={label:m.label,peak};
    if(m.mem_available) totalAvail+=m.mem_available;
  }
  const stat=(label,value,sub)=>`<div class="card dev-stat">
    <span class="dev-stat-label">${label}</span>
    <span class="dev-stat-value" title="${esc(value)}">${esc(value)}</span>
    <span class="dev-stat-sub" title="${esc(sub)}">${esc(sub)}</span></div>`;
  return `<h1>Devices — Live Compute</h1>
  <p class="sub">${online.length}/4 devices live · calm real-time RAM, processor,
  storage and pressure · collector checks every ~2 minutes, updates arrive
  instantly · click a card for detail.</p>
  <div class="dev-stats">
    ${stat("Live devices",online.length+" / 4",online.length===4?"all reporting":"offline stays honest, never invented")}
    ${stat("Busiest now",busiest?busiest.label:"—",busiest?busiest.peak+"% peak pressure":"no live metrics yet")}
    ${stat("RAM available",totalAvail?fmtBytes(totalAvail):"—","across live devices")}
    ${stat("Running on devices",String(totalRunning),"running board tasks")}
  </div>
  <div class="grid cols2eq dev-grid">${order.map(devCard).join("")}</div>
  <div class="card dev-routing-card"><h2>Routing rule</h2>
  <p class="small">Heavy work (Whisper / OCR / backtest / build) → <b>New VPS</b>.
  VM is coordination/light only — its RAM guard never stops the whole system, work re-routes.
  Local PC = backup/vault/Windows-only, never on the critical path. Old VPS = tunnel/relay + light always-on.</p></div>`;
}

/* Organization Tree (Alex 2026-12-05): Alex -> Adiba -> sections ->
   teams, live blinking light when a team is working now (real board
   data), click a card for responsibility + live tasks. Role counts
   are charter roles, labelled as roles — not invented headcount. */
const ORG_BASE=[
 {section:"Strategy & Mentors",teams:[
   {name:"Strategy Builder",manager:"Extraction Lead",resp:"Mentor video → exact machine-readable strategy, fidelity",
    agents:["Visual Analyst","Audio/Transcript Analyst","Semantics/Concept Mapper","Rule Formalizer A","Rule Formalizer B","Ambiguity Registrar","Strategy Engineer","Validation Scientist"]},
   {name:"Inner Circle Trader (ICT) — ICT Concepts · Mentor 01 team",manager:"Branch Manager",resp:"Inner Circle Trader (ICT) research → rules",
    agents:["Transcript Researcher","Rule Formalizer A","Rule Formalizer B","QA Checker"]},
   {name:"Rayner Teo — Price Action Trading · Mentor 02 team",manager:"Branch Manager",resp:"Rayner Teo main-path closure → spec",
    agents:["Transcript Researcher","Rule Formalizer A","Rule Formalizer B","QA Checker"]},
   {name:"The Trading Channel — Market Structure & Support/Resistance · Mentor 03 team",manager:"Branch Manager",resp:"The Trading Channel Batch A → extraction",
    agents:["Transcript Researcher","Numeric Auditor","Rule Formalizer A","Rule Formalizer B"]},
   {name:"Research Team",manager:"Lead Researcher",resp:"Evidence, source verification, mentor research",
    agents:["Deep Researcher","Source Verifier","Market Researcher","Mentor Researcher","Knowledge Curator"]},
   {name:"Deep Analysis",manager:"Analysis Lead",resp:"Root cause, opposing argument, decision packs",
    agents:["Analyst","Devil's Advocate"]},
   {name:"R&D Department",manager:"Central R&D Lead",resp:"Experiment registry, standards, falsification review",
    agents:["Mentor R&D Cells","Experiment Registrar","Falsification Reviewer"]}]},
 {section:"Engineering",teams:[
   {name:"Software Development",manager:"Tech Lead / Architect",resp:"Backend, API, Rust, database, releases",
    agents:["Backend Engineer","Rust Engineer","Frontend Engineer","Database Engineer","API / Contract Designer","Code Reviewer","Release / Maintenance Engineer"]},
   {name:"Backend team",manager:"Database Engineer",resp:"PostgreSQL system DB + API (P12)",
    agents:["API Engineer","Migration Engineer","Backup Engineer"]},
   {name:"Frontend Team",manager:"UI Architect",resp:"Dashboard premium UI, motion, anti-slop QA",
    agents:["Visual Designer","Interaction/Motion Designer","Frontend Engineer","Design-System Engineer","Visual QA / Anti-Slop Reviewer"]},
   {name:"DevOps/Infrastructure",manager:"Lead DevOps / SRE",resp:"VPS/PC compute routing, backup, tunnels",
    agents:["Monitoring Engineer","Backup & Recovery Engineer","Release Engineer","Capacity Planner"]},
   {name:"Data Engineering",manager:"Lead Data Engineer",resp:"Candle store, ingest, data quality",
    agents:["Ingest Engineer","Storage / Query Engineer","Live Feed Monitor"]},
   {name:"Windows Software",manager:"Team Lead / Architect",resp:"Local PC software, installer, access",
    agents:["PowerShell & Installer Engineer",".NET Desktop Engineer","Python Packaging Engineer","Release/Update & CI Engineer","PC Access & Security Engineer","QA / Windows Test Engineer"]},
   {name:"Android Application",manager:"Android Lead / Architect",resp:"Android app, Compose UI, release",
    agents:["Compose UI Engineer","Data/Backend Integration Engineer","Build & Release Engineer","QA / Test Engineer","Product/UX + Play Store"]}]},
 {section:"Operations",teams:[
   {name:"HR Coordination",manager:"HR Lead / Registry Keeper",resp:"Assignment, capacity, elastic workforce",
    agents:["Skill Matcher","Capacity / Resource Planner","Coordinator","Work Assigner / Dispatcher","Performance Tracker","Recruitment / Training Planner"]},
   {name:"Communicators",manager:"Adiba (direct)",resp:"Work routing between team groups, handoff packets",
    agents:["C-Research","C-Engineering","C-Trading","C-Operations"]},
   {name:"Monitoring",manager:"Monitoring Lead",resp:"Agent/project/engine KPIs, alerts",
    agents:["Agent Performance Monitor","Project Monitor","Engine/Demo Monitor","KPI Analyst","Alert Manager"]},
   {name:"Trading Operations",manager:"Head of Trading Operations",resp:"Desk, sessions, orders, reconciliation",
    agents:["Desk Operator","Session Manager","Order / Execution Monitor","Reconciliation Officer","Incident Responder"]},
   {name:"Portfolio Management",manager:"Portfolio Manager",resp:"Engine accounting, scale/hold/retire",
    agents:["Allocation Analyst","Correlation / Diversification Analyst","Performance Analyst","Capital Planner"]},
   {name:"Finance",manager:"Finance Lead / Cost Tracker",resp:"Demo vs real accounting, never mixed",
    agents:["Business Performance Analyst"]},
   {name:"Knowledge & Documentation",manager:"Documentation Lead",resp:"Index, memory, documentation",
    agents:["Knowledge Curator","Lesson Archivist","Index/Search Keeper","Memory Keeper"]}]},
 {section:"Governance & Advisory",teams:[
   {name:"Mama (advisory)",manager:"Mama",resp:"Strict overseer, gates, verdicts — advisory, not in command chain",
    agents:["Review Triage","Replica Summarizers"]},
   {name:"QA / Scientific Validation",manager:"Lead Validation Scientist",resp:"Independent validation, falsification",
    agents:["Backtest Auditor","QA Engineer","Statistical Reviewer","Release Gate Keeper"]},
   {name:"Risk & Compliance",manager:"Chief Risk Officer",resp:"Risk gates, kill-switch, legal watch",
    agents:["Drawdown Monitor","Compliance Auditor","Kill-Switch Guardian","Exposure Tracker","Legal/Regulatory Watch"]},
   {name:"Security",manager:"Chief Security Officer",resp:"Audits, secrets, threat models",
    agents:["Access & Credential Guardian","Security Auditor","Incident Responder","Supply-Chain Reviewer"]},
   {name:"Red Team",manager:"Red Team Lead",resp:"Independent challenge, not under Mama",
    agents:["Attacker — data","Attacker — code/risk","Attacker — process"]},
   {name:"Planning Team",manager:"Lead Planner",resp:"Premortem, scenarios, decision analysis",
    agents:["Scenario Planner","Risk Planner","Resource / Capacity Planner","Timeline Planner","Decision Analyst"]},
   {name:"Thinker / Conversation Support",manager:"Context Tracker",resp:"Live call thinking, forward planning",
    agents:["Thinker","Planner","Researcher","Risk Checker","Decision Pack Preparer","Follow-up Tracker"]},
   {name:"Owner Advisory / Founder Office",manager:"Guide",resp:"Alex dream, guide, business thinking",
    agents:["Owner Researcher","Mentor / Coach","Desire / Dream Keeper","Business Thinker","Engine Thinker","Project Thinker","Idea Scout","Internet Watcher","Reporter"]},
   {name:"CEO Office",manager:"Chief of Staff",resp:"Chief of staff, pending tracking, verification",
    agents:["Decision & Pending Tracker","Report Synthesizer","Verification Officer"]},
   {name:"Blocker-Solver",manager:"Solver Lead",resp:"Never-give-up escalation unit",
    agents:["Solver Analyst"]}]}];
let ORG=ORG_BASE;
/* Clone A-to-Z (Alex 2026-12-06 02:48): Discovery clone mentor
   team Org Tree-তেও নিজে থেকে আসবে — Strategy & Mentors section-এ,
   hardcode নয়। Registry team kind=mentor, core 01/02/03 বাদে। */
function orgSections(D){
  const core=new Set(["mentor-01-team","mentor-02-team","mentor-03-team"]);
  const clones=(D&&D.teams||[]).filter(t=>t&&t.kind==="mentor"&&
    /^mentor-[a-z0-9]+(?:-[a-z0-9]+)*-team$/.test(t.team_key||"")&&
    !core.has(t.team_key));
  if(!clones.length) return ORG_BASE;
  return ORG_BASE.map((sec,i)=>i!==0?sec:{section:sec.section,
    teams:sec.teams.slice(0,4).concat(clones.map(t=>({
      name:t.name||t.team_key,manager:"Branch Manager",
      resp:"Mentor Discovery clone — intake → rules → spec",
      agents:["Transcript Researcher","Rule Formalizer A",
        "Rule Formalizer B","QA Checker"]})),
      sec.teams.slice(4))});
}
let orgSelected=null;
const orgExpanded=new Set();
let orgExpandAll=false;
/* Layout variants (Alex 2026-12-05 14:08): one layout engine,
   six geometries — flow (left->right n8n board), top-down tree,
   radial roundup, metro lines, cluster board, pyramid layers.
   Render (cards/chips/wires/detail/controls) is shared, so every
   variant keeps zoom/pan, click details, chain, manager/agents,
   live light and readable text. View state per layout lives
   outside render() so SSE updates never reset Alex's position. */
const ORG_LAYOUTS=[
  {key:"flow",label:"Flow Board →"},
  {key:"topdown",label:"Top-Down Tree ↓"},
  {key:"radial",label:"Radial Roundup ◎"},
  {key:"metro",label:"Metro Lines"},
  {key:"cluster",label:"Cluster Board"},
  {key:"pyramid",label:"Pyramid Layers"}];
let orgLayout="flow";
try{ const saved=localStorage.getItem("adiba-org-layout");
  if(ORG_LAYOUTS.some(l=>l.key===saved)) orgLayout=saved; }catch(e){}
const orgViews={};
for(const l of ORG_LAYOUTS) orgViews[l.key]={x:16,y:16,k:0.58,init:false};
let orgView=orgViews[orgLayout];
let orgCanvasSize={w:1726,h:1200};
let orgDragMovedAt=0;
function orgApplyView(){
  const c=document.querySelector(".org-canvas");
  if(c) c.style.transform=
    `translate(${orgView.x}px,${orgView.y}px) scale(${orgView.k})`;
  const lbl=document.querySelector("[data-org-zoom-label]");
  if(lbl) lbl.textContent=Math.round(orgView.k*100)+"%";
}
function orgZoomAt(cx,cy,factor){
  const k2=Math.min(1.6,Math.max(0.18,orgView.k*factor));
  const s=k2/orgView.k;
  orgView.x=cx-(cx-orgView.x)*s;
  orgView.y=cy-(cy-orgView.y)*s;
  orgView.k=k2; orgApplyView();
}
function orgFitView(){
  const vp=document.querySelector(".org-viewport");
  if(!vp) return;
  const k=Math.min(1.6,Math.max(0.18,Math.min(
    (vp.clientWidth-24)/orgCanvasSize.w,
    (vp.clientHeight-24)/orgCanvasSize.h)));
  orgView.k=k;
  orgView.x=Math.round((vp.clientWidth-orgCanvasSize.w*k)/2);
  orgView.y=Math.round((vp.clientHeight-orgCanvasSize.h*k)/2);
  orgView.init=true; orgApplyView();
}
const orgIsOpen=t=>orgExpandAll||orgExpanded.has(t.name);
const AG_H=42, AG_GAP=10, TEAM_H=136;
function orgGeomBase(){ return {wires:[],secs:[],teams:new Map(),
  agents:new Map(),clusters:[],bands:[]}; }
function orgAgentChips(g,t,x,y,w,dx,dy){
  if(!orgIsOpen(t)) return;
  g.agents.set(t.name,[t.manager,...t.agents].map((a,i)=>(
    {x:x+dx*i,y:y+dy*i,w})));
}
/* 1) Flow board: Alex -> Adiba -> section -> team -> agents,
   left to right (original n8n-style board, unchanged geometry). */
function orgGeomFlow(secs){ secs=secs||ORG;
  const g=orgGeomBase();
  const X={alex:24,adiba:364,section:704,team:1014,agent:1424};
  const W={alex:250,adiba:250,section:220,team:320,agent:262};
  const GAP=26, SEC_GAP=76;
  const slotH=t=>orgIsOpen(t)
    ?Math.max(TEAM_H,(t.agents.length+1)*(AG_H+AG_GAP)-AG_GAP):TEAM_H;
  let cursorY=30;
  for(const sec of secs){
    const startY=cursorY;
    for(const t of sec.teams){
      g.teams.set(t.name,{x:X.team,y:cursorY,w:W.team});
      orgAgentChips(g,t,X.agent,cursorY,W.agent,0,AG_H+AG_GAP);
      cursorY+=slotH(t)+GAP;
    }
    const endY=cursorY-GAP;
    g.secs.push({sec,x:X.section,y:(startY+endY)/2-38,w:W.section});
    cursorY=endY+SEC_GAP;
  }
  g.H=cursorY-SEC_GAP+30; g.W=X.agent+W.agent+40;
  const midY=g.H/2;
  g.alex={x:X.alex,y:midY-46,w:W.alex};
  g.adiba={x:X.adiba,y:midY-46,w:W.adiba};
  g.mama={x:X.adiba,y:midY-196,w:W.adiba};
  g.focus={x:620,y:midY}; g.k0=0.58;
  g.wires.push({x1:X.alex+W.alex,y1:midY,x2:X.adiba,y2:midY,cls:"root"});
  g.wires.push({x1:X.adiba+W.adiba/2,y1:g.mama.y+92,
    x2:X.adiba+W.adiba/2,y2:g.adiba.y,cls:"dash",curve:"v"});
  for(const sp of g.secs){
    g.wires.push({x1:X.adiba+W.adiba,y1:midY,x2:sp.x,y2:sp.y+38});
    for(const t of sp.sec.teams){
      const tp=g.teams.get(t.name);
      g.wires.push({x1:sp.x+W.section,y1:sp.y+38,x2:tp.x,y2:tp.y+52,team:t.name});
      if(orgIsOpen(t)) g.agents.get(t.name).forEach((a,i)=>
        g.wires.push({x1:tp.x+W.team,y1:tp.y+52,x2:a.x,y2:a.y+AG_H/2,
          cls:i===0?"mgr":""}));
    }
  }
  return g;
}
/* 2) Top-down tree: Alex top, sections in a row, teams stacked
   in section columns, agents under their team. */
function orgGeomTopDown(secs){ secs=secs||ORG;
  const g=orgGeomBase();
  const COL_W=400, TEAM_W=340;
  g.W=secs.length*COL_W+80;
  const cx=g.W/2;
  g.alex={x:cx-140,y:30,w:280};
  g.adiba={x:cx-140,y:190,w:280};
  g.mama={x:cx+190,y:190,w:250};
  let maxY=0;
  secs.forEach((sec,i)=>{
    const colX=40+i*COL_W;
    g.secs.push({sec,x:colX+30,y:370,w:TEAM_W});
    let y=500;
    for(const t of sec.teams){
      g.teams.set(t.name,{x:colX+30,y,w:TEAM_W});
      const n=orgIsOpen(t)?t.agents.length+1:0;
      orgAgentChips(g,t,colX+50,y+TEAM_H+16,TEAM_W-40,0,AG_H+AG_GAP);
      y+=TEAM_H+(n?n*(AG_H+AG_GAP)+16:0)+30;
    }
    maxY=Math.max(maxY,y);
  });
  g.H=maxY+30; g.focus={x:cx,y:430}; g.k0=0.5;
  g.wires.push({x1:cx,y1:122,x2:cx,y2:190,cls:"root",curve:"v"});
  g.wires.push({x1:g.mama.x,y1:236,x2:cx+140,y2:236,cls:"dash"});
  for(const sp of g.secs){
    g.wires.push({x1:cx,y1:282,x2:sp.x+TEAM_W/2,y2:sp.y,curve:"v"});
    let prevY=sp.y+76;
    for(const t of sp.sec.teams){
      const tp=g.teams.get(t.name);
      g.wires.push({x1:sp.x+TEAM_W/2,y1:prevY,x2:tp.x+TEAM_W/2,y2:tp.y,
        curve:"v",team:t.name});
      if(orgIsOpen(t)) g.agents.get(t.name).forEach((a,j)=>
        g.wires.push({x1:tp.x+TEAM_W/2,y1:tp.y+TEAM_H,
          x2:a.x+20,y2:a.y+AG_H/2,cls:j===0?"mgr":"",curve:"v"}));
      prevY=tp.y+TEAM_H+(orgIsOpen(t)?(t.agents.length+1)*(AG_H+AG_GAP)+16:0);
    }
  }
  return g;
}
/* 3) Radial roundup: Adiba centre, sections on inner ring,
   teams on two outer rings, agents further out. */
function orgGeomRadial(secs){ secs=secs||ORG;
  const g=orgGeomBase();
  const C=1650; g.W=g.H=C*2;
  g.adiba={x:C-130,y:C-46,w:260};
  g.alex={x:C-130,y:C-330,w:260};
  g.mama={x:C+300,y:C-330,w:250};
  const secAngles=[-135,-45,45,135];
  secs.forEach((sec,i)=>{
    const base=secAngles[i]*Math.PI/180;
    const sx=C+Math.cos(base)*600, sy=C+Math.sin(base)*600;
    g.secs.push({sec,x:sx-110,y:sy-38,w:220});
    const n=sec.teams.length;
    const step=Math.min(15,88/Math.max(1,n-1))*Math.PI/180;
    sec.teams.forEach((t,j)=>{
      const ang=base+(j-(n-1)/2)*step;
      const r=j%2?1330:1020;
      const tx=C+Math.cos(ang)*r, ty=C+Math.sin(ang)*r;
      g.teams.set(t.name,{x:tx-135,y:ty-68,w:270});
      if(orgIsOpen(t)){
        const px=-Math.sin(ang), py=Math.cos(ang);
        const all=[t.manager,...t.agents];
        g.agents.set(t.name,all.map((a,k)=>{
          const off=(k-(all.length-1)/2)*(AG_H+AG_GAP);
          const rr=r+320;
          return {x:C+Math.cos(ang)*rr+px*off-115,
                  y:C+Math.sin(ang)*rr+py*off-AG_H/2,w:230};
        }));
      }
    });
  });
  g.focus={x:C,y:C}; g.k0=0.30;
  g.wires.push({x1:C,y1:g.alex.y+92,x2:C,y2:g.adiba.y,cls:"root",curve:"v"});
  g.wires.push({x1:g.mama.x,y1:g.mama.y+46,x2:C+130,y2:C-46,cls:"dash"});
  for(const sp of g.secs){
    g.wires.push({x1:C,y1:C,x2:sp.x+110,y2:sp.y+38,curve:"s"});
    for(const t of sp.sec.teams){
      const tp=g.teams.get(t.name);
      g.wires.push({x1:sp.x+110,y1:sp.y+38,x2:tp.x+135,y2:tp.y+68,
        curve:"s",team:t.name});
      if(orgIsOpen(t)) g.agents.get(t.name).forEach((a,j)=>
        g.wires.push({x1:tp.x+135,y1:tp.y+68,x2:a.x+115,y2:a.y+AG_H/2,
          cls:j===0?"mgr":"",curve:"s"}));
    }
  }
  return g;
}
/* 4) Metro lines: each section a coloured line, teams are
   stations, agents branch stops below the station. */
function orgGeomMetro(secs){ secs=secs||ORG;
  const g=orgGeomBase();
  const maxTeams=Math.max(...secs.map(s=>s.teams.length));
  g.W=1060+maxTeams*370;
  let y=300;
  const lineY=[];
  secs.forEach((sec,i)=>{
    const openMax=Math.max(0,...sec.teams.map(t=>
      orgIsOpen(t)?t.agents.length+1:0));
    lineY.push(y);
    g.secs.push({sec,x:700,y:y-38,w:240});
    sec.teams.forEach((t,j)=>{
      const tx=1060+j*370;
      g.teams.set(t.name,{x:tx,y:y-68,w:320});
      orgAgentChips(g,t,tx+20,y+92,280,0,AG_H+AG_GAP);
    });
    y+=330+(openMax?openMax*(AG_H+AG_GAP)+40:0);
  });
  g.H=y+40;
  const midY=g.H/2;
  g.alex={x:40,y:midY-150,w:250};
  g.adiba={x:360,y:midY-46,w:250};
  g.mama={x:360,y:midY-240,w:250};
  g.focus={x:900,y:midY}; g.k0=0.42;
  g.wires.push({x1:290,y1:midY-104,x2:360,y2:midY,cls:"root"});
  g.wires.push({x1:485,y1:g.mama.y+92,x2:485,y2:g.adiba.y,cls:"dash",curve:"v"});
  secs.forEach((sec,i)=>{
    const ly=lineY[i];
    g.wires.push({x1:610,y1:midY,x2:700,y2:ly,cls:"metro"+i});
    const lastX=1060+(sec.teams.length-1)*370+320;
    g.wires.push({x1:940,y1:ly,x2:lastX,y2:ly,cls:"metro"+i,curve:"s"});
    for(const t of sec.teams){
      const tp=g.teams.get(t.name);
      if(orgIsOpen(t)) g.agents.get(t.name).forEach((a,j)=>
        g.wires.push({x1:tp.x+160,y1:ly+68,x2:a.x+20,y2:a.y+AG_H/2,
          cls:j===0?"mgr":"",curve:"v"}));
    }
  });
  return g;
}
/* 5) Cluster board: 2x2 section clusters, team grid inside. */
function orgGeomCluster(secs){ secs=secs||ORG;
  const g=orgGeomBase();
  const CL_W=1240, TEAM_W=360, GAP=30;
  g.W=CL_W*2+120;
  const cx=g.W/2;
  g.alex={x:cx-430,y:30,w:260};
  g.adiba={x:cx-130,y:30,w:260};
  g.mama={x:cx+190,y:30,w:250};
  const slotH=t=>TEAM_H+(orgIsOpen(t)?(t.agents.length+1)*(AG_H+AG_GAP)+16:0);
  const secH=sec=>{
    let h=120;
    for(let r=0;r<sec.teams.length;r+=3)
      h+=Math.max(...sec.teams.slice(r,r+3).map(slotH))+GAP;
    return h;
  };
  const rowH=[Math.max(secH(secs[0]),secH(secs[1])),
              Math.max(secH(secs[2]),secH(secs[3]))];
  secs.forEach((sec,i)=>{
    const col=i%2, row=Math.floor(i/2);
    const clX=40+col*(CL_W+40), clY=210+row*(rowH[0]+50);
    g.clusters.push({x:clX,y:clY,w:CL_W,h:rowH[row],label:sec.section});
    g.secs.push({sec,x:clX+30,y:clY+24,w:420});
    let y=clY+130;
    for(let r=0;r<sec.teams.length;r+=3){
      const rowTeams=sec.teams.slice(r,r+3);
      rowTeams.forEach((t,j)=>{
        const tx=clX+30+j*(TEAM_W+GAP);
        g.teams.set(t.name,{x:tx,y,w:TEAM_W});
        orgAgentChips(g,t,tx+20,y+TEAM_H+16,TEAM_W-40,0,AG_H+AG_GAP);
      });
      y+=Math.max(...rowTeams.map(slotH))+GAP;
    }
  });
  g.H=210+rowH[0]+50+rowH[1]+40;
  g.focus={x:cx,y:520}; g.k0=0.36;
  g.wires.push({x1:g.alex.x+260,y1:76,x2:g.adiba.x,y2:76,cls:"root"});
  g.wires.push({x1:g.mama.x,y1:76,x2:g.adiba.x+260,y2:76,cls:"dash"});
  for(const sp of g.secs){
    g.wires.push({x1:cx,y1:122,x2:sp.x+210,y2:sp.y,curve:"v"});
    for(const t of sp.sec.teams){
      const tp=g.teams.get(t.name);
      g.wires.push({x1:sp.x+210,y1:sp.y+76,x2:tp.x+180,y2:tp.y,
        curve:"v",team:t.name});
      if(orgIsOpen(t)) g.agents.get(t.name).forEach((a,j)=>
        g.wires.push({x1:tp.x+180,y1:tp.y+TEAM_H,x2:a.x+20,
          y2:a.y+AG_H/2,cls:j===0?"mgr":"",curve:"v"}));
    }
  }
  return g;
}
/* 6) Pyramid layers: hierarchy bands top to bottom. */
function orgGeomPyramid(secs){ secs=secs||ORG;
  const g=orgGeomBase();
  const COL_W=430, TEAM_W=370;
  g.W=secs.length*COL_W+260;
  const cx=g.W/2;
  g.alex={x:cx-140,y:56,w:280};
  g.adiba={x:cx-140,y:236,w:280};
  g.mama={x:cx+220,y:236,w:250};
  let maxY=0;
  secs.forEach((sec,i)=>{
    const colX=200+i*COL_W;
    g.secs.push({sec,x:colX+30,y:456,w:TEAM_W});
    let y=606;
    for(const t of sec.teams){
      g.teams.set(t.name,{x:colX+30,y,w:TEAM_W});
      const n=orgIsOpen(t)?t.agents.length+1:0;
      orgAgentChips(g,t,colX+60,y+TEAM_H+16,TEAM_W-60,0,AG_H+AG_GAP);
      y+=TEAM_H+(n?n*(AG_H+AG_GAP)+16:0)+30;
    }
    maxY=Math.max(maxY,y);
  });
  g.H=maxY+40;
  g.bands=[{y:24,h:150,label:"1 · Owner"},
    {y:204,h:150,label:"2 · CEO (+ Mama advisory)"},
    {y:424,h:150,label:"3 · Sections"},
    {y:574,h:g.H-598,label:"4 · Teams → Managers → Agents"}];
  g.focus={x:cx,y:480}; g.k0=0.46;
  g.wires.push({x1:cx,y1:148,x2:cx,y2:236,cls:"root",curve:"v"});
  g.wires.push({x1:g.mama.x,y1:282,x2:cx+140,y2:282,cls:"dash"});
  for(const sp of g.secs){
    g.wires.push({x1:cx,y1:328,x2:sp.x+TEAM_W/2,y2:sp.y,curve:"v"});
    let prevY=sp.y+76;
    for(const t of sp.sec.teams){
      const tp=g.teams.get(t.name);
      g.wires.push({x1:sp.x+TEAM_W/2,y1:prevY,x2:tp.x+TEAM_W/2,y2:tp.y,
        curve:"v",team:t.name});
      if(orgIsOpen(t)) g.agents.get(t.name).forEach((a,j)=>
        g.wires.push({x1:tp.x+TEAM_W/2,y1:tp.y+TEAM_H,x2:a.x+20,
          y2:a.y+AG_H/2,cls:j===0?"mgr":"",curve:"v"}));
      prevY=tp.y+TEAM_H+(orgIsOpen(t)?(t.agents.length+1)*(AG_H+AG_GAP)+16:0);
    }
  }
  return g;
}
const ORG_GEOMS={flow:orgGeomFlow,topdown:orgGeomTopDown,
  radial:orgGeomRadial,metro:orgGeomMetro,cluster:orgGeomCluster,
  pyramid:orgGeomPyramid};
function pageOrg(D){
  ORG=orgSections(D);
  const tasks=D.tasks||[];
  const normTeam=n=>String(n||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const ORG_TEAM_ALIAS={"devops infrastructure":"devops-infrastructure",
    "security":"security","qa scientific validation":"qa-scientific-validation",
    "r d department":"rnd","owner advisory founder office":"owner-advisory",
    "thinker conversation support":"conversation-support",
    "planning team":"planning","backend team":"backend",
    "inner circle trader ict ict concepts mentor 01 team":"mentor-01-team",
    "rayner teo price action trading mentor 02 team":"mentor-02-team",
    "the trading channel market structure support resistance mentor 03 team":"mentor-03-team"};
  const regByName={}, regNameByKey={};
  for(const tm of D.teams||[]){
    regByName[normTeam(tm.name)]=tm.team_key;
    regNameByKey[tm.team_key]=tm.name;}
  /* Count-truth overlay (indexing audit B বাকি ৩): Org team
     running/open/done capped 500 payload নয়, team_work_stats
     aggregate থেকে। মিল: team_id=canonical key অথবা
     canonical_team নাম = Org নাম/registry নাম (normalized,
     হুবহু — assignee-নামে তৈরি row team_id NULL হলেও মেলে)।
     Slug view-তে শুধু ওই tenant, all view-তে যোগ। Aggregate
     row না থাকলে payload হিসাব fallback; detail open list
     capped payload-ই। Running aggregate সংজ্ঞা recurring বাদ
     (headline-এর একই)। */
  const statRows=(D.team_work_stats||[]).filter(s=>s&&aggInView(D,s));
  const statsCache=new Map();
  const statsFor=name=>{
    if(statsCache.has(name)) return statsCache.get(name);
    const key=ORG_TEAM_ALIAS[normTeam(name)]||regByName[normTeam(name)]||null;
    let mine=key?tasks.filter(t=>t.team_id===key):[];
    if(!key||(!mine.length&&!(D.teams||[]).length)){
      const k=name.toLowerCase().replace(/[^a-z0-9]/g,"");
      mine=tasks.filter(t=>{
        const a=teamNameOf(t).toLowerCase().replace(/[^a-z0-9]/g,"");
        return a&&(a.includes(k.slice(0,10))||k.includes(a.slice(0,10)));});
    }
    const names=new Set([normTeam(name),
      key?normTeam(regNameByKey[key]):""]);
    const rows=statRows.filter(s=>
      (key&&s.team_id===key)||
      (s.canonical_team&&names.has(normTeam(s.canonical_team))));
    const sumField=f=>rows.some(s=>s[f]!=null)
      ?rows.reduce((a,s)=>a+(Number(s[f])||0),0):null;
    const openList=mine.filter(t=>OPEN_STATUSES.includes(t.status));
    const aggOpen=sumField("open_count");
    const derivedOpen=aggOpen!=null?aggOpen
      :(sumField("total_tasks")!=null&&sumField("done_count")!=null
        ?sumField("total_tasks")-sumField("done_count")
          -(sumField("parked_count")||0):null);
    const out={key,
      runningN:sumField("running_count")
        ??mine.filter(t=>t.status==="চলছে").length,
      openN:derivedOpen??openList.length,
      doneN:sumField("done_count")
        ??mine.filter(t=>t.status==="সম্পন্ন").length,
      openList};
    statsCache.set(name,out);
    return out;
  };
  const g=ORG_GEOMS[orgLayout]();
  orgCanvasSize={w:g.W,h:g.H};
  if(!orgView.init){
    orgView.init=true; orgView.k=g.k0;
    orgView.x=Math.round(460-g.focus.x*g.k0);
    orgView.y=Math.round(330-g.focus.y*g.k0);
  }
  const wire=w=>{
    const live=w.team&&statsFor(w.team).runningN>0;
    const cls=(w.cls||"")+(live?" live":"");
    let d;
    if(w.curve==="s") d=`M ${w.x1} ${w.y1} L ${w.x2} ${w.y2}`;
    else if(w.curve==="v"){ const my=(w.y1+w.y2)/2;
      d=`M ${w.x1} ${w.y1} C ${w.x1} ${my}, ${w.x2} ${my}, ${w.x2} ${w.y2}`; }
    else { const mx=(w.x1+w.x2)/2;
      d=`M ${w.x1} ${w.y1} C ${mx} ${w.y1}, ${mx} ${w.y2}, ${w.x2} ${w.y2}`; }
    return `<path class="org-wire ${cls}" d="${d}"/>`
      +`<circle class="org-dot ${cls}" cx="${w.x2}" cy="${w.y2}" r="5"/>`;
  };
  const person=(name,role,cls,pos)=>`<div class="card org-person org-abs ${cls||""}"
    style="left:${pos.x}px;top:${pos.y}px;width:${pos.w}px">${avatarUse(name)}
    <div><b>${esc(name)}</b><div class="small muted">${esc(role)}</div></div></div>`;
  const teamNode=t=>{
    const st=statsFor(t.name), tp=g.teams.get(t.name);
    const live=st.runningN>0, open=orgIsOpen(t);
    const agentsHtml=open?g.agents.get(t.name).map((a,i)=>{
      const name=i===0?t.manager:t.agents[i-1];
      return `<div class="org-agent org-abs ${i===0?"mgr":""}"
        style="left:${a.x}px;top:${a.y}px;width:${a.w}px;height:${AG_H}px">
        ${avatarUse(name)}<span>${i===0?`<b>${esc(name)}</b> <span class="small muted">(manager)</span>`:esc(name)}</span></div>`;
    }).join(""):"";
    return `<div class="card org-team org-abs ${live?"live":""} ${orgSelected===t.name?"selected":""}"
        style="left:${tp.x}px;top:${tp.y}px;width:${tp.w}px;min-height:${TEAM_H}px"
        data-org="${esc(t.name)}" role="button" tabindex="0" aria-expanded="${open}">
        <span class="org-light ${live?"on":""}"></span>
        <div class="rowflex">${avatarUse(displayTeamName(t.name))}<div><b title="${esc(displayTeamName(t.name))}">${esc(displayTeamName(t.name))}</b>
        <div class="small org-manager">Manager: <b>${esc(t.manager)}</b></div></div></div>
        <p class="small" style="margin:8px 0 0">${esc(t.resp)}</p>
        <p class="small muted" style="margin:6px 0 0">${live
          ?"● Working now: "+st.runningN+" running"
          :"Idle"} · open ${st.openN} · done ${st.doneN}
          · ${t.agents.length+1} agents ${open?"▾":"▸ click for agents"}</p>
      </div>${agentsHtml}`;
  };
  let detail="";
  if(orgSelected){
    for(const sec of ORG) for(const t of sec.teams) if(t.name===orgSelected){
      const st=statsFor(t.name);
      detail=`<div class="card org-detail-panel">
        <button class="close" data-org-close="1" aria-label="Close">${icon("x")}</button>
        <div class="rowflex">${avatarUse(displayTeamName(t.name))}<div><h2 style="margin:0">${esc(displayTeamName(t.name))}</h2>
        <span class="small muted">Chain: Alex → Adiba → ${esc(sec.section)}
        → ${esc(displayTeamName(t.name))} → Manager: ${esc(t.manager)} → ${t.agents.length} agents</span></div></div>
        <p style="margin:12px 0"><b>Responsibility:</b> ${esc(t.resp)}</p>
        <p class="small"><b>Agents:</b> ${esc(t.manager)} (manager), ${t.agents.map(esc).join(", ")}</p>
        <p class="small muted">Running ${st.runningN} · open ${st.openN} · done ${st.doneN}${st.key?` · canonical team <code>${esc(st.key)}</code>`:" · no canonical team in registry yet"}</p>
        ${st.openList.length?`<ul class="feed">${st.openList.slice(0,6).map(x=>
          `<li><a href="#" data-task="${esc(x.task_key)}">${esc(x.title)}</a>
           ${statusPill(x.status)} <span class="small muted">${x.progress_pct||0}%</span> ${stopwatchHtml(x)}</li>`).join("")}</ul>`
          :'<p class="small muted">No open board tasks for this team right now.</p>'}
        </div>`;
    }
  }
  const allTeams=ORG.flatMap(x=>x.teams);
  const liveCount=allTeams.filter(t=>statsFor(t.name).runningN>0).length;
  const agentCount=allTeams.reduce((n,t)=>n+t.agents.length+1,0);
  const layoutLabel=ORG_LAYOUTS.find(l=>l.key===orgLayout).label;
  return `<h1>Organization Tree</h1>
  <p class="sub">${canonicalTeams(D).length} teams · ${agentCount} agent roles · ${liveCount} working now. Drag to pan, scroll to zoom, click a team for details.
  <button class="btn note" data-org-expand="1">${orgExpandAll?"Collapse all agents":"Expand all agents"}</button></p>
  <div class="org-layouts" role="group" aria-label="Organization tree layout">
    ${ORG_LAYOUTS.map(l=>`<button class="btn note org-layout-btn ${l.key===orgLayout?"active":""}"
      data-org-layout="${l.key}" aria-pressed="${l.key===orgLayout}">${esc(l.label)}</button>`).join("")}
  </div>
  <div class="org-viewport" tabindex="0" aria-label="Organization tree board — drag to pan, scroll to zoom">
    <div class="org-canvas" style="width:${g.W}px;height:${g.H}px;transform:translate(${orgView.x}px,${orgView.y}px) scale(${orgView.k})">
      ${g.bands.map(b=>`<div class="org-band org-abs"
        style="left:16px;top:${b.y}px;width:${g.W-32}px;height:${b.h}px">
        <span class="org-band-label">${esc(b.label)}</span></div>`).join("")}
      ${g.clusters.map(c=>`<div class="org-cluster org-abs"
        style="left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px"></div>`).join("")}
      <svg class="org-wires" width="${g.W}" height="${g.H}" viewBox="0 0 ${g.W} ${g.H}">${g.wires.map(wire).join("")}</svg>
      ${person("Alex","Owner — final decisions, Tier C","org-owner",g.alex)}
      ${person("Adiba","CEO / Pilot — runs the whole company","org-ceo",g.adiba)}
      ${person("Mama (advisory)","Strict overseer — gates & verdicts, advisory only","org-mama",g.mama)}
      ${g.secs.map(sp=>{
        const secLive=sp.sec.teams.filter(t=>statsFor(t.name).runningN>0).length;
        return `<div class="org-section-head org-abs"
          style="left:${sp.x}px;top:${sp.y}px;width:${sp.w}px">
          <h2>${esc(sp.sec.section)}</h2>
          <span class="small">${sp.sec.teams.length} teams · ${secLive} live now</span></div>`;
      }).join("")}
      ${allTeams.map(teamNode).join("")}
    </div>
    <div class="org-controls">
      <button class="btn note" data-org-zoom="out" aria-label="Zoom out">−</button>
      <span class="org-zoom-label" data-org-zoom-label>${Math.round(orgView.k*100)}%</span>
      <button class="btn note" data-org-zoom="in" aria-label="Zoom in">+</button>
      <button class="btn note" data-org-zoom="fit">Fit all</button>
      <button class="btn note" data-org-zoom="reset">Reset</button>
    </div>
    <div class="org-hint">Drag = pan · Scroll = zoom · Click team = details</div>
    ${detail}
  </div>`;
}
function pageReports(D){
  return `<h1>${icon("chart")} Reports</h1>
  <p class="sub">Daily 11:00 · Weekly Saturday 10:00 · Monthly on the 28th, 10:00 (Dhaka).
  Below: a live draft from today's board data.</p>
  <div class="card"><h2>Today's daily draft <span class="hint">(live data)</span></h2>
    <pre class="report">${esc(dailyReportText(D))}</pre>
    <button class="btn note" data-copy-report="1">${icon("clipboard")} Copy</button></div>
  <div class="card" style="margin-top:16px"><h2>Past reports</h2>
    ${emptyState("No report archive in the DB yet",
      "Report files live in the workspace; once a DB archive exists, the list will appear here (Phase 2).")}</div>`;
}
function pageAlerts(D, now){
  const q=attentionQueue(D, now), c=attentionCounts(q);
  const snoozed=snoozedAttention(D, now);
  const acked=acknowledgedAttention(D, now);
  return `<h1>${icon("bell")} Needs Action</h1>
  <p class="sub">Everything that needs a decision or is overdue — severity first, then oldest.</p>
  <div class="card needs-card"><h2>Queue <span class="hint">(${q.length})</span></h2>
  ${q.length?`<p class="small" style="margin:0 0 8px">
    <span class="pill sev-critical">${c.critical} critical</span>
    <span class="pill sev-high">${c.high} high</span>
    <span class="pill sev-medium">${c.medium} medium</span></p>
    ${attentionListHtml(q,"queue")}`
    :emptyState(""+icon("party")+" Nothing needs action",
      "Nothing needs action right now.")}
  </div>
  ${snoozed.length?`<div class="card needs-card" style="margin-top:16px">
    <h2>${icon("clock")} Snoozed <span class="hint">(${snoozed.length})
    hidden until the snooze expires, then back in the queue automatically</span></h2>
    ${attentionListHtml(snoozed,"snoozed")}</div>`:""}
  ${acked.length?`<div class="card needs-card" style="margin-top:16px">
    <h2>${icon("check")} Acknowledged <span class="hint">(${acked.length})
    seen by Alex — out of the active count, back with Undo ack if needed;
    the underlying work still has to be resolved by its owner</span></h2>
    ${attentionListHtml(acked,"acked")}</div>`:""}`;
}
function pageAudit(D){
  return `<h1>${icon("receipt")} Audit Log</h1>
  <p class="sub">Append-only and hash-chain protected. Decision audits are recorded here.</p>
  <div class="card">${(D.audit_recent||[]).length?
    `<table><thead><tr><th>#</th><th>Actor</th><th>Action</th><th>Record</th><th>When</th></tr></thead>
     <tbody>${D.audit_recent.map(a=>`<tr><td>${a.seq}</td><td>${esc(a.actor)}</td>
       <td><span class="pill ${/DECISION/.test(a.action)?"gate":"team"}">${esc(a.action)}</span></td>
       <td class="small">${esc(a.table_name)} · ${esc(a.record_id||"")}</td>
       <td class="small">${fmtDate(a.acted_at)}<br>${ago(a.acted_at)}</td></tr>`).join("")}
     </tbody></table>`
    :emptyState("No audit entries","")}</div>`;
}
function deployCardHtml(D){
  const files=(D.deploy&&D.deploy.files)||{};
  const names=["app.py","dashboard.html","dashboard.js","dashboard.css"];
  const rows=names.map(n=>{
    const f=files[n]||{};
    return `<tr><td><code>${esc(n)}</code></td>
      <td class="small">${f.sha256
        ?`<code title="${esc(f.sha256)}">${esc(f.sha256.slice(0,12))}…</code>`
        :"UNKNOWN"}</td>
      <td class="small muted">${f.bytes!=null?Math.round(f.bytes/1024)+" KB":"—"}</td></tr>`;
  }).join("");
  return `<div class="card"><h2>${icon("receipt")} Deploy version (SHA256)</h2>
    <p class="small muted" style="margin-top:0">Hash of the files the
    live server is actually running — compare with the workspace copy
    to prove what is deployed. Full hash on hover.</p>
    <table><thead><tr><th>File</th><th>SHA256</th><th>Size</th></tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="small muted">Payload generated ${D.generated_at?fmtDate(D.generated_at):"UNKNOWN"}</p></div>`;
}
/* Tenant/agent admin (Alex 2026-12-05 ~16:28): Settings-এও
   edit/delete — avatar menu-র একই handler (data-tenant-edit/delete)।
   Delete soft-delete: list থেকে সরে, token revoke, history থাকে। */
function tenantAdminHtml(D){
  if(!D||D.principal_kind!=="owner") return "";
  const rows=(D.tenants||[]).map(t=>`<tr>
    <td><b>${esc(t.display_name)}</b>
      <div class="small muted">${esc(t.slug)} · ${esc(t.kind)} · ${esc(t.status)}</div></td>
    <td><button class="btn note" data-tenant-set="${esc(t.slug)}">View</button>
      <button class="btn note" data-tenant-edit="${esc(t.slug)}"
        data-tenant-name="${esc(t.display_name)}"
        data-tenant-kind="${esc(t.kind||"external")}">Edit</button>
      ${t.slug!=="adiba"?`<button class="btn defer" data-tenant-delete="${esc(t.slug)}"
        data-tenant-name="${esc(t.display_name)}">Delete</button>`:
        `<span class="small muted">owner — cannot be deleted</span>`}</td></tr>`).join("");
  return `<div class="card" style="margin-bottom:16px"><h2>Agents / Tenants (${(D.tenants||[]).length})</h2>
    <p class="small muted">Edit changes the name and kind. Delete is a
    soft-delete: the agent leaves the list and its token stops at once,
    while data, history and audit are retained.</p>
    <table><thead><tr><th>Agent</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

/* ---------- PWA push notifications (Alex 2026-12-05 ~16:53) ----------
   Chrome PWA install করা app-এ Web Push (VAPID)। Permission শুধু
   Alex-এর click-এ (user gesture) চাওয়া হয় — page load-এ নয়।
   Cookie: login session cookie (HttpOnly) same-origin PWA-তেই
   কাজ করে; browser-এ cookies block থাকলে login ধরে থাকবে না,
   card-এ সেটা সহজ করে বলা আছে। */
const pushState={status:null,error:"",busy:false,checked:false,loading:false,
  permission:(typeof Notification!=="undefined"
    ?Notification.permission:"unsupported"),
  subscribed:false};
function pushSupported(){
  return typeof window!=="undefined"&&"serviceWorker" in navigator
    &&"PushManager" in window&&"Notification" in window;
}
function urlB64ToUint8(base64){
  const pad="=".repeat((4-base64.length%4)%4);
  const raw=atob((base64+pad).replace(/-/g,"+").replace(/_/g,"/"));
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
}
async function pushServerStatus(){
  try{
    const r=await fetch("/api/v1/push/status");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    pushState.status=j; pushState.error=""; pushState.checked=true;
  }catch(e){
    /* ব্যর্থ হলে session-জুড়ে আটকে নয় — ১৫ সেকেন্ড পর আবার চেষ্টা */
    pushState.error=String(e.message||e);
    pushState.checked=false;
    pushState.retryAt=Date.now()+15000;
  }
}
async function pushCurrentSubscription(){
  if(!pushSupported()) return null;
  const reg=await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function pushSyncSubscription(sub){
  const r=await fetch("/api/v1/push/subscribe",{method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify(sub.toJSON())});
  const j=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(j.error||("http "+r.status));
  return j;
}
/* Login-এর পর নীরব re-sync: permission আগেই granted + subscription
   থাকলে server-এ আবার পাঠাও (browser endpoint বদলালে হালনাগাদ)।
   Permission কখনো নিজে থেকে চাওয়া হয় না। */
let pushResyncDoneFor="";
async function pushResyncQuiet(){
  if(livePaused()) return;
  try{
    if(!pushSupported()||Notification.permission!=="granted") return;
    let sub=await pushCurrentSubscription();
    pushState.subscribed=!!sub;
    if(!sub||pushResyncDoneFor===sub.endpoint) return;
    /* VAPID rotation হলে পুরনো key-র subscription মৃত — নিজে
       নতুন key দিয়ে resubscribe (Alex-কে Disable→Enable নয়)। */
    const kr=await fetch("/api/v1/push/vapid-public-key");
    const kj=await kr.json().catch(()=>({}));
    if(kr.ok&&kj.public_key&&sub.options
       &&sub.options.applicationServerKey){
      const wanted=urlB64ToUint8(kj.public_key);
      const current=new Uint8Array(sub.options.applicationServerKey);
      const same=current.length===wanted.length
        &&current.every((v,i)=>v===wanted[i]);
      if(!same){
        const reg=await navigator.serviceWorker.ready;
        const oldEndpoint=sub.endpoint;
        await sub.unsubscribe().catch(()=>{});
        sub=await reg.pushManager.subscribe({
          userVisibleOnly:true,applicationServerKey:wanted});
        await fetch("/api/v1/push/unsubscribe",{method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({endpoint:oldEndpoint})}).catch(()=>{});
      }
    }
    /* একই endpoint বারবার POST নয় (loadData ঘন ঘন চলে)। */
    await pushSyncSubscription(sub);
    pushResyncDoneFor=sub.endpoint;
    pushState.subscribed=true;
  }catch(e){ /* নীরব — Settings card-এ অবস্থা দেখা যাবে */ }
}
async function pushEnable(){
  if(pushState.busy) return;
  pushState.busy=true; render();
  try{
    if(!pushSupported())
      throw new Error("Push is not supported in this browser — install the "
        +"app from Chrome and enable it there, Boss.");
    const permission=await Notification.requestPermission();
    pushState.permission=permission;
    if(permission!=="granted")
      throw new Error(permission==="denied"
        ?"Notifications are blocked — allow them in browser/PWA settings, "
          +"then press Enable again, Boss."
        :"Permission was not granted — press Enable to try again, Boss.");
    const kr=await fetch("/api/v1/push/vapid-public-key");
    const kj=await kr.json().catch(()=>({}));
    if(!kr.ok||!kj.public_key)
      throw new Error(kj.error||"Push server is not configured");
    const reg=await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    const wantedKey=urlB64ToUint8(kj.public_key);
    if(sub&&sub.options&&sub.options.applicationServerKey){
      const current=new Uint8Array(sub.options.applicationServerKey);
      const same=current.length===wantedKey.length
        &&current.every((v,i)=>v===wantedKey[i]);
      if(!same){ await sub.unsubscribe().catch(()=>{}); sub=null; }
    }
    if(!sub) sub=await reg.pushManager.subscribe({
      userVisibleOnly:true,applicationServerKey:wantedKey});
    await pushSyncSubscription(sub);
    pushState.subscribed=true;
    await pushServerStatus();
    toast("Push notifications are on — press Send test to try your phone",
      "success","Notifications on");
  }catch(e){
    toast(String(e.message||e),"error","Could not enable push");
  }
  pushState.busy=false; render();
}
async function pushDisable(){
  if(pushState.busy) return;
  pushState.busy=true; render();
  try{
    const sub=await pushCurrentSubscription();
    if(sub){
      await fetch("/api/v1/push/unsubscribe",{method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify({endpoint:sub.endpoint})}).catch(()=>{});
      await sub.unsubscribe().catch(()=>{});
    }
    pushState.subscribed=false;
    await pushServerStatus();
    toast("Push is off on this device","success","Notifications off");
  }catch(e){ toast(String(e.message||e),"error","Could not disable push"); }
  pushState.busy=false; render();
}
async function pushSendTest(btn){
  if(pushState.busy) return;
  pushState.busy=true; if(btn) btn.disabled=true;
  try{
    const r=await fetch("/api/v1/push/test",{method:"POST",
      headers:{"Content-Type":"application/json"},body:"{}"});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    if(j.sent>0)
      toast("Test notification sent to "+j.sent+" device(s) — "
        +"check your phone, Boss","success","Test sent");
    else
      toast("No device received it — enable push on this phone first, Boss",
        "warning","No subscription");
    await pushServerStatus();
  }catch(e){ toast(String(e.message||e),"error","Test not sent"); }
  pushState.busy=false; render();
}
function pushCardHtml(D){
  if(!D||D.principal_kind!=="owner") return "";
  if(!livePaused()&&!pushState.checked&&!pushState.busy&&!pushState.loading
     &&Date.now()>=(pushState.retryAt||0)){
    pushState.loading=true;
    pushServerStatus().then(async()=>{
      pushState.loading=false;
      try{ pushState.subscribed=!!await pushCurrentSubscription(); }
      catch(e){}
      if(parseRoute().page==="settings") render();
    });
  }
  const supported=pushSupported();
  const permission=typeof Notification!=="undefined"
    ?Notification.permission:"unsupported";
  const configured=pushState.status&&pushState.status.configured;
  const count=pushState.status?pushState.status.subscriptions:null;
  let stateLine;
  if(!supported)
    stateLine="Push cannot run in this browser — install the Adiba app "
      +"from Chrome and enable it there.";
  else if(permission==="denied")
    stateLine="Notifications are <b>blocked</b>. In browser/PWA settings, "
      +"open Notifications, choose <b>Allow</b>, then return, Boss.";
  else if(pushState.subscribed)
    stateLine="Push is <b>on</b> for this device. Important updates reach "
      +"your phone even when the app is closed.";
  else if(permission==="granted")
    stateLine="Permission is granted — press Enable to connect "
      +"this device.";
  else
    stateLine="Press Enable and the browser will ask — choose <b>Allow</b> "
      +"and notifications will reach this phone, even with the app closed.";
  return `<div class="card" style="margin-bottom:16px">
    <h2>${icon("bell")} Push notifications</h2>
    <p class="small">${stateLine}</p>
    <p class="small muted">Server: ${configured
      ?"ready · "+count+" device subscribed"
      :(pushState.checked?"not configured / unreachable"
        :"checking…")}
      · Login cookie: this app's cookie must be allowed, or the
      login will not hold (Chrome → Site settings → Cookies →
      Allow).</p>
    <p style="display:flex;gap:8px;flex-wrap:wrap">
      ${supported
        ?`<button class="btn" data-push-enable="1"
           ${pushState.busy?"disabled":""}>${pushState.subscribed
             ?"Re-enable notifications":"Enable notifications"}</button>`:""}
      ${pushState.subscribed
        ?`<button class="btn defer" data-push-disable="1"
           ${pushState.busy?"disabled":""}>Disable on this device</button>`:""}
      <button class="btn note" data-push-test="1"
        ${pushState.busy?"disabled":""}>Send test notification</button>
    </p></div>`;
}

/* ElevenLabs live voice key (Alex অনুমোদন 2026-12-06): owner
   Settings form থেকে key একবার HTTPS-এ backend-এ যায়, VPS secure
   file-এ (600) থাকে। মান browser-এ store/echo হয় না, chat-এ নয়। */
const voiceKeyState={configured:null,busy:false,checked:false,loading:false,error:"",notice:""};
async function voiceKeyStatus(){
  if(livePaused()||voiceKeyState.loading) return;
  voiceKeyState.loading=true;
  try{
    const r=await fetch("/api/v1/voice-calls/key-status");
    const j=await r.json().catch(()=>({}));
    voiceKeyState.configured=r.ok?!!j.configured:null;
  }catch(e){ voiceKeyState.configured=null; }
  voiceKeyState.checked=true; voiceKeyState.loading=false;
  if(parseRoute().page==="settings") render();
}
async function voiceKeySubmit(btn){
  if(voiceKeyState.busy) return;
  const inp=document.getElementById("voice-key-input");
  const conf=document.getElementById("voice-key-confirm");
  const value=inp?inp.value.trim():"";
  /* Validation ব্যর্থ হলে paste করা মান মুছবে না — Alex ঠিক করে
     আবার চেষ্টা করতে পারবেন। সফল save-এর পরই clear। */
  if(!value){ voiceKeyState.error="Key paste করুন বস — ঘরটা খালি।";
    voiceKeyState.notice=""; render(); return; }
  if(!conf||!conf.checked){
    voiceKeyState.error="নিচের confirm tick-টা দিন বস, তারপর save করুন।";
    voiceKeyState.notice=""; render(); return; }
  voiceKeyState.busy=true; voiceKeyState.error=""; voiceKeyState.notice="";
  if(btn){ btn.disabled=true; btn.textContent="যাচাই করে সংরক্ষণ হচ্ছে…"; }
  try{
    const r=await fetch("/api/v1/voice-calls/key-config",{method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({api_key:value,confirm:true})});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("HTTP "+r.status));
    voiceKeyState.configured=true;
    if(inp) inp.value="";
    voiceKeyState.notice="Live voice চালু — Test call দিয়ে Adiba-র সঙ্গে বাংলায় কথা বলুন বস।";
    toast(voiceKeyState.notice,"success","ElevenLabs key saved");
  }catch(e){
    voiceKeyState.error="Key saved হয়নি: "+String(e.message||e)
      +" Paste করা মান ঘরেই আছে — ঠিক করে আবার save করুন।";
    toast(voiceKeyState.error,"error","Key saved হয়নি");
  }
  voiceKeyState.busy=false; render();
}
function voiceKeyCardHtml(D){
  if(!D||D.principal_kind!=="owner") return "";
  if(!voiceKeyState.checked&&!voiceKeyState.loading) voiceKeyStatus();
  const configured=voiceKeyState.configured;
  const line=configured===true
    ?"Live voice <b>চালু</b> — Test call-এ Adiba বাংলায় কথা বলবেন (Niharika voice)। Key বদলাতে হলে নতুনটা বসান।"
    :configured===false
    ?"Live voice এখনো <b>বন্ধ</b> — ElevenLabs API key একবার এখানে বসালেই চালু হবে বস। Chat-এ key পাঠাবেন না।"
    :"অবস্থা যাচাই হচ্ছে…";
  const inp="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);font:inherit";
  return `<div class="card" style="margin-bottom:16px">
    <h2>${icon("bell")} Live voice — ElevenLabs (বাংলা)</h2>
    <p class="small">${line}</p>
    <p class="small muted">Key সরাসরি VPS-এর secure file-এ (600) যাবে,
      provider-এ যাচাইয়ের পর। এখানে দেখানো/store করা হয় না;
      Tier C সিদ্ধান্ত voice-এ approval নয়।</p>
    <p><label class="sr-only" for="voice-key-input">ElevenLabs API key</label><input id="voice-key-input" name="adiba-voice-provider-key"
      type="password" autocomplete="new-password" data-1p-ignore
      data-lpignore="true" data-bwignore data-form-type="other"
      autocapitalize="off" autocorrect="off" spellcheck="false"
      aria-label="ElevenLabs API key" style="${inp}"
      placeholder="ElevenLabs API key paste করুন"></p>
    ${voiceKeyState.error?`<p class="small" role="alert"
      style="color:#ff8a8a">${esc(voiceKeyState.error)}</p>`:""}
    ${voiceKeyState.notice?`<p class="small" role="status"
      style="color:#7ee2a8">${esc(voiceKeyState.notice)}</p>`:""}
    <p class="small"><label style="display:flex;gap:8px;align-items:center">
      <input id="voice-key-confirm" type="checkbox">
      নিশ্চিত — এই key VPS secure file-এ সংরক্ষণ হোক</label></p>
    <p><button class="btn" data-voice-key-save="1"
      ${voiceKeyState.busy?"disabled":""}>${voiceKeyState.busy
        ?"যাচাই করে সংরক্ষণ হচ্ছে…"
        :"Key সংরক্ষণ করে live voice চালু করুন"}</button></p>
  </div>`;
}

/* External watcher (Alex অনুমোদন 2026-12-06): Cloudflare Worker
   cron + ntfy push ($0)। Scoped CF token owner Settings form থেকে
   VPS secure file-এ (600), ElevenLabs pattern-এই; মান browser-এ
   store/echo হয় না, chat-এ নয়। ntfy topic শুধু owner reveal-এ,
   memory-তেই থাকে, Hide করলে মুছে যায়। */
const watcherState={cf:null,topicReady:null,busy:false,revealing:false,
  checked:false,loading:false,error:"",notice:"",topic:""};
async function watcherStatus(){
  if(livePaused()||watcherState.loading) return;
  watcherState.loading=true;
  try{
    const r=await fetch("/api/v1/watcher-config/status");
    const j=await r.json().catch(()=>({}));
    watcherState.cf=r.ok?!!j.cloudflare_configured:null;
    watcherState.topicReady=r.ok?!!j.ntfy_topic_configured:null;
  }catch(e){ watcherState.cf=null; watcherState.topicReady=null; }
  watcherState.checked=true; watcherState.loading=false;
  if(parseRoute().page==="settings") render();
}
async function watcherCfSubmit(btn){
  if(watcherState.busy) return;
  const inp=document.getElementById("watcher-cf-input");
  const conf=document.getElementById("watcher-cf-confirm");
  const value=inp?inp.value.trim():"";
  if(!value){ watcherState.error="Token paste করুন বস — ঘরটা খালি।";
    watcherState.notice=""; render(); return; }
  if(!conf||!conf.checked){
    watcherState.error="নিচের confirm tick-টা দিন বস, তারপর save করুন।";
    watcherState.notice=""; render(); return; }
  watcherState.busy=true; watcherState.error=""; watcherState.notice="";
  if(btn){ btn.disabled=true; btn.textContent="যাচাই করে সংরক্ষণ হচ্ছে…"; }
  try{
    const r=await fetch("/api/v1/watcher-config/cloudflare",{method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({api_token:value,confirm:true})});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("HTTP "+r.status));
    watcherState.cf=true;
    if(inp) inp.value="";
    watcherState.notice="Cloudflare token সংরক্ষিত — এখন DevOps watcher deploy করে test push পাঠাবে বস।";
    toast(watcherState.notice,"success","Watcher token saved");
  }catch(e){
    watcherState.error="Token saved হয়নি: "+String(e.message||e)
      +" Paste করা মান ঘরেই আছে — ঠিক করে আবার save করুন।";
    toast(watcherState.error,"error","Token saved হয়নি");
  }
  watcherState.busy=false; render();
}
async function watcherTopicReveal(btn){
  if(watcherState.revealing) return;
  watcherState.revealing=true; watcherState.error="";
  if(btn){ btn.disabled=true; btn.textContent="দেখানো হচ্ছে…"; }
  try{
    const r=await fetch("/api/v1/watcher-config/ntfy-topic",{method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({confirm:true})});
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("HTTP "+r.status));
    watcherState.topic=String(j.topic||"");
    watcherState.topicReady=true;
  }catch(e){
    watcherState.error="Topic দেখানো যায়নি: "+String(e.message||e);
    toast(watcherState.error,"error","ntfy topic");
  }
  watcherState.revealing=false; render();
}
function watcherCardHtml(D){
  if(!D||D.principal_kind!=="owner") return "";
  if(!watcherState.checked&&!watcherState.loading) watcherStatus();
  const line=watcherState.cf===true
    ?"Cloudflare token <b>সংরক্ষিত</b> — watcher deploy-এর জন্য প্রস্তুত। Token বদলাতে হলে নতুনটা বসান।"
    :watcherState.cf===false
    ?"দুই VPS একসঙ্গে down হলেও alert পেতে Cloudflare scoped token একবার এখানে বসান বস। Chat-এ token পাঠাবেন না।"
    :"অবস্থা যাচাই হচ্ছে…";
  const inp="width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);font:inherit";
  const topicBlock=watcherState.topic
    ?`<p class="small">ফোনে <b>ntfy</b> app install করে এই topic
        subscribe করুন বস (কারো সঙ্গে share নয়):</p>
      <p><label class="sr-only" for="watcher-ntfy-topic">ntfy topic</label><input id="watcher-ntfy-topic" readonly
        value="${esc(watcherState.topic)}" aria-label="ntfy topic"
        style="${inp}"></p>
      <p style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn note" data-watcher-topic-copy="1">Topic copy করুন</button>
        <button class="btn defer" data-watcher-topic-hide="1">Hide</button></p>`
    :`<p><button class="btn note" data-watcher-topic-reveal="1"
        ${watcherState.revealing?"disabled":""}>${watcherState.revealing
          ?"দেখানো হচ্ছে…":"ntfy topic দেখুন"}</button></p>`;
  return `<div class="card" style="margin-bottom:16px">
    <h2>${icon("bell")} External watcher — Cloudflare + ntfy</h2>
    <p class="small">${line}</p>
    <p class="small muted">Cloudflare-এ scoped token বানান:
      <b>Workers Scripts Edit</b> + <b>Workers KV Storage Edit</b>,
      শুধু নিজের account। Token সরাসরি VPS secure file-এ (600)
      যাবে, Cloudflare-এ যাচাইয়ের পর; এখানে দেখানো/store হয় না।</p>
    <p><label class="sr-only" for="watcher-cf-input">Cloudflare scoped API token</label><input id="watcher-cf-input" name="adiba-watcher-cf-token"
      type="password" autocomplete="new-password" data-1p-ignore
      data-lpignore="true" data-bwignore data-form-type="other"
      autocapitalize="off" autocorrect="off" spellcheck="false"
      aria-label="Cloudflare scoped API token" style="${inp}"
      placeholder="Cloudflare scoped token paste করুন"></p>
    ${watcherState.error?`<p class="small" role="alert"
      style="color:#ff8a8a">${esc(watcherState.error)}</p>`:""}
    ${watcherState.notice?`<p class="small" role="status"
      style="color:#7ee2a8">${esc(watcherState.notice)}</p>`:""}
    <p class="small"><label style="display:flex;gap:8px;align-items:center">
      <input id="watcher-cf-confirm" type="checkbox">
      নিশ্চিত — এই token VPS secure file-এ সংরক্ষণ হোক</label></p>
    <p><button class="btn" data-watcher-cf-save="1"
      ${watcherState.busy?"disabled":""}>${watcherState.busy
        ?"যাচাই করে সংরক্ষণ হচ্ছে…"
        :"Token সংরক্ষণ করুন"}</button></p>
    ${topicBlock}
  </div>`;
}

function pageSettings(D){
  return `<h1>${icon("settings")} Settings / Session</h1>
  <p class="sub">Login status and security details. Your password is never shown here.</p>
  ${tenantAdminHtml(D)}
  ${pushCardHtml(D)}
  ${voiceKeyCardHtml(D)}
  ${watcherCardHtml(D)}
  <div class="grid cols2eq">
    ${themeCardHtml()}
    ${deployCardHtml(D)}
    <div class="card"><h2>Session</h2>
      <p>${icon("check")} Logged in (HttpOnly cookie, 7 days).</p>
      <button class="btn defer" data-logout="1">Logout</button></div>
    <div class="card"><h2>Security architecture</h2>
      <ul class="small" style="padding-left:18px;margin:0">
        <li>Address: <b>board.junno.qzz.io</b> (Cloudflare proxied, Full SSL)</li>
        <li>Origin: Caddy → 127.0.0.1:8090 (API not on a public port)</li>
        <li>Auth: one owner email+password login (scrypt hash) +
            rate-limit — the same on browser, Android and Windows;
            data without auth returns 401</li>
        <li>Decision write: narrow DB function + audit; no trade path</li>
        <li>Password change: new credential file via Adiba/DevOps setup
            script on the VPS (the value never goes through chat);
            old sessions end automatically</li>
      </ul></div>
  </div>`;
}

/* ---------- Access page: token per agent + sharing grants (0014) ----------
   Alex owner session only (server enforces). Raw token is shown once
   after issue/rotate and kept only in memory until dismissed — never
   in localStorage, never re-fetched (DB holds the hash only). */
const accessState={data:null,error:"",loading:false,rawOnce:"",busy:false};
async function loadAccess(){
  if(livePaused()||accessState.loading||!state.authed) return;
  accessState.loading=true;
  try{
    const r=await fetch("/api/v1/access");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    accessState.data=j; accessState.error="";
  }catch(e){ accessState.error=String(e.message||e); }
  finally{ accessState.loading=false;
    if(parseRoute().page==="access") render(); }
}
async function accessPost(path,body){
  const r=await fetch(path,{method:"POST",
    headers:{"Content-Type":"application/json"},
    body:JSON.stringify(body)});
  const j=await r.json().catch(()=>({}));
  if(!r.ok) throw new Error(j.error||("http "+r.status));
  return j;
}
function accessDate(v){ return v?esc(String(v).slice(0,10)):"—"; }
function pageAccess(D){
  if(!accessState.data&&!accessState.loading) loadAccess();
  const head=`<h1>${icon("shield")} Access — Agent Tokens &amp; Sharing</h1>
  <p class="sub">One token per agent, scope-bound, revocable instantly.
  Sharing grants are your approval only: another agent sees exactly the
  granted table, read-only, until expiry or revoke. Raw tokens are
  shown once and never stored.</p>`;
  const A=accessState.data;
  if(!A) return head+`<div class="card"><h2>${accessState.error?
    "Access data unavailable":"Loading access registry…"}</h2>
    <p class="muted">${esc(accessState.error||"Reading tenants, agents, tokens and grants.")}</p>
    <button class="btn" data-access-refresh="1">${icon("refresh")} Try again</button></div>`;
  const tenants=A.tenants||[], agents=A.agents||[],
        tokens=A.tokens||[], grants=A.grants||[];
  const tenantOpts=sel=>tenants.map(t=>
    `<option value="${esc(t.slug)}"${t.slug===sel?" selected":""}>${esc(t.display_name)} (${esc(t.slug)})</option>`).join("");
  const agentOpts=agents.map(a=>
    `<option value="${esc(a.tenant_id)}|${esc(a.agent_key)}">${esc(a.tenant_id)} · ${esc(a.name)} (${esc(a.agent_key)})</option>`).join("");
  const scopeBoxes=(A.scope_catalog||[]).map(sc=>
    `<label class="small" style="display:inline-flex;gap:5px;align-items:center;margin:0 10px 6px 0">
      <input type="checkbox" data-access-scope="${esc(sc)}"${sc==="read:own"?" checked":""}> ${esc(sc)}</label>`).join("");
  const rawCard=accessState.rawOnce?`<div class="card" style="margin-bottom:16px;border:2px solid var(--royal,#1e2bd8)">
    <h2>New token — shown once</h2>
    <p class="small">Copy it now into a safe place. It will not be shown
    again; the database holds only its hash. Never paste it into chat.</p>
    <p><code id="access-raw" style="word-break:break-all">${esc(accessState.rawOnce)}</code></p>
    <button class="btn" data-access-copy="1">Copy token</button>
    <button class="btn defer" data-access-raw-close="1">I saved it — hide</button></div>`:"";
  const tokenRows=tokens.length?tokens.map(t=>`<tr>
    <td><b>${esc(t.label)}</b><div class="small muted">${esc(t.tenant_id)} · ${esc(t.agent_key)}</div></td>
    <td>${(t.scopes||[]).map(sc=>`<span class="pill team">${esc(sc)}</span>`).join(" ")}</td>
    <td><span class="pill ${t.status==="active"?"run":"blocked"}">${esc(t.status)}</span>
      <div class="small muted">expires ${accessDate(t.expires_at)} · last used ${accessDate(t.last_used_at)} · ${esc(t.rate_limit_per_min)}/min</div></td>
    <td>${t.status==="active"?`<button class="btn note" data-access-rotate="${esc(t.id)}">Rotate</button>
      <button class="btn defer" data-access-revoke="${esc(t.id)}">Revoke</button>`:
      `<span class="small muted">${esc(t.revoke_reason||"")}</span>`}</td></tr>`).join("")
    :`<tr><td colspan="4" class="muted">No agent tokens yet — issue the first one below.</td></tr>`;
  const grantRows=grants.length?grants.map(g=>{
    const active=!g.revoked_at&&new Date(g.expires_at)>new Date();
    return `<tr><td><b>${esc(g.grantor_tenant_id)} → ${esc(g.grantee_tenant_id)}</b>
      <div class="small muted">${esc(g.reason||"")}</div></td>
    <td><span class="pill team">${esc(g.scope_table)}</span> ${esc(g.access_level)}</td>
    <td><span class="pill ${active?"run":"blocked"}">${active?"active":(g.revoked_at?"revoked":"expired")}</span>
      <div class="small muted">until ${accessDate(g.expires_at)} · approved by ${esc(g.approved_by)}</div></td>
    <td>${active?`<button class="btn defer" data-access-grant-revoke="${esc(g.id)}">Revoke</button>`:""}</td></tr>`;}).join("")
    :`<tr><td colspan="4" class="muted">No sharing grants — every tenant is fully walled off.</td></tr>`;
  const inp="width:100%;padding:9px 11px;border-radius:10px;border:1px solid var(--line);background:transparent;color:var(--ink);font:inherit";
  return head+rawCard+`
  <div class="card" style="margin-bottom:16px"><h2>Agent tokens (${tokens.filter(t=>t.status==="active").length} active)</h2>
    <table><thead><tr><th>Token</th><th>Scopes</th><th>Status</th><th></th></tr></thead>
    <tbody>${tokenRows}</tbody></table></div>
  <div class="grid cols2eq">
    <div class="card"><h2>Issue token</h2>
      <p class="small muted"><label for="access-agent">Agent</label></p>
      <select id="access-agent" style="${inp}">${agentOpts}</select>
      <p class="small muted"><label for="access-label">Label</label></p>
      <input id="access-label" style="${inp}" placeholder="e.g. Brother agent — read only">
      <p class="small muted">Scopes</p><div>${scopeBoxes}</div>
      <p class="small muted">read:all and admin:access are Alex-owner
      only and cannot be issued to an agent token. task:delegate,
      brain:write-inbox and device:control are reserved until their
      Step 5/6 endpoints exist.</p>
      <div style="display:flex;gap:8px">
        <span style="flex:1"><label class="small muted" for="access-days">Expiry (days, max 366)</label>
        <input id="access-days" type="number" value="90" min="1" max="366" style="${inp}"></span>
        <span style="flex:1"><label class="small muted" for="access-rate">Rate limit /min</label>
        <input id="access-rate" type="number" value="120" min="1" max="10000" style="${inp}"></span></div>
      <p><button class="btn" data-access-issue="1" ${accessState.busy?"disabled":""}>Issue token</button></p></div>
    <div class="card"><h2>Sharing grant (your approval)</h2>
      <div style="display:flex;gap:8px">
        <span style="flex:1"><label class="small muted" for="grant-from">Grantor (whose data)</label>
        <select id="grant-from" style="${inp}">${tenantOpts("adiba")}</select></span>
        <span style="flex:1"><label class="small muted" for="grant-to">Grantee (who may read)</label>
        <select id="grant-to" style="${inp}">${tenantOpts("")}</select></span></div>
      <div style="display:flex;gap:8px;margin-top:8px">
        <span style="flex:1"><label class="small muted" for="grant-table">Table scope</label>
        <select id="grant-table" style="${inp}">${(A.grant_scope_tables||[]).map(t=>
          `<option value="${esc(t)}"${t==="tasks"?" selected":""}>${esc(t)}</option>`).join("")}</select>
</span>
        <span style="flex:1"><label class="small muted" for="grant-level">Access level</label>
        <select id="grant-level" style="${inp}">${(A.grant_access_levels||[]).map(l=>
          `<option value="${esc(l)}">${esc(l)}</option>`).join("")}</select></span>
        <span style="flex:1"><label class="small muted" for="grant-days">Days</label>
        <input id="grant-days" type="number" value="30" min="1" max="366" style="${inp}"></span></div>
      <p class="small muted"><label for="grant-reason">Reason (required, audited)</label></p>
      <input id="grant-reason" style="${inp}" placeholder="Why is this sharing approved?">
      <p><button class="btn" data-access-grant="1" ${accessState.busy?"disabled":""}>Approve grant</button></p>
      <p class="small muted">Read-only always. Writing through a grant is
      impossible in the database. Revoke takes effect immediately.</p></div>
  </div>
  <div class="card" style="margin-top:16px"><h2>Sharing grants</h2>
    <table><thead><tr><th>Grant</th><th>Scope</th><th>Status</th><th></th></tr></thead>
    <tbody>${grantRows}</tbody></table></div>`;
}

function pageSearch(D,q){
  q=(q||"").trim().toLowerCase();
  if(!q) return `<h1>${icon("search")} Search</h1><p class="sub">Type in the search box above — tasks, decisions and blockers are searchable.</p>`;
  const hit=s=>String(s||"").toLowerCase().includes(q);
  const tasks=(D.tasks||[]).filter(t=>hit(t.title)||hit(t.task_key)||hit(teamNameOf(t))||hit(displayTeamName(teamNameOf(t)))||hit(t.description));
  const decs=(D.decision_requests||[]).filter(r=>hit(r.title)||hit(r.context));
  const blks=(D.blockers||[]).filter(b=>hit(b.title)||hit(b.reason));
  return `<h1>${icon("search")} Search: “${esc(q)}”</h1>
  <p class="sub">tasks ${tasks.length} · decisions ${decs.length} · blockers ${blks.length}</p>
  <div class="card" style="margin-bottom:16px"><h2>Tasks</h2>${taskTable(tasks)}</div>
  ${decs.length?`<div class="card" style="margin-bottom:16px"><h2>Decision</h2>
    ${decs.map(r=>`<p><a href="#/decisions"><b>${esc(r.title)}</b></a>
    <span class="pill team">${esc(r.status)}</span></p>`).join("")}</div>`:""}
  ${blks.length?`<div class="card"><h2>Blocker</h2>
    ${blks.map(b=>`<p><b>${esc(b.title)}</b> <span class="pill blocked">${esc(b.status)}</span></p>`).join("")}</div>`:""}`;
}


/* ---------- Evidence search + Performance (Alex 2026-12-05 ~15:54) ----------
   Backend: GET /api/v1/evidence/search (read:own, RLS FTS) +
   GET /api/v1/metrics/performance (owner-only). UI শুধু দেখায় —
   tenant gate server-এ; অন্য tenant view-তে performance card নেই। */
const evidenceState={q:"",items:null,error:"",loading:false,searched:"",
  perf:null,perfError:"",perfLoading:false,perfAt:0};
async function runEvidenceSearch(q){
  q=String(q||"").trim();
  if(!q||evidenceState.loading) return;
  evidenceState.loading=true; evidenceState.error="";
  try{
    const r=await fetch("/api/v1/evidence/search?q="+
      encodeURIComponent(q)+"&tenant="+
      encodeURIComponent(state.tenantView)+"&limit=30");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    evidenceState.items=j.items||[]; evidenceState.searched=q;
  }catch(e){ evidenceState.error=String(e.message||e);
    evidenceState.items=null; }
  finally{ evidenceState.loading=false;
    if(parseRoute().page==="evidence") render(); }
}
async function loadPerformance(force){
  if(livePaused()||evidenceState.perfLoading||!state.authed) return;
  if(evidenceState.perf&&!force&&
     Date.now()-evidenceState.perfAt<30000) return;
  evidenceState.perfLoading=true;
  try{
    const r=await fetch("/api/v1/metrics/performance");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    evidenceState.perf=j; evidenceState.perfError="";
    evidenceState.perfAt=Date.now();
  }catch(e){ evidenceState.perfError=String(e.message||e); }
  finally{ evidenceState.perfLoading=false;
    if(parseRoute().page==="evidence") render(); }
}
function perfMs(v){ return v===null||v===undefined?"—":
  (Math.round(Number(v)*10)/10)+" ms"; }
function performanceCardHtml(D){
  if(!D||D.principal_kind!=="owner")
    return `<div class="card"><h2>${icon("chart")} Performance</h2>
      <p class="muted">Owner-only — performance metrics are not
      shown in this view.</p></div>`;
  if(!evidenceState.perf&&!evidenceState.perfLoading) loadPerformance();
  const P=evidenceState.perf;
  const head=`<div class="card"><h2>${icon("chart")} Performance
    <button class="btn small" data-perf-refresh="1"
      ${evidenceState.perfLoading?"disabled":""}>${icon("refresh")}
      ${evidenceState.perfLoading?"Loading…":"Refresh"}</button></h2>`;
  if(!P) return head+`<p class="muted">${esc(evidenceState.perfError||
    "Reading endpoint p95, pool and database stats…")}</p></div>`;
  const routes=(P.routes||[]).slice()
    .sort((a,b)=>(b.p95_ms||0)-(a.p95_ms||0)).slice(0,12);
  const pool=P.pool||{};
  const jobs=P.background_jobs||{};
  const summary=P.tenant_overview_summary||{};
  const queries=((P.pg_stat_statements||{}).queries||[]).slice(0,8);
  const worst=routes.length?routes[0]:null;
  return head+`
    <div class="grid kpis" style="margin-bottom:12px">
      <div class="card kpi"><div class="lbl">Slowest route p95</div>
        <div class="num">${worst?perfMs(worst.p95_ms):"—"}</div>
        <div class="delta">${worst?esc(worst.route):"no samples yet"}</div></div>
      <div class="card kpi"><div class="lbl">Pool connects</div>
        <div class="num">${pool.pool_connects??"—"}</div>
        <div class="delta">direct ${pool.direct_connects??"—"} ·
        fallbacks ${pool.pool_fallbacks??"—"}</div></div>
      <div class="card kpi"><div class="lbl">Background jobs</div>
        <div class="num">${Object.values(jobs).reduce((a,b)=>a+Number(b||0),0)}</div>
        <div class="delta">${Object.entries(jobs)
          .map(([k,v])=>esc(k)+" "+esc(v)).join(" · ")||"none"}</div></div>
      <div class="card kpi"><div class="lbl">Overview summary</div>
        <div class="num">${summary.rows??"—"}</div>
        <div class="delta">refreshed ${summary.refreshed_at?
          esc(ago(summary.refreshed_at)):"—"}</div></div>
    </div>
    <h3>Endpoint latency (p50 / p95 / p99)</h3>
    ${routes.length?`<table><thead><tr><th>Route</th><th>Count</th>
      <th>Errors</th><th>p50</th><th>p95</th><th>p99</th><th>Max</th></tr>
      </thead><tbody>${routes.map(r=>`<tr>
        <td><code>${esc(r.route)}</code></td><td>${r.count}</td>
        <td>${r.errors}</td><td>${perfMs(r.p50_ms)}</td>
        <td><b>${perfMs(r.p95_ms)}</b></td><td>${perfMs(r.p99_ms)}</td>
        <td>${perfMs(r.max_ms)}</td></tr>`).join("")}</tbody></table>`
      :`<p class="muted">No request samples yet in this process.</p>`}
    <h3 style="margin-top:16px">Top database queries
      (pg_stat_statements)</h3>
    ${queries.length?`<table><thead><tr><th>Calls</th><th>Mean</th>
      <th>Max</th><th>Total</th><th>Query</th></tr></thead><tbody>
      ${queries.map(q=>`<tr><td>${q.calls}</td>
        <td>${perfMs(q.mean_exec_time_ms)}</td>
        <td>${perfMs(q.max_exec_time_ms)}</td>
        <td>${perfMs(q.total_exec_time_ms)}</td>
        <td><code class="perf-query">${esc(String(q.query||"")
          .replace(/\s+/g," ").slice(0,160))}</code></td></tr>`).join("")}
      </tbody></table>`
      :`<p class="muted">No query stats yet.</p>`}
    <p class="small muted">Owner-only metrics · updated
      ${evidenceState.perfAt?esc(new Date(evidenceState.perfAt)
        .toLocaleTimeString()):"—"}</p></div>`;
}
function evidenceStateForTest(patch){ Object.assign(evidenceState,patch||{});
  return evidenceState; }

function evidenceRegistryCard(D){
  const r=D.evidence_registry; if(!r) return "";
  const teams=(r.by_team||[]).slice(0,8).map(t=>
    `<div class="rowflex" style="justify-content:space-between"><span>${esc(t.team)}</span><b>${esc(t.with_evidence)}/${esc(t.done)} (${t.coverage_pct===null?"—":esc(t.coverage_pct)+"%"})</b></div>`).join("");
  const missing=(r.missing||[]).slice(0,8).map(m=>
    `<p class="small muted">${esc(m.task_key||"")} — ${esc(m.title||"")}</p>`).join("");
  return `<div class="card" style="margin-bottom:16px"><h2>${icon("receipt")} Evidence registry</h2>
    <p class="small">Coverage <b>${r.coverage_pct===null?"—":esc(r.coverage_pct)+"%"}</b>
    (${esc(r.with_evidence)}/${esc(r.done_total)} done) · missing ${esc(r.missing_total)}
    · broken ${esc(r.broken_total)} · duplicate refs ${esc(r.duplicate_ref_total)}</p>
    ${teams}${missing?`<h3>Missing evidence</h3>${missing}`:""}</div>`;
}
function pageEvidence(D){
  const items=evidenceState.items;
  const results=evidenceState.loading
    ?`<p class="muted">Searching evidence…</p>`
    :evidenceState.error
    ?`<p class="muted">${esc(evidenceState.error)}</p>`
    :items===null
    ?`<p class="muted">Search tasks, decisions, blockers, rules and
      other recorded evidence. Results stay inside the selected
      tenant view (RLS).</p>`
    :items.length
    ?items.map(it=>`<div class="evidence-hit">
        <p><b>${esc(it.title||it.source_key||"Untitled")}</b>
        <span class="pill team">${esc(it.source_type||"evidence")}</span>
        ${tenantBadge(it)}
        <span class="small muted">${it.updated_at?
          esc(ago(it.updated_at)):""}</span></p>
        ${it.snippet?`<p class="small">${esc(it.snippet)}</p>`:""}
        <p class="small muted"><code>${esc(it.evidence_ref||
          it.source_key||"")}</code></p></div>`).join("")
    :`<p class="muted">No evidence found for
      “${esc(evidenceState.searched)}” in this view.</p>`;
  return `<h1>${icon("search")} Evidence &amp; Performance</h1>
  <p class="sub">Full-text evidence search across the system record,
  plus live backend performance — endpoint p95, connection pool,
  job queue and top database queries.</p>
  <div class="card" style="margin-bottom:16px">
    <h2>${icon("search")} Evidence search</h2>
    <label class="search evidence-search">${icon("search")}
      <input id="evidence-q" type="search"
        placeholder="Search evidence… (Enter)"
        value="${esc(evidenceState.q)}"
        aria-label="Evidence search"></label>
    <p><button class="btn" data-evidence-search="1"
      ${evidenceState.loading?"disabled":""}>
      ${evidenceState.loading?"Searching…":"Search"}</button></p>
    <div class="evidence-results">${results}</div>
  </div>
  ${evidenceRegistryCard(D)}
  ${performanceCardHtml(D)}`;
}

/* ---------- KPI page (Alex 2026-12-06; API ধাপ ১ live) ----------
   Backend: GET /api/v1/kpi?period=today|week|month|all&tenant=
   (read:own, RLS)। UI শুধু দেখায় — invented সংখ্যা নয়, missing
   হলে —; n<5 হলে low_sample badge, ranking দাবি নয় (rubric v1)।
   SSE event-এ scheduleRefetch থেকে reload (২০s throttle),
   period/tenant বদলালে সঙ্গে সঙ্গে। */
const KPI_PERIODS=[["today","Today"],["week","This week"],
  ["month","This month"],["all","All time"]];
const kpiState={period:"week",data:null,error:"",loading:false,
  at:0,attemptAt:0,tenant:"",loadedPeriod:""};
async function loadKpi(force){
  if(livePaused()||kpiState.loading||!state.authed) return;
  const tenant=state.tenantView||"adiba";
  if(!force&&kpiState.data&&kpiState.tenant===tenant&&
     kpiState.loadedPeriod===kpiState.period&&
     Date.now()-kpiState.at<20000) return;
  /* Error অবস্থায় render loop-এ বারবার fetch নয় — attempt-এর
     ২০s-এর মধ্যে আবার চেষ্টা নয় (force/period বদল ছাড়া)। */
  if(!force&&kpiState.error&&
     Date.now()-kpiState.attemptAt<20000) return;
  kpiState.loading=true; kpiState.attemptAt=Date.now();
  kpiState.tenant=tenant;
  const period=kpiState.period;
  try{
    const r=await fetch("/api/v1/kpi?period="+
      encodeURIComponent(period)+"&tenant="+
      encodeURIComponent(tenant));
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    /* Period/tenant বদলে গেলে পুরনো উত্তর বসানো নয়। */
    if(period===kpiState.period&&
       tenant===(state.tenantView||"adiba")){
      kpiState.data=j; kpiState.error=""; kpiState.at=Date.now();
      kpiState.tenant=tenant; kpiState.loadedPeriod=period;
    }
  }catch(e){ kpiState.error=String(e.message||e); }
  finally{ kpiState.loading=false;
    if(typeof location!=="undefined"&&parseRoute().page==="kpi")
      render(); }
}
function kpiStateForTest(patch){ Object.assign(kpiState,patch||{});
  return kpiState; }
function kpiNum(v,digits){
  if(v===null||v===undefined||!Number.isFinite(Number(v))) return "—";
  const n=Number(v);
  return digits===undefined?String(Math.round(n))
    :n.toFixed(digits).replace(/\.?0+$/,"");
}
function kpiPct(v){
  return v===null||v===undefined?"—":Math.round(Number(v)*100)+"%";
}
function kpiDur(sec){
  if(sec===null||sec===undefined||!Number.isFinite(Number(sec)))
    return "—";
  const s=Number(sec);
  if(s<90) return Math.round(s)+"s";
  if(s<3600) return Math.round(s/60)+"m";
  if(s<172800) return (Math.round(s/360)/10)+"h";
  return (Math.round(s/8640)/10)+"d";
}
function kpiLowBadge(sc){
  if(!sc||!sc.n) return '<span class="pill parked">no score yet</span>';
  return sc.low_sample
    ?`<span class="pill wait" title="Fewer than 5 scored tasks — not a ranking">low sample · n=${sc.n}</span>`
    :`<span class="pill done">n=${sc.n}</span>`;
}
function kpiDims(sc){
  const d=(sc&&sc.dimensions)||{};
  const cell=v=>v===null||v===undefined?"—":Number(v).toFixed(1);
  return ["quality","accuracy","speed","rework","improvement"]
    .map(k=>cell(d[k])).join(" / ");
}
function kpiRowHtml(r){
  const sc=r.score||{};
  return `<tr>
    <td><b>${esc(r.name)}</b>${sc.red_line_count?
      ` <span class="pill blocked">red line ${sc.red_line_count}</span>`:""}</td>
    <td>${kpiNum(r.completed)}</td>
    <td>${kpiNum(r.running)}${r.stale?
      ` <span class="pill blocked">${r.stale} stale</span>`:""}</td>
    <td>${kpiPct(r.evidence_rate)}<span class="small muted">
      (${kpiNum(r.evidence_count)}/${kpiNum(r.completed)})</span></td>
    <td>${kpiDur(r.duration&&r.duration.median_seconds)}
      <span class="small muted">p90 ${kpiDur(r.duration&&r.duration.p90_seconds)}</span></td>
    <td>${r.rework_rate===null||r.rework_rate===undefined?"—"
      :kpiPct(r.rework_rate)+`<span class="small muted"> (n=${kpiNum(r.rework_basis_n)})</span>`}</td>
    <td><b>${sc.weighted_avg===null||sc.weighted_avg===undefined
      ?"—":kpiNum(sc.weighted_avg,1)}</b>
      <span class="small muted">avg ${sc.simple_avg===null||
        sc.simple_avg===undefined?"—":kpiNum(sc.simple_avg,1)}</span></td>
    <td class="kpi-dims">${kpiDims(sc)}</td>
    <td>${kpiLowBadge(sc)}</td></tr>`;
}
function kpiTableHtml(title,rows,emptyNote){
  const head=`<div class="card kpi-card"><h2>${icon("chart")} ${esc(title)}</h2>`;
  if(!rows||!rows.length)
    return head+`<p class="muted">${esc(emptyNote)}</p></div>`;
  return head+`<div class="kpi-table-wrap"><table class="kpi-table">
    <thead><tr><th>Name</th><th>Completed</th><th>Running</th>
    <th>Evidence rate</th><th>Duration median</th><th>Rework</th>
    <th>Score /100</th><th>Q / A / S / R / I</th><th>Sample</th>
    </tr></thead><tbody>${rows.map(kpiRowHtml).join("")}</tbody>
    </table></div>
    <p class="small muted">Score = difficulty-weighted average ·
    Q Quality 30 · A Accuracy 25 · S Speed 15 · R Rework 15 ·
    I Improvement 15 (anchors 0–5). n&lt;5 is a low sample —
    shown for visibility, never a ranking.</p></div>`;
}
function pageKpi(D){
  const tenant=state.tenantView||"adiba";
  if(state.authed&&(!kpiState.data||kpiState.tenant!==tenant||
     kpiState.loadedPeriod!==kpiState.period))
    loadKpi(kpiState.tenant!==tenant);
  const periodBtns=KPI_PERIODS.map(([key,label])=>
    `<button class="kpi-period${kpiState.period===key?" on":""}"
      data-kpi-period="${key}" aria-pressed="${kpiState.period===key}"
      ${kpiState.loading?"disabled":""}>${label}</button>`).join("");
  const head=`<h1>${icon("target")} KPI — Team &amp; Agent Performance</h1>
  <p class="sub">Completed work, evidence, speed and Monitoring
  scores (rubric v1, maker–checker) — live from the board database.
  Unscored work is shown honestly, never counted as zero.</p>
  <div class="kpi-controls" role="group" aria-label="KPI period">
    ${periodBtns}
    <button class="btn small" data-kpi-refresh="1"
      ${kpiState.loading?"disabled":""}>${icon("refresh")}
      ${kpiState.loading?"Loading…":"Refresh"}</button>
    ${kpiState.at?`<span class="small muted">updated ${
      esc(new Date(kpiState.at).toLocaleTimeString())} ·
      Asia/Dhaka period</span>`:""}
  </div>`;
  const P=kpiState.data;
  if(!P) return head+`<div class="card"><p class="muted">${
    esc(kpiState.error
      ?"KPI data unavailable: "+kpiState.error
      :"Reading KPI from the board database…")}</p></div>`;
  const t=P.totals||{}, sc=t.score||{}, top=P.top||{};
  const topLine=(label,item,fmt)=>item
    ?`<p><span class="muted">${label}:</span> <b>${
        esc((item.names||[]).join(", "))}</b> ${fmt(item)}${
        item.low_sample?' <span class="pill wait">low sample</span>':""}${
        item.tie?' <span class="pill team">tie</span>':""}</p>`
    :`<p><span class="muted">${label}:</span> —</p>`;
  const recent=(P.recent_scores||[]).slice(0,15);
  const defs=P.definitions||{};
  return head+`
  ${kpiState.error?`<div class="card kpi-warn"><p class="small">
    Refresh failed (${esc(kpiState.error)}) — showing the last
    good data, not invented numbers.</p></div>`:""}
  ${P.truncated?`<div class="card kpi-warn"><p class="small">
    Data truncated at the server limit — totals may undercount.</p></div>`:""}
  <div class="grid kpis">
    <div class="card kpi"><div class="lbl">Completed (period)</div>
      <div class="num">${kpiNum(t.completed)}</div>
      <div class="delta">scored ${kpiNum(t.scored_completed)} ·
      unscored ${kpiNum(t.unscored_completed)}</div></div>
    <div class="card kpi"><div class="lbl">Active now (running + verification)</div>
      <div class="num">${kpiNum(t.running)}</div>
      <div class="delta">running ${kpiNum(t.running_only)} ·
      verification ${kpiNum(t.verification)} · open ${
        kpiNum(t.open)} · stale ${kpiNum(t.stale)} (30m+)</div></div>
    <div class="card kpi"><div class="lbl">Weighted score /100</div>
      <div class="num">${sc.weighted_avg===null||
        sc.weighted_avg===undefined?"—":kpiNum(sc.weighted_avg,1)}</div>
      <div class="delta">${kpiLowBadge(sc)} scored in period ${
        kpiNum(t.scored_in_period)}</div></div>
    <div class="card kpi"><div class="lbl">Unscored completed</div>
      <div class="num">${kpiNum(t.unscored_completed)}</div>
      <div class="delta">Monitoring scoring queue — evidence-based,
      never invented</div></div>
  </div>
  ${kpiAnalyticsHtml(D)}
  <div class="card kpi-card"><h2>${icon("target")} Highlights</h2>
    ${topLine("Most completed",top.most_work,
      i=>"· "+kpiNum(i.completed)+" tasks")}
    ${topLine("Best score",top.best_score,
      i=>"· "+kpiNum(i.value,1)+"/100")}
    ${topLine("Best quality anchor",top.best_quality,
      i=>"· "+kpiNum(i.value,1)+"/5")}
    <p class="small muted">Highlights carry the low-sample flag
    while scored n is small — visibility, not a ranking or a
    punishment list.</p></div>
  ${kpiTableHtml("Teams",P.teams,
    "No team activity in this period yet.")}
  ${kpiTableHtml("Agents",P.agents,
    "No named-agent activity yet — dispatch records the agent on " +
    "newer tasks, so this table fills in over time.")}
  <div class="card kpi-card"><h2>${icon("receipt")} Recent scores</h2>
    ${recent.length?recent.map(s=>`<div class="kpi-score-row">
      <p><b>${kpiNum(s.total_score,1)}/100</b>
      <span class="pill team">${esc(s.team||"—")}</span>
      ${s.red_line?'<span class="pill blocked">red line · cap 40</span>':""}
      <code>${esc(s.task_key||"")}</code>
      <span class="small muted">Q${esc(s.quality)} A${esc(s.accuracy)}
      S${esc(s.speed)} R${esc(s.rework)} I${esc(s.improvement)} ·
      ${esc(s.difficulty||"")} · scorer ${esc(s.scorer||"—")}${
      s.created_at?" · "+esc(ago(s.created_at)):""}</span></p>
      ${s.reason?`<p class="small">${esc(s.reason)}</p>`:""}
      ${s.evidence?`<p class="small muted"><code>${
        esc(s.evidence)}</code></p>`:""}</div>`).join("")
    :`<p class="muted">No scores recorded in this view yet.</p>`}
  </div>
  <div class="card kpi-card"><h2>${icon("book")} How to read this</h2>
    ${Object.entries(defs).map(([k,v])=>
      `<p class="small"><b>${esc(k)}:</b> ${esc(v)}</p>`).join("")}
    <p class="small muted">Data quality: unknown team ${kpiNum((P.data_quality||{}).unknown_team_tasks)} · unknown agent ${kpiNum((P.data_quality||{}).unknown_agent_tasks)} · completed without timestamp ${kpiNum((P.data_quality||{}).completed_without_completed_at)}. Missing data stays missing — it is never filled in.</p></div>`;
}

/* ---------- project pages (second menu tab) ---------- */
const PROJECT_TABS=[
  {key:"overview",label:""+icon("home")+" Overview"},
  {key:"tasks",label:""+icon("kanban")+" Tasks"},
  {key:"rules",label:""+icon("scroll")+" Rules / Spec",mentorOnly:true},
  {key:"backtest",label:""+icon("flask")+" Backtest",mentorOnly:true},
  {key:"journal",label:""+icon("book")+" Journal",mentorOnly:true},
  {key:"finance",label:""+icon("wallet")+" Finance"},
  {key:"decisions",label:""+icon("scale")+" Decisions"},
  {key:"blockers",label:""+icon("ban")+" Blockers"},
  {key:"activity",label:""+icon("link")+" Activity"}
];
/* Project Development / Management page (Alex 2026-12-05 ~16:11):
   Mentor clone Engine-গুলোর goal, roadmap, task list, % complete,
   বাকি কাজ আর automated সুপারিশ — সব live payload থেকে, SSE-তে
   নিজে update হয়। System bucket এখানে project নয়। */
function roadmapStepperHtml(sum){
  if(sum.stageIdx<0)
    return `<p class="small muted">Roadmap stage UNKNOWN — the gate
      tracker has no stage recorded, so no position is invented.</p>`;
  return `<ol class="roadmap-steps">${ROADMAP_STAGES.map((s,i)=>{
    const cls=i<sum.stageIdx?"done":i===sum.stageIdx?"current":"todo";
    const mark=i<sum.stageIdx?"✓":String(i+1);
    return `<li class="rm-step ${cls}"><span class="rm-dot">${mark}</span>
      <span class="rm-label">${esc(s.label)}${i===sum.stageIdx?
        ' <span class="pill verify">You are here</span>':""}</span></li>`;
  }).join("")}</ol>`;
}
function projectTaskGroupsHtml(sum){
  const order=["চলছে","verification","অনুমোদন-অপেক্ষা","blocked",
    "planning","পাওয়া","parked","সম্পন্ন"];
  const groups=order.map(st=>[st,sum.tasks.filter(t=>t.status===st)])
    .filter(([,ts])=>ts.length);
  if(!groups.length)
    return emptyState("No tasks yet","No board tasks in this Mentor space.");
  return groups.map(([st,ts])=>`<div class="pm-task-group">
    <h3>${statusPill(st)} <span class="muted">${ts.length} tasks</span></h3>
    ${ts.map(t=>`<div class="pm-task" data-task="${esc(t.task_key)}"
        role="button" tabindex="0">
      <div class="pm-task-main"><b>${esc(t.title)}</b>
        ${isStaleTask(t)?staleFlag(t):""}${isSpawnLessTask(t)?spawnFlag(t):""}
        <div class="small muted">${esc(t.assignee_agent||displayTeamName(teamNameOf(t)))} ·
          updated ${ago(t.updated_at)}${t.gate&&t.gate!=="none"?
          " · "+(t.gate==="mama"?"Mama gate":"Tier C · Alex")+
          " · receipt "+num(t.receipts):""}</div></div>
      <div class="pm-task-prog">${bar(t.progress_pct,
        t.status==="blocked"?"red":t.status==="সম্পন্ন"?"green":"")}
        <span class="small muted">${num(t.progress_pct)}%</span>
        <div>${stopwatchHtml(t)}</div></div>
    </div>`).join("")}</div>`).join("");
}
/* Project Next Steps (Alex 2026-12-05 রাত; planning
   PROJECT-NEXT-STEPS-SECTION-PLANNING-2026-12-05.md): Roadmap
   Overview-এর ঠিক পরে project-wise (Mentor 01/02/03) next steps।
   Research → Analysis → Planning automatic pipeline একটার পর একটা,
   Ready হলে Alex dispatch; discuss = chat drawer-এ context draft
   (Alex নিজে send করেন, system Alex সেজে message পাঠায় না);
   completed item মূল list থেকে অদৃশ্য, collapsed history-তে থাকে।
   Data: GET /api/v1/projects/next-steps (0028)। State DOM-এর বাইরে
   nextStepsState-এ, SSE re-render-এ হারায় না। */
const nextStepsState={data:null,loading:false,error:"",loadedAt:0,
  errorAt:0,dispatching:{},dispatched:{},showCompleted:{}};
function nextStepsStateForTest(patch){
  Object.assign(nextStepsState,patch||{}); return nextStepsState; }
async function loadNextSteps(force){
  if(livePaused()||typeof fetch==="undefined"||!state.authed||nextStepsState.loading)
    return;
  const now=Date.now();
  if(!force&&nextStepsState.data&&now-nextStepsState.loadedAt<15000)
    return;
  if(!force&&nextStepsState.error&&now-nextStepsState.errorAt<15000)
    return;
  nextStepsState.loading=true;
  try{
    const r=await fetch("/api/v1/projects/next-steps");
    const j=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.error||("http "+r.status));
    nextStepsState.data=j; nextStepsState.error="";
    nextStepsState.loadedAt=Date.now();
    for(const proj of j.projects||[])
      for(const it of proj.items||[])
        /* 0054: Ready item-এরও linked board task থাকে (canonical
           is_ready) — শুধু dispatched/running-ই Working। */
        if(it.board_task_key&&
           ["dispatched","running"].includes(it.stage))
          nextStepsState.dispatched[it.key]=
            {board_task_key:it.board_task_key,stage:it.stage};
  }catch(e){ nextStepsState.error=String(e.message||e);
    nextStepsState.errorAt=Date.now(); }
  finally{ nextStepsState.loading=false;
    if(typeof location!=="undefined"&&parseRoute().page==="projects")
      render(); }
}
const NEXT_STAGE_META={
  queued:{label:"Queued",cls:"parked"},
  research:{label:"Research",cls:"plan"},
  analysis:{label:"Analysis",cls:"plan"},
  planning:{label:"Planning",cls:"verify"},
  ready:{label:"Ready",cls:"done"},
  dispatched:{label:"Dispatched",cls:"verify"},
  running:{label:"Running",cls:"run"},
  blocked:{label:"Blocked",cls:"blocked"},
  parked:{label:"Parked",cls:"parked"},
  done:{label:"Done",cls:"done"}};
function nextStagePill(item){
  const board=item.board_status||"";
  if(item.stage==="running"&&board==="blocked")
    return `<span class="pill blocked">Blocked on board</span>`;
  const m=NEXT_STAGE_META[item.stage]||{label:item.stage||"Planned",
    cls:"wait"};
  const extra=(item.stage==="dispatched"||item.stage==="running")&&board
    ?" · "+(STATUS_META[board]?STATUS_META[board].label:board):"";
  return `<span class="pill ${m.cls}">${esc(m.label+extra)}</span>`;
}
function nextStepDispatchHtml(item,D){
  const key=String(item.key||"");
  const local=nextStepsState.dispatched[key];
  const boardKey=(local&&local.board_task_key)||item.board_task_key||"";
  /* 0054: Ready item-এর board task থাকা মানেই dispatched নয় —
     একই canonical Ready task dispatch-এ চলবে। */
  if(local||["dispatched","running"].includes(item.stage))
    return `<span class="goal-dispatch-done">
      <button class="btn goal-btn is-dispatched" disabled
        aria-disabled="true">${icon("check")} Dispatched ✓</button>
      ${boardKey?`<span class="goal-board-key" title="Board task">${esc(boardKey)}</span>`:""}
      </span>`;
  const busy=!!nextStepsState.dispatching[key];
  const locked=isReadOnlyView()||
    (D&&D.principal_kind&&D.principal_kind!=="owner");
  const ready=item.stage==="ready";
  return `<button class="btn primary goal-btn"
    data-next-dispatch="${esc(key)}"
    data-next-team="${esc(item.owner_team||"the team")}"
    ${busy||locked||!ready?"disabled":""}
    title="${locked?"Owner session only":ready
      ?"Send this to Adiba — she routes it to the team"
      :"Dispatch opens when Research, Analysis and Planning finish (Ready)"}">
    ${icon("send")} ${busy?"Dispatching…":"Dispatch"}</button>`;
}
function nextStepRowHtml(item,D,sum){
  const boardTask=item.board_task_key
    ?(D.tasks||[]).find(t=>t.task_key===item.board_task_key):null;
  const gate=item.gate&&item.gate!=="none"
    ?`<span class="pill gate">${item.gate==="mama"?"Mama gate":"Tier C · Alex"}</span>`:"";
  return `<article class="goal-row next-step-row">
    <div class="goal-row-main">
      <div class="goal-row-head"><b>${esc(item.title||item.key)}</b>
        ${nextStagePill(item)}${goalPriorityPill(item.priority)}${gate}</div>
      ${item.why?`<p class="goal-row-detail">${esc(item.why)}</p>`:""}
      <div class="goal-meta">
        ${item.owner_team?`<span class="pill team" title="${esc(displayOwnerName(item.owner_team))}">${icon("users")} ${esc(displayOwnerName(item.owner_team))}</span>`:""}
        ${item.source_team?`<span class="pill device" title="${esc(displayOwnerName(item.source_team))}">${esc(displayOwnerName(item.source_team))}</span>`:""}
        ${item.evidence_ref?`<span class="goal-evidence">${icon("receipt")} ${esc(item.evidence_ref)}</span>`:""}
        ${boardTask?stopwatchHtml(boardTask):""}
        ${item.last_discussed_at?`<span class="small muted">Discussed ${ago(item.last_discussed_at)}</span>`:""}
      </div>
    </div>
    <div class="goal-row-action next-step-actions">
      ${nextStepDispatchHtml(item,D)}
      <button class="btn goal-btn" data-next-discuss="${esc(item.key)}"
        ${isReadOnlyView()||(D&&D.principal_kind&&D.principal_kind!=="owner")?"disabled":""}
        data-next-space="${esc(sum.space.space_key)}"
        data-next-title="${esc(item.title||item.key)}"
        title="Open chat with this next step as context — you write and send">
        ${icon("chat")} Discuss</button>
    </div>
  </article>`;
}
function pageProjectsNextSteps(D,sums){
  if(typeof document!=="undefined") loadNextSteps();
  const payload=nextStepsState.data||{};
  const bySpace={};
  for(const proj of payload.projects||[]) bySpace[proj.space_key]=proj;
  const loadNote=nextStepsState.error&&!nextStepsState.data
    ?`<div class="card goal-load-error" role="status">
        ${icon("alert")} <span>Next steps could not be loaded
        (${esc(nextStepsState.error)}). No plan data is invented.</span>
        <button class="btn goal-btn" data-next-refresh="1">
          ${icon("refresh")} Retry</button></div>`
    :nextStepsState.loading&&!nextStepsState.data
    ?`<p class="sub" role="status">Loading next steps…</p>`:"";
  const cards=sums.map(sum=>{
    const proj=bySpace[sum.space.space_key]||null;
    const items=proj?(proj.items||[]):[];
    const completed=proj?(proj.completed||[]):[];
    const prog=(proj&&proj.progress)||{};
    const counts=prog.stage_counts||{};
    const stageRank={ready:0,running:1,dispatched:2,research:3,
      analysis:3,planning:3,blocked:4,queued:5,parked:6};
    const ordered=items.slice().sort((a,b)=>
      (stageRank[a.stage]??9)-(stageRank[b.stage]??9)||
      num(a.sort_order)-num(b.sort_order));
    /* Dispatch bug fix (Alex 2026-12-05 23:07): dispatched/running
       item মূল Ready list-এ থাকে না — Working section-এ সরে যায়,
       team avatarসহ। Local dispatched state-ও গণনায় (click-এর
       সঙ্গে সঙ্গে সরে, refetch-এর অপেক্ষা নয়)। */
    const isWorking=it=>["dispatched","running"].includes(it.stage)||
      !!nextStepsState.dispatched[it.key];
    const working=ordered.filter(isWorking);
    const upcoming=ordered.filter(it=>!isWorking(it));
    const workingHtml=working.length?`<div class="next-working">
      <div class="next-working-head"><span class="pm-run-dot"
        aria-hidden="true"></span><b>Working now (${working.length})</b>
        <span class="pm-run-stack">${[...new Set(working.map(
          it=>it.owner_team||"the team"))].slice(0,4).map(
          t=>avatarUse(displayOwnerName(t),"pm-run-avatar")).join("")}</span>
        <span class="small muted">dispatched — team is on it</span></div>
      ${working.map(it=>nextStepRowHtml(it,D,sum)).join("")}</div>`:"";
    const pipe=["research","analysis","planning","ready"].map(st=>
      `<span class="next-pipe-step${num(counts[st])?" on":""}">${
        NEXT_STAGE_META[st].label} ${num(counts[st])}</span>`).join(
      `<span class="next-pipe-arrow">→</span>`);
    const showDone=!!nextStepsState.showCompleted[sum.space.space_key];
    return `<div class="card next-step-card">
      <h3>${icon("teacher")} ${esc(displaySpaceName(sum.space))}
        <span class="hint">${esc(sum.mentor?"Mentor record":"")}</span></h3>
      ${projectRunningHtml(sum)}
      <div class="pm-pct"><span>Roadmap ${sum.roadmapPct==null?"UNKNOWN":
        sum.roadmapPct+"%"} · Task ${sum.taskPct==null?"—":
        sum.taskPct+"%"} (${sum.doneCount}/${sum.totalCount})</span></div>
      <div class="pm-pct"><span>Next steps: ${num(prog.next_done)}/${
        num(prog.next_total)} done${prog.next_pct==null?"":" · "+
        prog.next_pct+"%"}</span>${bar(prog.next_pct||0,"green")}</div>
      <div class="next-pipe" aria-label="Automatic planning pipeline">${pipe}</div>
      ${workingHtml}
      ${upcoming.length?upcoming.map(it=>nextStepRowHtml(it,D,sum)).join("")
        :working.length?`<p class="small muted">No upcoming next steps — `+
          `Research → Analysis → Planning will queue the next one here.</p>`
        :!nextStepsState.data?`<p class="small muted">${nextStepsState.error
          ?"Next steps could not be loaded — not empty, just unavailable."
          :"Loading next steps…"}</p>`
        :emptyState("No next steps planned yet",
          "Research → Analysis → Planning will queue them here, one by one.")}
      <div class="next-completed">
        <button class="btn goal-btn" data-next-completed="${esc(sum.space.space_key)}"
          aria-expanded="${showDone}">${showDone?"▾":"▸"} Completed (${completed.length})</button>
        ${showDone?(completed.length?completed.map(it=>
          `<div class="next-completed-row">${icon("check")} <b>${esc(it.title||it.key)}</b>
            <div class="small muted">${esc(it.completion_evidence||"")}
            ${it.board_task_key?" · "+esc(it.board_task_key):""}
            ${it.completed_at?" · "+ago(it.completed_at):""}</div></div>`).join("")
          :`<p class="small muted">Nothing completed yet — finished items disappear from the list above and land here.</p>`):""}
      </div>
    </div>`;}).join("");
  return `<div class="card"><h2>${icon("compass")} Next steps by project
      <span class="hint">dispatch or discuss · completed items disappear</span></h2>
    <p class="small muted">Research, Analysis and Planning prepare each
    next step one by one; when an item is Ready, dispatch it to the team
    or discuss it with Adiba first. Dispatch is preparation work only —
    Demo Gate stays LOCKED, Tier C stays with Alex.</p>
    ${loadNote}
    <div class="grid cols-3 next-steps-grid">${cards}</div></div>`;
}
function pageProjects(D){
  const grouped=groupedSpaces(D.spaces||[]);
  const sums=grouped.mentor.map(s=>mentorProjectSummary(D,s));
  const rmvByKey={};
  for(const e of roadmapVisibility(D)) rmvByKey[e.spaceKey]=e;
  const readyTotal=sums.reduce((a,s)=>a+(s.gate?num(s.gate.ready_for_test):0),0);
  const engineTotal=(D.engines||[]).length;
  const attention=attentionQueue(D);
  const alexDecisions=kpis(D).decisionsPending;
  const head=`<h1>${icon("folder")} Project Development / Management</h1>
    <p class="muted">Goals, roadmaps, task lists and remaining work for
    every Mentor clone Engine — live from board and gate data, updated
    automatically. No invented numbers; every % shows its basis.</p>
    <div class="grid cols-4">
      <div class="card stat"><div class="lbl">${icon("target")} Goal</div>
        <div class="num">$500K / 6 months</div>
        <div class="small muted">Dream: $100K/month profitable portfolio</div></div>
      <div class="card stat"><div class="lbl">${icon("teacher")} Mentor projects</div>
        <div class="num">${sums.length}</div>
        <div class="small muted">${esc(sums.map(s=>displaySpaceName(s.space)).join(" · "))} — given/cloned by Alex</div></div>
      <div class="card stat"><div class="lbl">${icon("check")} READY_FOR_TEST</div>
        <div class="num">${readyTotal}</div>
        <div class="small muted">No Demo without a validated spec</div></div>
      <div class="card stat"><div class="lbl">${icon("lock")} Demo Gate</div>
        <div class="num">LOCKED</div>
        <div class="small muted">${engineTotal} engines · Tier C is Alex only</div></div>
    </div>`;
  /* Tenant view: mentor project Adiba-scope — খালি card-এর বদলে
     tenant-এর নিজের A-to-Z panel (project/chat/Brain/presence/
     integration), তারপর সৎ note। নতুন agent-ও auto পায়। */
  const tenantPanel=tenantPanelHtml(D);
  if(!sums.length&&tenantPanel)
    return `<h1>${icon("folder")} Projects</h1>`+tenantPanel
      +`<div class="card">${emptyState("No mentor projects in this view",
      "Mentor projects are Adiba-system scope — this agent's own projects, cross-agent work, chat and Brain are in the panel above, updating live.")}</div>`;
  if(!sums.length)
    return head+`<div class="card">${emptyState("No mentor projects in this view",
      "No Mentor projects in this tenant view — other tenants' data never appears here.")}</div>`;
  const overview=`<div class="card"><h2>${icon("compass")} Roadmap overview
      <span class="hint">click a card for Mentor detail</span></h2>
    <div class="grid cols-3">${sums.map(sum=>{
      const stage=sum.stageIdx>=0?ROADMAP_STAGES[sum.stageIdx].label:"UNKNOWN";
      return `<div class="card pm-overview" data-goto="project/${esc(sum.space.space_key)}"
          role="button" tabindex="0">
        <h3>${icon("teacher")} ${esc(displaySpaceName(sum.space))}</h3>
        <p class="small muted" style="margin:4px 0">${esc(sum.mentor?
          "Mentor record":"Mentor record UNKNOWN")} · step
          ${sum.stageIdx>=0?(sum.stageIdx+1)+"/"+ROADMAP_STAGES.length:"?"}:
          <b>${esc(stage)}</b></p>
        ${sum.gate?gateVerdictPill(sum.gate.verdict):gateVerdictPill(null)}
        ${projectRunningHtml(sum)}
        <div class="pm-pct"><span>Roadmap ${sum.roadmapPct==null?"UNKNOWN":
          sum.roadmapPct+"% complete"}</span>${bar(sum.roadmapPct||0)}</div>
        <div class="pm-pct"><span>Task ${sum.taskPct==null?"—":
          sum.taskPct+"% complete"} (${sum.doneCount}/${sum.totalCount})</span>
          ${bar(sum.taskPct||0,"green")}</div>
        <p class="small" style="margin:8px 0 0"><b>Remaining:</b>
          ${sum.remainingCount} tasks · ${sum.roadmapRemaining.length} roadmap steps</p>
        ${roadmapVisibilityHtml(rmvByKey[sum.space.space_key]||
          {spaceKey:sum.space.space_key,name:displaySpaceName(sum.space),
           stage,stageIdx:sum.stageIdx,stageTotal:ROADMAP_STAGES.length,
           destination:ROADMAP_DESTINATION,
           gate:sum.gate?String(sum.gate.gate||sum.gate.stage||"gate")+
             " · "+String(sum.gate.verdict||"UNKNOWN").replace(/_/g," ")
             :"UNKNOWN — no gate row recorded",
           ready:sum.gate?num(sum.gate.ready_for_test):null,
           nextWorks:roadmapNextWorks(sum)},{compact:true})}
      </div>`;}).join("")}</div></div>`;
  const monitor=`<div class="card"><h2>${icon("bell")} Automated monitoring
      <span class="hint">live · same truth as the attention queue</span></h2>
    <div class="grid cols-4">
      <div class="card stat"><div class="lbl">Stale (no progress 5m+)</div>
        <div class="num">${sums.reduce((a,s)=>a+s.staleCount,0)}</div></div>
      <div class="card stat"><div class="lbl">Blocked tasks</div>
        <div class="num">${sums.reduce((a,s)=>a+s.blockedCount,0)}</div></div>
      <div class="card stat"><div class="lbl">Gate packs without receipt</div>
        <div class="num">${sums.reduce((a,s)=>a+s.receiptLessCount,0)}</div></div>
      <div class="card stat"><div class="lbl">Decisions waiting for Alex</div>
        <div class="num">${alexDecisions}</div>
        <div class="small muted">${attention.length} Needs Action items in total</div></div>
    </div>
    <p class="small muted" style="margin:10px 0 0">Each Mentor below
    carries an automated recommendation — how far it has come and what
    to do next. Final decisions stay with Adiba and Alex; Tier C is
    unchanged.</p></div>`;
  const details=sums.map(sum=>{
    const g=sum.gate;
    const remainingPct=sum.taskPct==null?null:100-sum.taskPct;
    const engineHtml=(sum.strategies.length||sum.engines.length)
      ? `<p class="small">Strategy: ${sum.strategies.map(s=>
          esc(s.name||s.strategy_id)+" ("+esc(s.status||"—")+")").join(", ")||"—"}<br>
        Engine: ${sum.engines.map(e=>esc(e.engine_id)+" ("+
          esc(e.lifecycle_state||e.development_status||"—")+")").join(", ")||"—"}<br>
        Backtest runs: ${sum.backtests.length}</p>`
      : `<p class="small muted">No Engine or strategy yet — an honest zero.
        The Engine is built only after evidence → spec →
        pre-registration → backtest → shadow.</p>`;
    return `<div class="card pm-detail" id="pm-${esc(sum.space.space_key)}">
      <h2>${icon("teacher")} ${esc(displaySpaceName(sum.space))}
        <span class="hint">${esc(sum.mentor?"Mentor record":"")} ·
        gate updated ${g?ago(g.updated_at):"—"}</span></h2>
      <p class="small"><b>What we are building:</b> this Mentor's
        execution, transferred faithfully into a machine-readable Engine
        and a proven profitable strategy, then a portfolio.
        <b>Goal:</b> this Engine's share of $500K in 6 months — no claim
        without proof.</p>
      <div class="deep-grid">
        <div class="deep-item"><div class="lbl">Gate / verdict</div>
          <div>${g?esc(g.stage||"UNKNOWN")+" · ":""}${gateVerdictPill(g&&g.verdict)}</div></div>
        <div class="deep-item"><div class="lbl">Fidelity</div>
          <div>${esc(fidelityText(g))}</div></div>
        <div class="deep-item"><div class="lbl">Candidate / spec</div>
          <div>${g?esc(g.candidate_state||"UNKNOWN")+" / "+
            esc(g.spec_state||"UNKNOWN"):"UNKNOWN"} ·
            <b>READY_FOR_TEST: ${g?num(g.ready_for_test):"UNKNOWN"}</b></div></div>
        <div class="deep-item"><div class="lbl">Conditions</div>
          <div>${g&&g.conditions?esc(g.conditions):"UNKNOWN — not recorded"}</div></div>
      </div>
      ${engineHtml}
      <h3>Roadmap — what happens, in order</h3>
      ${roadmapStepperHtml(sum)}
      <div class="pm-remaining"><b>Remaining work:</b>
        ${remainingPct==null?"task % UNKNOWN":
          remainingPct+"% of tasks remaining ("+sum.remainingCount+"/"+
          sum.totalCount+")"} ·
        ${sum.roadmapRemaining.length} roadmap steps remaining
        (${sum.roadmapRemaining.map(s=>esc(s.label)).join(" → ")||"—"})।
        ${sum.remaining.length?`<br><span class="small">Remaining tasks${
          sum.remainingCount>sum.remaining.length
            ?" (latest updates shown)":""}: ${
          sum.remaining.map(t=>esc(t.title)).join(" · ")}</span>`:""}
      </div>
      <h3>Task list</h3>
      ${projectTaskGroupsHtml(sum)}
      <div class="pm-recs"><h3>${icon("compass")} Automated recommendation — next move</h3>
        ${projectRecommendation(sum).map(r=>
          `<p class="pm-rec ${r.level}">${esc(r.text)}</p>`).join("")}
      </div>
      <p class="small" style="margin:10px 0 0">
        <a href="#/project/${esc(sum.space.space_key)}/overview">Open project page →</a></p>
    </div>`;}).join("");
  return head+tenantPanel+overview+quickDispatchHtml(D,"projects")
    +pageProjectsNextSteps(D,sums)+monitor+details;
}
function projectData(D, spaceKey){
  const space=(D.spaces||[]).find(s=>s.space_key===spaceKey)||
    {space_key:spaceKey,name:spaceKey};
  const tasks=(D.tasks||[]).filter(t=>t.space_key===spaceKey);
  const taskKeys=new Set(tasks.map(t=>t.task_key));
  const mentorId=mentorIdForSpace(spaceKey);
  return {space,tasks,taskKeys,mentorId,
    chain:(D.chain_events||[]).filter(e=>taskKeys.has(e.task_key)),
    blockers:(D.blockers||[]).filter(b=>taskKeys.has(b.task_key)),
    decisions:(D.decision_requests||[]).filter(r=>
      r.project_key===spaceKey||taskKeys.has(r.task_key)),
    rules:(D.trading_rules||[]).filter(r=>r.mentor_id===mentorId),
    strategies:(D.strategies||[]).filter(s=>s.mentor_id===mentorId),
    engines:(D.engines||[]).filter(e=>e.mentor_id===mentorId),
    backtests:(D.backtest_runs||[]).filter(b=>b.mentor_id===mentorId),
    journal:(D.journal_recent||[]).filter(j=>j.mentor_id===mentorId),
    mentor:(D.mentors||[]).find(m=>m.mentor_id===mentorId)||null};
}
function pageProject(D, spaceKey, tab){
  const P=projectData(D,spaceKey);
  const isMentor=!!P.mentorId;
  const tabs=PROJECT_TABS.filter(t=>!t.mentorOnly||isMentor);
  if(!tabs.some(t=>t.key===tab)) tab="overview";
  const open=P.tasks.filter(t=>OPEN_STATUSES.includes(t.status));
  const running=P.tasks.filter(t=>t.status==="চলছে");
  /* Project KPI count-truth (indexing audit B): tenant_projects
     aggregate, capped payload নয়। */
  const pa=projectAggFor(D,spaceKey);
  const totalN=(pa&&pa.total)??P.tasks.length;
  const runningN=(pa&&pa.running)??running.length;
  const done=(pa&&pa.done)??
    P.tasks.filter(t=>t.status==="সম্পন্ন").length;
  let body="";
  if(tab==="overview"){
    body=`<div class="grid kpis">
      <div class="card kpi"><div class="lbl">Total tasks</div><div class="num">${totalN}</div></div>
      <div class="card kpi"><div class="lbl">Running</div><div class="num">${runningN}</div></div>
      <div class="card kpi"><div class="lbl">Done</div><div class="num">${done}</div>
        ${bar(totalN?done/totalN*100:0,"green")}</div>
      <div class="card kpi"><div class="lbl">Open blockers</div>
        <div class="num">${P.blockers.filter(b=>b.status==="OPEN").length}</div></div>
    </div>
    ${isMentor?`<div class="card" style="margin-bottom:16px"><h2>Mentor status</h2>
      <p style="margin:4px 0">${P.mentor?`<b>${esc(mentorDisplayLabel(P.mentor,P.mentor.name||displaySpaceName(P.space)))}</b> ·
        ${esc(P.mentor.mentor_id)} · status ${esc(P.mentor.status)}`:"no mentor record in DB"}
        ${P.mentor&&/^https:\/\//.test(P.mentor.channel_url||"")?` · <a href="${esc(P.mentor.channel_url)}" target="_blank" rel="noopener noreferrer">Channel</a>`:""}</p>
      <p class="small muted">Rules ${P.rules.length} · Strategy ${P.strategies.length} ·
        Engine ${P.engines.length} · Backtest ${P.backtests.length} · Journal trade ${P.journal.length}
        — with no data, 0 is the truth, never dressed up.</p></div>`:""}
    ${isMentor?mentorGateSection(spaceKey,P,D):""}
    <div class="grid cols2">
      <div class="card"><h2>Running / open tasks</h2>${taskTable(open)}</div>
      <div class="card"><h2>Recent activity</h2>${chainFeed(P.chain,8)}</div>
    </div>`;
  }else if(tab==="tasks"){
    body=`<div class="card"><h2>${esc(displaySpaceName(P.space))} — all tasks (${P.tasks.length})</h2>
      ${taskTable(P.tasks)}</div>`;
  }else if(tab==="rules"){
    body=`<div class="grid cols2eq">
      <div class="card"><h2>Trading rules (${P.rules.length})</h2>
      ${P.rules.length?`<table><thead><tr><th>Rule</th><th>Type</th><th>Version</th><th>Status</th></tr></thead>
        <tbody>${P.rules.map(r=>`<tr><td><b>${esc(r.rule_id)}</b>
          <div class="small muted">${esc((r.definition_text||"").slice(0,160))}</div></td>
          <td>${esc(r.rule_type)}</td><td>v${esc(r.current_version)}</td>
          <td><span class="pill team">${esc(r.status)}</span></td></tr>`).join("")}</tbody></table>`
        :emptyState(""+icon("scroll")+" Rules not in the DB yet",
          "Rules will appear here once transcript → rule extraction → spec is complete.")}</div>
      <div class="card"><h2>Strategy / Engine</h2>
      ${P.strategies.length||P.engines.length?
        `${P.strategies.map(s=>`<p><b>${esc(s.name)}</b> ${esc(s.strategy_id)} ·
          v${esc(s.current_version)} · <span class="pill team">${esc(s.status)}</span></p>`).join("")}
         ${P.engines.map(e=>`<p>${icon("settings")} <b>${esc(e.engine_id)}</b> · ${esc(e.execution_mode)} ·
          ${esc(e.lifecycle_state)}</p>`).join("")}`
        :emptyState("No strategy/engine built yet",
          "An engine appears after READY_FOR_TEST spec → pre-registration → backtest.")}</div>
    </div>`;
  }else if(tab==="backtest"){
    body=`<div class="card"><h2>${icon("flask")} Backtest runs (${P.backtests.length})</h2>
    ${P.backtests.length?`<table><thead><tr><th>Run</th><th>Strategy</th><th>Status</th>
      <th>Metrics</th><th>Time</th></tr></thead><tbody>
      ${P.backtests.map(b=>`<tr><td><b>${esc(b.run_id)}</b>
        <div class="small muted">${esc(b.dataset_version||"")}</div></td>
        <td>${esc(b.strategy_version||"—")}</td>
        <td><span class="pill team">${esc(b.status)}</span></td>
        <td class="small">${esc(JSON.stringify(b.metrics||{}).slice(0,180))}</td>
        <td class="small">${fmtDate(b.started_at)}</td></tr>`).join("")}</tbody></table>`
      :emptyState(""+icon("flask")+" No backtest yet",
        "No backtest without a READY_FOR_TEST spec + pre-registration — that is the scientific rule.")}</div>`;
  }else if(tab==="journal"){
    body=`<div class="card"><h2>${icon("book")} Journal — ${esc(displaySpaceName(P.space))}</h2>
      ${journalTable(P.journal)}</div>`;
  }else if(tab==="finance"){
    const byMentor=(D.journal_by_mentor||[]).find(m=>m.mentor_id===P.mentorId);
    const agg=isMentor&&byMentor?{trades:byMentor.trades,net_pnl:byMentor.net_pnl,
      wins:byMentor.wins,losses:num(byMentor.trades)-num(byMentor.wins)}
      :(isMentor?{}:(D.journal_agg||[])[0]||{});
    body=`<p class="sub">${icon("alert")} Demo profit is not real income.</p>
      ${financeCards(agg,displaySpaceName(P.space))}
      <div class="card"><h2>Journal trade</h2>
      ${journalTable(isMentor?P.journal:(D.journal_recent||[]))}</div>`;
  }else if(tab==="decisions"){
    const pending=P.decisions.filter(r=>["pending","deferred"].includes(r.status));
    body=pending.length?pending.map(r=>decisionCard(r,D)).join("")
      :`<div class="card">${emptyState("No pending decisions in this project",
        P.decisions.length?`${P.decisions.length} earlier decision(s) are in the Decision Inbox history.`
        :"Decisions will appear here too when needed; the main place is the Decision Inbox.")}</div>`;
  }else if(tab==="blockers"){
    body=`<div class="card"><h2>${icon("ban")} ${esc(displaySpaceName(P.space))} blocker (${P.blockers.length})</h2>
    ${P.blockers.length?`<table><thead><tr><th>Blocker</th><th>Owner</th><th>Next action</th><th>Status</th></tr></thead>
      <tbody>${P.blockers.map(b=>`<tr><td><b>${esc(b.title)}</b>
        <div class="small">${esc(b.reason)}</div></td><td>${esc(b.owner)}</td>
        <td class="small">${esc(b.next_action)}</td>
        <td><span class="pill ${b.status==="OPEN"?"blocked":"done"}">${esc(b.status)}</span></td></tr>`).join("")}
      </tbody></table>`
      :emptyState(""+icon("party")+" No blockers in this project","")}</div>`;
  }else if(tab==="activity"){
    body=`<div class="card"><h2>${icon("link")} ${esc(displaySpaceName(P.space))} activity</h2>
      ${chainFeed(P.chain,50)}</div>`;
  }
  return {title:displaySpaceName(P.space), tabs, tab, body, P};
}


/* ---------- Chat Bridge (Alex 2026-12-05) ----------
   Dashboard -> DB -> watcher -> chosen agent replies -> SSE back.
   Honest: not instant like the chat app; status shows sent/delivered/replied. */
function chatThreads(D){ return D.chat_threads||[]; }
/* Stable chat rendering (Alex bug 2026-12-05 ~14:21): শুধু সত্যিই
   নতুন message animate হবে; SSE re-render-এ পুরনো message/panel
   animation replay হবে না, তাই page reload-এর মতো লাগবে না। */
let freshChatMessageIds=new Set();
const animatedChatMessageIds=new Set();
let lastRenderedChatPanel=null;
/* Unread badge = backend read-state (0011): thread খুললেই
   POST /api/v1/chat/read, badge clear — reload/অন্য device-এও থাকে।
   Optimistic local clear render-এর আগেই; আলাদা render নয়।
   ব্যর্থ হলে refetch সত্য ফেরত আনে। */
function markChatRead(key){
  if(livePaused()) return; /* OFF-এ read-state POST নয়; ON resync-এ হবে */
  /* Read-only tenant view-তে read-state write নয় (fail-closed) —
     একই thread_key Adiba tenant-এ থাকলে ভুল করে clear হতো। */
  if(isReadOnlyView()) return;
  const t=chatThreads(state.data||{}).find(x=>x.thread_key===key);
  if(!t||!t.unread_count||state.chatMarkingRead[key]) return;
  state.chatMarkingRead[key]=true;
  t.unread_count=0;
  fetch("/api/v1/chat/read",{method:"POST",
    headers:{"Content-Type":"application/json"},
    /* Tenant-targeted (0023): Hermes view-র badge hermes thread-এই
       clear হবে, adiba-তে একই key খুঁজে নয়। */
    body:JSON.stringify({thread_key:key,tenant:state.tenantView})})
    .then(r=>{ if(!r.ok) throw new Error("http "+r.status); })
    .catch(()=>scheduleRefetch())
    .finally(()=>{ delete state.chatMarkingRead[key]; });
}
/* খোলা panel / Chats page-এর current thread-এ নতুন reply এলে
   সেটা দেখা হচ্ছে — সঙ্গে সঙ্গে read। */
function visibleChatKey(){
  if(state.chatPanel) return state.chatPanel;
  if(parseRoute().page==="chats"){
    const ts=chatThreads(state.data||{});
    const cur=ts.find(t=>t.thread_key===state.chatThread)||ts[0];
    return cur?cur.thread_key:null;
  }
  return null;
}
function markVisibleChatRead(){
  const key=visibleChatKey();
  if(key) markChatRead(key);
}
function chatMsgs(D,key,tenant){
  /* Tenant-মিলসহ filter (0023): All view-তে দুই tenant-এর একই
     thread_key থাকলেও message মিশবে না। */
  return (D.chat_messages||[]).filter(m=>m.thread_key===key&&
    (!tenant||!m.tenant_id||m.tenant_id===tenant))
    .slice().reverse();
}
function chatStripHtml(D, open){
  const ts=chatThreads(D);
  if(!ts.length) return "";
  /* Alex 2026-12-06 19:47: topbar-এ সব chat avatar সারি বেঁধে
     অনেক space খাচ্ছিল — এখন একটা compact Chat button, click-এ
     dropdown-এ সব agent। Row click-এ আগের মতোই split-view panel
     (data-chat-open অপরিবর্তিত)। মোট unread badge button-এই। */
  const isOpen=open!==undefined?open:state.chatMenuOpen;
  const unread=ts.reduce((s,t)=>s+(t.unread_count||0),0);
  const panel=isOpen?`<div class="chat-menu-panel" role="menu"
      aria-label="Chats">
      <div class="chat-menu-head"><b>${icon("message")} Chats</b>
        <span class="small muted">${ts.length} agent${ts.length===1?"":"s"}${unread?" · "+unread+" unread":""}</span></div>
      <div class="chat-menu-list">${ts.map(t=>{
        const active=state.chatPanel===t.thread_key;
        const status=active?"Open now":t.unread_count
          ?t.unread_count+" unread":t.pending_count
          ?"Reply pending":"";
        return `<button class="chat-menu-row${active?" on":""}"
          role="menuitem" data-chat-open="${esc(t.thread_key)}"
          aria-pressed="${active}"
          title="Chat with ${esc(displayChatAgentName(t))}${status?" ("+status+")":""}"
          aria-label="Chat with ${esc(displayChatAgentName(t))}${status?", "+status:""}">
          ${avatarUse(displayChatAgentName(t))}
          <span class="chat-menu-name">${esc(displayChatAgentName(t))}</span>
          ${status?`<span class="chat-menu-status${t.unread_count&&!active?" unread":""}">${esc(status)}</span>`:""}
          ${t.unread_count&&!active?`<span class="chat-avatar-badge">${t.unread_count}</span>`:""}
        </button>`;}).join("")}</div>
      <button class="chat-menu-all" data-nav="chats">Open all chats →</button>
    </div>`:"";
  return `<span class="chat-menu-wrap">
    <button class="chat-menu-btn${state.chatPanel?" on":""}"
      data-chat-menu-toggle="1" aria-haspopup="menu"
      aria-expanded="${isOpen}"
      title="Chats${unread?" ("+unread+" unread)":""}"
      aria-label="Chats${unread?", "+unread+" unread":""}">
      ${icon("message")}<span>Chat</span>${icon("chevronDown")}
      ${unread?`<span class="chat-avatar-badge">${unread>99?"99+":unread}</span>`:""}
    </button>${panel}</span>`;
}
function chatThreadHtml(D,t,compact){
  const msgs=chatMsgs(D,t.thread_key,t.tenant_id);
  const draft=state.chatDrafts[t.thread_key]||"";
  const micOk=typeof window!=="undefined"&&
    (window.SpeechRecognition||window.webkitSpeechRecognition);
  const msgHtml=m=>{
    const id=String(m.id);
    const isFresh=freshChatMessageIds.has(id)&&
      !animatedChatMessageIds.has(id);
    /* Panel খোলা থাকলে panel-এর copy-তেই entrance; page copy-তে
       একই message আবার animate হবে না। */
    const animate=isFresh&&(compact||!state.chatPanel);
    if(animate) animatedChatMessageIds.add(id);
    return `<div class="chat-msg ${m.direction==="from_alex"?"me":"them"}${animate?" is-new":""}${m.status==="sending"?" is-sending":""}"
      data-chat-message-id="${esc(id)}">
        <div class="chat-bubble">${esc(m.body)}</div>
        <div class="chat-meta">${m.direction==="from_alex"?"Boss":""+esc(displayChatAgentName(t))}
          · ${fmtDate(m.created_at)} · ${esc(m.status)}
          ${m.direction==="to_alex"?`<button class="chat-voice" data-chat-speak="${esc(m.id)}"
            title="Listen (browser voice)" aria-label="Listen to reply">${icon("volume")}</button>`:""}
        </div></div>`;
  };
  return `<div class="chat-box ${compact?"compact":""}">
    <div class="chat-head">${avatarUse(displayChatAgentName(t))}
      <div><b title="${esc(displayChatThreadName(t))}">${esc(displayChatThreadName(t))}</b><br>
      <span class="small muted">${esc(displayChatAgentName(t))} will reply · bridge status shown per message</span></div>
      ${compact?`<button class="top-btn" data-chat-close="1" aria-label="Close chat">${icon("x")}</button>`:""}
    </div>
    <div class="chat-msgs" id="chat-msgs-${compact?"panel-":""}${esc(t.thread_key)}"
      data-chat-msgs="${esc(t.thread_key)}" aria-live="polite">
      ${msgs.length?msgs.map(msgHtml).join("")
        :`<p class="muted small">No messages yet. Write below — ${esc(displayChatAgentName(t))} will get it through the bridge and reply here.</p>`}
      ${(()=>{const last=msgs[msgs.length-1];
        if(!last||last.direction!=="from_alex"||
          !["sending","sent","delivered"].includes(last.status)) return "";
        const ageMs=Date.now()-new Date(last.created_at).getTime();
        /* Anti-slop batch2: typing চিরকাল নয় — ৩ মিনিট পর সৎ waiting। */
        if(!(ageMs>=0&&ageMs<180000))
          return `<div class="chat-msg them"><div class="chat-meta">`+
            `Waiting for ${esc(displayChatAgentName(t))}'s reply · sent ${ago(last.created_at)}</div></div>`;
        return `<div class="chat-msg them chat-typing" aria-live="polite"
              aria-label="${esc(displayChatAgentName(t))} is typing">
              <div class="chat-bubble chat-typing-bubble">
                <span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>
              </div>
              <div class="chat-meta">${esc(displayChatAgentName(t))} is typing…</div>
            </div>`;})()}
    </div>
    ${state.chatError&&state.chatError.key===t.thread_key?
      `<div class="chat-send-error" role="alert">${icon("alert")}
        <span>${esc(state.chatError.message)} Your draft is kept — press Send to retry.</span></div>`:""}
    <div class="chat-compose">
      <textarea id="chat-input-${compact?"panel-":""}${esc(t.thread_key)}" rows="2"
        data-chat-draft="${esc(t.thread_key)}"
        aria-label="Message ${esc(displayChatAgentName(t))}"
        title="Enter to send · Shift+Enter for a new line"
        ${isReadOnlyView()?"disabled":""}
        placeholder="${isReadOnlyView()
          ?"Read-only view — choose your agent from the avatar menu"
          :"Message "+esc(displayChatAgentName(t))+"…"}">${esc(draft)}</textarea>
      <button class="top-btn" data-chat-mic="${esc(t.thread_key)}"
        ${micOk&&!isReadOnlyView()?"":"disabled"} title="${micOk?"Voice input":"Voice input needs Chrome speech recognition"}"
        aria-label="Voice input">${icon("mic")}</button>
      <button class="btn" data-chat-send="${esc(t.thread_key)}"
        ${state.chatSending||isReadOnlyView()?"disabled":""}>${state.chatSending?"Sending…":"Send"}</button>
    </div>
    <p class="small muted" style="margin:4px 0 0">Enter sends · Shift+Enter new line. Voice reply uses your browser voice (not Adiba's real voice). Trade/Demo decisions still go through the Tier C gate.</p>
  </div>`;
}

/* All-Agents Interactive Hub (Alex 2026-12-05 15:32): সব agent
   এক জায়গায় — overview counts (tenant_overview), প্রতি agent-এর
   functions (view/chat/task)। Chat thread থাকলে (0023:
   hermes-main/sara-main) hub send সরাসরি সেই thread-এ; thread
   না থাকলে (brother read-only) আগের cross-task bus। Owner-only
   data; agent principal-এ payload খালি। */
function pageAgents(D){
  /* Deleted tenant hub-এ নয় (2026-12-05 audit: overview-তে
     pen-test/news deleted row আসছিল — backend-ও filter করে,
     UI defense-in-depth)। */
  const ov=(D.tenant_overview||[]).filter(o=>o.status!=="deleted"),
    cts=D.cross_tasks||[];
  const cards=D.agent_cards||[], sg=D.security_graph||{};
  const hubThreads=D.hub_chat_threads||[];
  if(D.principal_kind!=="owner")
    return `<h1>Agents Hub</h1><div class="card">Owner view only.</div>`;
  const card=o=>{
    const slug=o.slug||o.tenant_id;
    const mine=cts.filter(c=>c.to_tenant===slug||c.from_tenant===slug).slice(0,5);
    const chatThread=slug==="adiba"?null
      :hubThreads.find(t=>t.tenant_id===slug);
    return `<div class="card agent-hub-card">
      <div class="agent-hub-head">${agentAvatarHtml({key:slug,name:o.display_name})}
      <span><b>${esc(o.display_name)}</b><small>${esc(slug)} · ${esc(o.kind||"")} · ${esc(o.status||"")}</small></span>
      <span class="pill tenant">${esc(slug)}</span></div>
      ${(cards.filter(c=>c.tenant_id===slug).flatMap(c=>
        (c.card&&c.card.skills)||[]).map(sk=>
        `<span class="pill">${esc(sk)}</span>`).join(""))}
      <div class="agent-hub-counts">
        <span>Running <b>${o.tasks_running||0}</b></span>
        <span>Open <b>${o.tasks_open||0}</b></span>
        <span>Blocked <b>${o.tasks_blocked||0}</b></span>
        <span>Done <b>${o.tasks_done||0}</b></span>
        <span>Decisions <b>${o.decisions_pending||0}</b></span>
        <span>Cross in <b>${o.cross_in_total||0}</b></span>
        <span>Cross out <b>${o.cross_out_total||0}</b></span>
        <span>Cross pending <b>${o.cross_in_pending||0}</b></span>
        <span>Chat pending <b>${o.chat_pending||0}</b></span></div>
      <div class="agent-hub-actions">
        <button class="btn" data-tenant-set="${esc(slug)}">View dashboard</button>
        ${slug==="adiba"?`<button class="btn" data-nav="chats">Chat</button>`
        :chatThread?`<span class="agent-hub-chat"><input id="hub-msg-${esc(slug)}"
          placeholder="Chat with ${esc(o.display_name)}…"
          aria-label="Chat message for ${esc(o.display_name)}">
          <button class="btn" data-hub-send="${esc(slug)}"
            data-hub-chat-thread="${esc(chatThread.thread_key)}">Send</button></span>
          ${chatThread.unread_count?`<span class="pill">${chatThread.unread_count} unread reply</span>`:""}
          ${chatThread.pending_count?`<span class="pill">${chatThread.pending_count} awaiting reply</span>`:""}`
        :`<span class="agent-hub-chat"><input id="hub-msg-${esc(slug)}"
          placeholder="Message / task for ${esc(o.display_name)}…"
          aria-label="Message for ${esc(o.display_name)}">
          <button class="btn" data-hub-send="${esc(slug)}">Send</button></span>`}
      </div>
      ${mine.length?`<div class="agent-hub-cross">${mine.map(c=>
        `<div class="row"><span class="pill">${esc(c.status)}</span>
         ${esc(c.from_tenant)} → ${esc(c.to_tenant)} · ${esc(c.title)}</div>`).join("")}</div>`
        :`<p class="sub-note">No cross-agent messages yet.</p>`}
    </div>`;};
  return `<h1>Agents Hub</h1>
    <p class="sub-note">Every agent in one place — click an avatar (top-left)
    to shift the whole dashboard, or message an agent here; it receives
    it in its own inbox. Overview updates live.</p>
    <div class="grid agent-hub-grid">${ov.map(card).join("")||
      `<div class="card">No tenant overview yet.</div>`}</div>
    <div class="card"><h2>Security graph — blast radius</h2>
    ${(sg.edges||[]).map(e=>`<div class="row">${esc(e.from)} → ${esc(e.to)}
      <span class="pill">${esc(e.kind)}</span> ${esc(e.scope||"")}
      ${esc(e.level||"")}</div>`).join("")||"<p class=\"sub-note\">No sharing edges — walls closed by default.</p>"}
    ${Object.entries(sg.blast_radius||{}).map(([k,v])=>
      `<div class="row"><b>${esc(k)}</b> can reach: ${v.length?esc(v.join(", ")):"own tenant only"}</div>`).join("")}
    ${(sg.blocked||[]).map(b=>`<div class="row">Blocked pair: ${esc(b.from)} ✕ ${esc(b.to)}</div>`).join("")}
    </div>`;
}

function pageChats(D){
  const ts=chatThreads(D);
  if(!ts.length) return `<h1>Chats</h1>${emptyState("No chat threads in this view",isReadOnlyView()?"This view is read-only — choose your agent from the avatar menu to chat.":"")}`;
  const cur=ts.find(t=>t.thread_key===state.chatThread)||ts[0];
  return `<h1>Chats</h1>
    <p class="muted">Pick an agent above or here — that agent replies. Messages travel dashboard → bridge → agent → back here in real time.</p>
    <div class="chat-layout">
      <div class="card chat-list">${ts.map(t=>`
        <button class="chat-list-item ${t.thread_key===cur.thread_key?"on":""}"
          data-chat-select="${esc(t.thread_key)}">${avatarUse(displayChatAgentName(t))}
          <span><b title="${esc(displayChatAgentName(t))}">${esc(displayChatAgentName(t))}</b><br><small title="${esc(displayChatThreadName(t))}">${esc(displayChatThreadName(t))}</small></span>
          ${t.unread_count?`<span class="cnt decision">${t.unread_count}</span>`:""}
        </button>`).join("")}</div>
      <div class="card">${chatThreadHtml(D,cur,false)}</div>
    </div>`;
}
function chatPanelHtml(D){
  if(!state.chatPanel) return "";
  const t=chatThreads(D).find(x=>x.thread_key===state.chatPanel);
  if(!t) return "";
  /* Entrance শুধু বন্ধ অবস্থা থেকে প্রথম open-এ; SSE re-render বা
     thread বদলে panel আবার slide করে reload-এর ভান করবে না। */
  const entering=!lastRenderedChatPanel;
  return `<aside class="chat-panel${entering?" is-entering":""}"
    data-chat-panel="${esc(t.thread_key)}"
    aria-label="Chat with ${esc(displayChatAgentName(t))}">
    ${chatThreadHtml(D,t,true)}</aside>`;
}
function speakText(text){
  try{
    const u=new SpeechSynthesisUtterance(text);
    const voices=speechSynthesis.getVoices();
    const bn=voices.find(v=>/^bn/i.test(v.lang));
    if(bn){ u.voice=bn; u.lang=bn.lang; }
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }catch(e){ toast("Voice playback is not available in this browser","error","Voice reply"); }
}

/* ---------- Brain page: Obsidian second-brain live graph ----------
   Alex 2026-12-05 ~14:20: vault sync -> Obsidian graph, live
   interactive space (node/edge, zoom/pan, click details, search).
   Data: GET /api/v1/brain (auth; read-only mirror of hub repo;
   01-Alex/06-Decisions/secret excluded server-side in brain.py).
   Polls every 20s while open; commit change soft-updates keeping
   zoom/pan/search/selection. PC sync itself is a 10-min cadence —
   stated honestly on the page. */
const brainState={data:null,error:"",loading:false,selected:null,
  search:"",hiddenSections:new Set(),pos:{},view:{x:0,y:0,k:1,init:false},
  dragMovedAt:0,viewKey:null /* কোন tenant view-এর brain ধরা আছে */};
function resetBrainForView(){
  brainState.data=null; brainState.error=""; brainState.selected=null;
  brainState.search=""; brainState.hiddenSections=new Set();
  brainState.pos={}; brainState.view={x:0,y:0,k:1,init:false};
  brainState.viewKey=state.tenantView;
}
const BRAIN_SECTION_COLORS=["#3d9bdc","#7c5cff","#2fbf71","#f06292",
  "#ff9f43","#22b8a6","#f5b301","#5b8cff","#b18cff","#8fd0a8","#f0a37c"];
function brainSectionColor(section){
  const secs=(brainState.data&&brainState.data.sections)||[];
  const i=secs.indexOf(section);
  return BRAIN_SECTION_COLORS[(i<0?0:i)%BRAIN_SECTION_COLORS.length];
}
async function loadBrain(){
  if(livePaused()||brainState.loading||!state.authed) return;
  /* Avatar switcher: brain-ও সেই agent-এর নিজের — ?tenant= view
     server-এ owner-kind gate পেরিয়ে tenant-scope হয়। */
  const view=state.tenantView;
  brainState.loading=true;
  try{
    const r=await fetch("/api/v1/brain?tenant="+encodeURIComponent(view));
    if(!r.ok) throw new Error("http "+r.status);
    const next=await r.json();
    /* FE4: API shape ভাঙা হলেও page crash নয় — array field
       normalize, বাকি guard নিচের function-গুলোতে। */
    if(next&&typeof next==="object"){
      if(!Array.isArray(next.nodes)) next.nodes=[];
      if(!Array.isArray(next.edges)) next.edges=[];
      if(!Array.isArray(next.sections)) next.sections=[];
      if(!next.counts||typeof next.counts!=="object") next.counts={};
      /* FE4 follow-up: footer c.excluded.folder পড়ে — না থাকলে crash। */
      if(!next.counts.excluded||typeof next.counts.excluded!=="object")
        next.counts.excluded={};
    }
    if(view!==state.tenantView) return; /* মাঝপথে switch — পুরনো ফল ফেলো */
    const changed=!brainState.data||brainState.data.commit!==next.commit||
      brainState.viewKey!==view;
    brainState.data=next; brainState.error=""; brainState.viewKey=view;
    if(changed){ brainLayout(); if(parseRoute().page==="brain") render(); }
  }catch(e){
    brainState.error="Brain vault mirror is not reachable yet — "+
      "the graph will appear once the sync mirror is live.";
    if(parseRoute().page==="brain") render();
  }finally{ brainState.loading=false; }
}
/* Deterministic force layout: section clusters on a ring, then
   repulsion + spring iterations. Existing positions are kept on
   refresh so the space does not jump when a note syncs in. */
function brainLayout(){
  const D=brainState.data; if(!D) return;
  const nodes=Array.isArray(D.nodes)?D.nodes:[], pos=brainState.pos;
  const secs=(Array.isArray(D.sections)?D.sections:[]).filter(s=>s!=="Unresolved");
  const centre={};
  secs.forEach((s,i)=>{
    const a=(i/Math.max(1,secs.length))*Math.PI*2-Math.PI/2;
    centre[s]={x:Math.cos(a)*340,y:Math.sin(a)*260};
  });
  centre["Root"]={x:0,y:0};
  centre["Unresolved"]={x:430,y:300};
  const fresh=[];
  for(const n of nodes){
    if(!pos[n.id]){
      const c=centre[n.section]||{x:0,y:0};
      const a=Math.random()*Math.PI*2, r=30+Math.random()*90;
      pos[n.id]={x:c.x+Math.cos(a)*r,y:c.y+Math.sin(a)*r};
      fresh.push(n.id);
    }
  }
  for(const id of Object.keys(pos))
    if(!nodes.some(n=>n.id===id)) delete pos[id];
  if(!fresh.length&&brainState.view.init) return;
  const idx={}; nodes.forEach(n=>idx[n.id]=n);
  const iters=nodes.length>220?90:260;
  for(let it=0;it<iters;it++){
    const force={}; nodes.forEach(n=>force[n.id]={x:0,y:0});
    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
      const a=pos[nodes[i].id],b=pos[nodes[j].id];
      let dx=a.x-b.x,dy=a.y-b.y,d2=dx*dx+dy*dy;
      if(d2<1){dx=Math.random()-.5;dy=Math.random()-.5;d2=1;}
      const f=5200/d2, d=Math.sqrt(d2);
      force[nodes[i].id].x+=dx/d*f; force[nodes[i].id].y+=dy/d*f;
      force[nodes[j].id].x-=dx/d*f; force[nodes[j].id].y-=dy/d*f;
    }
    for(const e of (Array.isArray(D.edges)?D.edges:[])){
      const a=pos[e.source],b=pos[e.target]; if(!a||!b) continue;
      const dx=b.x-a.x,dy=b.y-a.y,d=Math.max(1,Math.hypot(dx,dy));
      const rest=e.kind==="structural"?120:150;
      const f=(d-rest)*0.012;
      force[e.source].x+=dx/d*f; force[e.source].y+=dy/d*f;
      force[e.target].x-=dx/d*f; force[e.target].y-=dy/d*f;
    }
    for(const n of nodes){
      const c=centre[n.section]||{x:0,y:0}, p=pos[n.id];
      force[n.id].x+=(c.x-p.x)*0.004; force[n.id].y+=(c.y-p.y)*0.004;
      const step=it<iters*0.7?1:0.45;
      p.x+=Math.max(-14,Math.min(14,force[n.id].x))*step;
      p.y+=Math.max(-14,Math.min(14,force[n.id].y))*step;
    }
  }
}
function brainVisibleNodes(){
  const D=brainState.data; if(!D) return [];
  return (Array.isArray(D.nodes)?D.nodes:[]).filter(
    n=>n&&!brainState.hiddenSections.has(n.section));
}
function brainMatches(){
  const q=brainState.search.trim().toLowerCase();
  if(!q) return null;
  return new Set(brainVisibleNodes().filter(n=>
    (n.title+" "+n.id+" "+n.section+" "+(n.tags||[]).join(" ")+" "+
     n.excerpt).toLowerCase().includes(q)).map(n=>n.id));
}
function brainApplyView(){
  const g=document.querySelector(".brain-world");
  if(g) g.setAttribute("transform",
    `translate(${brainState.view.x} ${brainState.view.y}) scale(${brainState.view.k})`);
  const lbl=document.querySelector("[data-brain-zoom-label]");
  if(lbl) lbl.textContent=Math.round(brainState.view.k*100)+"%";
}
function brainZoomAt(cx,cy,factor){
  const v=brainState.view;
  const k2=Math.min(2.6,Math.max(0.16,v.k*factor)), s=k2/v.k;
  v.x=cx-(cx-v.x)*s; v.y=cy-(cy-v.y)*s; v.k=k2; brainApplyView();
}
function brainFit(){
  const vp=document.querySelector(".brain-viewport");
  const nodes=brainVisibleNodes(); if(!vp||!nodes.length) return;
  let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
  for(const n of nodes){ const p=brainState.pos[n.id]; if(!p) continue;
    minX=Math.min(minX,p.x);maxX=Math.max(maxX,p.x);
    minY=Math.min(minY,p.y);maxY=Math.max(maxY,p.y); }
  const w=Math.max(60,maxX-minX+170), h=Math.max(60,maxY-minY+150);
  const k=Math.min(1.25,Math.min(vp.clientWidth/w,vp.clientHeight/h));
  brainState.view={k,
    x:(vp.clientWidth-(maxX+minX)*k)/2,
    y:(vp.clientHeight-(maxY+minY)*k)/2,init:true};
  brainApplyView();
}
function brainCenterOn(id){
  const vp=document.querySelector(".brain-viewport");
  const p=brainState.pos[id]; if(!vp||!p) return;
  const v=brainState.view; v.k=Math.max(v.k,0.95);
  v.x=vp.clientWidth/2-p.x*v.k; v.y=vp.clientHeight/2-p.y*v.k;
  v.init=true; brainApplyView();
}
function brainSelect(id,center){
  brainState.selected=id; render();
  if(center) brainCenterOn(id);
}
function brainNodeRadius(n){
  return n.moc?13:Math.min(11,6+n.degree*0.7);
}
function brainDetailHtml(){
  const D=brainState.data; if(!D||!brainState.selected) return "";
  const allNodes=Array.isArray(D.nodes)?D.nodes:[];
  const allEdges=Array.isArray(D.edges)?D.edges:[];
  const n=allNodes.find(x=>x.id===brainState.selected); if(!n) return "";
  const out=allEdges.filter(e=>e.source===n.id);
  const inc=allEdges.filter(e=>e.target===n.id);
  const linkBtn=e=>{
    const other=allNodes.find(x=>x.id===(e.source===n.id?e.target:e.source));
    if(!other) return "";
    return `<button class="brain-link-btn" data-brain-select="${esc(other.id)}">
      <span class="brain-dot" style="background:${brainSectionColor(other.section)}"></span>
      ${esc(other.title)}<small>${esc(e.kind)}</small></button>`;
  };
  return `<aside class="card brain-detail" aria-label="Note details">
    <button class="btn brain-detail-close" data-brain-close="1" aria-label="Close details">${icon("x")}</button>
    <div class="brain-detail-section">
      <span class="brain-dot" style="background:${brainSectionColor(n.section)}"></span>
      ${esc(n.section)}${n.ghost?" · unresolved":""}</div>
    <h2>${esc(n.title)}</h2>
    <p class="brain-detail-path">${esc(n.ghost?"(no file yet)":n.id)}</p>
    ${n.status?`<p><span class="pill plan">${esc(n.status)}</span></p>`:""}
    ${(n.tags||[]).length?`<p class="brain-tags">${n.tags.map(t=>
      `<span class="pill parked">#${esc(t)}</span>`).join(" ")}</p>`:""}
    <p class="brain-excerpt">${esc(n.excerpt||"")}</p>
    <p class="small muted">${n.words} words${n.updated?" · updated "+esc(n.updated):""}
      ${n.author?" · "+esc(n.author):""} · ${n.degree} connections</p>
    ${out.length?`<h3>Links to</h3><div class="brain-links">${out.map(linkBtn).join("")}</div>`:""}
    ${inc.length?`<h3>Linked from</h3><div class="brain-links">${inc.map(linkBtn).join("")}</div>`:""}
  </aside>`;
}
function pageBrain(D){
  if(brainState.viewKey!==state.tenantView) resetBrainForView();
  if(!brainState.data&&!brainState.loading) loadBrain();
  const B=brainState.data;
  const agent=currentAgent(D);
  const head=`<h1>${icon("brain")} Brain — ${esc(agent.name)}</h1>
    <p class="sub">${state.tenantView==="all"
      ?"Every agent's Obsidian second brain together"
      :esc(agent.name)+"'s own Obsidian second brain"}, synced live — every note a node,
    every wikilink an edge. Personal (<b>01-Alex</b>) and decision
    (<b>06-Decisions</b>) folders are never shown here.</p>`;
  if(!B){
    return head+`<div class="card"><h2>${brainState.error?"Sync mirror not ready":"Loading the vault…"}</h2>
      <p class="muted">${esc(brainState.error||
        "Reading the synced vault mirror from the new VPS.")}</p>
      <button class="btn" data-brain-refresh="1">${icon("refresh")} Try again</button></div>`;
  }
  const nodes=brainVisibleNodes();
  const visibleIds=new Set(nodes.map(n=>n.id));
  const edges=(Array.isArray(B.edges)?B.edges:[]).filter(
    e=>visibleIds.has(e.source)&&visibleIds.has(e.target));
  const matches=brainMatches();
  const matchList=matches?nodes.filter(n=>matches.has(n.id)).slice(0,8):[];
  const c=B.counts;
  const edgeSvg=edges.map(e=>{
    const a=brainState.pos[e.source],b=brainState.pos[e.target];
    if(!a||!b) return "";
    const dim=matches&&!matches.has(e.source)&&!matches.has(e.target);
    const hot=brainState.selected&&(e.source===brainState.selected||e.target===brainState.selected);
    return `<line class="brain-edge ${e.kind}${hot?" hot":""}${dim?" dim":""}"
      data-brain-edge="${esc(e.source)}|${esc(e.target)}"
      x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  }).join("");
  const nodeSvg=nodes.map(n=>{
    const p=brainState.pos[n.id]; if(!p) return "";
    const dim=matches&&!matches.has(n.id);
    const sel=brainState.selected===n.id;
    const showLabel=n.moc||sel||(matches&&matches.has(n.id))||brainState.view.k>=0.62;
    return `<g class="brain-node${dim?" dim":""}${sel?" selected":""}${n.ghost?" ghost":""}"
      data-brain-node="${esc(n.id)}" transform="translate(${p.x} ${p.y})"
      tabindex="0" role="button" aria-label="${esc(n.title)}">
      <circle r="${brainNodeRadius(n)}" fill="${brainSectionColor(n.section)}"/>
      ${showLabel?`<text class="brain-label" y="${brainNodeRadius(n)+15}">${esc(n.title)}</text>`:""}
    </g>`;
  }).join("");
  const chips=(Array.isArray(B.sections)?B.sections:[]).map(s=>{
    const count=(Array.isArray(B.nodes)?B.nodes:[])
      .filter(n=>n.section===s).length;
    const off=brainState.hiddenSections.has(s);
    return `<button class="brain-chip${off?" off":""}" data-brain-section="${esc(s)}"
      aria-pressed="${!off}"><span class="brain-dot"
      style="background:${brainSectionColor(s)}"></span>${esc(s)} · ${count}</button>`;
  }).join("");
  return head+`
  <div class="brain-toolbar card">
    <div class="search brain-search">${icon("search")}
      <label class="sr-only" for="brain-search">Search brain notes</label>
      <input id="brain-search" type="search" placeholder="Search notes, tags, text…"
        value="${esc(brainState.search)}" aria-label="Search brain notes">
    </div>
    <span class="live-badge" title="Vault commit ${esc(B.commit)}">
      <span class="dot"></span>Synced · ${esc(B.commit_short)} ·
      ${esc(fmtDate(B.commit_time))}</span>
    <button class="btn" data-brain-refresh="1">${icon("refresh")} Refresh</button>
  </div>
  ${matches?`<div class="brain-results">${matches.size} match${matches.size===1?"":"es"}:
    ${matchList.map(n=>`<button class="brain-chip" data-brain-select="${esc(n.id)}">
      <span class="brain-dot" style="background:${brainSectionColor(n.section)}"></span>
      ${esc(n.title)}</button>`).join("")}
    ${matches.size>8?`<span class="muted small">+${matches.size-8} more — zoom the graph</span>`:""}
  </div>`:""}
  <div class="brain-chips">${chips}</div>
  <div class="brain-viewport" tabindex="0" aria-label="Brain graph. Drag to pan, scroll to zoom, click a note for details.">
    <svg class="brain-svg" width="100%" height="100%">
      <g class="brain-world" transform="translate(${brainState.view.x} ${brainState.view.y}) scale(${brainState.view.k})">
        ${edgeSvg}${nodeSvg}
      </g>
    </svg>
    <div class="org-controls brain-controls">
      <button class="btn" data-brain-zoom="out" aria-label="Zoom out">−</button>
      <span class="org-zoom-label" data-brain-zoom-label>${Math.round(brainState.view.k*100)}%</span>
      <button class="btn" data-brain-zoom="in" aria-label="Zoom in">+</button>
      <button class="btn" data-brain-zoom="fit">Fit</button>
      <button class="btn" data-brain-zoom="reset">Reset</button>
    </div>
    <div class="org-hint">Drag to pan · scroll / pinch to zoom · drag a node to move it · click a note for details</div>
    ${brainDetailHtml()}
  </div>
  <p class="small muted brain-foot">${c.notes} notes · ${c.wikilinks} wikilinks ·
    ${c.structural} structural links (section map → note, dashed) ·
    ${c.ghosts} unresolved · excluded: ${c.excluded.folder} folder notes,
    ${c.excluded.secret} secret-like, ${c.excluded.links} links into excluded folders.
    Auto-refresh every 20s while this page is open; PC sync runs every 10 minutes,
    so a note written on the PC can take up to ~10 minutes to appear.</p>`;
}
function brainAfterRender(){
  if(parseRoute().page!=="brain") return;
  if(brainState.data&&!brainState.view.init) brainFit();
  else brainApplyView();
}
function brainInitEvents(){
  setInterval(()=>{
    if(state.authed&&!document.hidden&&!livePaused()
       &&parseRoute().page==="brain") loadBrain();
  },20000);
  document.addEventListener("input",e=>{
    if(e.target&&e.target.id==="evidence-q")
      evidenceState.q=e.target.value;
  });
  document.addEventListener("input",e=>{
    if(e.target.id!=="brain-search") return;
    brainState.search=e.target.value;
    const pos=e.target.selectionStart;
    render();
    const input=document.getElementById("brain-search");
    if(input){ input.focus();
      try{ input.setSelectionRange(pos,pos); }catch(err){} }
  });
  const pointers=new Map(); let pan=null,pinch=null,nodeDrag=null;
  document.addEventListener("pointerdown",e=>{
    const vp=e.target.closest&&e.target.closest(".brain-viewport");
    if(!vp||e.target.closest(".brain-controls,.brain-detail,button,a")) return;
    const nodeEl=e.target.closest("[data-brain-node]");
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===2){
      const pts=[...pointers.values()];
      pinch={d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),
        cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      pan=null; nodeDrag=null;
    }else if(nodeEl){
      const id=nodeEl.dataset.brainNode, p=brainState.pos[id];
      const r=vp.getBoundingClientRect(), v=brainState.view;
      nodeDrag={id,moved:false,
        dx:(e.clientX-r.left-v.x)/v.k-p.x,
        dy:(e.clientY-r.top-v.y)/v.k-p.y};
    }else{
      pan={x:e.clientX,y:e.clientY,vx:brainState.view.x,
        vy:brainState.view.y,moved:false};
    }
    vp.classList.add("panning");
  });
  document.addEventListener("pointermove",e=>{
    if(!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const vp=document.querySelector(".brain-viewport"); if(!vp) return;
    if(pinch&&pointers.size===2){
      const pts=[...pointers.values()];
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      const r=vp.getBoundingClientRect();
      if(pinch.d>0) brainZoomAt(pinch.cx-r.left,pinch.cy-r.top,d/pinch.d);
      pinch={d,cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      brainState.dragMovedAt=Date.now();
    }else if(nodeDrag){
      const r=vp.getBoundingClientRect(), v=brainState.view;
      const p=brainState.pos[nodeDrag.id];
      const nx=(e.clientX-r.left-v.x)/v.k-nodeDrag.dx;
      const ny=(e.clientY-r.top-v.y)/v.k-nodeDrag.dy;
      if(Math.hypot(nx-p.x,ny-p.y)>3){
        nodeDrag.moved=true; brainState.dragMovedAt=Date.now();
      }
      p.x=nx; p.y=ny;
      const el=vp.querySelector(`[data-brain-node="${CSS.escape(nodeDrag.id)}"]`);
      if(el) el.setAttribute("transform",`translate(${p.x} ${p.y})`);
      vp.querySelectorAll("[data-brain-edge]").forEach(line=>{
        const [s,t]=line.dataset.brainEdge.split("|");
        if(s===nodeDrag.id){ line.setAttribute("x1",p.x); line.setAttribute("y1",p.y); }
        if(t===nodeDrag.id){ line.setAttribute("x2",p.x); line.setAttribute("y2",p.y); }
      });
    }else if(pan){
      const dx=e.clientX-pan.x, dy=e.clientY-pan.y;
      if(Math.hypot(dx,dy)>5){ pan.moved=true; brainState.dragMovedAt=Date.now(); }
      if(pan.moved){
        brainState.view.x=pan.vx+dx; brainState.view.y=pan.vy+dy;
        brainApplyView();
      }
    }
  },{passive:true});
  const end=e=>{
    pointers.delete(e.pointerId);
    if(pointers.size<2) pinch=null;
    if(pointers.size===0){
      pan=null; nodeDrag=null;
      const vp=document.querySelector(".brain-viewport");
      if(vp) vp.classList.remove("panning");
    }
  };
  document.addEventListener("pointerup",end);
  document.addEventListener("pointercancel",end);
  wheelZoom(".brain-viewport",e=>{
    const vp=e.target.closest&&e.target.closest(".brain-viewport");
    if(!vp||e.target.closest(".brain-detail")) return;
    e.preventDefault();
    const r=vp.getBoundingClientRect();
    brainZoomAt(e.clientX-r.left,e.clientY-r.top,e.deltaY<0?1.12:1/1.12);
  });
  document.addEventListener("keydown",e=>{
    if(e.target&&e.target.id==="evidence-q"&&e.key==="Enter"){
      evidenceState.q=e.target.value;
      runEvidenceSearch(evidenceState.q); render(); }
  });
  document.addEventListener("keydown",e=>{
    const vp=e.target.closest&&e.target.closest(".brain-viewport");
    if(!vp) return;
    if(e.key==="+"||e.key==="=")
      brainZoomAt(vp.clientWidth/2,vp.clientHeight/2,1.25);
    else if(e.key==="-")
      brainZoomAt(vp.clientWidth/2,vp.clientHeight/2,0.8);
    else if(e.key==="0") brainFit();
    else if((e.key==="Enter"||e.key===" ")&&
            e.target.closest("[data-brain-node]")){
      e.preventDefault();
      brainSelect(e.target.closest("[data-brain-node]").dataset.brainNode,false);
    }
  });
  document.addEventListener("click",e=>{
    const nodeEl=e.target.closest&&e.target.closest("[data-brain-node]");
    if(nodeEl){
      if(Date.now()-brainState.dragMovedAt<250) return;
      brainSelect(nodeEl.dataset.brainNode,false); return;
    }
    const sel=e.target.closest&&e.target.closest("[data-brain-select]");
    if(sel){ brainSelect(sel.dataset.brainSelect,true); return; }
    if(e.target.closest&&e.target.closest("[data-brain-close]")){
      brainState.selected=null; render(); return;
    }
    const sec=e.target.closest&&e.target.closest("[data-brain-section]");
    if(sec){
      const s=sec.dataset.brainSection;
      if(brainState.hiddenSections.has(s)) brainState.hiddenSections.delete(s);
      else brainState.hiddenSections.add(s);
      render(); return;
    }
    const zoom=e.target.closest&&e.target.closest("[data-brain-zoom]");
    if(zoom){
      const vp=document.querySelector(".brain-viewport");
      const kind=zoom.dataset.brainZoom;
      if(kind==="fit"||kind==="reset") brainFit();
      else if(vp) brainZoomAt(vp.clientWidth/2,vp.clientHeight/2,
        kind==="in"?1.3:1/1.3);
      return;
    }
    if(e.target.closest&&e.target.closest("[data-brain-refresh]")){
      brainState.data=null; loadBrain(); render(); return;
    }
  });
}

/* ---------- Virtual Office (Phase 1, Alex 2026-12-05) ----------
   Lazy by design: office.js + Three.js load only when #/office
   opens; leaving stops the render loop and disposes GPU
   resources, so the rest of the site never slows down.
   All 3D logic lives in office.js — this stub only hands it
   the latest real payload on every render/SSE sync. */
let officeScriptLoading=false;
function assetUrl(metaName,fallback){
  const m=document.querySelector('meta[name="'+metaName+'"]');
  return (m&&m.getAttribute("content"))||fallback;
}
/* ---------- Route chunk loader (code-split 2026-12-06) ----------
   Planning teams/frontend/DASHBOARD-CODE-SPLIT-PLANNING-2026-12-06.md:
   route-er curated data core-e na rekhe lazy chunk-e; chunk shudhu
   oi route-e prothom ele load hoy, versioned meta asset URL
   (app.py ?v=<hash> bosay, immutable cache), ekbar-i load
   (promise cache), error hole route-e sot error + retry, load
   sheshe shudhu oi route-e thaklei render. Chunk classic script,
   window.__chunk_<key>-te data register kore — bundler noy,
   CSP script-src 'self' ottut. Data na ele page skeleton dekhay,
   khali data sotyo bole dekhano noy. */
const ROUTE_CHUNKS={
  learning:{meta:"asset-chunk-learning-data-js",
    fallback:"/chunk-learning-data.js",
    global:"__chunk_learning_data",route:"learning",
    label:"Learning"},
  "mentor-discovery":{meta:"asset-chunk-mentor-discovery-data-js",
    fallback:"/chunk-mentor-discovery-data.js",
    global:"__chunk_mentor_discovery_data",
    route:"mentor-discovery",label:"Mentor Discovery"},
  "task-flow":{meta:"asset-chunk-task-flow-js",
    fallback:"/chunk-task-flow.js",
    global:"__chunk_task_flow",
    route:"task-flow",label:"Task Flow"}};
const routeChunkState={};
/* Slice A (2026-12-06): page logic-o chunk-e; chunk factory
   (createLearningPage/createDiscoveryPage) core deps niye impl
   register kore. Core-e shudhu gate/stub + delegator. Impl na
   ele/hoile khali chunk ready noy — skeleton/error-i sotyo. */
const routeChunkImpl={};
function routeChunkDeps(){
  return {esc,icon,isReadOnlyView,quickDispatchHtml,
    routeChunkGateHtml,readOnlyGuard,render,toast,loadData,
    emptyState,fmtDate,fmtStopwatch,stopwatchHtml,STATUS_META,
    ACTIVE_STATUSES,num,state,parseRoute,ago,avatar,wheelZoom}; }
function chunkImplFn(key,name){
  return function(){
    const impl=routeChunkImpl[key];
    if(!impl||typeof impl[name]!=="function")
      throw new Error(key+" chunk not loaded yet");
    return impl[name].apply(null,arguments); }; }
function routeChunkStatus(key){
  const st=routeChunkState[key];
  return st?st.status:"idle"; }
function applyRouteChunkData(key,data){
  if(!data||typeof data!=="object") return false;
  const arr=v=>Array.isArray(v)&&v.length>0;
  /* Page impl age baniye jachai: data thakleo impl na thakle/
     bhanga hole ready noy, kichu mutate-o noy. Abar apply hole
     ager impl-i thake (state reset noy). */
  let impl=routeChunkImpl[key]||null;
  try{
    if(!impl&&key==="learning"&&
       typeof data.createLearningPage==="function")
      impl=data.createLearningPage(routeChunkDeps());
    if(!impl&&key==="mentor-discovery"&&
       typeof data.createDiscoveryPage==="function")
      impl=data.createDiscoveryPage(routeChunkDeps());
    if(!impl&&key==="task-flow"&&
       typeof data.createTaskFlowPage==="function")
      impl=data.createTaskFlowPage(routeChunkDeps());
  }catch(e){ return false; }
  if(key==="learning"){
    if(!impl||typeof impl.pageLearning!=="function"||
       !arr(data.LEARNING_TOPICS)||!arr(data.LEARNING_VIDEOS)||
       !arr(data.LEARNING_DISCOVERIES)||!arr(data.LEARNING_TRENDING))
      return false;
    LEARNING_UPDATED=data.LEARNING_UPDATED||"";
    LEARNING_TOPICS=data.LEARNING_TOPICS;
    LEARNING_VIDEOS=data.LEARNING_VIDEOS;
    LEARNING_DISCOVERIES=data.LEARNING_DISCOVERIES;
    LEARNING_TRENDING=data.LEARNING_TRENDING;
    if(typeof data.LEARNING_ALL==="function")
      LEARNING_ALL=data.LEARNING_ALL;
  }else if(key==="mentor-discovery"){
    if(!impl||typeof impl.pageMentorDiscovery!=="function"||
       !arr(data.MENTOR_DISCOVERY)||!arr(data.MENTOR_DISCOVERY_DIMS))
      return false;
    MENTOR_DISCOVERY_UPDATED=data.MENTOR_DISCOVERY_UPDATED||"";
    MENTOR_DISCOVERY_DIMS=data.MENTOR_DISCOVERY_DIMS;
    MENTOR_DISCOVERY_PHOTOS=data.MENTOR_DISCOVERY_PHOTOS||{};
    MENTOR_DISCOVERY=data.MENTOR_DISCOVERY;
  }else if(key==="task-flow"){
    /* Impl-only chunk (data nei): factory/impl bhanga ba khali
       hole ready noy, kichu mutate-o noy. */
    if(!impl||typeof impl.pageTaskFlow!=="function"||
       typeof impl.loadTaskFlow!=="function"||
       typeof impl.taskFlowHandleClick!=="function")
      return false;
  }else return false;
  routeChunkImpl[key]=impl;
  const st=routeChunkState[key]||(routeChunkState[key]={});
  st.status="ready"; st.error=""; st.promise=null;
  return true; }
function loadRouteChunk(key){
  const cfg=ROUTE_CHUNKS[key];
  if(!cfg) return Promise.reject(new Error("unknown chunk "+key));
  const st=routeChunkState[key]||
    (routeChunkState[key]={status:"idle",promise:null,error:""});
  if(st.status==="ready") return Promise.resolve(true);
  if(st.promise) return st.promise;
  if(typeof window!=="undefined"&&window[cfg.global]&&
     applyRouteChunkData(key,window[cfg.global]))
    return Promise.resolve(true);
  if(typeof document==="undefined"){
    st.status="error";
    st.error=cfg.label+" data chunk needs a browser to load";
    return Promise.reject(new Error(st.error)); }
  st.status="loading"; st.error="";
  st.promise=new Promise((resolve,reject)=>{
    const s=document.createElement("script");
    s.src=assetUrl(cfg.meta,cfg.fallback);
    s.async=true;
    s.onload=()=>{
      if(applyRouteChunkData(key,window[cfg.global])){
        resolve(true); return; }
      st.status="error"; st.promise=null;
      st.error=cfg.label+" data chunk loaded empty — "+
        "not showing empty data as truth";
      reject(new Error(st.error)); };
    s.onerror=()=>{
      st.status="error"; st.promise=null;
      st.error=cfg.label+" data could not load — "+
        "check the connection and retry";
      reject(new Error(st.error)); };
    document.head.appendChild(s); });
  const rerender=()=>{
    if(state.authed&&typeof location!=="undefined"&&
       parseRoute().page===cfg.route) render(); };
  st.promise.then(rerender,rerender);
  return st.promise; }
/* Prefetch hook (planning: prothom slice-e shudhu hook, chalu
   porer slice-e mepe): Save-Data / reduced-motion-e noy. */
function prefetchRouteChunk(key){
  if(livePaused()) return; /* background prefetch OFF-এ নয় */
  try{
    if(typeof navigator!=="undefined"&&navigator.connection&&
       navigator.connection.saveData) return;
    if(typeof window!=="undefined"&&window.matchMedia&&
       window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      return;
  }catch(e){ return; }
  loadRouteChunk(key).catch(()=>{}); }
/* Route gate: data ready na hole skeleton (loading) ba sot
   error+retry; ready hole "" (asol page render hobe). Error-e
   auto-retry noy (loop hobe) — Retry button ba re-enter. */
function routeChunkGateHtml(key,title){
  const cfg=ROUTE_CHUNKS[key];
  const st=routeChunkState[key];
  if(st&&st.status==="ready") return "";
  if(st&&st.status==="error")
    return `<h1>${esc(title)}</h1>
  <p class="qd-error" role="alert">${icon("alert")}
    ${esc(st.error||(cfg.label+" data could not load"))}</p>
  <p><button type="button" class="btn primary"
    data-chunk-retry="${esc(key)}">Retry loading ${esc(cfg.label)} data</button></p>`;
  loadRouteChunk(key).catch(()=>{});
  return `<h1>${esc(title)}</h1>
  <div aria-busy="true" aria-label="Loading ${esc(cfg.label)} data">
    <p class="sub">Loading ${esc(cfg.label)} data…</p>
    <div class="skel skel-title" aria-hidden="true"></div>
    <div class="skel-row" aria-hidden="true">
      <div class="skel skel-card"></div><div class="skel skel-card"></div>
      <div class="skel skel-card"></div><div class="skel skel-card"></div>
    </div>
    <div class="skel skel-wide" aria-hidden="true"></div>
  </div>`; }
function officeAfterRender(){
  const onOffice=parseRoute().page==="office";
  if(window.__officeSync){ window.__officeSync(state.data,onOffice); return; }
  if(!onOffice||officeScriptLoading) return;
  officeScriptLoading=true;
  const s=document.createElement("script");
  s.src=assetUrl("asset-office-js","/office.js");
  s.onload=()=>{ officeScriptLoading=false;
    if(window.__officeSync)
      window.__officeSync(state.data,parseRoute().page==="office"); };
  s.onerror=()=>{ officeScriptLoading=false;
    const el=document.getElementById("office-loading");
    if(el) el.textContent="Virtual Office could not load — "+
      "check the connection and re-enter this page."; };
  document.head.appendChild(s);
}
function pageOffice(D){
  const tasks=D.tasks||[];
  const running=tasks.filter(t=>t.status==="চলছে").length;
  const blocked=tasks.filter(t=>t.status==="blocked").length;
  return `<h1>${icon("building")} Virtual Office</h1>
  <p class="sub">The company, live in 3D — every team room, who is
  typing, who is reporting to their manager, who is blocked or idle.
  Built from the same live board data as every other page
  (${canonicalTeams(D).length} teams · ${running} running · ${blocked} blocked).
  It loads only on this page and stops completely when you leave,
  so the dashboard stays fast.</p>
  <div id="office-viewport" class="office-viewport" tabindex="0"
    aria-label="Virtual office 3D view. Drag to pan, scroll or pinch to zoom, right-drag to orbit, click a person or room for details.">
    <div id="office-loading" class="office-loading">
      Opening the office… loading 3D engine</div>
  </div>
  <div class="office-legend">
    <span><i style="background:#2fbf71"></i>Typing — task running</span>
    <span><i style="background:#3d9bdc"></i>Reporting — verification</span>
    <span><i style="background:#f04e4e"></i>Blocked</span>
    <span><i style="background:#f5b301"></i>Waiting — planning / approval</span>
    <span><i style="background:#22b8a6"></i>Celebrating — just done</span>
    <span><i style="background:#7a8499"></i>Sleeping — stale, no progress 5m+</span>
    <span>Drag to pan · scroll/pinch to zoom · right-drag to orbit ·
    click a person for their work · room sign click focuses the room</span>
  </div>
  <p class="small muted">Offshore zone: Hermes, News Agent and Brother's
  Agent (read-only) get desks on the island — a desk shows
  “awaiting connection” until that agent is actually connected.
  3D engine: Three.js r160, vendored locally (MIT licence,
  <a class="office-licence-link" href="/THREE-LICENSE.txt" target="_blank" rel="noopener">licence text</a>);
  all models are procedural, built in code.</p>`;
}

/* ---------- Alex Learning (Alex 2026-12-05 23:01 +06; interactive
   card upgrade same night, Boss feedback: too simple/small, content
   not visible, YouTube must play in-page) ----------
   Boss-er continuous development page: boro graphical card, filter
   tab, expandable detail, mark-as-learned (DB-sync 0033: mobile/
   desktop/Android eki progress; localStorage cache + pending queue
   offline fallback), verified YouTube video
   thumbnail click-e youtube-nocookie player (lazy, speed thake).
   Interaction DOM-ei hoy, full re-render noy — cholti video bhangbe
   na. Dispatch quick-dispatch pothei (board receipt, Tier C DB-te).
   Video ID gulo web-search-e ekadhik source-e verified
   (teams/frontend/ALEX-LEARNING-INTERACTIVE-REPORT-2026-12-05.md);
   banano ID/link noy. Channel card embed noy — channel ekta video
   noy, link card-i sot. */
/* Curated data lazy chunk-e (code-split 2026-12-06): asol data
   chunk-learning-data.js-e, shudhu #/learning route-e load hoy
   (loadRouteChunk). Core-e khali default; data na ele page
   skeleton/error dekhay — khali data sotyo bole dekhano noy. */
let LEARNING_UPDATED="",LEARNING_TOPICS=[],LEARNING_VIDEOS=[],
  LEARNING_DISCOVERIES=[],LEARNING_TRENDING=[];
let LEARNING_ALL=()=>LEARNING_TOPICS.concat(LEARNING_VIDEOS,
  LEARNING_DISCOVERIES,LEARNING_TRENDING);
/* Slice A: learning page logic chunk-learning-data.js-e
   (createLearningPage); core-e gate/stub shudhu. */
function pageLearning(D){
  const impl=routeChunkImpl.learning;
  if(!impl) return routeChunkGateHtml("learning",
    "Learning — Alex's development");
  return impl.pageLearning(D); }
const learningStateForTest=chunkImplFn("learning","learningStateForTest");
const learningMergeProgress=chunkImplFn("learning","learningMergeProgress");
const learningSyncLabel=chunkImplFn("learning","learningSyncLabel");
/* ===== Mentor Discovery (Alex 2026-12-06 01:53) =====
   Internet research shortlist: top scalping/intraday mentor যাদের
   strategy mechanical ও automation-যোগ্য। Research Team সাপ্তাহিক
   refresh করে; score evidence-ভিত্তিক, বানানো সংখ্যা নয়।
   Planning: teams/frontend/MENTOR-DISCOVERY-PLANNING-2026-12-06.md
   Shortlist source: teams/research/MENTOR-DISCOVERY-SHORTLIST-2026-12-06.md */
/* Curated data lazy chunk-e (code-split 2026-12-06): asol data
   chunk-mentor-discovery-data.js-e, shudhu #/mentor-discovery
   mentor mode-e load hoy (loadRouteChunk). Core-e khali default;
   data na ele page skeleton/error dekhay — khali shortlist sotyo
   bole dekhano noy. DB candidates ele seguloi sotyo, chunk shudhu
   offline fallback + dims/photos. */
let MENTOR_DISCOVERY_UPDATED="",MENTOR_DISCOVERY_DIMS=[],
  MENTOR_DISCOVERY_PHOTOS={},MENTOR_DISCOVERY=[];
/* Slice A: mentor/strategy/repo discovery page logic
   chunk-mentor-discovery-data.js-e (createDiscoveryPage);
   core-e gate/stub shudhu. Strategy/repo mode toggle page-er
   bhitorei, tai chunk load-er porei mode bodlay — age skeleton/
   error+Retry, khali page sotyo bole noy. */
function pageMentorDiscovery(D){
  const impl=routeChunkImpl["mentor-discovery"];
  if(!impl) return routeChunkGateHtml("mentor-discovery",
    "Mentor Discovery — next mentor to clone");
  return impl.pageMentorDiscovery(D); }
const mentorDiscoveryTotal=chunkImplFn("mentor-discovery","mentorDiscoveryTotal");
const mentorDiscoveryRanked=chunkImplFn("mentor-discovery","mentorDiscoveryRanked");
const mentorDiscoveryMain=chunkImplFn("mentor-discovery","mentorDiscoveryMain");
const mentorDiscoveryCloned=chunkImplFn("mentor-discovery","mentorDiscoveryCloned");
const mentorDiscoveryIsCloned=chunkImplFn("mentor-discovery","mentorDiscoveryIsCloned");
const mentorDiscoveryStateForTest=chunkImplFn("mentor-discovery","mentorDiscoveryStateForTest");
const mentorDiscoveryCandidates=chunkImplFn("mentor-discovery","mentorDiscoveryCandidates");
const mentorDiscoverySyncFromServer=chunkImplFn("mentor-discovery","mentorDiscoverySyncFromServer");
const pageStrategyDiscovery=chunkImplFn("mentor-discovery","pageStrategyDiscovery");
const strategyDiscoveryCardHtml=chunkImplFn("mentor-discovery","strategyDiscoveryCardHtml");
const strategyDiscoveryRanked=chunkImplFn("mentor-discovery","strategyDiscoveryRanked");
const strategyDiscoveryStateForTest=chunkImplFn("mentor-discovery","strategyDiscoveryStateForTest");
const strategyDiscoverySyncFromServer=chunkImplFn("mentor-discovery","strategyDiscoverySyncFromServer");
const discoveryToggleHtml=chunkImplFn("mentor-discovery","discoveryToggleHtml");
const pageRepoDiscovery=chunkImplFn("mentor-discovery","pageRepoDiscovery");
const repoDiscoveryCardHtml=chunkImplFn("mentor-discovery","repoDiscoveryCardHtml");
const repoDiscoveryRanked=chunkImplFn("mentor-discovery","repoDiscoveryRanked");
const repoDiscoveryStateForTest=chunkImplFn("mentor-discovery","repoDiscoveryStateForTest");
const repoDiscoverySyncFromServer=chunkImplFn("mentor-discovery","repoDiscoverySyncFromServer");

/* ---------- Live Task Flow (code-split slice kha 2026-12-06) ----------
   Page logic chunk-task-flow.js-e (createTaskFlowPage), shudhu
   #/task-flow route-e lazy load hoy; core-e gate/stub shudhu.
   Impl na ele skeleton, bhanga/khali chunk-e sot error+Retry —
   khali canvas sotyo bole dekhano noy. Gesture listener chunk
   load-er pore register hoy (.tf-* shudhu oi route-ei thake).
   Planning: teams/frontend/DASHBOARD-CODE-SPLIT-PLANNING-2026-12-06.md */
function pageTaskFlow(D){
  const impl=routeChunkImpl["task-flow"];
  if(!impl) return routeChunkGateHtml("task-flow","Live Task Flow");
  return impl.pageTaskFlow(D); }
function loadTaskFlow(force){
  if(livePaused()) return;
  const impl=routeChunkImpl["task-flow"];
  if(impl) return impl.loadTaskFlow(force); }
const taskFlowStateForTest=chunkImplFn("task-flow","taskFlowStateForTest");
const taskFlowNodes=chunkImplFn("task-flow","taskFlowNodes");
const taskFlowNoteHtml=chunkImplFn("task-flow","taskFlowNoteHtml");
const taskFlowCanvasHtml=chunkImplFn("task-flow","taskFlowCanvasHtml");
const taskFlowConnectorHtml=chunkImplFn("task-flow","taskFlowConnectorHtml");
const taskFlowLayout=chunkImplFn("task-flow","taskFlowLayout");
const taskFlowDoneDropdownHtml=chunkImplFn("task-flow","taskFlowDoneDropdownHtml");
const taskFlowInnerView=chunkImplFn("task-flow","taskFlowInnerView");
const taskFlowInnerZoom=chunkImplFn("task-flow","taskFlowInnerZoom");
const taskFlowInnerGeom=chunkImplFn("task-flow","taskFlowInnerGeom");


/* ---------- shell ---------- */
const NAV=[
  {key:"home",label:""+icon("home")+" Home"},
  {key:"trading",label:""+icon("chart")+" Trading Home"},
  {key:"projects",label:""+icon("folder")+" Project Management"},
  {key:"next-moves",label:""+icon("compass")+" Founder Next Moves"},
  {key:"adiba-kanban",label:""+icon("kanban")+" Adiba Kanban"},
  {key:"decisions",label:""+icon("scale")+" Decision Inbox",badge:"decisions"},
  {key:"problems",label:""+icon("clipboard")+" Problems & Decisions"},
  {key:"chats",label:""+icon("link")+" Chats",badge:"chats"},
  {key:"agents",label:""+icon("users")+" Agents Hub"},
  {key:"kanban",label:""+icon("kanban")+" Kanban Board"},
  {key:"task-flow",label:""+icon("network")+" Live Task Flow"},
  {key:"timeline",label:""+icon("calendar")+" Timeline"},
  {key:"team",label:""+icon("users")+" Team Workload"},
  {key:"kpi",label:""+icon("target")+" KPI"},
  {key:"org",label:""+icon("network")+" Organization Tree"},
  {key:"office",label:""+icon("building")+" Virtual Office"},
  {key:"brain",label:""+icon("brain")+" Brain"},
  {key:"alignment",label:""+icon("compass")+" Alignment / Adiba"},
  {key:"chain",label:""+icon("link")+" Live Chain"},
  {key:"blockers",label:""+icon("ban")+" Blockers",badge:"blockers"},
  {key:"mama",label:""+icon("teacher")+" Mama Queue",badge:"mama"},
  {key:"risk",label:""+icon("shield")+" Risk / Kill-Switch"},
  {key:"finance",label:""+icon("wallet")+" Finance"},
  {key:"goal",label:""+icon("target")+" Goal"},
  {key:"devices",label:""+icon("monitor")+" Devices"},
  {key:"reports",label:""+icon("chart")+" Reports"},
  {key:"alerts",label:""+icon("bell")+" Needs Action",badge:"alerts"},
  {key:"evidence",label:""+icon("search")+" Evidence & Performance"},
  {key:"learning",label:""+icon("book")+" Learning"},
  {key:"mentor-discovery",label:""+icon("search")+" Mentor Discovery"},
  {key:"audit",label:""+icon("receipt")+" Audit Log"},
  {key:"access",label:""+icon("shield")+" Access"},
  {key:"settings",label:""+icon("settings")+" Settings"}
];
/* Sidebar section-wise (Alex 2026-12-05 ~16:18): Main-এ সব নয়,
   related type অনুযায়ী section — বুঝতে সহজ। Mentor/System project
   section দুটো Work-এর পরে বসে (render-এ splice)। */
const NAV_SECTIONS=[
  {label:"OVERVIEW",keys:["home","trading","projects","next-moves","adiba-kanban","goal"]},
  {label:"DECISIONS & COMMUNICATION",keys:["decisions","problems","alerts","mama","chats"]},
  {label:"WORK & TEAMS",keys:["kanban","task-flow","timeline","team","kpi","org","office","chain","blockers"]},
  {label:"TRADING & MONEY",keys:["mentor-discovery","risk","finance","reports"]},
  {label:"KNOWLEDGE",keys:["brain","alignment","evidence","learning"]},
  {label:"AGENTS & SYSTEM",keys:["agents","devices","audit","access","settings"]}
];
/* Pin (Alex 2026-12-05 ~16:18): menu item pin করলে উপরে PINNED
   section-এ থাকে, localStorage-এ persist — reload-এও থাকে।
   Pin value: NAV key অথবা "space:<space_key>" (project item)। */
function pinnedNav(){
  try{ const v=JSON.parse(localStorage.getItem("adiba-nav-pins")||"[]");
    return Array.isArray(v)?v.filter(x=>typeof x==="string"):[]; }
  catch(e){ return []; }
}
function togglePin(key){
  const pins=pinnedNav(), i=pins.indexOf(key);
  if(i>=0) pins.splice(i,1); else pins.push(key);
  try{ localStorage.setItem("adiba-nav-pins",JSON.stringify(pins)); }catch(e){}
  return i<0;
}
function pinSpan(key,name,pins){
  const on=pins.includes(key);
  return `<span class="nav-pin${on?" on":""}" data-pin="${esc(key)}"
    role="button" tabindex="0" aria-pressed="${on}"
    aria-label="${on?"Unpin":"Pin"} ${esc(name)}"
    title="${on?"Unpin":"Pin to top"}">${icon("pin")}</span>`;
}
function parseRoute(){
  const h=(location.hash||"#/home").replace(/^#\//,"");
  const parts=h.split("/").map(decodeURIComponent);
  if(parts[0]==="project"&&parts[1])
    return {page:"project",project:parts[1],tab:parts[2]||"overview"};
  if(parts[0]==="search") return {page:"search",q:parts.slice(1).join("/")};
  return {page:parts[0]||"home"};
}
/* Mobile app bottom nav (Alex 2026-12-05 ~14:32): full app UI on
   phones — thumb-reach tabs with live badges; More opens the drawer
   with every page. Desktop never sees it (CSS ≤760px only). */
function bottomNavHtml(route,badges){
  const tabs=[
    {key:"home",label:"Home",ic:"home"},
    {key:"trading",label:"Trading",ic:"chart"},
    {key:"decisions",label:"Decisions",ic:"scale",badge:badges.decisions},
    {key:"chats",label:"Chats",ic:"link",badge:badges.chats}];
  return `<nav class="bottom-nav" aria-label="App">
    ${tabs.map(t=>`<button data-nav="${t.key}"
      aria-current="${route.page===t.key}">${icon(t.ic)}
      <span>${t.label}</span>${t.badge?
        `<span class="bn-badge">${t.badge>99?"99+":t.badge}</span>`:""}</button>`).join("")}
    <button data-menu="1" aria-label="More pages">${icon("menu")}
      <span>More</span>${badges.alerts?
        `<span class="bn-badge">${badges.alerts>99?"99+":badges.alerts}</span>`:""}</button>
  </nav>${installBannerHtml()}`;
}
let deferredInstall=null;
function installBannerHtml(){
  if(!deferredInstall) return "";
  try{ if(localStorage.getItem("adiba-install-dismissed")) return ""; }
  catch(e){}
  return `<div class="install-banner" role="dialog"
    aria-label="Install Adiba app">${avatar("Adiba")}
    <span><b>Install Adiba app</b><small>Opens in one tap from your home screen</small></span>
    <button class="btn" data-install="1">Install</button>
    <button class="install-x" data-install-dismiss="1"
      aria-label="Dismiss">×</button></div>`;
}
function renderLogin(){
  /* শুধু email+password (Alex 2026-12-05, interconnected
     finalization): browser/Android/Windows সব জায়গায় একই login,
     token toggle UI থেকে সরানো। Backend token fallback নীরব
     lockout-সুরক্ষা হিসেবে আছে, Alex যাচাইয়ের পর retire সিদ্ধান্ত। */
  document.getElementById("app").innerHTML=`
  <div class="login-wrap"><div class="login-card">
    <div class="mark"></div>
    <h1>Adiba Dashboard</h1>
    <p class="muted">The Boss's Command Center — sign in with your
    email and password.</p>
    <label class="sr-only" for="login-email">Email</label>
    <input id="login-email" type="email" autocomplete="username"
      inputmode="email" autocapitalize="none" spellcheck="false"
      placeholder="Email" aria-label="Email"${state.loginError?' aria-describedby="login-error" aria-invalid="true"':""}
      value="${esc(state.loginEmail||"")}">
    <label class="sr-only" for="login-password">Password</label>
    <input id="login-password" type="password"
      autocomplete="current-password"
      placeholder="Password" aria-label="Password"${state.loginError?' aria-describedby="login-error" aria-invalid="true"':""}>
    <button class="btn" id="login-btn">Sign in →</button>
    ${state.loginError?`<div class="err" id="login-error" role="alert">${esc(state.loginError)}</div>`:""}
    <div class="login-divider" aria-hidden="true"><span>Agent access</span></div>
    <label class="sr-only" for="agent-token">Agent token</label>
    <input id="agent-token" type="password" autocomplete="off"
      autocapitalize="none" spellcheck="false"
      placeholder="Agent token" aria-label="Agent token">
    <button class="btn btn-agent" id="agent-login-btn">Agent sign in</button>
    <div class="err" id="agent-login-error" role="alert" hidden></div>
    <p class="small muted">Agents sign in with their own token for a
    read-only, tenant-scoped session.</p>
    <p class="small muted">No data is visible without auth. Login attempts are rate-limited and audited.
    This app's cookies must be allowed, or the login will not hold
    (Chrome → Site settings → Cookies → Allow).</p>
  </div></div>`;
  const btn=document.getElementById("login-btn");
  const fields=[document.getElementById("login-email"),
    document.getElementById("login-password")];
  let submitting=false;
  const go=async()=>{
    if(submitting) return; submitting=true;
    /* ভুল হলেও email মুছবে না — শুধু password আবার দিলেই হবে
       (Zara sign-in blocked report, 2026-12-06)। Password কখনো
       state/localStorage-এ রাখা হয় না। */
    state.loginEmail=fields[0].value.trim();
    btn.disabled=true; btn.textContent="Verifying…";
    const payload={email:state.loginEmail,password:fields[1].value};
    try{
      const r=await fetch("/api/v1/login",{method:"POST",
        headers:{"Content-Type":"application/json"},
        body:JSON.stringify(payload)});
      if(r.ok){ state.loginError=""; state.authed=true; await loadData(); startSSE(); if(liveManualOff) render(); }
      else{
        const j=await r.json().catch(()=>({}));
        state.loginError=j.error||"Login failed";
        renderLogin();
        const pw=document.getElementById("login-password");
        if(pw) pw.focus();
      }
    }catch(e){ state.loginError="Cannot reach the server — check connection and retry";
      renderLogin();
      const pw=document.getElementById("login-password");
      if(pw) pw.focus(); }
  };
  btn.addEventListener("click",go);
  fields.forEach(f=>f.addEventListener("keydown",
    e=>{if(e.key==="Enter")go();}));
  /* Agent sign-in (Zara visual QA blocked 135dcac3, 2026-12-06):
     agent নিজের Bearer token দিয়ে POST /api/v1/agent-session
     exchange করে tenant-scoped read-only session cookie নেয়
     (server-side verified 200, zara tenant)। Token কখনো state/
     localStorage/log-এ নয় — submit-এর পর field সঙ্গে সঙ্গে
     খালি, ব্যর্থ হলেও খালি। Owner email+password অপরিবর্তিত। */
  const agentBtn=document.getElementById("agent-login-btn");
  const agentField=document.getElementById("agent-token");
  const agentErr=document.getElementById("agent-login-error");
  /* FEBE1105: error div সবসময় DOM-এ hidden থাকে বলে static
     aria-describedby দিলে screen reader খালি div-এ নির্দেশ পেত —
     তাই error দেখালেই describedby+invalid যোগ, লুকালেই সরানো। */
  const agentShowErr=msg=>{
    agentErr.textContent=msg; agentErr.hidden=false;
    agentField.setAttribute("aria-describedby","agent-login-error");
    agentField.setAttribute("aria-invalid","true");
  };
  const agentHideErr=()=>{
    agentErr.hidden=true;
    agentField.removeAttribute("aria-describedby");
    agentField.removeAttribute("aria-invalid");
  };
  let agentSubmitting=false;
  const agentGo=async()=>{
    if(agentSubmitting) return;
    const token=agentField.value.trim();
    agentField.value="";
    if(!token){
      agentShowErr("Enter your agent token to sign in.");
      agentField.focus(); return;
    }
    agentSubmitting=true;
    agentBtn.disabled=true; agentBtn.textContent="Verifying…";
    agentHideErr();
    try{
      const r=await fetch("/api/v1/agent-session",{method:"POST",
        headers:{"Authorization":"Bearer "+token}});
      if(r.ok){ state.loginError=""; state.authed=true;
        await loadData(); startSSE();
        if(liveManualOff) render(); return; }
      agentShowErr(r.status===401||r.status===403
        ? "Agent sign-in failed — check the token and retry."
        : "Agent sign-in is unavailable right now — retry shortly.");
    }catch(e){
      agentShowErr(
        "Cannot reach the server — check connection and retry.");
    }
    agentSubmitting=false;
    agentBtn.disabled=false; agentBtn.textContent="Agent sign in";
    agentField.focus();
  };
  agentBtn.addEventListener("click",agentGo);
  agentField.addEventListener("keydown",
    e=>{if(e.key==="Enter")agentGo();});
  (state.loginEmail?fields[1]:fields[0]).focus();
}
function sidebarNavHtml(route,badges,pins,projectsHtml,spaces){
  const byKey={}; for(const n of NAV) byKey[n.key]=n;
  const btn=n=>`<button data-nav="${n.key}"
        aria-current="${route.page===n.key}">${n.label}
        ${n.badge?`<span class="cnt ${badges[n.badge]?(n.badge==="decisions"?"decision":n.badge==="alerts"||n.badge==="blockers"?"alert":""):"cnt-empty"}"${badges[n.badge]?` title="${badges[n.badge]}"`:' aria-hidden="true"'}>${badges[n.badge]?(badges[n.badge]>99?"99+":badges[n.badge]):""}</span>`:""}
        ${pinSpan(n.key,n.label.replace(/<[^>]+>/g,"").trim(),pins)}
        </button>`;
  const sectionHtml=sec=>`<div class="nav-label">${sec.label}</div>
      <nav class="side">${sec.keys.map(k=>byKey[k]).filter(Boolean).map(btn).join("")}</nav>`;
  /* Pinned: NAV item + project space দুটোই; space button projectsHtml-র
     মতোই, শুধু এখানে আবার resolve করা। অজানা pin বাদ। */
  const pinnedBtns=pins.map(k=>{
    if(k.startsWith("space:")){
      const sk=k.slice(6), sp=(spaces||[]).find(x=>x.space_key===sk);
      if(!sp) return "";
      return `<button data-nav="project/${esc(sk)}/overview"
        aria-current="${route.page==="project"&&route.project===sk}">
        ${icon(spaceKind(sp)==="mentor"?"teacher":"folder")} <span class="nav-lbl" title="${esc(displaySpaceName(sp))}">${esc(displaySpaceName(sp))}</span>
        ${pinSpan(k,displaySpaceName(sp),pins)}</button>`;
    }
    return byKey[k]?btn(byKey[k]):"";
  }).join("");
  const pinnedHtml=pinnedBtns?`<div class="nav-label nav-pinned-label">${icon("pin")} PINNED</div>
      <nav class="side nav-pinned">${pinnedBtns}</nav>`:"";
  return pinnedHtml+NAV_SECTIONS.map((sec,i)=>
    sectionHtml(sec)+(i===2?projectsHtml:"")).join("");
}
/* ===== Mobile app-UI reference rebuild (Alex 2026-12-05 ~17:04) =====
   Structure reference only (greeting header, big headline, hero
   summary card, chip filters, clean list cards, bottom nav) —
   our sky-blue glassy identity/themes unchanged. Rendered always,
   visible only ≤760px (CSS); desktop markup/behaviour untouched.
   Every number is live payload data; empty areas say so honestly.
   Planning: teams/frontend/MOBILE-APP-UI-REFERENCE-REBUILD-PLANNING-2026-12-05.md */
/* Sidebar project count count-truth (indexing audit B):
   tenant_projects tasks_open aggregate; aggregate না থাকলে
   capped payload open count fallback। */
function sidebarProjectCounts(D){
  const counts={};
  let seen=false;
  for(const p of (D&&D.tenant_projects)||[]){
    if(!p||!aggInView(D,p)||p.tasks_open==null) continue;
    counts[p.space_key]=(counts[p.space_key]||0)+
      (Number(p.tasks_open)||0);
    seen=true;
  }
  if(seen) return counts;
  for(const t of (D&&D.tasks)||[])
    if(OPEN_STATUSES.includes(t.status))
      counts[t.space_key]=(counts[t.space_key]||0)+1;
  return counts;
}
function mobileAppHead(route,D,k,badges,curAgent){
  const tasks=D.tasks||[];
  const agg=(D.journal_agg||[])[0]||{};
  const attention=attentionQueue(D);
  const mamaOpen=k.mamaOpen;
  const donePct=k.total?Math.round(k.done/k.total*100):0;
  const owner=D.principal_kind==="owner";
  const agentName=curAgent.name||"Adiba";
  const nowDhaka=new Date(new Date().toLocaleString("en-US",
    {timeZone:"Asia/Dhaka"}));
  const hr=nowDhaka.getHours();
  const greet=hr<5?"Good night":hr<12?"Good morning"
    :hr<17?"Good afternoon":hr<21?"Good evening":"Good night";
  const dateLine=nowDhaka.toLocaleDateString("en-GB",
    {weekday:"short",day:"numeric",month:"short"});
  const TITLES={home:"Home",trading:"Trading",projects:"Projects",
    decisions:"Decisions",kanban:"Tasks",mama:"Mama Queue",org:"Organization",
    brain:"Brain",devices:"Devices",evidence:"Evidence",agents:"Agents",
    chats:"Chats",settings:"Settings",office:"Virtual Office",
    timeline:"Timeline",team:"Teams",chain:"Live Chain",blockers:"Blockers",
    risk:"Risk",finance:"Finance",goal:"Goal",reports:"Reports",
    alerts:"Needs Action",audit:"Audit Log",access:"Access",search:"Search",learning:"Learning","mentor-discovery":"Mentor Discovery",kpi:"KPI",alignment:"Alignment",problems:"Problems & Decisions","next-moves":"Founder Next Moves","adiba-kanban":"Adiba Kanban"};
  const EYEBROW={home:"Command Center",trading:"Engines · Demo locked",
    projects:"Mentor projects first",decisions:"Decision Inbox",
    kanban:"Kanban Board",mama:"Mama gate · target ≤3",org:"Chain of command",
    brain:"Second Brain",devices:"Live compute",evidence:"Proof, not claims",
    agents:"Agent ecosystem",chats:"Conversations",settings:"Theme · session",
    office:"Who is working now",timeline:"Work over time",team:"Workload",
    chain:"Who handed work to whom",blockers:"We never give up",
    risk:"Kill-switch · Tier C",finance:"Honest numbers",goal:"$500K / 6 months",
    reports:"Daily · weekly · monthly",alerts:"Attention queue",problems:"Fixed means re-verified",
    audit:"Every action recorded",access:"Tokens & sharing",search:"Find anything",learning:"Alex's development","mentor-discovery":"Next mentor to clone",kpi:"Quality scores",alignment:"System checks","next-moves":"15 moves, always ready","adiba-kanban":"Received to Monitoring"};
  /* Hero per page: [label, big value, sub, ringPct|null, ringLabel,
     [[mini value, mini label] x3]] — real data only. */
  const H={
    home:[k.decisionsPending?"Decisions waiting for you":"Running now",
      k.decisionsPending||k.running,
      k.decisionsPending?"Tap Decisions below to answer":"tasks in motion right now",
      donePct,"done",
      k.decisionsPending?[[k.running,"Running"],[k.verify,"Verification"],
        [k.blocked+k.parked,"Blocked/Parked"]]
      :[[k.verify,"Verification"],[k.blocked+k.parked,"Blocked/Parked"],[k.done,"Done"]]],
    trading:["Journal net (Demo)",fmtMoney(agg.net_pnl||0),
      (agg.trades||0)+" journal trades · Demo profit is not real income",
      null,"",[[(D.engines||[]).length,"Engines"],[(D.mentors||[]).length,"Mentors"],
      [icon("lock")+" Locked","Demo Gate"]]],
    projects:["Open tasks",Object.values(sidebarProjectCounts(D))
      .reduce((a,n)=>a+n,0)||
      tasks.filter(t=>OPEN_STATUSES.includes(t.status)).length,
      "across every project space",donePct,"done",
      [[(D.spaces||[]).filter(s=>spaceKind(s)==="mentor").length,"Mentor projects"],
       [(D.spaces||[]).filter(s=>spaceKind(s)!=="mentor").length,"System areas"],
       [k.running,"Running"]]],
    decisions:["Pending for Alex",k.decisionsPending,
      k.decisionsPending?"oldest first — answer below":"nothing waiting. All clear",
      null,"",[[(D.decision_requests||[]).filter(r=>r.status==="decision_given").length,"Given"],
      [(D.decision_requests||[]).filter(r=>r.tier==="tier_c"&&["pending","deferred"].includes(r.status)).length,"Tier C"],
      [mamaOpen,"At Mama gate"]]],
    kanban:["Running now",k.running,k.total+" tasks on the board",
      donePct,"done",[[k.verify,"Verification"],[k.waiting,"Queue"],[k.done,"Done"]]],
    mama:["At the Mama gate",mamaOpen,
      mamaOpen>3?"over target ≤3 — triage needed":"within target ≤3",
      Math.min(100,Math.round(mamaOpen/3*100)),"of ≤3",
      [[(mamaBreakdown(D)||{}).withReceipt??tasks.filter(t=>["mama","mama_then_alex"].includes(t.gate)&&num(t.receipts)>0).length,"With receipt"],
       [k.verify,"Verification"],[k.done,"Done total"]]],
    org:["Teams",canonicalTeams(D).length,"chain of command, live",
      null,"",[[k.running,"Running"],[k.verify,"Verification"],
      [attention.length,"Needs action"]]],
    brain:(()=>{ const B=(typeof brainState!=="undefined"&&brainState.data)||null;
      return ["Brain notes",B?(B.nodes||[]).length:"…",
        B?(B.edges||[]).length+" links between notes":"loading the vault…",
        null,"",[[B?(B.edges||[]).length:"…","Links"],
        [B?(B.sections||[]).length:"…","Sections"],[k.running,"Running"]]]; })(),
    devices:["Devices online",
      (D.device_metrics||[]).length
        ?(D.device_metrics||[]).filter(d=>d.online).length+"/4":"—/4",
      (D.device_metrics||[]).length?"live RAM · CPU · storage":"collector has not reported yet",
      (D.device_metrics||[]).length?Math.round((D.device_metrics||[])
        .filter(d=>d.online).length/4*100):null,"online",
      [[k.running,"Running"],[k.blocked,"Blocked"],[attention.length,"Needs action"]]],
    evidence:["Done with evidence",donePct+"%",
      k.done+" of "+k.total+" tasks closed with proof",donePct,"done",
      [[k.done,"Done"],[k.verify,"Verification"],[k.running,"Running"]]],
    agents:["Agents",(D.tenants||[]).length,"one DB, one Brain, walls intact",
      null,"",[[badges.chats||0,"Unread chats"],[k.running,"Running"],
      [k.decisionsPending,"Decisions"]]],
    chats:["Unread messages",badges.chats||0,
      (D.chat_threads||[]).length+" conversation threads",null,"",
      [[(D.chat_threads||[]).length,"Threads"],[k.decisionsPending,"Decisions"],
       [attention.length,"Needs action"]]],
    settings:["Theme",(THEMES.find(t=>t.key===currentTheme())||{}).label||"Black",
      currentMode()==="light"?"Light mode":"Dark mode",null,"",
      [[k.running,"Running"],[k.decisionsPending,"Decisions"],
       [attention.length,"Needs action"]]],
    office:["Working now",k.running,
      overviewTeams(D).runningTeams
        +" teams working (running or verification)",donePct,"done",
      [[k.verify,"Verification"],[k.blocked,"Blocked"],[mamaOpen,"Mama gate"]]],
    alerts:["Needs action",attention.length,
      attentionCounts(attention).critical+" critical",null,"",
      [[k.openBlockers,"Blockers"],[k.decisionsPending,"Decisions"],
       [k.blocked+k.parked,"Blocked/Parked"]]],
    blockers:["Open blockers",k.openBlockers,"we never give up — solution path always",
      null,"",[[k.blocked,"Blocked tasks"],[k.parked,"Parked"],[k.running,"Running"]]],
    problems:(()=>{ const S=(problemState.data&&problemState.data.summary)||null;
      return ["Fixed · Verified",S?S.fixed_verified:"…",
        S?S.recurred+" recurred · "+S.open+" open · "+S.fixing+" fixing"
          :"loading the registry…",
        null,"",[[S?S.total:"…","Total"],
        [S?S.decisions_working+"/"+S.decisions_total:"…","Decisions working"],
        [S?S.recurred:"…","Recurred"]]]; })(),
    "next-moves":(()=>{ const N=nextMovesState.data;
      return ["Active next moves",N?N.active.length+" / "+N.target:"…",
        nextMovesState.fixture?"preview fixture — API not live yet"
          :N?"dispatch one, or tick it on call":"loading your next moves…",
        null,"",[[N?N.completed.length:"…","Completed"],
        [N&&N.pool!=null?N.pool:"…","Pool ready"],[k.running,"Running"]]]; })(),
    "adiba-kanban":(()=>{ const A=adibaKanbanState.data;
      const probs=A&&Array.isArray(A.problems)?A.problems:null;
      const openP=probs?probs.filter(x=>["open","fixing","recurred"]
        .includes(problemStatusKey(x.status))).length:null;
      return ["Cards with Adiba",A?A.tasks.length:"…",
        adibaKanbanState.fixture?"preview fixture — API not live yet"
          :A?"Received → Monitoring, watcher-verified"
          :"loading Adiba's board…",
        null,"",[[openP==null?"…":openP,"Open problems"],
        [probs?probs.length:"…","Problems total"],
        [k.running,"Running"]]]; })(),
    goal:["Goal","$500K","6 months · Dec 2026 – Jun 2027",donePct,"tasks done",
      [[(D.engines||[]).length,"Engines"],[agg.trades||0,"Journal trades"],
       [fmtMoney(agg.net_pnl||0),"Journal net"]]],
    finance:["Journal net (Demo)",fmtMoney(agg.net_pnl||0),
      "no real-money trading yet — honest zero",null,"",
      [[agg.trades||0,"Trades"],[(D.engines||[]).length,"Engines"],
       [icon("lock")+" Locked","Demo Gate"]]],
    risk:["Per-trade risk","2%","of current equity · kill-switch at 50% drawdown",
      null,"",[[icon("lock")+" Locked","Demo Gate"],[k.openBlockers,"Blockers"],
       [k.running,"Running"]]],
  };
  const fallback=["Running now",k.running,k.total+" tasks on the board",
    donePct,"done",[[k.verify,"Verification"],[k.decisionsPending,"Decisions"],
    [k.done,"Done"]]];
  let hero=H[route.page]||fallback;
  let title=TITLES[route.page]||"Home";
  let eyebrow=EYEBROW[route.page]||"Command Center";
  if(route.page==="project"){
    const sp=(D.spaces||[]).find(s=>s.space_key===route.project);
    const pt=tasks.filter(t=>t.space_key===route.project);
    const pa=projectAggFor(D,route.project);
    const pdone=(pa&&pa.done)??pt.filter(t=>t.status==="সম্পন্ন").length;
    const ptotal=(pa&&pa.total)??pt.length;
    title=sp?displaySpaceName(sp):mentorDisplayLabel(route.project,route.project);
    eyebrow=sp&&spaceKind(sp)==="mentor"?"Mentor project":"System · internal";
    hero=["Open tasks",(pa&&pa.open)??
      pt.filter(t=>OPEN_STATUSES.includes(t.status)).length,
      ptotal+" tasks in this project",
      ptotal?Math.round(pdone/ptotal*100):0,"done",
      [[(pa&&pa.running)??pt.filter(t=>t.status==="চলছে").length,"Running"],
       [(pa&&pa.verification)??
         pt.filter(t=>t.status==="verification").length,"Verification"],
       [pdone,"Done"]]];
  }
  const [hLabel,hBig,hSub,ringPct,ringLabel,minis]=hero;
  const ring=ringPct===null?"":`<div class="app-hero-ring" role="img"
    aria-label="${ringPct}% ${esc(ringLabel)}"
    style="background:conic-gradient(var(--sky-light) 0 ${ringPct}%,rgba(255,255,255,.16) ${ringPct}% 100%)">
    <span><b>${ringPct}%</b><small>${esc(ringLabel)}</small></span></div>`;
  /* Chip row: status chips scroll the board columns (Kanban/Mama);
     everywhere else quick-action navigation chips with live counts. */
  let chips;
  if(route.page==="kanban"||route.page==="mama"){
    /* Chips = desktop column badge-এর হুবহু একই aggregate সংখ্যা
       ও একই ক্রম (scroll index মেলে); Mama chip-ও mama_breakdown
       aggregate, capped payload গোনা নয়। */
    const mb=mamaBreakdown(D);
    const mamaCol=(aggVal,sts)=>aggVal!=null?aggVal
      :tasks.filter(t=>["mama","mama_then_alex"].includes(t.gate)
        &&sts.includes(t.status)).length;
    const cols=route.page==="kanban"
      ?[["Queue",k.waiting],["Awaiting",k.awaiting||0],
        ["Ready (প্রস্তুত)",k.ready],["Alarm",k.alarm],
        ["Running",k.running],["Verification",k.verify],
        ["Blocked/Parked",k.blocked+k.parked],["Done",k.done]]
      :[["In Queue",mamaCol(mb&&mb.waiting,
          ["পাওয়া","planning","অনুমোদন-অপেক্ষা","blocked","parked"])],
        ["Mama Working",mamaCol(mb&&mb.working,["চলছে"])],
        ["Delivered",mamaCol(mb&&mb.delivered,["verification"])],
        ["Done",mamaCol(mb&&mb.done,["সম্পন্ন"])]];
    chips=cols.map((c,i)=>`<button class="app-chip" data-colscroll="${i}">
      ${esc(c[0])}<span class="app-chip-n" title="${c[1]}">${c[1]>99?"99+":c[1]}</span></button>`).join("");
  }else{
    const quick=[["decisions","scale","Decisions",badges.decisions],
      ["kanban","kanban","Tasks",k.running],["mama","teacher","Mama",badges.mama],
      ["alerts","bell","Action",badges.alerts],["chats","link","Chats",badges.chats],
      ["trading","chart","Trading",0],["devices","monitor","Devices",0]];
    chips=quick.map(q=>`<button class="app-chip${route.page===q[0]?" on":""}"
      data-nav="${q[0]}">${icon(q[1])}${q[2]}<span class="app-chip-n${q[3]?"":" app-chip-n-empty"}"${q[3]?` title="${q[3]}"`:' aria-hidden="true"'}>${q[3]?(q[3]>99?"99+":q[3]):""}</span></button>`).join("");
  }
  const headline=route.page==="home"
    ?(k.decisionsPending?k.decisionsPending+" decision"
        +(k.decisionsPending===1?" needs":"s need")+" you"
      :k.running?k.running+" task"+(k.running===1?"":"s")+" running now"
      :"All quiet right now")
    :title;
  return `<section class="app-head" data-page="${esc(route.page)}" aria-label="Page summary">
    ${route.page==="home"?`<div class="app-greet">
      ${agentAvatarHtml({key:curAgent.key,name:agentName},"app-greet-avatar")}
      <div><div class="app-greet-hi">${greet}${owner?", Boss":""}</div>
      <div class="app-greet-date">${esc(dateLine)} · ${esc(agentName)} reporting</div></div>
      <span class="app-greet-live"><span class="dot"></span>Live</span></div>`
    :`<div class="app-eyebrow">${esc(eyebrow)}</div>`}
    <h1 class="app-headline">${esc(headline)}</h1>
    <div class="app-hero">
      <div class="app-hero-main">
        <div class="app-hero-label">${esc(hLabel)}</div>
        <div class="app-hero-big">${hBig}</div>
        <div class="app-hero-sub">${esc(hSub)}</div>
      </div>${ring}
      <div class="app-hero-minis">${minis.map(m=>
        `<div class="app-mini"><b>${m[0]}</b><span>${esc(m[1])}</span></div>`).join("")}
      </div>
    </div>
    <div class="app-chips" role="group" aria-label="Quick actions">${chips}</div>
  </section>`;
}
let inlineStyleWorks=null;
/* R34 — region swap compared the new HTML with the LIVE region's
   outerHTML. Post-render code (layoutApply data-layout-*,
   labelTableCells data-label, number motion, update fx …) always
   mutates the live DOM, so the compare never matched: every SSE/live
   update replaced the whole <main> even with identical data — full
   style recalc + layout of 1–3k nodes (15–34ms) and scroll restore.
   Now each inserted region remembers its PRISTINE serialization
   (as rendered, before mutation); a region is kept when the new
   render serializes identically. Unknown (never recorded) region →
   old live compare, i.e. previous behaviour. */
const PRISTINE_HTML=new WeakMap();
const PRISTINE_SELS=["main","aside.sub",".overview-panel",".chat-panel",
  ".decision-slide",".decision-pill",".bottom-nav","aside.side .cnt",
  ".topbar .n-badge"];
function pristineOf(el,isMain){
  if(!isMain) return el.outerHTML;
  const top=el.querySelector(".topbar");
  const h=el.outerHTML;
  return top?h.replace(top.outerHTML,""):h; }
/* Any change made to a region OUTSIDE render (a handler disabling a
   button, lazy fill, tween, details toggle …) marks it dirty: a dirty
   region is always replaced, exactly as before R34. Render's own
   mutations are discarded at the end of render. Stopwatch ticks are
   self-maintained from attributes, so they don't count. */
const DIRTY_REGIONS=new WeakSet();
const REGION_SEL=PRISTINE_SELS.join(",");
let regionObserver=null;
function markDirtyRegions(recs){
  for(const r of recs){
    let n=r.target;
    if(n&&n.nodeType!==1) n=n.parentElement;
    if(!n||!n.closest||n.closest("[data-stopwatch-start]")) continue;
    for(let e=n.closest(REGION_SEL);e;
        e=e.parentElement&&e.parentElement.closest(REGION_SEL))
      DIRTY_REGIONS.add(e); } }
function watchRegions(appEl){
  if(regionObserver||typeof MutationObserver==="undefined") return;
  regionObserver=new MutationObserver(markDirtyRegions);
  regionObserver.observe(appEl,{subtree:true,childList:true,
    attributes:true,characterData:true}); }
function regionUnchanged(oldEl,newEl,extraSame){
  const isMain=newEl.tagName==="MAIN";
  const next=pristineOf(newEl,isMain);
  if(extraSame!==false&&!DIRTY_REGIONS.has(oldEl)){
    const prev=PRISTINE_HTML.has(oldEl)?PRISTINE_HTML.get(oldEl)
      :pristineOf(oldEl,isMain);
    if(prev===next) return true; }
  PRISTINE_HTML.set(newEl,next);
  return false; }
/* layoutApply is not idempotent (control bar, archive box, reset bar
   are inserted each call), so a kept <main> must also have the same
   layout inputs; then layoutApply is skipped for it. */
const MAIN_LAYOUT_SIG=new WeakMap();
function mainLayoutSig(route){
  return JSON.stringify(layoutRoutePrefs(route))+"|"+layoutIsDesktop()
    +"|"+(devState.on?1:0); }
function recordPristineRegions(root){
  for(const sel of PRISTINE_SELS)
    for(const el of root.querySelectorAll(sel))
      PRISTINE_HTML.set(el,pristineOf(el,el.tagName==="MAIN")); }
function render(){
  queueMicrotask(()=>bindWheelZooms(document));
  // A foreground paint already consumes the latest live state.
  if(scrollDeferTimer!==null){
    clearTimeout(scrollDeferTimer); scrollDeferTimer=null;
    scrollDeferFirstAt=0;
  }
  kpisMemo=null; /* একই tick-এ data patch-এর পর render-ও fresh kpis */
  const D=state.data;
  if(!state.authed||!D){
    /* Persisted OFF + cache নেই: fetch নয়, stale empty state +
       ON button (planning)। ON করলেই loadData -> দরকার হলে login। */
    if(liveManualOff){ renderLiveOffEmpty(); return; }
    renderLogin(); return; }
  const route=parseRoute();
  /* Home fold open-state শুধু একই route-এর live re-render জুড়ে
     থাকে; route বদলালে reset — অন্য page ঘুরে home-এ ফিরলে
     fold default closed (lastRouteKey motionAfterRender বসায়,
     তাই pageHome render-এর আগেই এখানে যাচাই)। */
  if(lastRouteKey!==null&&route.page+"/"+(route.project||"")+"/"
      +(route.tab||"")!==lastRouteKey)
    state.homeFoldOpen={};
  const k=kpis(D), attention=attentionQueue(D);
  const badges={decisions:k.decisionsPending,blockers:k.openBlockers,
    mama:k.mamaOpen,
    alerts:attention.length,
    chats:(D.chat_threads||[]).reduce((a,t)=>a+(t.unread_count||0),0)};
  let mainHtml="", subHtml="";
  if(route.page==="project"){
    const pr=pageProject(D,route.project,route.tab);
    subHtml=`<aside class="sub"><h3>${esc(pr.title)}</h3>
      <p class="sub-note">Project menu</p><nav class="side">
      ${pr.tabs.map(t=>`<button data-nav="project/${esc(route.project)}/${t.key}"
        aria-current="${pr.tab===t.key}">${t.label}</button>`).join("")}
      </nav></aside>`;
    mainHtml=`<h1>${esc(pr.title)}</h1>${pr.body}`;
  }else{
    const pages={home:pageHome,chats:pageChats,agents:pageAgents,trading:pageTrading,projects:pageProjects,decisions:pageDecisions,kanban:pageKanban,
      timeline:pageTimeline,team:pageTeam,kpi:pageKpi,org:pageOrg,office:pageOffice,brain:pageBrain,alignment:pageAlignment,
      chain:pageChain,"task-flow":pageTaskFlow,blockers:pageBlockers,mama:pageMama,risk:pageRisk,
      finance:pageFinance,goal:pageGoal,devices:pageDevices,
      reports:pageReports,alerts:pageAlerts,audit:pageAudit,problems:pageProblems,
      "next-moves":pageNextMoves,"adiba-kanban":pageAdibaKanban,
      settings:pageSettings,access:pageAccess,evidence:pageEvidence,
      learning:pageLearning,"mentor-discovery":pageMentorDiscovery};
    mainHtml=route.page==="search"?pageSearch(D,state.searchQ)
      :tenantScopeNoteHtml(D,route.page)+(pages[route.page]||pageHome)(D);
  }
  const projectCounts=sidebarProjectCounts(D);
  const panelHtml=chatPanelHtml(D);
  const overviewHtml=overviewPanelHtml(D);
  const curAgent=currentAgent(D);
  /* Sidebar grouping: Mentor projects আলাদা, system/internal bucket
     আলাদা দলে (Alex 2026-12-05)। Mentor space না থাকলে (অন্য tenant)
     আগের মতো একটাই PROJECTS দল। */
  const pins=pinnedNav();
  const spaceBtn=s=>`<button
        data-nav="project/${esc(s.space_key)}/overview"
        aria-current="${route.page==="project"&&route.project===s.space_key}">
        ${icon(spaceKind(s)==="mentor"?"teacher":"folder")} <span class="nav-lbl" title="${esc(displaySpaceName(s))}">${esc(displaySpaceName(s))}</span>
        <span class="cnt${projectCounts[s.space_key]?"":" cnt-empty"}"${projectCounts[s.space_key]?` title="${projectCounts[s.space_key]}"`:' aria-hidden="true"'}>${projectCounts[s.space_key]?(projectCounts[s.space_key]>99?"99+":projectCounts[s.space_key]):""}</span>
        ${pinSpan("space:"+s.space_key,displaySpaceName(s),pins)}
        </button>`;
  const grouped=groupedSpaces(D.spaces||[]);
  const projectsHtml=grouped.mentor.length
    ? `<div class="nav-label">MENTOR PROJECTS</div>
      <nav class="side">${grouped.mentor.map(spaceBtn).join("")}</nav>`+
      (grouped.system.length
        ? `<div class="nav-label">SYSTEM · INTERNAL</div>
      <nav class="side">${grouped.system.map(spaceBtn).join("")}</nav>`:"")
    : `<div class="nav-label">PROJECTS</div>
      <nav class="side">${grouped.system.map(spaceBtn).join("")}</nav>`;
  if(typeof document!=="undefined")
    document.title=curAgent.name+" Dashboard — Alex's Command Center";
  const shellStyle=[
    state.sidePanelWidth?`--side-w:${state.sidePanelWidth}px`:"",
    state.overviewPanelWidth
      ?`--overview-w:${state.overviewPanelWidth}px`:""]
    .filter(Boolean).join(";");
  const html=`<div class="shell ${subHtml?"with-sub":""}${state.overviewOpen?" with-overview":""}${panelHtml?" with-chat":""}${isReadOnlyView()?" readonly-view":""}"${shellStyle?` style="${shellStyle}"`:""}>
    ${state.navOpen?'<div class="nav-backdrop" data-menu-close="1"></div>':""}
    <aside class="side ${state.navOpen?"open":""}">
      ${panelResizeHandleHtml("side")}
      ${agentSwitcherHtml(D,"side")}
      ${devToggleHtml(D,"side")}
      ${sidebarNavHtml(route,badges,pins,projectsHtml,D.spaces||[])}
      <div class="side-goal">${icon("target")} <b>$500K / 6 months</b><br>
        Engine ${(D.engines||[]).length} · Demo ${icon("lock")} LOCKED<br>
        <span style="opacity:.85">Dream: $100K/month</span></div>
      <div class="side-foot">Data: <span data-generated-at>${fmtDate(D.generated_at)}</span><br>
        <button data-logout="1" style="margin-top:8px">Logout</button></div>
    </aside>
    ${subHtml}
    <main class="page-${esc(route.page)}">
      <div class="topbar">
        <button class="mobile-menu" data-menu="1" aria-label="Open menu"
          aria-expanded="${state.navOpen}">${icon("menu")}</button>
        <label class="search">${icon("search")}<input id="global-search" type="search"
          placeholder="${typeof window!=="undefined"&&window.matchMedia
            &&window.matchMedia("(max-width:760px)").matches
            ?"Search tasks, decisions, pages…"
            :"Search…  Ctrl+K"}" value="${esc(state.searchQ)}"></label>
        ${liveBadgeHtml()}
        ${notifBellHtml(D,badges.alerts)}
        ${restToggleHtml()}
        ${devToggleHtml(D,"top")}
        ${agentSwitcherHtml(D,"top")}
        ${chatStripHtml(D)}
        ${themeDotsHtml()}
        <button type="button" class="top-btn ov-toggle${state.overviewOpen?" on":""}"
          data-overview-toggle="1" aria-pressed="${state.overviewOpen}"
          aria-label="${state.overviewOpen?"Minimize":"Open"} live overview panel"
          title="Live overview — projects & teams">${icon("chart")}</button>
      </div>
      ${state.tenantView!=="adiba"?`<div class="tenant-banner" role="status">
        ${agentAvatarHtml(curAgent,"banner-avatar")}
        Viewing <b>${esc(state.tenantView==="all"?"All tenants":tenantLabel(D,state.tenantView))}</b>
        — ${isReadOnlyView()?"read-only view (Brother/All) — choose your own agent from the avatar menu to interact.":"interactive view — decisions, chat and actions work from here."}</div>`:""}
      ${typeof window==="undefined"||!window.matchMedia
        ||window.matchMedia("(max-width:760px)").matches
        ?mobileAppHead(route,D,k,badges,curAgent):""}
      ${mainHtml}
    </main>
    ${overviewHtml}
    ${panelHtml}
  </div>
  ${bottomNavHtml(route,badges)}
  ${decisionSlideHtml(D,{hide:route.page==="decisions"||
    isReadOnlyView()||D.principal_kind!=="owner"})}
  ${state.modalTask?taskModal(D,state.modalTask):""}`;
  // preserve focus/draft (typing must survive SSE re-renders)
  const active=document.activeElement;
  const activeId=active&&active.id, selStart=active&&active.selectionStart,
    selEnd=active&&active.selectionEnd;
  /* SSE render পুরো innerHTML বদলায় — id-ওয়ালা সব form field-এর
     draft (value/checked/selection) আগে তুলে রেখে পরে ফেরত বসাই,
     নইলে paste করা ElevenLabs key মুছে/বদলে যেত (Alex bug
     2026-12-06)। Draft শুধু এই render-এর local variable-এ থাকে,
     storage/log-এ কখনো নয়। */
  const savedDrafts={};
  document.querySelectorAll("input[id],textarea[id],select[id]")
    .forEach(el=>{ savedDrafts[el.id]={
      value:el.value,checked:el.checked,
      type:(el.type||"").toLowerCase()}; });
  /* Preserve page + scroll on background (SSE) updates: Alex stays
     exactly where he is while data refreshes behind him. Only a
     real route change starts the new page at the top; the sidebar
     keeps its position even then. */
  const routeKeyNow=route.page+"/"+(route.project||"")+"/"+(route.tab||"");
  const sameRoute=routeKeyNow===lastRouteKey;
  const scrollSel=["main","aside.side","aside.sub",".kanban",".mama-board",".task-drawer",".chat-panel",".notif-panel",".chat-menu-list",".overview-panel"];
  const savedScroll=scrollSel.map(sel=>{
    const el=document.querySelector(sel);
    return el?{sel,top:el.scrollTop,left:el.scrollLeft}:null;
  }).filter(Boolean);
  /* Scroll anchor (Alex 2026-12-06 23:30 scroll jump): শুধু
     scrollTop সংখ্যা ফেরালে উপরের content-এর height বদলালে
     (live update-এ row/card বাড়া-কমা) চোখের সামনের card
     সরে যায় — page অন্য card-এর কাছে ফিরে গেছে মনে হয়।
     Viewport-এর উপরের প্রথম layout unit-এর key + offset ধরে
     render-এর পর সেই card-কেই একই জায়গায় ফেরানো হয়। */
  let scrollAnchor=null;
  if(sameRoute){
    const mainEl=document.querySelector("main");
    if(mainEl&&mainEl.scrollTop>40){
      const mr=mainEl.getBoundingClientRect();
      /* Viewport top line-এর সবচেয়ে ছোট unit-ই আসল anchor —
         বড় wrapper ধরলে ভিতরের card সরে যায় (fixture মাপ:
         wrapper anchor-এ target offset -108px লাফ)। */
      let best=null;
      for(const el of mainEl.querySelectorAll(
          ".layout-unit[data-layout-key]")){
        const r=el.getBoundingClientRect();
        /* Viewport top-এর ঠিক নিচে শুরু হওয়া প্রথম unit —
           উপরের card-এর height বদলালেও এই card একই জায়গায়
           থাকে (আগের containing-anchor-এ -108px লাফ মাপা)। */
        if(r.top>=mr.top-8&&r.top<mr.bottom
            &&(!best||r.top<best.top
              ||(r.top===best.top&&r.height<best.height)))
          best={key:el.dataset.layoutKey,offset:r.top-mr.top,
            top:r.top,height:r.height}; }
      if(best) scrollAnchor={key:best.key,offset:best.offset}; } }
  /* Chat scroll: পুরনো message পড়লে জায়গা থাকবে; নিচে থাকলে বা
     নিজের নতুন message গেলে bottom-এ pin হবে। Page + panel দুটো
     copy-ই আলাদা করে preserve। */
  const savedChatScroll={};
  const chatNearBottom={};
  document.querySelectorAll(".chat-msgs[id]").forEach(el=>{
    savedChatScroll[el.id]={top:el.scrollTop,left:el.scrollLeft};
    const key=el.dataset.chatMsgs;
    if(key&&el.scrollHeight-el.scrollTop-el.clientHeight<90)
      chatNearBottom[key]=true;
  });
  const freshChatThreads=new Set((D.chat_messages||[])
    .filter(m=>freshChatMessageIds.has(String(m.id)))
    .map(m=>m.thread_key));
  const savedWin={x:window.scrollX,y:window.scrollY};
  const kanbanFlip=captureKanbanFlip(sameRoute);
  /* R33: persistent sprite — new symbols land before the DOM swap,
     so no <use> ever points at a missing id. */
  flushAvatarSprite();
  captureNumberSnapshot();
  /* Perf Phase 1 (F1): same-route live update-এ পুরো shell
     innerHTML নয় — sidebar/topbar/bottom-nav DOM বেঁচে থাকে
     (scroll, focus, image decode, animation restart নয়),
     শুধু বদলানো region (main/sub/panel/slide/modal) swap।
     Route বদল/modal/nav অবস্থা বদলালে আগের full পথ। */
  const appEl=document.getElementById("app");
  const oldShell=appEl.querySelector(".shell");
  let regionSwapped=false, mainKept=false;
  watchRegions(appEl);
  if(regionObserver) markDirtyRegions(regionObserver.takeRecords());
  if(sameRoute&&oldShell&&!state.modalTask&&!state.navOpen){
    try{
      const tpl=document.createElement("template");
      tpl.innerHTML=html;
      const frag=tpl.content;
      const newShell=frag.querySelector(".shell");
      /* Overlay guard (checker FAIL fix): bell/agent menu/drawer/
         modal/nav-backdrop খোলা বা বন্ধ হওয়ার render-এ region
         swap নয় — full render, নইলে overlay আটকে থাকে। */
      const overlaySel=".notif-panel,.agent-menu,.task-drawer,"
        +".task-drawer-back,.nav-backdrop,.modal-back,.palette";
      const overlayInvolved=!!(appEl.querySelector(overlaySel)
        ||frag.querySelector(overlaySel));
      if(newShell&&newShell.className===oldShell.className
          &&!overlayInvolved){
        const swapRegion=(sel)=>{
          const oldEl=appEl.querySelector(sel);
          const newEl=frag.querySelector(sel);
          if(oldEl&&newEl){
            if(!regionUnchanged(oldEl,newEl)) oldEl.replaceWith(newEl);
          }else if(oldEl&&!newEl){ oldEl.remove(); }
          else if(!oldEl&&newEl){
            const anchor=appEl.querySelector(".bottom-nav");
            if(anchor) anchor.before(newEl);
            else appEl.appendChild(newEl); } };
        /* main: topbar node পুরনোটাই ফেরত বসে (search focus/
           bell state বাঁচে), বাকি main content নতুন। */
        const oldMain=appEl.querySelector("main");
        const newMain=frag.querySelector("main");
        const newTop=newMain&&newMain.querySelector(".topbar");
        if(oldMain&&newMain){
          const oldTop=oldMain.querySelector(".topbar");
          /* R34: pristine compare skips the topbar (the live topbar
             is always kept; bell badge is patched below). */
          const sameLayout=route.page!=="office"
            &&MAIN_LAYOUT_SIG.get(oldMain)===mainLayoutSig(route);
          if(regionUnchanged(oldMain,newMain,sameLayout)) mainKept=true;
          else{
            if(oldTop&&newTop) newTop.replaceWith(oldTop);
            oldMain.replaceWith(newMain);
          }
        }
        swapRegion("aside.sub");
        swapRegion(".overview-panel");
        swapRegion(".chat-panel");
        swapRegion(".decision-slide");
        swapRegion(".decision-pill");
        /* Sidebar badge + generated-at text-only update (FE11
           count truth: badge সংখ্যা নতুন frag থেকেই, এক উৎস)। */
        const oldCnts=appEl.querySelectorAll("aside.side .cnt");
        const newCnts=frag.querySelectorAll("aside.side .cnt");
        if(oldCnts.length===newCnts.length)
          oldCnts.forEach((el,i)=>{
            if(!regionUnchanged(el,newCnts[i]))
              el.replaceWith(newCnts[i]); });
        const oldBn=appEl.querySelector(".bottom-nav");
        const newBn=frag.querySelector(".bottom-nav");
        if(oldBn&&newBn&&!regionUnchanged(oldBn,newBn))
          oldBn.replaceWith(newBn);
        const oldBell=appEl.querySelector(".topbar .n-badge");
        const newBell=newTop&&newTop.querySelector(".n-badge");
        if(oldBell&&newBell&&!regionUnchanged(oldBell,newBell))
          oldBell.replaceWith(newBell);
        else if(oldBell&&!newBell) oldBell.remove();
        else if(!oldBell&&newBell){
          const bellBtn=appEl.querySelector("[data-notif-toggle]");
          if(bellBtn) bellBtn.appendChild(newBell); }
        const stamp=appEl.querySelector("[data-generated-at]");
        if(stamp) stamp.textContent=fmtDate(D.generated_at);
        regionSwapped=true;
      }
    }catch(e){ regionSwapped=false; }
  }
  if(!regionSwapped) appEl.innerHTML=html;
  /* R34: pristine snapshot before post-render code (layoutApply,
     labelTableCells, number motion …) mutates the live regions. */
  if(!regionSwapped) recordPristineRegions(appEl);
  /* Layout minimize/drag (Alex 2026-12-06 22:56): saved
     order/minimize paint-এর আগেই synchronous বসে — SSE
     re-render-এ flicker/scroll jump নয়। */
  if(!mainKept) layoutApply(route);
  devApply(route);
  if(!mainKept){ const m=document.querySelector("main");
    if(m) MAIN_LAYOUT_SIG.set(m,mainLayoutSig(route)); }
  labelTableCells(document);
  lastRenderedChatPanel=panelHtml?state.chatPanel:null;
  for(const s of savedScroll){
    if(!sameRoute&&s.sel!=="aside.side") continue;
    const el=document.querySelector(s.sel);
    if(el){ el.scrollTop=s.top;
      /* Main/panel horizontal scroll কখনো preserve নয় — focus/click
         scroll-এ content sidebar-এর নিচে সরে যাবে না। */
      el.scrollLeft=(s.sel==="main"||s.sel===".chat-panel")?0:s.left; }
  }
  if(scrollAnchor&&sameRoute){
    const mainEl=document.querySelector("main");
    const el=mainEl&&mainEl.querySelector(
      '.layout-unit[data-layout-key="'
      +CSS.escape(scrollAnchor.key)+'"]');
    if(mainEl&&el){
      const mr=mainEl.getBoundingClientRect();
      const delta=(el.getBoundingClientRect().top-mr.top)
        -scrollAnchor.offset;
      if(Math.abs(delta)>1) mainEl.scrollTop+=delta; } }
  document.querySelectorAll(".chat-msgs[id]").forEach(el=>{
    const saved=savedChatScroll[el.id];
    if(saved&&sameRoute){ el.scrollTop=saved.top; el.scrollLeft=saved.left; }
    const key=el.dataset.chatMsgs;
    if(key&&(state.chatPinBottom===key||
      (chatNearBottom[key]&&freshChatThreads.has(key))))
      el.scrollTop=el.scrollHeight;
  });
  if(state.chatPinBottom) state.chatPinBottom=null;
  if(sameRoute) window.scrollTo(0,savedWin.y);
  if(sameRoute) for(const [id,d] of Object.entries(savedDrafts)){
    const el=document.getElementById(id);
    if(!el) continue;
    if(d.type==="checkbox"||d.type==="radio") el.checked=d.checked;
    else if(el.value!==d.value) el.value=d.value;
  }
  if(activeId&&sameRoute){
    const el=document.getElementById(activeId);
    if(el){ el.focus({preventScroll:true});
      try{ el.setSelectionRange(selStart,selEnd); }catch(e){} }
  }
  /* Inline style re-apply (CSP ইতিহাস): বর্তমান CSP style-src-তে
     'unsafe-inline' আছে, তাই attribute নিজেই কাজ করে — প্রতি render-এ
     শত শত element-এ cssText বসানো শুধু style-recalc খরচ। একবার probe:
     inline style সত্যিই apply হলে loop চিরতরে বাদ; না হলে আগের
     CSSOM পথই চলবে (fail-safe, আচরণ বদলায় না)। */
  if(inlineStyleWorks===null){
    const probe=document.createElement("div");
    probe.setAttribute("style","width:7px");
    inlineStyleWorks=probe.style.width==="7px";
  }
  if(!inlineStyleWorks)
    document.querySelectorAll("[style]").forEach(el=>{
      el.style.cssText=el.getAttribute("style"); });
  if((route.page==="kanban"||route.page==="adiba-kanban")
     &&state.kanbanMode==="interactive"
     &&kanbanView.board!==route.page){
    kanbanView.board=route.page; kanbanFitView(); }
  motionAfterRender(route,k);
  brainAfterRender();
  officeAfterRender();
  playKanbanFlip(kanbanFlip);
  /* Preserved topbar-এর live badge current state-এ patch
     (region swap-এ topbar বদলায় না, bell-এর মতো badge-ও
     আলাদা update লাগে — নইলে ON/OFF label আটকে থাকে)। */
  if(document.querySelector(".live-badge")) updateLiveBadge();
  /* R34: render's own mutations never mark a region dirty. */
  if(regionObserver) regionObserver.takeRecords();
}
/* Kanban live-move (Alex 2026-12-05 ~15:45; bird-flight ~17:00):
   a card whose status column changes on an SSE update must be SEEN
   travelling — not one blink. It flies like a bird/butterfly:
   slow (~2s+) bobbing arc, swaying wings, sparkle trail, a little
   butterfly riding the card, and a small non-blocking celebration
   behind it when it lands in Done. FLIP: capture old rects before
   re-render, then fly a fixed-position ghost clone while the real
   card waits as a faint dashed slot; neighbours FLIP-shift smoothly
   instead of teleporting. Transform/opacity/shadow only, capped
   ghosts, pointer never blocked, reduced-motion = instant. */
/* Horizontal-scroll board (Alex 2026-12-05 23:52): a card clipped
   outside the board/column viewport is not visible — no ghost flight
   from or to off-screen columns. */
function rectInBoard(r,br){
  return r.right>br.left&&r.left<br.right&&
    r.bottom>br.top&&r.top<br.bottom;
}
function captureKanbanFlip(sameRoute){
  document.querySelectorAll(".kcard-ghost,.kcard-trail,.kcard-celebrate")
    .forEach(g=>g.remove());
  if(!sameRoute||reducedMotion) return null;
  const board=document.querySelector(".kanban,.mama-board");
  if(!board||board.classList.contains("board-interactive")) return null;
  const map=new Map();
  const br=board.getBoundingClientRect();
  board.querySelectorAll(".kcol").forEach(col=>{
    const cr=col.getBoundingClientRect();
    col.querySelectorAll(".kcard[data-task]").forEach(el=>{
      const r=el.getBoundingClientRect();
      if(r.width<10||r.bottom<0||r.top>window.innerHeight) return;
      if(!rectInBoard(r,br)||!rectInBoard(r,cr)) return;
      map.set(el.dataset.task,{x:r.left,y:r.top,w:r.width,h:r.height,
        col:col.dataset.col});
    });
  });
  return map.size?map:null;
}
function doneFlightTarget(board){
  const col=board&&board.querySelector('.kcol[data-state="done"]');
  if(!col) return null;
  const anchor=col.querySelector("h3")||col;
  const r=anchor.getBoundingClientRect();
  if(r.width<10||r.bottom<0||r.top>window.innerHeight) return null;
  if(!rectInBoard(r,board.getBoundingClientRect())) return null;
  const target=document.createElement("div");
  target.className="done-flight-target";
  target.dataset.doneFlightPlaceholder="1";
  target.setAttribute("aria-hidden","true");
  target.style.cssText=`left:${r.left}px;top:${r.top}px;`+
    `width:${r.width}px;height:${Math.max(44,r.height)}px`;
  document.body.appendChild(target);
  return {col,target,rect:target.getBoundingClientRect()};
}
function playKanbanFlip(prev){
  if(!prev||reducedMotion) return;
  const board=document.querySelector(".kanban,.mama-board");
  if(!board) return;
  let ghosts=0, stagger=0;
  const br=board.getBoundingClientRect();
  const seen=new Set();
  board.querySelectorAll(".kcol").forEach(col=>{
    col.querySelectorAll(".kcard[data-task]").forEach(el=>{
      seen.add(el.dataset.task);
      const old=prev.get(el.dataset.task);
      if(!old) return;
      const r=el.getBoundingClientRect();
      if(r.width<10) return;
      const dx=r.left-old.x, dy=r.top-old.y;
      const dist=Math.hypot(dx,dy);
      if(dist<6) return;
      const colChanged=old.col!==col.dataset.col;
      if(colChanged&&ghosts<6&&r.top<window.innerHeight&&r.bottom>0
        &&rectInBoard(r,br)){
        ghosts++;
        flyKanbanGhost(old,el,col,dx,dy,stagger++*200);
      }else{
        /* neighbour shift: invert + play, no teleport */
        el.animate([
          {transform:`translate(${-dx}px,${-dy}px)`},
          {transform:"translate(0,0)"}],
          {duration:760,easing:"cubic-bezier(.22,1,.36,1)"});
      }
    });
  });
  /* Recent-10 fold: a just-Done card with an older completed_at may
     sit below the fold. Fly it to the Done header instead of letting
     it vanish; the card itself is one Show more click away. */
  const doneCol=board.querySelector('.kcol[data-state="done"]');
  if(!doneCol||ghosts>=6) return;
  for(const [key,old] of prev){
    if(seen.has(key)||old.col===doneCol.dataset.col||ghosts>=6) continue;
    const task=((state.data&&state.data.tasks)||[])
      .find(t=>t.task_key===key);
    if(!task||task.status!=="সম্পন্ন") continue;
    const flight=doneFlightTarget(board);
    if(!flight) return;
    ghosts++;
    flyKanbanGhost(old,flight.target,flight.col,
      flight.rect.left-old.x,flight.rect.top-old.y,stagger++*200);
  }
}
const BUTTERFLY_SVG='<svg viewBox="0 0 48 40" aria-hidden="true">'
  +'<g class="bf-wing bf-left"><ellipse cx="13" cy="13" rx="12" ry="9" fill="#7cc4ff"/>'
  +'<ellipse cx="15" cy="27" rx="9" ry="7" fill="#b18cff"/></g>'
  +'<g class="bf-wing bf-right"><ellipse cx="35" cy="13" rx="12" ry="9" fill="#7cc4ff"/>'
  +'<ellipse cx="33" cy="27" rx="9" ry="7" fill="#ffb3d9"/></g>'
  +'<ellipse cx="24" cy="20" rx="3" ry="11" fill="#243b6b"/>'
  +'<circle cx="24" cy="7" r="3.4" fill="#243b6b"/>'
  +'<path d="M22 5 Q16 0 12 1 M26 5 Q32 0 36 1" stroke="#243b6b" '
  +'stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>';
function flyKanbanGhost(old,el,col,dx,dy,delay){
  /* Ghost = নতুন card-এর clone (আগে capture-এ প্রতি render-এ সব
     visible card clone হতো, নড়ুক বা না নড়ুক — এখন শুধু যেটা সত্যিই
     উড়বে সেটাই clone)। */
  const ghost=el.cloneNode(true);
  ghost.removeAttribute("data-task");
  ghost.classList.remove("fx-new","fx-changed");
  ghost.classList.add("kcard-ghost");
  ghost.style.cssText=`left:${old.x}px;top:${old.y}px;`+
    `width:${old.w}px;height:${old.h}px;margin:0`;
  const bf=document.createElement("span");
  bf.className="kcard-butterfly";
  bf.innerHTML=BUTTERFLY_SVG;
  ghost.appendChild(bf);
  document.body.appendChild(ghost);
  el.classList.remove("fx-new","fx-changed");
  if(!el.dataset.doneFlightPlaceholder) el.classList.add("kcard-slot");
  col.classList.add("drop-target");
  /* h3 text-এ count লেগে থাকে ("Done2") — \bDone\b মিলবে না */
  const isDone=/Done/.test((col.querySelector("h3")||{}).textContent||"");
  const dist=Math.hypot(dx,dy);
  /* Alex ~17:00: আগের 620–980ms ছিল one blink — এখন পাখির মতো
     ধীরে উড়বে, চোখে পুরো যাত্রাটা দেখা যাবে। */
  const dur=Math.min(3000,Math.max(2000,1200+dist*2.6));
  const lift=Math.min(90,34+dist*.16);
  /* bobbing flight path: arc + sinusoidal wing-beat bob + sway */
  const frames=[];
  const STEPS=16;
  for(let i=0;i<=STEPS;i++){
    const t=i/STEPS;
    const ease=t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2;
    const arc=Math.sin(Math.PI*Math.min(1,t*1.06))*lift;
    const bob=Math.sin(t*Math.PI*6)*(1-t)*9;
    const sway=Math.sin(t*Math.PI*4.4)*(1-t*.55)*3.1;
    const scale=1+Math.sin(Math.PI*t)*.045;
    frames.push({
      transform:`translate(${dx*ease}px,${dy*ease-arc+bob}px) `+
        `rotate(${sway}deg) scale(${scale})`,
      boxShadow:`0 ${14+Math.sin(Math.PI*t)*18}px `+
        `${30+Math.sin(Math.PI*t)*26}px rgba(20,30,80,.30)`,
      offset:t});
  }
  frames[0].transform="translate(0,0) rotate(0deg) scale(1)";
  frames[STEPS].transform=`translate(${dx}px,${dy}px) rotate(0deg) scale(1)`;
  const anim=ghost.animate(frames,
    {duration:dur,delay,easing:"linear",fill:"both"});
  /* sparkle trail behind the flying card — small, fading, capped */
  let trailTimer=null, trailCount=0;
  const spawnTrail=()=>{
    if(trailCount>=26||!ghost.isConnected) return;
    trailCount++;
    const r=ghost.getBoundingClientRect();
    const dot=document.createElement("span");
    dot.className="kcard-trail";
    const size=8+Math.random()*8;
    dot.style.cssText=`left:${r.left+r.width*(.15+Math.random()*.7)}px;`+
      `top:${r.top+r.height*(.55+Math.random()*.4)}px;`+
      `width:${size}px;height:${size}px`;
    document.body.appendChild(dot);
    dot.animate([
      {transform:"translate(0,0) scale(1) rotate(0deg)",opacity:.95},
      {transform:`translate(${(Math.random()-.5)*26}px,26px) scale(.2) `+
        `rotate(${120+Math.random()*160}deg)`,opacity:0}],
      {duration:780,easing:"ease-out",fill:"both"})
      .onfinish=()=>dot.remove();
    setTimeout(()=>dot.remove(),1100);
  };
  trailTimer=setInterval(spawnTrail,75);
  let landed=false;
  const land=()=>{
    if(landed) return; landed=true;
    if(trailTimer) clearInterval(trailTimer);
    ghost.remove();
    el.classList.remove("kcard-slot");
    col.classList.remove("drop-target");
    el.classList.add("fx-changed");
    if(el.isConnected) celebrateKanbanLanding(el,isDone);
    if(el.dataset.doneFlightPlaceholder)
      setTimeout(()=>el.remove(),2000);
  };
  anim.onfinish=land;
  anim.oncancel=land;
  /* safety: ghost কখনো আটকে থাকবে না */
  setTimeout(land,delay+dur+700);
}
/* Done celebration (Alex ~17:00): ছোট্ট confetti + ring + ✓ pill
   কার্ডের পেছনে/উপরে — পুরো জিনিস block নয়, pointer-events none,
   নিজে নিজে মুছে যায়। Done না হলে শুধু হালকা sparkle ring। */
function celebrateKanbanLanding(el,isDone){
  const r=el.getBoundingClientRect();
  if(r.width<10||r.bottom<0||r.top>window.innerHeight) return;
  const wrap=document.createElement("div");
  wrap.className="kcard-celebrate"+(isDone?" done":"");
  wrap.style.cssText=`left:${r.left}px;top:${r.top}px;`+
    `width:${r.width}px;height:${r.height}px`;
  const colors=["#ffd166","#7cc4ff","#8ce99a","#ffb3d9","#b18cff"];
  const pieces=isDone?18:7;
  for(let i=0;i<pieces;i++){
    const p=document.createElement("span");
    p.className="kc-piece";
    p.style.cssText=`left:${8+Math.random()*84}%;top:${18+Math.random()*30}%;`+
      `background:${colors[i%colors.length]};`+
      `animation-delay:${Math.random()*.22}s`;
    wrap.appendChild(p);
  }
  if(isDone){
    const pill=document.createElement("span");
    pill.className="kc-pill";
    pill.textContent="✓ Done";
    wrap.appendChild(pill);
  }
  document.body.appendChild(wrap);
  setTimeout(()=>wrap.remove(),isDone?1900:1100);
}
/* Number motion system (Alex 2026-12-06 22:04): reload-এ cached
   payload আগে static বসত, fresh data এলে সংখ্যা হঠাৎ jump করত;
   count-up ছিল শুধু .grid.kpis-এর ৪টা KPI-তে, parseInt comma/
   decimal/% ভাঙত, live SSE change-এ শুধু pulse, সংখ্যা jump।
   এখন সব number surface একই system-এ: first paint/route change-এ
   0 থেকে count-up, live change-এ আগের প্রদর্শিত মান থেকে smooth
   tween, মাঝপথে data বদলালে চলমান মান থেকে নতুন target-এ
   retarget (jump নয়), শেষ মান হুবহু board truth (exact text)।
   একটাই shared rAF animator; reduced-motion/hidden tab-এ instant
   সত্য মান। */
/* NUMBER-MOTION-BEGIN */
const NUMBER_MOTION_SELECTOR=".kpi .num,.truth-metric .num,"+
  ".auto-stat .num,.today-chip-num,.ov-stat b,nav.side .cnt,"+
  ".kcol .cnt,.dev-pct,.dev-peak-num,.learn-progress-num,.pm-pct";
function parseAnimatedNumber(text){
  const exact=String(text==null?"":text);
  const m=exact.match(/^\s*(-)?(\$|€|£)?(-)?(\d[\d,]*(?:\.\d+)?)(\s*(?:%|R|\+|ms|s))?\s*$/);
  if(!m||(m[1]&&m[3])) return null;
  const digits=m[4];
  if(digits.includes(",")&&
     !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(digits)) return null;
  const value=parseFloat(digits.replace(/,/g,""))*((m[1]||m[3])?-1:1);
  if(!Number.isFinite(value)) return null;
  const dot=digits.indexOf(".");
  return {value,exact,prefix:m[2]||"",suffix:m[5]||"",
    signBeforePrefix:!!m[1],decimals:dot<0?0:digits.length-dot-1,
    grouped:digits.includes(",")};
}
function formatAnimatedNumber(value,parsed){
  const neg=value<0||(value===0&&parsed.value<0);
  let body=Math.abs(value).toFixed(parsed.decimals);
  if(parsed.grouped){
    const parts=body.split(".");
    parts[0]=parts[0].replace(/\B(?=(\d{3})+(?!\d))/g,",");
    body=parts.join(".");
  }
  const sign=neg?"-":"";
  return parsed.signBeforePrefix
    ? sign+parsed.prefix+body+parsed.suffix
    : parsed.prefix+sign+body+parsed.suffix;
}
function numberMotionDuration(from,to,firstPaint){
  const delta=Math.abs(to-from);
  if(!delta) return 0;
  if(firstPaint)
    return Math.round(Math.min(1150,850+Math.log10(1+delta)*80));
  if(delta<=2) return 380;
  return Math.round(Math.min(820,520+Math.log10(1+delta)*70));
}
function numberMotionValueAt(from,to,start,dur,now){
  if(dur<=0||now>=start+dur) return to;
  if(now<=start) return from;
  const p=(now-start)/dur, ease=1-Math.pow(1-p,3);
  return from+(to-from)*ease;
}
/* Frame-capped progression (Alex 2026-12-06 22:25 bug: count-up
   130-তে আটকে সরাসরি final-এ jump): wall-clock tween-এ main
   thread আটকালে পরের frame-এই now>=start+dur হয়ে jump হতো।
   এখন elapsed শুধু প্রতি frame-এ সর্বোচ্চ 50ms এগোয় — frame
   drop/block হলে tween সেখান থেকেই smooth চলবে, jump নয়। */
function numberMotionAdvance(tw,now){
  const dt=Math.max(0,Math.min(50,now-(tw.last==null?now:tw.last)));
  tw.last=now; tw.elapsed=(tw.elapsed||0)+dt;
  return tw.elapsed;
}
function numberMotionValueElapsed(from,to,elapsed,dur){
  if(dur<=0||elapsed>=dur) return to;
  if(elapsed<=0) return from;
  const p=elapsed/dur, ease=1-Math.pow(1-p,3);
  return from+(to-from)*ease;
}
const numMotion={active:new Map(),raf:0,snapshot:new Map(),
  byKey:new Map()};
function numberMotionKey(el){
  const host=el.closest&&el.closest(
    ".kpi,.auto-stat,.truth-metric,.ov-stat,.kcol,button,li,.card");
  /* animation class key-তে নয় — capture-এর সময় পুরনো el-এ
     num-motion/changed থাকতে পারে, নতুন el-এ থাকে না। */
  const cls=String(el.className||"").split(/\s+/)
    .filter(c=>c&&c!=="num-motion"&&c!=="changed").join(" ");
  const ds=host&&host.dataset;
  if(ds&&(ds.col||ds.utilKpi))
    return cls+"|"+(ds.col||ds.utilKpi);
  const labelEl=host&&host.querySelector(
    ".lbl,.today-chip-lbl,small,.nav-lbl,h3");
  /* Label-এর dynamic pill ("partial" আসা-যাওয়া) key বদলে দিলে
     snapshot miss হয়ে সংখ্যা jump করত — pill/badge বাদ দিয়ে
     স্থির label-ই key। */
  let label="";
  if(labelEl){
    const clone=labelEl.cloneNode?labelEl.cloneNode(true):null;
    if(clone&&clone.querySelectorAll)
      clone.querySelectorAll(".pill,.badge,.hint")
        .forEach(n=>n.remove());
    label=(clone?clone.textContent:labelEl.textContent)
      .trim().replace(/\s+/g," ").slice(0,60);
  }
  return cls+"|"+label;
}
function numberMotionEls(){
  if(typeof document==="undefined") return [];
  const seen=new Map(), out=[];
  document.querySelectorAll(NUMBER_MOTION_SELECTOR).forEach(el=>{
    if(el.children&&el.children.length) return;
    const parsed=parseAnimatedNumber(el.textContent);
    if(!parsed) return;
    const base=numberMotionKey(el);
    const nth=seen.get(base)||0; seen.set(base,nth+1);
    out.push({el,parsed,key:base+"#"+nth});
  });
  return out;
}
/* render()-এর innerHTML swap-এর আগে চলমান প্রদর্শিত মান তুলে রাখো —
   fresh data মাঝপথে এলেও সেখান থেকেই retarget, jump নয়। */
function captureNumberSnapshot(){
  numMotion.snapshot=new Map(
    numberMotionEls().map(x=>[x.key,x.parsed.value]));
}
function finishNumberMotion(){
  for(const tw of numMotion.active.values()){
    if(tw.el.isConnected){
      tw.el.textContent=tw.parsed.exact;
      tw.el.classList.remove("num-motion");
    }
  }
  numMotion.active.clear(); numMotion.byKey.clear();
  if(numMotion.raf&&typeof cancelAnimationFrame==="function")
    cancelAnimationFrame(numMotion.raf);
  numMotion.raf=0;
}
function numberMotionTick(){
  /* start-এর সঙ্গে একই ঘড়ি (performance.now) — rAF timestamp
     কোনো পরিবেশে আলাদা হলে tween আটকে যাবে না। */
  const now=typeof performance!=="undefined"
    ?performance.now():Date.now();
  numMotion.raf=0;
  for(const [el,tw] of [...numMotion.active]){
    if(!el.isConnected){ numMotion.active.delete(el); continue; }
    numberMotionAdvance(tw,now);
    if(tw.elapsed>=tw.dur){
      el.textContent=tw.parsed.exact;
      el.classList.remove("num-motion");
      numMotion.active.delete(el);
      if(tw.key) numMotion.byKey.delete(tw.key);
    }else{
      el.textContent=formatAnimatedNumber(
        numberMotionValueElapsed(tw.from,tw.to,tw.elapsed,tw.dur),
        tw.parsed);
    }
  }
  if(numMotion.active.size)
    numMotion.raf=requestAnimationFrame(numberMotionTick);
}
function applyNumberMotion(firstPaint){
  const now=typeof performance!=="undefined"
    ?performance.now():Date.now();
  const instant=reducedMotion||
    (typeof document!=="undefined"&&document.hidden);
  numberMotionEls().forEach(({el,parsed,key},i)=>{
    const from=firstPaint?0
      :(numMotion.snapshot.has(key)
        ?numMotion.snapshot.get(key):parsed.value);
    if(instant||from===parsed.value){
      el.textContent=parsed.exact;
      el.classList.remove("num-motion");
      numMotion.active.delete(el);
      numMotion.byKey.delete(key);
      return;
    }
    const stagger=firstPaint?Math.min(i,10)*40:0;
    /* Re-render মাঝপথে এলে একই target-এর চলমান tween-এর
       progress বহন করো — duration restart হলে সংখ্যা crawl/
       আটকে যেত। Target বদলালে প্রদর্শিত মান থেকে retarget। */
    const prev=!firstPaint&&numMotion.byKey.get(key);
    const carry=prev&&prev.to===parsed.value
      &&(prev.elapsed||0)<prev.dur;
    const dur=carry?prev.dur
      :numberMotionDuration(from,parsed.value,firstPaint);
    const tw={el,key,from:carry?prev.from:from,to:parsed.value,
      parsed,start:now+stagger,dur,
      elapsed:carry?prev.elapsed:-stagger,last:now};
    numMotion.active.set(el,tw);
    numMotion.byKey.set(key,tw);
    el.classList.add("num-motion");
    el.setAttribute("aria-label",parsed.exact.trim());
    /* প্রথম frame-এই শুরুর মান — final সংখ্যার flash নয়। */
    el.textContent=formatAnimatedNumber(from,parsed);
  });
  if(numMotion.active.size&&!numMotion.raf)
    numMotion.raf=requestAnimationFrame(numberMotionTick);
}
if(typeof document!=="undefined"&&document.addEventListener)
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden) finishNumberMotion();
  });
/* NUMBER-MOTION-END */
let lastRouteKey=null, prevKpi=null;
const reducedMotion=typeof window!=="undefined"&&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function motionAfterRender(route,k){
  const routeKey=route.page+"/"+(route.project||"")+"/"+(route.tab||"");
  const routeChanged=routeKey!==lastRouteKey;
  lastRouteKey=routeKey;
  const main=document.querySelector("main");
  if(main&&routeChanged&&!reducedMotion)
    main.classList.add("page-enter");
  /* Route change/first paint = count-up; same-route live update =
     প্রদর্শিত মান থেকে tween। Reduced-motion-এ apply নিজেই
     instant সত্য মান বসায়। */
  applyNumberMotion(routeChanged);
  prevKpi=k;
  applyUpdateFx();
}
/* Live-update motion (Alex 2026-12-05 ~14:14): a background update
   must be visible but never disturbing. Only items that are new or
   actually changed get a soft entrance / gentle highlight ring;
   everything else stays perfectly still. A small "Updated" pill in
   the topbar confirms the refresh, then fades away on its own. */
let updateFx={fresh:[],changed:[],at:0};
function snapshotOf(D){
  const m=new Map();
  for(const t of D.tasks||[])
    m.set("task:"+t.task_key,[t.status,t.progress_pct,t.updated_at].join("|"));
  for(const r of D.decisions||[])
    m.set("dec:"+(r.decision_key||r.id),[r.status,r.task_key].join("|"));
  for(const b of D.blockers||[])
    m.set("blk:"+(b.blocker_key||b.id),[b.status,b.task_key].join("|"));
  return m;
}
function diffUpdateFx(prev,next){
  const fresh=[],changed=[];
  for(const [key,sig] of next){
    const taskKey=key.startsWith("task:")?key.slice(5):sig.split("|")[1];
    if(!prev.has(key)){ if(taskKey) fresh.push(taskKey); }
    else if(prev.get(key)!==sig){ if(taskKey) changed.push(taskKey); }
  }
  return {fresh:[...new Set(fresh)],changed:[...new Set(changed)],
    count:fresh.length+changed.length};
}
function applyUpdateFx(){
  if(reducedMotion||Date.now()-updateFx.at>6000) return;
  if(!updateFx.fresh.length&&!updateFx.changed.length) return;
  // Index mounted links once even when many tasks change in the same snapshot.
  const mounted=new Map();
  for(const el of document.querySelectorAll("[data-task]")){
    const key=el.dataset.task;
    if(!mounted.has(key)) mounted.set(key,[]);
    mounted.get(key).push(el);
  }
  let i=0;
  const mark=(keys,cls)=>{
    for(const key of keys){
      for(const el of mounted.get(String(key))||[]){
        const host=el.closest(".kcard,.card,tr,li")||el;
        if(host.classList.contains(cls)) continue;
        host.style.animationDelay=Math.min(i++,8)*70+"ms";
        host.classList.add(cls);
      }
    }
  };
  mark(updateFx.fresh,"fx-new");
  mark(updateFx.changed,"fx-changed");
}
function countUpKpis(){ applyNumberMotion(true); }
function taskModal(D,taskKey){
  const t=(D.tasks||[]).find(x=>x.task_key===taskKey);
  if(!t) return "";
  const subs=(D.subtasks||[]).filter(s=>s.task_key===taskKey);
  const chain=(D.chain_events||[]).filter(e=>e.task_key===taskKey);
  const receipts=(D.receipts||[]).filter(r=>r.task_key===taskKey);
  const blockers=(D.blockers||[]).filter(b=>b.task_key===taskKey);
  return `<div class="task-drawer-back" data-modal-back="1"></div><aside class="task-drawer" role="dialog" aria-label="Task detail">
    <button class="close" data-modal-close="1" aria-label="Close">${icon("x")}</button>
    <h2>${esc(t.title)}</h2>
    <p>${statusPill(t.status)} ${parkedReasonBadgeHtml(t,D.tasks)}
      <span class="muted small">${esc(t.task_key)} ·
      ${esc(mentorDisplayLabel(t.space,t.space||""))} / ${esc(t.list||"")}</span></p>
    ${t.trigger_reason?`<p class="small">${originBadgeHtml(t)} <b>Why this exists:</b> ${esc(t.trigger_reason)}</p>`:""}
    ${t.description?`<p>${esc(t.description)}</p>`:""}
    ${bar(t.progress_pct)}<p class="small muted">Progress ${t.progress_pct||0}% ·
      Team ${esc(displayTeamName(teamNameOf(t)))}${t.team_id?` (${esc(t.team_id)})`:""} · Agent ${esc(t.assignee_agent||"—")} ·
      Device ${esc(DEVICE_LABEL[t.device]||t.device||"—")} · Gate ${esc(t.gate||"none")}</p>
    ${stopwatchHtml(t)?`<p class="small">${stopwatchHtml(t)}
      <span class="muted">${t.status==="সম্পন্ন"?"total time to completion":"live elapsed, wall-clock since start"}</span></p>`:""}
    <p class="small muted">Created ${fmtDate(t.created_at)} · Started ${fmtDate(t.started_at)} ·
      Updated ${fmtDate(t.updated_at)}${t.completed_at?` · Completed ${fmtDate(t.completed_at)}`:""}</p>
    <div class="drawer-next"><b>Next action:</b> ${esc((blockers.find(b=>b.status==="OPEN")||{}).next_action||(t.status==="সম্পন্ন"?"Done — evidence below":t.status==="blocked"?"Unblock: see blocker below":"Owner continues; update progress on the board"))}${t.due_at?`<br><span class="small muted">Due ${fmtDate(t.due_at)}</span>`:""}</div>
    ${t.evidence_link?`<p class="small">${icon("receipt")} Evidence: <code>${esc(t.evidence_link)}</code></p>`:""}
    ${t.source_ref?`<p class="small">${icon("paperclip")} Source: <code>${esc(t.source_ref)}</code></p>`:""}
    ${subs.length?`<h3>Subtask (${subs.length})</h3><ul class="feed">${subs.map(s=>
      `<li>${statusPill(s.status)} <b>${esc(s.title)}</b>
       <span class="small muted">${s.progress_pct||0}%</span></li>`).join("")}</ul>`:""}
    ${blockers.length?`<h3>Blocker</h3>${blockers.map(b=>
      `<p class="small">${icon("ban")} <b>${esc(b.title)}</b> — ${esc(b.next_action)}
       <span class="pill ${b.status==="OPEN"?"blocked":"done"}">${esc(b.status)}</span></p>`).join("")}`:""}
    ${receipts.length?`<h3>Receipt</h3>${receipts.map(r=>
      `<p class="small">${icon("receipt")} ${esc(r.recipient)} · ${esc(r.submission_id)} · submitted ${fmtDate(r.submitted_at)}${r.verdict_at?` · verdict <b>${esc(r.verdict||"")}</b> ${fmtDate(r.verdict_at)}`:" · verdict pending/unknown"}</p>`).join("")}`:""}
    <h3>Chain — who handed work to whom</h3>${chainFeed(chain,20)}
  </aside>`;
}
/* Notification toast (Alex 2026-12-05 ~14:21): নিচের গাঢ় error-ধাঁচের
   bar নয় — উপরে ডানদিকে glass card, kind অনুযায়ী icon/title/রঙ,
   close button ও progress। Stable root render-এর বাইরে, তাই toast
   এলেই পুরো dashboard re-render/reload হবে না। */
let toastRoot=null, toastSeq=0;
const toastActions=new Map();
function ensureToastRoot(){
  if(typeof document==="undefined"||!document.body) return null;
  if(toastRoot&&document.body.contains(toastRoot)) return toastRoot;
  toastRoot=document.createElement("div");
  toastRoot.className="toast-root";
  toastRoot.setAttribute("aria-live","polite");
  toastRoot.addEventListener("click",e=>{
    const act=e.target.closest("[data-toast-action]");
    if(act){ const fn=toastActions.get(act.closest(".toast")
        .dataset.toastId);
      dismissToast(act.closest(".toast"));
      if(fn) fn(); return; }
    const close=e.target.closest("[data-toast-close]");
    if(close) dismissToast(close.closest(".toast"));
  });
  document.body.appendChild(toastRoot);
  return toastRoot;
}
function dismissToast(el){
  if(!el||el.classList.contains("is-leaving")) return;
  el.classList.add("is-leaving");
  setTimeout(()=>el.remove(),220);
}
function toast(msg,kind,title,action){
  const kinds={
    success:{icon:"check",title:"Done"},
    info:{icon:"bell",title:"Notification"},
    warning:{icon:"alert",title:"Please check"},
    error:{icon:"x",title:"Something went wrong"}
  };
  const k=kinds[kind]?kind:"info";
  const meta=kinds[k];
  state.toast={message:String(msg||""),kind:k,title:title||meta.title};
  const root=ensureToastRoot();
  if(!root) return;
  while(root.children.length>=3) root.firstElementChild.remove();
  const el=document.createElement("div");
  el.className="toast toast-"+k;
  el.dataset.toastId=String(++toastSeq);
  el.setAttribute("role",k==="error"?"alert":"status");
  if(action&&action.onClick)
    toastActions.set(el.dataset.toastId,action.onClick);
  el.innerHTML=`<span class="toast-icon" aria-hidden="true">${icon(meta.icon)}</span>
    <span class="toast-copy"><b>${esc(title||meta.title)}</b>
    <span>${esc(msg)}</span></span>${action
      ?`<button class="toast-action" data-toast-action="1">${
        esc(action.label||"Undo")}</button>`:""}
    <button class="toast-close" data-toast-close="1"
      aria-label="Dismiss notification">${icon("x")}</button>
    <span class="toast-progress" aria-hidden="true"><i></i></span>`;
  const duration=action?8000:k==="error"||k==="warning"?6500:4200;
  el.style.setProperty("--toast-duration",duration+"ms");
  root.appendChild(el);
  setTimeout(()=>dismissToast(el),duration);
}

/* ---------- data + SSE ----------
   Connection state machine (2026-12-05 disconnect fix).
   Root cause of the scary "Disconnected — polling" flash: every
   deploy restart / brief network drop fired sse.onerror and the old
   code showed Disconnected instantly, and a single failed loadData()
   also flipped live=false even with SSE healthy.
   Now: connecting → live → reconnecting (calm, 20s grace while
   EventSource auto-retries every 3s) → offline (honest badge, only
   when really down). loadData health (dataStale) is tracked
   separately and never changes the connection state. */
let sse=null, refetchTimer=null, lastPayloadSig=null, lastSseAt=0;
let pendingRender=false;
/* Perf (2026-12-06 superfast): payload signature volatile field
   ছাড়া। Server প্রতি rebuild-এ generated_at=now আর host
   loadavg/mem/uptime বদলায় (resp cache TTL মাত্র 2s), তাই আগের
   raw-JSON তুলনা watchdog (30s stale) / polling / বেশিরভাগ SSE
   refetch-এ কখনোই মিলত না — data একই থাকলেও পুরো page
   re-render হতো। এই দুই field বাদে বাকি সব হুবহু তুলনা হয়,
   তাই আসল বদল কখনো skip হবে না। */
function payloadSignature(payload,tenant){
  if(!payload||typeof payload!=="object") return null;
  try{
    const copy={...payload};
    delete copy.generated_at; delete copy.host;
    return String(tenant||"")+"\n"+JSON.stringify(copy);
  }catch(e){ return null; }
}
let refetchFirstAt=0, lastLoadAt=0;
const REFETCH_MAX_WAIT_MS=1000, REFETCH_MIN_GAP_MS=3000,
  WATCHDOG_MS=20000, WATCHDOG_STALE_MS=30000;
let lastRefetchAt=0;
const CONN_GRACE_MS=20000;
let connGraceTimer=null, connRetryTimer=null, connBackoffMs=2000;
function liveStaleTime(){
  const at=lastLoadAt||(state.data&&state.data.generated_at
    ?Date.parse(state.data.generated_at):0);
  if(!at||!isFinite(at)) return "";
  const d=new Date(at), pad=n=>String(n).padStart(2,"0");
  return pad(d.getHours())+":"+pad(d.getMinutes()); }
function connBadge(){
  if(liveManualOff){
    const t=liveStaleTime();
    return {cls:"off",
      html:"\u25cb Live OFF"+(t?" \u00b7 stale "+t:" \u00b7 stale"),
      title:"Live updates OFF — showing last data"
        +(t?" from "+t:"")+". Tap to turn live updates on."}; }
  if(liveAutoPaused) return {cls:"off paused",
    html:"\u25cb Live OFF \u00b7 paused",
    title:"Live updates paused while this tab is hidden — "
      +"they resume when you return."};
  switch(state.conn){
    case "live": return {cls:"",html:'<span class="dot"></span>Live ON',
      title:"Live updates ON — real-time connected. Tap to turn live updates off."};
    case "reconnecting": return {cls:"reconnecting",
      html:'<span class="dot"></span>Reconnecting…',
      title:"Connection dropped briefly — reconnecting automatically"};
    case "offline": return {cls:"off",
      html:"○ Disconnected",
      title:"Real-time connection down — refreshing by polling every 60s"};
    default: return {cls:"connecting",
      html:'<span class="dot"></span>Connecting…',
      title:"Connecting to real-time updates"};
  }
}
function liveBadgeHtml(){
  const b=connBadge();
  /* Topbar live-badge slot-ই button (fixed slot, layout shift নয়):
     tap = Live ON/OFF toggle। */
  return `<button type="button" class="live-badge ${b.cls}"`
    +` data-live-toggle="1" aria-pressed="${!liveManualOff}"`
    +` title="${b.title}">${b.html}</button>`;
}
function updateLiveBadge(){
  if(typeof document==="undefined") return;
  const badge=document.querySelector(".live-badge");
  if(!badge){ if(state.data) render(); return; }
  const b=connBadge();
  badge.className="live-badge "+b.cls;
  badge.title=b.title;
  badge.setAttribute("aria-pressed",String(!liveManualOff));
  badge.innerHTML=b.html;
}
function renderLiveOffEmpty(){
  document.getElementById("app").innerHTML=
  `<div class="login-wrap"><div class="login-card">
    <div class="mark"></div>
    <h1>Live updates are OFF</h1>
    <p class="muted">No cached dashboard data on this device yet,
    and background data pulling is paused to save processor.</p>
    <button type="button" class="btn" data-live-toggle="1"
      aria-pressed="false">\u25cb Live OFF \u00b7 stale — tap to turn ON</button>
  </div></div>`;
}
/* OFF/pause করা: SSE বন্ধ, সব timer clear, in-flight fetch abort,
   seq invalidate (দেরিতে আসা response render হবে না), শেষ data
   অপরিবর্তিত + stale চিহ্ন। */
function stopLivePulling(){
  clearTimeout(refetchTimer); refetchTimer=null; refetchFirstAt=0;
  if(typeof prefResyncTimer!=="undefined"&&prefResyncTimer){
    clearTimeout(prefResyncTimer); prefResyncTimer=null; }
  loadQueued=false; loadSeq++;
  if(liveLoadCtl){ try{ liveLoadCtl.abort(); }catch(e){}
    liveLoadCtl=null; }
  stopSSE();
  if(state.data) state.dataStale=true;
}
function setLiveMode(on){
  liveManualOff=!on;
  try{ localStorage.setItem("adiba-live-mode",on?"on":"off"); }
  catch(e){}
  if(!on){
    stopLivePulling();
    if(typeof document!=="undefined"&&state.data){
      render();
      /* Region-swap render পুরনো topbar ধরে রাখে — badge
         আলাদা patch না করলে label Live ON-ই থেকে যায়
         (Junait click bug 2026-12-08)। */
      updateLiveBadge();
    }else updateLiveBadge();
    return livePaused();
  }
  updateLiveBadge();
  if(!liveAutoPaused){
    if(state.authed&&state.data){
      startSSE(); loadData(); refreshPageLoader();
    }else{
      /* Cache/authed নেই: আগে data (দরকার হলে login), তারপর SSE। */
      loadData().then(ok=>{ if(ok) startSSE(); });
    }
  }
  return livePaused();
}
function liveOnVisibility(hidden){
  if(hidden){
    if(!liveAutoPaused){
      liveAutoPaused=true; stopLivePulling(); updateLiveBadge(); }
    return;
  }
  liveAutoPaused=false;
  /* Manual OFF সবসময় সম্মান: visible হলেও resume নয়। */
  if(liveManualOff){ updateLiveBadge(); return; }
  if(state.authed){
    if(state.conn!=="live") startSSE();
    if(pendingRender){ pendingRender=false;
      markVisibleChatRead();
      if(typeof document!=="undefined") render(); }
    loadData(); refreshPageLoader();
  }
  updateLiveBadge();
}
function liveOnOnline(){
  if(livePaused()||!state.authed) return;
  if(state.conn!=="live") startSSE();
  densitySyncFromServer(true);
  kanbanModeSyncFromServer(true);
  overviewPanelSyncFromServer(true);
  themeSync.sync(true); themeModeSync.sync(true);
  chatPanelSync.sync(true);
  sidePanelWidthSync.sync(true);
  overviewPanelWidthSync.sync(true);
}
function setConn(next){
  if(state.conn===next){ updateLiveBadge(); return; }
  const wasDown=state.conn==="offline"||state.conn==="reconnecting";
  state.conn=next;
  state.live=next==="live";
  if(next==="live"){
    clearTimeout(connGraceTimer); connGraceTimer=null;
    clearTimeout(connRetryTimer); connRetryTimer=null;
    connBackoffMs=2000;
    if(wasDown&&state.authed) scheduleRefetch(); // resync after a drop
  }
  updateLiveBadge();
}
function connDropped(){
  if(livePaused()||!state.authed) return;
  if(state.conn==="live"||state.conn==="connecting"){
    setConn("reconnecting");
    clearTimeout(connGraceTimer);
    connGraceTimer=setTimeout(()=>{
      if(state.conn==="reconnecting") setConn("offline");
    },CONN_GRACE_MS);
  }
  /* EventSource auto-reconnects while CONNECTING (server retry:3000).
     If it gave up entirely (CLOSED, e.g. 401/network), reconnect
     ourselves with capped exponential backoff + jitter. */
  if(sse&&sse.readyState===EventSource.CLOSED&&!connRetryTimer){
    const wait=connBackoffMs+Math.random()*500;
    connBackoffMs=Math.min(connBackoffMs*2,30000);
    connRetryTimer=setTimeout(()=>{ connRetryTimer=null;
      if(state.authed) startSSE(); },wait);
  }
}
function stopSSE(){
  clearTimeout(connGraceTimer); connGraceTimer=null;
  clearTimeout(connRetryTimer); connRetryTimer=null;
  if(sse){ sse.close(); sse=null; }
  state.conn="connecting"; state.live=false;
}
let bootRetry=0, boot401Retried=false;
function bootReconnecting(){
  if(livePaused()) return; /* OFF-এ boot retry fetch নয় */
  /* Reload-এ transient fail (deploy restart/network) হলে login নয় —
     boot screen-এ reconnecting দেখিয়ে auto-retry (Alex 2026-12-05)। */
  const app=document.getElementById("app");
  if(app&&!state.data) app.innerHTML=
    `<div class="boot"><div class="skel skel-title" aria-hidden="true"></div>`+
    `<div class="skel-row" aria-hidden="true"><div class="skel skel-card" aria-hidden="true"></div><div class="skel skel-card" aria-hidden="true"></div>`+
    `<div class="skel skel-card" aria-hidden="true"></div><div class="skel skel-card" aria-hidden="true"></div></div>`+
    `<p class="boot-note" role="status">Reconnecting to your dashboard…</p></div>`;
  const wait=Math.min(2000*Math.pow(2,bootRetry++),15000);
  setTimeout(()=>loadData().then(ok=>{ if(ok) startSSE(); }),wait);
}
let loadSeq=0, loadInFlight=0, loadQueued=false;
let lastPayloadEtag=null, lastPayloadEtagTenant=null;
/* Coalescing (Alex 2026-12-06 15:06: live update দেখা যাচ্ছে না):
   SSE refetch max-wait 1s — payload fetch তার চেয়ে ধীর হলে
   (mobile/বড় payload) প্রতিটা নতুন loadData আগেরটার seq
   অকার্যকর করে দিত, response discard হতো, continuous event
   চলাকালীন কোনো update-ই render হতো না। এখন একটা load
   চলাকালীন পরের ডাক queued থাকে; শেষ হলে একবার refetch —
   প্রতিটা সম্পন্ন fetch render হয়, সর্বশেষ অবস্থাও আসে।
   force=true (tenant/agent বদল) in-flight থাকলেও নতুন load
   শুরু করে, seq guard পুরনো response বাদ দেয়। */
/* Background render defer while scrolling (Alex 2026-12-06
   23:23 "scrolling হঠাৎ আটকে যায়"): SSE refetch-এর full
   innerHTML re-render scroll চলার মাঝখানে হলে content আঙুলের
   নিচে বদলে scroll আটকে/লাফ দেয়। Background render scroll
   থামার পর (সর্বোচ্চ 1.5s অপেক্ষা) — user-এর নিজের click/render
   কখনো defer নয়, data state সঙ্গে সঙ্গে হালনাগাদ থাকে। */
let lastScrollAt=0, scrollDeferTimer=null, scrollDeferFirstAt=0;
function scrollRenderDecision(now,lastScroll,firstDeferred){
  if(now-lastScroll>=180) return "render";
  if(firstDeferred&&now-firstDeferred>=1500) return "render";
  return "defer"; }
function flushBackgroundRender(){
  scrollDeferTimer=null;
  if(!state.authed||!state.data){ scrollDeferFirstAt=0; return; }
  if(document.hidden){
    pendingRender=true; scrollDeferFirstAt=0; return;
  }
  const now=Date.now();
  if(scrollRenderDecision(now,lastScrollAt,scrollDeferFirstAt)==="defer"){
    if(!scrollDeferFirstAt) scrollDeferFirstAt=now;
    const wait=Math.min(lastScrollAt+180-now,scrollDeferFirstAt+1500-now);
    scrollDeferTimer=setTimeout(flushBackgroundRender,Math.max(1,wait));
    return;
  }
  scrollDeferFirstAt=0;
  markVisibleChatRead(); render();
}
async function loadData(force){
  if(livePaused()) return false; /* force-ও নয়: OFF মানে pulling ০ */
  if(loadInFlight&&!force){ loadQueued=true; return false; }
  loadInFlight++;
  try{ return await loadDataInner(); }
  finally{
    loadInFlight--;
    if(loadQueued&&!loadInFlight){ loadQueued=false; loadData(); }
  }
}
async function loadDataInner(){
  if(livePaused()) return false;
  /* Timing guard (indexing audit B): tenant switch/SSE refetch
     race-এ পুরনো response পরে এলে নতুন view overwrite করত —
     শুধু সবশেষ load-ই state বদলাবে, stale response বাদ। */
  const seq=++loadSeq;
  try{
    /* Loading patch (2026-12-06 proposal item 1, checker
       condition 2): 12s timeout headers নয়, r.json() body-read
       পর্যন্ত — hung API-তে অনন্ত skeleton নয়, abort হলে নিচের
       catch -> bootReconnecting()/stale honest পথ। clearTimeout
       finally-তে, তাই 404/401 early-return-এও timer থাকে না। */
    const ctl=(typeof AbortController!=="undefined")
      ?new AbortController():null;
    liveLoadCtl=ctl; /* OFF করলে stopLivePulling abort করবে */
    const kill=ctl?setTimeout(()=>ctl.abort(),12000):null;
    let r,next;
    try{
    const fetchOpts={};
    if(ctl) fetchOpts.signal=ctl.signal;
    /* ETag (perf Phase 1, F9): আগের payload-এর ETag পাঠালে
       data একই থাকলে server 304 দেয় — body parse, signature
       stringify, diff সব বাদ। Tenant বদলালে ETag বাতিল। */
    if(lastPayloadEtag&&lastPayloadEtagTenant===state.tenantView
        &&state.data)
      fetchOpts.headers={"If-None-Match":lastPayloadEtag};
    r=await fetch("/api/v1/dashboard?tenant="+
      encodeURIComponent(state.tenantView),fetchOpts);
    if(seq!==loadSeq) return false;
    if(r.status===404&&state.tenantView!=="adiba"){
      /* Tenant আর registry-তে নেই — Adiba view-তে ফিরে আবার পড়ো। */
      state.tenantView="adiba";
      try{ localStorage.setItem("adiba-tenant-view","adiba"); }catch(e){}
      return loadDataInner();
    }
    if(r.status===401){
      /* একবার retry — deploy race-এ ক্ষণিক 401 হলে login দেখাবে না। */
      if(!boot401Retried){ boot401Retried=true;
        setTimeout(()=>loadData().then(ok=>{ if(ok) startSSE(); }),1500);
        return false; }
      state.authed=false; state.data=null; stopSSE();
      try{ localStorage.removeItem("adiba-last-payload"); }catch(e){}
      renderLogin(); return false; }
    if(r.status===304&&state.data){
      /* Unchanged: শুধু live প্রমাণ timestamp, render নয়। */
      lastLoadAt=Date.now(); bootRetry=0; boot401Retried=false;
      state.dataStale=false;
      return true; }
    if(!r.ok) throw new Error("http "+r.status);
    try{ lastPayloadEtag=r.headers.get("ETag");
      lastPayloadEtagTenant=state.tenantView; }catch(e){}
    next=await r.json();
    }finally{ if(kill) clearTimeout(kill); }
    if(liveLoadCtl===ctl) liveLoadCtl=null;
    if(seq!==loadSeq) return false;
    /* Perf (2026-12-06 superfast): payload-এর আসল data একই হলে
       (watchdog / 60s polling / duplicate SSE refetch) পুরো page
       re-render + localStorage write সম্পূর্ণ বাদ — চোখে কিছু
       বদলায় না, long-task-ও হয় না। তুলনা payloadSignature-এ
       (volatile generated_at/host বাদ, tenant-সহ), তাই আসল
       কোনো field বদলালেই আগের পথ। শুধু sidebar-এর Data:
       timestamp text-node হালনাগাদ হয়, যাতে live প্রমাণ থাকে। */
    /* Loading patch item 2: cache string (rawNext) unchanged
       হলে বানানোই নয় — আগে প্রতি refetch-এ পুরো payload
       দুইবার stringify হতো (rawNext + signature)। এখন
       signature একবার, rawNext শুধু changed পথে নিচে। */
    const sigNext=payloadSignature(next,state.tenantView);
    const hadData=!!(state.authed&&state.data);
    const unchanged=sigNext!==null&&sigNext===lastPayloadSig&&hadData;
    if(hadData&&!unchanged){
      const d=diffUpdateFx(snapshotOf(state.data),snapshotOf(next));
      if(d.count){
        updateFx={fresh:d.fresh,changed:d.changed,at:Date.now()};
        state.updateNote={count:d.count,at:Date.now()};
      }
      const prevChatIds=new Set((state.data.chat_messages||[])
        .map(m=>String(m.id)));
      freshChatMessageIds=new Set((next.chat_messages||[])
        .map(m=>String(m.id)).filter(id=>!prevChatIds.has(id)));
    }else{
      freshChatMessageIds=new Set();
    }
    state.data=next; state.authed=true; state.dataStale=false;
    lastLoadAt=Date.now();
    pushResyncQuiet();
    bootRetry=0; boot401Retried=false;
    if(unchanged){
      if(typeof document!=="undefined"){
        const stamp=document.querySelector("[data-generated-at]");
        if(stamp) stamp.textContent=fmtDate(next.generated_at);
      }
      densitySyncFromServer(false);
      kanbanModeSyncFromServer(false);
      overviewPanelSyncFromServer(false);
      themeSync.sync(false); themeModeSync.sync(false);
      chatPanelSync.sync(false);
      restModeSync.sync(false);
      sidePanelWidthSync.sync(false);
      overviewPanelWidthSync.sync(false); return true; }
    lastPayloadSig=sigNext;
    let rawNext=null;
    try{ rawNext=JSON.stringify(next); }catch(e){}
    if(rawNext&&state.tenantView==="adiba"&&rawNext.length<2000000){
      /* Cache-write render-এর পথে নয় — idle সময়ে (reload-এর
         instant-paint cache আগের মতোই থাকে)। */
      const writeCache=()=>{ try{
        localStorage.setItem("adiba-last-payload",rawNext); }catch(e){} };
      if(typeof requestIdleCallback==="function")
        requestIdleCallback(writeCache,{timeout:2000});
      else setTimeout(writeCache,0);
    }
    /* Perf (2026-12-06 superfast): hidden tab-এ SSE refetch এলেও
       full render নয় — state হালনাগাদ থাকে, visible ফিরলেই
       pendingRender + resync (নিচের visibilitychange)। প্রথম
       load (hadData=false) hidden হলেও render হয়, যাতে tab
       খুললেই তৈরি থাকে। Hidden-এ chat read-markও নয়। */
    if(hadData&&typeof document!=="undefined"&&document.hidden){
      pendingRender=true;
    }else if(hadData&&typeof document!=="undefined"){
      if(scrollDeferTimer===null) flushBackgroundRender();
    }else{
      /* Visible thread read-state render-এর আগেই clear; পরে
         আরেকটা render দিয়ে badge মোছার দরকার নেই। */
      markVisibleChatRead();
      render();
    }
    /* Density+mode+overview DB sync: auth-এর পর DB মান জিতবে
       (২০s throttle; SSE ui_preferences event-এ force)। */
    densitySyncFromServer(false);
    kanbanModeSyncFromServer(false);
    overviewPanelSyncFromServer(false);
    themeSync.sync(false); themeModeSync.sync(false);
    chatPanelSync.sync(false);
    restModeSync.sync(false);
    sidePanelWidthSync.sync(false);
    overviewPanelWidthSync.sync(false);
    return true;
  }catch(e){
    if(seq!==loadSeq) return false;
    /* A failed data fetch is NOT a disconnect: SSE state stays as-is.
       Mark data stale (polling/SSE will retry); badge stays honest. */
    if(state.data){ state.dataStale=true; }
    else { bootReconnecting(); }
    return false;
  }
}
/* বর্তমান page-এর আলাদা loader force refresh — SSE refetch,
   polling fallback ও watchdog তিন পথেই (2026-12-06 live-fix:
   আগে শুধু SSE পথে ছিল, SSE মরলে task-flow/goal/kpi page
   অনির্দিষ্টকাল পুরনো থাকত, dashboard polling চললেও)। */
function refreshPageLoader(){
  if(livePaused()||typeof location==="undefined") return;
  const pg=parseRoute().page;
  if(pg==="projects") loadNextSteps(true);
  else if(pg==="kpi") loadKpi(true);
  else if(pg==="problems") loadProblems(true);
  else if(pg==="task-flow") loadTaskFlow(true);
  else if(pg==="next-moves") loadNextMoves(true);
  else if(pg==="adiba-kanban") loadAdibaKanban(true);
  else if(pg==="goal") loadGoal(true);
  else if(pg==="access"){ accessState.data=null; loadAccess(); }
  else if(pg==="evidence") loadPerformance(true);
  else if(pg==="brain") loadBrain();
}
/* Sara load fix (2026-12-07): SSE refetch min-gap 3s trailing
   coalesce। Baseline dashboard 0.91/s x 624KB — event storm-এ
   প্রতি ~1s পুরো payload। এখন দুই refetch-এর মাঝে কমপক্ষে
   REFETCH_MIN_GAP_MS; gap-এর মধ্যে যত event-ই আসুক একটাই
   trailing refetch gap শেষে হবেই (coalesce, হারায় না)।
   Idle-র পর প্রথম event আগের মতোই 350ms debounce/max-wait। */
function refetchWaitMs(now,firstAt,lastAt){
  const debounce=Math.max(0,Math.min(350,
    REFETCH_MAX_WAIT_MS-(now-firstAt)));
  const gap=lastAt?Math.max(0,REFETCH_MIN_GAP_MS-(now-lastAt)):0;
  return Math.max(debounce,gap); }
function scheduleRefetch(){
  if(livePaused()) return;
  const now=Date.now();
  if(!refetchFirstAt) refetchFirstAt=now;
  const wait=refetchWaitMs(now,refetchFirstAt,lastRefetchAt);
  clearTimeout(refetchTimer);
  refetchTimer=setTimeout(()=>{ refetchFirstAt=0;
    if(livePaused()) return;
    lastRefetchAt=Date.now(); loadData();
    refreshPageLoader(); },wait);
}
/* Perf chg hub: change_log delta apply — tasks row patch করে
   region render; patch সম্ভব না হলে (নতুন task/অজানা entity/
   data নেই) false, caller তখনই refetch করে। Seq dedup:
   একই/পুরনো seq আবার apply নয়। */
let lastChgSeq=0;
/* Lag fix (Junait 2026-12-07 18:51): chg delta আগে প্রতি event-এ
   সরাসরি render() ডাকত — refetch-এর 3s min-gap bypass করে
   event storm-এ সেকেন্ডে বহুবার পুরো shell HTML build +
   template parse + region swap (main thread long-task, scroll/
   click lag)। এখন leading+trailing coalesce: idle-র পর প্রথম
   delta সঙ্গে সঙ্গে render, তারপর DELTA_RENDER_MIN_GAP_MS-এর
   মধ্যে যত delta-ই আসুক একটাই trailing render (data state
   সঙ্গে সঙ্গে patch হয়, হারায় না)। Hidden tab-এ render নয়
   (pendingRender, visible ফিরলেই render+resync), scroll
   চলাকালীন loadData-র মতোই defer (সর্বোচ্চ 1.5s)। */
const DELTA_RENDER_MIN_GAP_MS=500;
let lastDeltaRenderAt=0, deltaRenderTimer=null, deltaRenderFirstAt=0;
function deltaRenderWaitMs(now,lastAt){
  return lastAt?Math.max(0,DELTA_RENDER_MIN_GAP_MS-(now-lastAt)):0; }
function scheduleDeltaRender(){
  if(typeof document!=="undefined"&&document.hidden){
    pendingRender=true; return; }
  const now=Date.now();
  const wait=deltaRenderWaitMs(now,lastDeltaRenderAt);
  const scrolling=typeof scrollRenderDecision==="function"
    &&scrollRenderDecision(now,lastScrollAt,deltaRenderFirstAt)==="defer";
  if(!wait&&!scrolling&&!deltaRenderTimer){
    lastDeltaRenderAt=now; deltaRenderFirstAt=0; render(); return; }
  if(!deltaRenderFirstAt) deltaRenderFirstAt=now;
  if(deltaRenderTimer||typeof setTimeout==="undefined") return;
  deltaRenderTimer=setTimeout(()=>{
    deltaRenderTimer=null;
    if(typeof document!=="undefined"&&document.hidden){
      pendingRender=true; deltaRenderFirstAt=0; return; }
    if(typeof scrollRenderDecision==="function"
        &&scrollRenderDecision(Date.now(),lastScrollAt,
          deltaRenderFirstAt)==="defer"){
      deltaRenderTimer=setTimeout(()=>{
        deltaRenderTimer=null; deltaRenderFirstAt=0;
        lastDeltaRenderAt=Date.now(); render(); },200);
      return; }
    deltaRenderFirstAt=0;
    lastDeltaRenderAt=Date.now(); render();
  },Math.max(wait,scrolling?200:1));
}
function applyChgDelta(d){
  if(!d||d.type!=="chg"||!d.seq||d.seq<=lastChgSeq) return false;
  lastChgSeq=d.seq;
  if(d.entity!=="tasks"||!state.data||!Array.isArray(state.data.tasks))
    return false;
  const tasks=state.data.tasks;
  const i=tasks.findIndex(t=>t&&t.task_key===d.key
    &&(!t.tenant_id||!d.tenant||t.tenant_id===d.tenant));
  if(d.op==="DELETE"){
    if(i<0) return true;
    tasks.splice(i,1); scheduleDeltaRender(); return true; }
  if(i<0||!d.row||typeof d.row!=="object") return false;
  /* Payload row-এর field নামের সঙ্গে মিলিয়ে শুধু জানা field patch;
     derived field (list_key ইত্যাদি) পুরনোই থাকে, refetch-এ ঠিক হবে। */
  const t=tasks[i];
  ["title","status","assignee_team","assignee_agent","team_id",
   "device","gate","priority","progress_pct","updated_at",
   "completed_at","blocked_at"].forEach(k=>{
    if(d.row[k]!==undefined) t[k]=d.row[k]; });
  scheduleDeltaRender(); return true;
}
function startSSE(){
  if(livePaused()) return;
  if(sse) sse.close();
  if(state.conn==="offline") setConn("reconnecting");
  sse=new EventSource("/api/v1/board/events?tenant="+
    encodeURIComponent(state.tenantView));
  sse.onopen=()=>{ if(livePaused()) return;
    lastSseAt=Date.now(); setConn("live");
    scheduleRefetch(); };
  sse.addEventListener("ping",()=>{ if(livePaused()) return;
    lastSseAt=Date.now();
    if(state.conn!=="live") setConn("live"); });
  sse.onmessage=e=>{ if(livePaused()) return;
    lastSseAt=Date.now();
    if(state.conn!=="live") setConn("live");
    state.lastEvent=e.data;
    /* Alex 2026-12-06 02:12 +06: Live (SSE) badge-এ slide motion
       নয় — SSE event-এ badge ছোঁয়া হয় না, শুধু bulb dot tick করে। */
    /* Density/mode/overview অন্য device-এ বদলালে reload ছাড়াই
       live apply। SSE payload tenant:table:op:key (0013)। */
    if(typeof e.data==="string"
        &&e.data.indexOf(":ui_preferences:")>-1){
      densitySyncFromServer(true);
      kanbanModeSyncFromServer(true);
      overviewPanelSyncFromServer(true);
      themeSync.sync(true); themeModeSync.sync(true);
      chatPanelSync.sync(true);
      restModeSync.sync(true);
      sidePanelWidthSync.sync(true);
      overviewPanelWidthSync.sync(true); }
    /* chg delta JSON হলে row patch; patch হলে refetch নয়,
       না হলে আগের মতোই debounced refetch (parity fallback)। */
    if(typeof e.data==="string"&&e.data.charAt(0)==="{"){
      try{ if(applyChgDelta(JSON.parse(e.data))) return; }
      catch(_){} }
    scheduleRefetch(); };
  sse.onerror=()=>connDropped();
}
/* Browser network + tab visibility: honest offline, instant recovery. */
if(typeof window!=="undefined"){
  window.addEventListener("offline",()=>{
    clearTimeout(connGraceTimer);
    if(state.authed) setConn("offline");
  });
  window.addEventListener("online",()=>liveOnOnline());
  document.addEventListener("visibilitychange",()=>{
    /* Hidden tab-এ infinite animation pause (paint/CPU বাঁচে);
       visible ফিরলে সঙ্গে সঙ্গে resync — polling বাদ দেওয়ার
       ক্ষতিপূরণ, data কখনো পুরনো থাকে না। */
    document.documentElement.classList.toggle("doc-hidden",document.hidden);
    /* Hidden = auto-pause (SSE-ও বন্ধ, processor বাঁচে);
       visible = auto-resume, manual OFF হলে নয়। */
    liveOnVisibility(document.hidden);
  });
  /* Scroll jank fix (Alex 2026-12-06 23:23 homepage polish):
     আগের listener window-এ ছিল, কিন্তু desktop-এ আসল scroller
     main (overflow-y:auto) — main-এর scroll window-এ bubble করে
     না, তাই is-scrolling কখনোই বসত না (fixture মাপে প্রমাণিত:
     main scroll-এর পর class অনুপস্থিত)। Capture-phase document
     listener main + window দুটোই ধরে। Passive, layout পড়ে না।
     lastScrollAt background render defer-এও লাগে (নিচে)। */
  /* R32: আগে এখানে <html>-এ is-scrolling class toggle হত — scroll
     শুরু/থামা (wheel-এর প্রতিটা 150ms বিরতি) প্রতিবার পুরো document
     style recalc (`html.is-scrolling *`) + card backdrop on/off-এ
     layer re-raster = দৃশ্যমান হোঁচট। Animation সব compositor-only
     (opacity/transform), আর scroll-content-এর blur স্থায়ীভাবে বাদ,
     তাই toggle-এর দরকার নেই; শুধু background-render defer timestamp। */
  document.addEventListener("scroll",()=>{
    lastScrollAt=Date.now();
  },{passive:true,capture:true});
  window.__adibaConn=()=>state.conn; // proof/monitoring hook
  window.__adibaLivePaused=livePaused; /* chunk sync gate */
}

/* ---------- events ---------- */
function init(){
  /* Perf (2026-12-06 superfast): voice-call.css async inject —
     call overlay-র style dashboard first paint আটকাবে না।
     Boot-এই load শুরু, call screen খোলার আগেই পৌঁছায়। */
  /* Perf css-split: full dashboard.css async inject — critical
     sheet paints shell/home, lazy sheet restores full cascade. */
  if(typeof document!=="undefined"&&document.head
     &&!document.querySelector('link[data-dashboard-css]')){
    const dc=document.createElement("link");
    dc.rel="stylesheet"; dc.dataset.dashboardCss="1";
    dc.href=assetUrl("asset-dashboard-css","/dashboard.css");
    document.head.appendChild(dc);
  }
  if(typeof document!=="undefined"&&document.head
     &&!document.querySelector('link[data-voice-call-css]')){
    const vc=document.createElement("link");
    vc.rel="stylesheet"; vc.dataset.voiceCallCss="1";
    vc.href=assetUrl("asset-voice-call-css","/voice-call.css");
    document.head.appendChild(vc);
  }
  /* PWA: service worker (app-shell cache, API never cached) +
     install prompt capture for the mobile banner. */
  if("serviceWorker" in navigator)
    navigator.serviceWorker.register("/sw.js").catch(()=>{});
  window.addEventListener("beforeinstallprompt",e=>{
    e.preventDefault(); deferredInstall=e;
    if(state.authed&&state.data) render();
  });
  window.addEventListener("appinstalled",()=>{
    deferredInstall=null;
    toast("Adiba app installed — open it from your home screen","success","Installed");
    render();
  });
  brainInitEvents();
  /* Live Task Flow gesture listener chunk-task-flow.js-e;
     chunk load hole factory register kore (code-split kha). */
  // Spotlight hover: pointer-tracked card glow, rAF-throttled.
  let spotRaf=null;
  document.addEventListener("pointermove",e=>{
    if(reducedMotion||spotRaf) return;
    spotRaf=requestAnimationFrame(()=>{
      spotRaf=null;
      const card=e.target.closest&&e.target.closest(".card");
      if(!card) return;
      const r=card.getBoundingClientRect();
      card.style.setProperty("--mx",((e.clientX-r.left)/r.width*100)+"%");
      card.style.setProperty("--my",((e.clientY-r.top)/r.height*100)+"%");
    });
  },{passive:true});
  /* Org board pan/pinch/wheel zoom (n8n-style, Alex 2026-12-05) */
  const orgPointers=new Map(); let orgPan=null, orgPinch=null;
  document.addEventListener("pointerdown",e=>{
    const vp=e.target.closest&&e.target.closest(".org-viewport");
    if(!vp||e.target.closest(".org-controls,.org-detail-panel,button,a")) return;
    orgPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(orgPointers.size===2){
      const pts=[...orgPointers.values()];
      orgPinch={d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),
        cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      orgPan=null;
    }else{
      orgPan={x:e.clientX,y:e.clientY,vx:orgView.x,vy:orgView.y,moved:false};
    }
    vp.classList.add("panning");
  });
  document.addEventListener("pointermove",e=>{
    if(!orgPointers.has(e.pointerId)) return;
    orgPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const vp=document.querySelector(".org-viewport");
    if(orgPinch&&orgPointers.size===2&&vp){
      const pts=[...orgPointers.values()];
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      const r=vp.getBoundingClientRect();
      if(orgPinch.d>0) orgZoomAt(orgPinch.cx-r.left,orgPinch.cy-r.top,d/orgPinch.d);
      orgPinch={d,cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      orgDragMovedAt=Date.now();
    }else if(orgPan){
      const dx=e.clientX-orgPan.x, dy=e.clientY-orgPan.y;
      if(Math.hypot(dx,dy)>5){ orgPan.moved=true; orgDragMovedAt=Date.now(); }
      if(orgPan.moved){
        orgView.x=orgPan.vx+dx; orgView.y=orgPan.vy+dy; orgApplyView();
      }
    }
  },{passive:true});
  const orgPointerEnd=e=>{
    orgPointers.delete(e.pointerId);
    if(orgPointers.size<2) orgPinch=null;
    if(orgPointers.size===0){
      orgPan=null;
      const vp=document.querySelector(".org-viewport");
      if(vp) vp.classList.remove("panning");
    }
  };
  document.addEventListener("pointerup",orgPointerEnd);
  document.addEventListener("pointercancel",orgPointerEnd);
  wheelZoom(".org-viewport",e=>{
    const vp=e.target.closest&&e.target.closest(".org-viewport");
    if(!vp||e.target.closest(".org-detail-panel")) return;
    e.preventDefault();
    const r=vp.getBoundingClientRect();
    orgZoomAt(e.clientX-r.left,e.clientY-r.top,
      e.deltaY<0?1.12:1/1.12);
  });
  document.addEventListener("keydown",e=>{
    const vp=e.target.closest&&e.target.closest(".org-viewport");
    if(!vp) return;
    if(e.key==="+"||e.key==="="){ orgZoomAt(vp.clientWidth/2,vp.clientHeight/2,1.25); }
    else if(e.key==="-"){ orgZoomAt(vp.clientWidth/2,vp.clientHeight/2,0.8); }
    else if(e.key==="0"){ orgView.init=false;render(); }
    else if((e.key==="Enter"||e.key===" ")&&e.target.closest("[data-org]")){
      e.preventDefault(); e.target.closest("[data-org]").click();
    }
  });
  /* Interactive Kanban pan/pinch/wheel zoom — same pattern as
     Organization Tree; card click survives a plain click, a drag
     never opens the card it started on. */
  const kanbanPointers=new Map(); let kanbanPan=null, kanbanPinch=null;
  document.addEventListener("pointerdown",e=>{
    const vp=e.target.closest&&e.target.closest(".kanban-viewport");
    if(!vp||e.target.closest(".kanban-controls,button,a,select,input")) return;
    kanbanPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(kanbanPointers.size===2){
      const pts=[...kanbanPointers.values()];
      kanbanPinch={d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),
        cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      kanbanPan=null;
    }else{
      kanbanPan={x:e.clientX,y:e.clientY,vx:kanbanView.x,vy:kanbanView.y,moved:false};
    }
    vp.classList.add("panning");
  });
  document.addEventListener("pointermove",e=>{
    if(!kanbanPointers.has(e.pointerId)) return;
    kanbanPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    const vp=document.querySelector(".kanban-viewport");
    if(kanbanPinch&&kanbanPointers.size===2&&vp){
      const pts=[...kanbanPointers.values()];
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      const r=vp.getBoundingClientRect();
      if(kanbanPinch.d>0)
        kanbanZoomAt(kanbanPinch.cx-r.left,kanbanPinch.cy-r.top,d/kanbanPinch.d);
      kanbanPinch={d,cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      kanbanDragMovedAt=Date.now();
    }else if(kanbanPan){
      const dx=e.clientX-kanbanPan.x, dy=e.clientY-kanbanPan.y;
      if(Math.hypot(dx,dy)>5){ kanbanPan.moved=true; kanbanDragMovedAt=Date.now(); }
      if(kanbanPan.moved){
        kanbanView.x=kanbanPan.vx+dx; kanbanView.y=kanbanPan.vy+dy;
        kanbanView.init=true; kanbanApplyView();
      }
    }
  },{passive:true});
  const kanbanPointerEnd=e=>{
    kanbanPointers.delete(e.pointerId);
    if(kanbanPointers.size<2) kanbanPinch=null;
    if(kanbanPointers.size===0){
      kanbanPan=null;
      const vp=document.querySelector(".kanban-viewport");
      if(vp) vp.classList.remove("panning");
    }
  };
  document.addEventListener("pointerup",kanbanPointerEnd);
  document.addEventListener("pointercancel",kanbanPointerEnd);
  wheelZoom(".kanban-viewport",e=>{
    const vp=e.target.closest&&e.target.closest(".kanban-viewport");
    if(!vp) return;
    e.preventDefault();
    const r=vp.getBoundingClientRect();
    kanbanZoomAt(e.clientX-r.left,e.clientY-r.top,
      e.deltaY<0?1.12:1/1.12);
  });
  document.addEventListener("keydown",e=>{
    const vp=e.target.closest&&e.target.closest(".kanban-viewport");
    if(!vp) return;
    if(e.key==="+"||e.key==="=")
      kanbanZoomAt(vp.clientWidth/2,vp.clientHeight/2,1.25);
    else if(e.key==="-")
      kanbanZoomAt(vp.clientWidth/2,vp.clientHeight/2,0.8);
    else if(e.key==="0"){
      kanbanView.x=16; kanbanView.y=16; kanbanView.k=1;
      kanbanView.init=true; kanbanApplyView();
    }
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&(state.notifOpen||state.agentMenuOpen
        ||state.chatMenuOpen)){
      state.notifOpen=false; state.agentMenuOpen=null;
      state.chatMenuOpen=false; render(); }
  });
  /* Live edge tab drag (Alex 2026-12-06 01:38): pointer দিয়ে
     উপর-নিচ/এদিক-ওদিক, viewport-এর ভিতরে clamp, অবস্থান
     localStorage-এ; 6px-এর কম নড়লে সেটা click (panel open)। */
  let ovEdgeDrag=null;
  document.addEventListener("pointerdown",e=>{
    const el=e.target.closest&&e.target.closest("[data-overview-edge]");
    if(!el) return;
    const r=el.getBoundingClientRect();
    ovEdgeDrag={el,sx:e.clientX,sy:e.clientY,x:r.left,y:r.top,
      w:r.width,h:r.height,moved:false};
  });
  document.addEventListener("pointermove",e=>{
    if(!ovEdgeDrag) return;
    const dx=e.clientX-ovEdgeDrag.sx, dy=e.clientY-ovEdgeDrag.sy;
    if(!ovEdgeDrag.moved&&Math.hypot(dx,dy)<6) return;
    ovEdgeDrag.moved=true;
    const x=Math.max(4,Math.min(window.innerWidth-ovEdgeDrag.w-4,
      ovEdgeDrag.x+dx));
    const y=Math.max(4,Math.min(window.innerHeight-ovEdgeDrag.h-4,
      ovEdgeDrag.y+dy));
    ovEdgeDrag.el.classList.add("dragging");
    ovEdgeDrag.el.style.left=x+"px"; ovEdgeDrag.el.style.top=y+"px";
    ovEdgeDrag.el.style.right="auto"; ovEdgeDrag.el.style.transform="none";
    ovEdgeDrag.nx=x; ovEdgeDrag.ny=y;
  },{passive:true});
  const ovEdgeEnd=()=>{
    if(!ovEdgeDrag) return;
    if(ovEdgeDrag.moved){
      state.overviewEdgePos={x:Math.round(ovEdgeDrag.nx),
        y:Math.round(ovEdgeDrag.ny)};
      state.overviewEdgeDraggedAt=Date.now();
      try{ localStorage.setItem("adiba-overview-edge-pos",
        JSON.stringify(state.overviewEdgePos)); }catch(err){}
      ovEdgeDrag.el.classList.remove("dragging");
    }
    ovEdgeDrag=null;
  };
  document.addEventListener("pointerup",ovEdgeEnd);
  document.addEventListener("pointercancel",ovEdgeEnd);
  /* Panel resize drag (Alex 2026-12-06): left handle ডানে টানলে
     sidebar বড়, right handle বামে টানলে overview বড়। Drag
     চলাকালীন শুধু CSS var + state (render নয় — scroll jump
     নয়); ছাড়লে একবার DB push। SSE re-render মাঝখানে হলেও
     state থেকে inline style ফিরে আসে, shell প্রতিবার নতুন
     করে query করা হয়। */
  let panelResizeDrag=null;
  document.addEventListener("pointerdown",e=>{
    const el=e.target.closest
      &&e.target.closest("[data-panel-resize]");
    if(!el||e.button>0) return;
    const which=el.dataset.panelResize;
    const panel=which==="side"
      ?document.querySelector("aside.side")
      :document.querySelector(".overview-panel");
    if(!panel) return;
    e.preventDefault();
    panelResizeDrag={which,sx:e.clientX,
      startW:panel.getBoundingClientRect().width,
      moved:false};
    document.body.classList.add("panel-resizing");
    el.classList.add("dragging");
  });
  document.addEventListener("pointermove",e=>{
    if(!panelResizeDrag) return;
    const {which,sx,startW}=panelResizeDrag;
    const dx=(e.clientX-sx)*(which==="side"?1:-1);
    if(Math.abs(dx)>2) panelResizeDrag.moved=true;
    const w=clampPanelWidth(which,startW+dx);
    if(w===null) return;
    panelWidthApply(which,String(w));
  },{passive:true});
  const panelResizeEnd=()=>{
    if(!panelResizeDrag) return;
    const {which,moved}=panelResizeDrag;
    panelResizeDrag=null;
    document.body.classList.remove("panel-resizing");
    const el=document.querySelector(
      `[data-panel-resize="${which}"]`);
    if(el) el.classList.remove("dragging");
    if(moved){
      const w=which==="side"?state.sidePanelWidth
        :state.overviewPanelWidth;
      if(w!==null) panelWidthSync[which].userSet(String(w)); }
  };
  document.addEventListener("pointerup",panelResizeEnd);
  document.addEventListener("pointercancel",panelResizeEnd);
  /* Keyboard: arrow = 8px (Shift = 24px), Home/End = min/max;
     double-click = default width। প্রতিটাই DB sync হয়। */
  document.addEventListener("keydown",e=>{
    const el=e.target.closest
      &&e.target.closest("[data-panel-resize]");
    if(!el) return;
    const which=el.dataset.panelResize;
    const cfg=PANEL_WIDTHS[which];
    const cur=(which==="side"?state.sidePanelWidth
      :state.overviewPanelWidth)||cfg.def;
    const step=(e.shiftKey?24:8)*(which==="side"?1:-1);
    let next=null;
    if(e.key==="ArrowRight") next=cur+step;
    else if(e.key==="ArrowLeft") next=cur-step;
    else if(e.key==="Home") next=cfg.min;
    else if(e.key==="End") next=cfg.max;
    if(next===null) return;
    e.preventDefault();
    panelWidthUserSet(which,clampPanelWidth(which,next));
  });
  document.addEventListener("dblclick",e=>{
    const el=e.target.closest
      &&e.target.closest("[data-panel-resize]");
    if(!el) return;
    const which=el.dataset.panelResize;
    panelWidthUserSet(which,PANEL_WIDTHS[which].def);
  });
  /* Home fold open-state (2026-12-06): user summary click/keyboard-এ
     fold খুললে/বন্ধ করলে state-এ লিখে রাখি, render নয় (native
     আচরণই চোখে দেখা যাচ্ছে) — পরের SSE re-render homeFold()
     সেই state থেকে open restore করবে। Summary click capture-এ
     toggle-এর আগের মান উল্টে synchronous লেখা (click handler-এর
     setTimeout render toggle event-এর আগে চললেও state ঠিক থাকে),
     native toggle capture তা confirm করে (bubble করে না)।
     open attribute-সহ parse হওয়া restore-এ toggle fire হয় না —
     loop নেই। */
  document.addEventListener("click",e=>{
    const s=e.target.closest
      &&e.target.closest("[data-home-fold]>summary");
    if(!s) return;
    const el=s.parentElement;
    if(el.open) delete state.homeFoldOpen[el.dataset.homeFold];
    else state.homeFoldOpen[el.dataset.homeFold]=true;
  },true);
  document.addEventListener("toggle",e=>{
    const el=e.target;
    if(!el||!el.dataset||!el.dataset.homeFold) return;
    if(el.open) state.homeFoldOpen[el.dataset.homeFold]=true;
    else delete state.homeFoldOpen[el.dataset.homeFold];
    if(el.open&&el.querySelector(":scope>.home-fold-body[data-fold-lazy]"))
      render();
  },true);
  document.addEventListener("click",async e=>{
    /* Avatar agent switcher: avatar click = menu toggle; menu-র
       বাইরে click = বন্ধ (বাকি click তবু চলবে)। */
    const switchBtn=e.target.closest("[data-agent-switcher]");
    if(switchBtn){
      const variant=switchBtn.dataset.agentSwitcher;
      state.agentMenuOpen=state.agentMenuOpen===variant?null:variant;
      state.chatMenuOpen=false;
      render(); return;
    }
    if(state.agentMenuOpen&&!e.target.closest(".agent-switcher"))
      state.agentMenuOpen=null;
    /* Notification dropdown: bell = toggle card, বাইরে click =
       বন্ধ; panel-এর ভেতর ack/snooze চলবে, task/page-এ গেলে বন্ধ। */
    if(e.target.closest("[data-notif-toggle]")){
      state.notifOpen=!state.notifOpen; state.agentMenuOpen=null;
      state.chatMenuOpen=false;
      render(); return; }
    if(state.notifOpen&&(!e.target.closest(".notif-wrap")||
       e.target.closest(".notif-panel [data-task]")||
       e.target.closest(".notif-panel [data-nav]"))){
      state.notifOpen=false;
      /* plain জায়গায় click-এ অন্য handler render নাও করতে পারে —
         বন্ধটা চোখে দেখাতে নিজে render schedule করো। */
      setTimeout(render,0); }
    if(e.target.closest("[data-live-toggle]")){
      setLiveMode(liveManualOff); return; }
    if(e.target.closest("[data-rest-toggle]")){
      const next=state.restMode?"off":"on";
      restModeApply(next); restModeSync.userSet(next);
      toast(next==="on"?"Rest mode on — only critical alerts will push"
        :"Rest mode off — notifications back to normal");
      return; }
    if(e.target.closest("[data-mode-toggle]")){
      const nextMode=currentMode()==="light"?"dark":"light";
      applyMode(nextMode); themeModeSync.userSet(nextMode);
      return; }
    const themeEl=e.target.closest("[data-theme-set]");
    if(themeEl){ applyTheme(themeEl.dataset.themeSet);
      themeSync.userSet(themeEl.dataset.themeSet); return; }
    if(e.target.closest("[data-install]")){
      const p=deferredInstall; deferredInstall=null;
      if(p){ p.prompt(); p.userChoice.then(()=>render()); }
      return; }
    if(e.target.closest("[data-push-enable]")){ pushEnable(); return; }
    const voiceKeyBtn=e.target.closest("[data-voice-key-save]");
    if(voiceKeyBtn){ voiceKeySubmit(voiceKeyBtn); return; }
    const watcherCfBtn=e.target.closest("[data-watcher-cf-save]");
    if(watcherCfBtn){ watcherCfSubmit(watcherCfBtn); return; }
    const watcherRevealBtn=e.target.closest("[data-watcher-topic-reveal]");
    if(watcherRevealBtn){ watcherTopicReveal(watcherRevealBtn); return; }
    if(e.target.closest("[data-watcher-topic-hide]")){
      watcherState.topic=""; render(); return; }
    if(e.target.closest("[data-watcher-topic-copy]")){
      const el=document.getElementById("watcher-ntfy-topic");
      if(el){ el.select();
        if(navigator.clipboard) navigator.clipboard.writeText(el.value)
          .then(()=>toast("Topic copy হয়েছে বস","success","ntfy topic"))
          .catch(()=>{}); }
      return; }
    if(e.target.closest("[data-push-disable]")){ pushDisable(); return; }
    const pushTestBtn=e.target.closest("[data-push-test]");
    if(pushTestBtn){ pushSendTest(pushTestBtn); return; }
    if(e.target.closest("[data-install-dismiss]")){
      try{ localStorage.setItem("adiba-install-dismissed","1"); }catch(err){}
      deferredInstall=null; render(); return; }
    if(e.target.closest("[data-menu]")){
      state.navOpen=!state.navOpen; render(); return; }
    if(e.target.closest("[data-menu-close]")){
      state.navOpen=false; render(); return; }
    /* Topbar chat dropdown (Alex 2026-12-06 19:47): button toggle,
       বাইরে click বন্ধ; row click নিচের data-chat-open handler-এ। */
    if(e.target.closest("[data-chat-menu-toggle]")){
      state.chatMenuOpen=!state.chatMenuOpen;
      state.notifOpen=false; state.agentMenuOpen=null;
      render(); return; }
    if(state.chatMenuOpen&&!e.target.closest(".chat-menu-wrap")){
      state.chatMenuOpen=false; setTimeout(render,0); }
    const chatOpen=e.target.closest("[data-chat-open]");
    if(chatOpen){ const k=chatOpen.dataset.chatOpen;
      state.chatMenuOpen=false;
      setChatPanel(state.chatPanel===k?null:k); state.chatThread=k;
      if(state.chatPanel){ markChatRead(k); state.chatPinBottom=k; }
      render(); return; }
    if(e.target.closest("[data-chat-close]")){
      setChatPanel(null); render(); return; }
    /* Right live overview panel (Alex 2026-12-06 01:29): toggle
       minimize/open (পছন্দ DB sync 0060, localStorage cache),
       card click = panel-এর ভিতরেই expand detail, page shift
       নয়; detail shortcut থেকে Kanban/project page গভীরে। */
    if(e.target.closest("[data-overview-toggle]")){
      /* Drag শেষের click panel খুলবে না — সরানো আর খোলা আলাদা। */
      if(Date.now()-(state.overviewEdgeDraggedAt||0)<350) return;
      const next=state.overviewOpen?"min":"open";
      overviewPanelSyncState.lastLocalAt=Date.now();
      overviewPanelApply(next,true);
      overviewPanelPushToServer(next);
      /* Motion শুধু এই মুহূর্তে একবার — SSE render-এ replay নয়। */
      requestAnimationFrame(()=>{
        const el=document.querySelector(
          next==="open"?".overview-panel":".ov-edge");
        if(el) el.classList.add("ov-enter"); });
      return; }
    /* Home roadmap minimize/expand (Alex 2026-12-06 20:05):
       default minimized, পছন্দ localStorage-এ থাকে। */
    if(e.target.closest("[data-home-roadmap-toggle]")){
      state.homeRoadmapOpen=!state.homeRoadmapOpen;
      try{ localStorage.setItem("adiba-home-roadmap",
        state.homeRoadmapOpen?"open":"min"); }catch(err){}
      render(); return; }
    const ovKanban=e.target.closest("[data-overview-kanban-team]");
    if(ovKanban){ /* stale project/device/gate/queue filter এই
        team-এর কাজ লুকাবে না — shortcut মানে "show this team" */
      state.kanbanFilter={project:"",
        team:ovKanban.dataset.overviewKanbanTeam,
        device:"",gate:"",queue:""};
      state.navOpen=false; location.hash="#/kanban"; render(); return; }
    const ovTeam=e.target.closest("[data-overview-team]");
    if(ovTeam){ const k=ovTeam.dataset.overviewTeam;
      state.overviewExpand=state.overviewExpand&&
        state.overviewExpand.type==="team"&&
        state.overviewExpand.key===k?null:{type:"team",key:k};
      render(); return; }
    const ovProj=e.target.closest("[data-overview-project]");
    if(ovProj){ const k=ovProj.dataset.overviewProject;
      state.overviewExpand=state.overviewExpand&&
        state.overviewExpand.type==="project"&&
        state.overviewExpand.key===k?null:{type:"project",key:k};
      render(); return; }
    const chatSel=e.target.closest("[data-chat-select]");
    if(chatSel){ state.chatThread=chatSel.dataset.chatSelect;
      markChatRead(state.chatThread);
      state.chatPinBottom=state.chatThread;
      render(); return; }
    const speakEl=e.target.closest("[data-chat-speak]");
    if(speakEl){ const m=(state.data.chat_messages||[])
      .find(x=>String(x.id)===speakEl.dataset.chatSpeak);
      if(m) speakText(m.body); return; }
    const micEl=e.target.closest("[data-chat-mic]");
    if(micEl&&!micEl.disabled){
      const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
      if(SR){ const rec=new SR(); rec.lang="bn-BD"; rec.interimResults=false;
        rec.onresult=ev=>{ const txt=ev.results[0][0].transcript;
          const k=micEl.dataset.chatMic;
          state.chatDrafts[k]=((state.chatDrafts[k]||"")+" "+txt).trim();
          render(); };
        rec.onerror=()=>toast("Voice input failed — please type","error","Voice input");
        rec.start(); toast("Listening… speak now, Boss","info","Voice input"); }
      return; }
    const chatSend=e.target.closest("[data-chat-send]");
    if(chatSend){
      if(readOnlyGuard()) return;
      if(state.chatSending) return;
      const k=chatSend.dataset.chatSend;
      const body=(state.chatDrafts[k]||"").trim();
      if(!body){
        toast("Write a message first, Boss","warning","Message is empty");
        const box=chatSend.closest(".chat-box");
        const input=box&&box.querySelector("[data-chat-draft]");
        if(input) input.focus({preventScroll:true});
        return;
      }
      /* Optimistic bubble + একটাই immediate render। Success-এ
         toast/loadData/finally মিলিয়ে বারবার full render নয়;
         SSE authoritative status/reply আনবে। */
      const thread=chatThreads(state.data||{})
        .find(t=>t.thread_key===k);
      const tempId="local-"+Date.now()+"-"+
        Math.random().toString(36).slice(2,9);
      const optimistic={id:tempId,thread_key:k,
        tenant_id:thread?thread.tenant_id:state.tenantView,
        agent_name:thread?thread.agent_name:"agent",
        direction:"from_alex",body,status:"sending",
        created_at:new Date().toISOString()};
      const inPanel=!!chatSend.closest(".chat-panel");
      state.chatSending=true;
      state.chatError=null;
      delete state.chatDrafts[k];
      state.chatPinBottom=k;
      freshChatMessageIds=new Set([tempId]);
      if(!state.data.chat_messages) state.data.chat_messages=[];
      state.data.chat_messages.unshift(optimistic);
      render();
      const input=document.getElementById(
        "chat-input-"+(inPanel?"panel-":"")+k);
      if(input) input.focus({preventScroll:true});
      try{
        const r=await fetch("/api/v1/chat/messages",{method:"POST",
          headers:{"Content-Type":"application/json"},
          /* Tenant-targeted (0023): Hermes view থেকে পাঠালে message
             hermes tenant-এর hermes-main thread-এই যাবে। */
          body:JSON.stringify({thread_key:k,body,
            tenant:(thread&&thread.tenant_id)||state.tenantView})});
        const j=await r.json().catch(()=>({}));
        if(!r.ok) throw new Error(j.error||"Could not send the message");
        const realId=j.result&&j.result.message_id?
          String(j.result.message_id):tempId;
        animatedChatMessageIds.add(tempId);
        animatedChatMessageIds.add(realId);
        const local=(state.data.chat_messages||[])
          .find(m=>String(m.id)===tempId);
        if(local){ local.id=realId; local.status="sent"; }
        document.querySelectorAll(
          `[data-chat-message-id="${CSS.escape(tempId)}"]`)
          .forEach(el=>{
            el.dataset.chatMessageId=realId;
            el.classList.remove("is-sending");
            const meta=el.querySelector(".chat-meta");
            if(meta) meta.textContent=meta.textContent
              .replace("· sending","· sent");
          });
        state.chatSending=false;
        document.querySelectorAll(
          `[data-chat-send="${CSS.escape(k)}"]`)
          .forEach(b=>{ b.disabled=false; b.textContent="Send"; });
        /* Alex 2026-12-05 ~14:34: send-এর পর reply card/toast নয় —
           thread-এর ভেতরেই typing indicator সঙ্গে সঙ্গে। */
        document.querySelectorAll(
          `[data-chat-msgs="${CSS.escape(k)}"]`).forEach(box=>{
            if(box.querySelector(".chat-typing")) return;
            const agentName=(thread&&thread.agent_name)||"Agent";
            const el=document.createElement("div");
            el.className="chat-msg them chat-typing";
            el.innerHTML=`<div class="chat-bubble chat-typing-bubble">`+
              `<span class="typing-dot"></span><span class="typing-dot"></span>`+
              `<span class="typing-dot"></span></div>`+
              `<div class="chat-meta"></div>`;
            el.querySelector(".chat-meta").textContent=
              agentName+" is typing…";
            box.appendChild(el);
            box.scrollTop=box.scrollHeight;
          });
        if(!state.live) scheduleRefetch();
      }catch(err){
        const message=err&&err.message?
          err.message:"Cannot reach the server";
        state.data.chat_messages=(state.data.chat_messages||[])
          .filter(m=>String(m.id)!==tempId);
        const newerDraft=(state.chatDrafts[k]||"").trim();
        state.chatDrafts[k]=newerDraft&&newerDraft!==body?
          body+"\n"+newerDraft:body;
        state.chatError={key:k,message};
        state.chatSending=false;
        state.chatPinBottom=k;
        render();
        const retryInput=document.getElementById(
          "chat-input-"+(inPanel?"panel-":"")+k);
        if(retryInput){
          retryInput.focus({preventScroll:true});
          try{ retryInput.setSelectionRange(
            retryInput.value.length,retryInput.value.length); }
          catch(e){}
        }
        toast(message,"error","Message not sent");
      }
      return; }
    const tlMore=e.target.closest("[data-tl-more]");
    if(tlMore){ e.preventDefault(); e.stopPropagation();
      state.timelineVisible=nextTimelineVisible(
        state.timelineVisible,tlMore.dataset.tlTotal);
      render();
      const b=document.querySelector("[data-tl-more]");
      if(b) b.focus({preventScroll:true});
      return; }
    const attMore=e.target.closest("[data-att-more]");
    if(attMore){ e.preventDefault(); e.stopPropagation();
      const key=attMore.dataset.attMore;
      const collapsing=num(attMore.dataset.attShown)>=num(attMore.dataset.attTotal);
      state.attVisible[key]=nextAttentionVisible(
        attMore.dataset.attShown,attMore.dataset.attTotal);
      render();
      const nextBtn=[...document.querySelectorAll("[data-att-more]")]
        .find(btn=>btn.dataset.attMore===key);
      if(nextBtn){ nextBtn.focus({preventScroll:true});
        if(collapsing) nextBtn.scrollIntoView(
          {block:"nearest",behavior:reducedMotion?"auto":"smooth"}); }
      return; }
    const kcolMore=e.target.closest("[data-kcol-more]");
    if(kcolMore){ e.preventDefault(); e.stopPropagation();
      const context=kcolMore.dataset.kcolContext;
      const collapsing=(state.kcolVisible[context]||KCOL_PAGE_SIZE)>=
        num(kcolMore.dataset.kcolTotal);
      state.kcolVisible[context]=nextKcolVisibleCount(
        state.kcolVisible[context],kcolMore.dataset.kcolTotal);
      render();
      const nextBtn=[...document.querySelectorAll("[data-kcol-more]")]
        .find(btn=>btn.dataset.kcolContext===context);
      if(nextBtn){ nextBtn.focus({preventScroll:true});
        if(collapsing) nextBtn.scrollIntoView(
          {block:"nearest",inline:"nearest",
           behavior:reducedMotion?"auto":"smooth"}); }
      return; }
    const doneMore=e.target.closest("[data-done-more]");
    if(doneMore){ e.preventDefault(); e.stopPropagation();
      const context=doneMore.dataset.doneContext;
      const collapsing=(state.doneVisible[context]||DONE_PAGE_SIZE)>=
        num(doneMore.dataset.doneTotal);
      state.doneVisible[context]=nextDoneVisibleCount(
        state.doneVisible[context],doneMore.dataset.doneTotal);
      render();
      const nextBtn=[...document.querySelectorAll("[data-done-more]")]
        .find(btn=>btn.dataset.doneContext===context);
      if(nextBtn){ nextBtn.focus({preventScroll:true});
        /* Expand: stay where Alex clicked, new cards unfold below.
           Collapse: button jumps up — bring it back into view. */
        if(collapsing) nextBtn.scrollIntoView(
          {block:"nearest",inline:"nearest",
           behavior:reducedMotion?"auto":"smooth"}); }
      return; }
    const densityEl=e.target.closest("[data-density]");
    if(densityEl){ e.preventDefault(); e.stopPropagation();
      const next=densityEl.dataset.density==="comfortable"
        ?"comfortable":"compact";
      if(next!==state.kanbanDensity){ state.kanbanDensity=next;
        densitySyncState.lastLocalAt=Date.now();
        try{ localStorage.setItem("adiba-kanban-density",next); }
        catch(err){}
        render();
        /* DB sync (0055): সঙ্গে সঙ্গে push; fail হলে pending queue। */
        densityPushToServer(next); }
      const btn=document.querySelector(
        '[data-density="'+next+'"]');
      if(btn) btn.focus({preventScroll:true});
      return; }
    const kanbanModeEl=e.target.closest("[data-kanban-mode]");
    if(kanbanModeEl){ e.preventDefault(); e.stopPropagation();
      const next=kanbanModeEl.dataset.kanbanMode==="interactive"
        ?"interactive":"normal";
      if(next!==state.kanbanMode){ state.kanbanMode=next;
        kanbanModeSyncState.lastLocalAt=Date.now();
        try{ localStorage.setItem("adiba-kanban-mode",next); }
        catch(err){}
        render();
        /* DB sync (0057): সঙ্গে সঙ্গে push; fail হলে pending queue। */
        kanbanModePushToServer(next); }
      const btn=document.querySelector(
        '[data-kanban-mode="'+next+'"]');
      if(btn) btn.focus({preventScroll:true});
      return; }
    const kanbanZoomEl=e.target.closest("[data-kanban-zoom]");
    if(kanbanZoomEl){ e.preventDefault(); e.stopPropagation();
      const vp=document.querySelector(".kanban-viewport");
      const cx=vp?vp.clientWidth/2:400, cy=vp?vp.clientHeight/2:300;
      const act=kanbanZoomEl.dataset.kanbanZoom;
      if(act==="in") kanbanZoomAt(cx,cy,1.25);
      else if(act==="out") kanbanZoomAt(cx,cy,0.8);
      else if(act==="fit") kanbanFitView();
      else if(act==="reset"){
        kanbanView.x=16; kanbanView.y=16; kanbanView.k=1;
        kanbanView.init=true; kanbanApplyView();
      }
      return; }
    const pinEl=e.target.closest("[data-pin]");
    if(pinEl){ e.preventDefault(); e.stopPropagation();
      const nowPinned=togglePin(pinEl.dataset.pin);
      toast(nowPinned?"Pinned to top":"Unpinned"); render(); return; }
    const colChip=e.target.closest("[data-colscroll]");
    if(colChip){ const board=document.querySelector(".kanban,.mama-board");
      const col=board&&board.querySelector(
        '.kcol[data-col="'+colChip.dataset.colscroll+'"]');
      if(col) col.scrollIntoView({behavior:"smooth",inline:"start",
        block:"nearest"});
      return; }
    const runQueueTeam=e.target.closest("[data-run-queue-team]");
    if(runQueueTeam){ /* queue chip: team + queue filter, stale
        project/device/gate filters cleared so the queue is visible */
      state.kanbanFilter={project:"",team:runQueueTeam.dataset.runQueueTeam,
        device:"",gate:"",queue:"waiting"};
      state.navOpen=false; location.hash="#/kanban"; render(); return; }
    const runTeam=e.target.closest("[data-run-team]");
    if(runTeam){ /* stale project/device/gate filters must not hide
        this team's work — the strip click means "show this team" */
      state.kanbanFilter={project:"",team:runTeam.dataset.runTeam,
        device:"",gate:"",queue:""};
      state.navOpen=false; location.hash="#/kanban"; render(); return; }
    const nav=e.target.closest("[data-nav]");
    if(nav){ state.navOpen=false; state.chatMenuOpen=false;
      location.hash="#/"+nav.dataset.nav; render(); return; }
    const devCardEl=e.target.closest("[data-device-card]");
    if(devCardEl&&!e.target.closest("[data-task]")){
      const k=devCardEl.dataset.deviceCard;
      state.deviceDetail=state.deviceDetail===k?null:k;
      render(); return; }
    const taskEl=e.target.closest("[data-task]");
    if(taskEl){ if(Date.now()-kanbanDragMovedAt<250) return;
      e.preventDefault(); state.modalTask=taskEl.dataset.task; render(); return; }
    const orgLayoutEl=e.target.closest("[data-org-layout]");
    if(orgLayoutEl){ orgLayout=orgLayoutEl.dataset.orgLayout;
      orgView=orgViews[orgLayout];
      try{ localStorage.setItem("adiba-org-layout",orgLayout); }catch(err){}
      render(); return; }
    if(e.target.closest("[data-org-expand]")){
      orgExpandAll=!orgExpandAll; render(); return; }
    const orgZoom=e.target.closest("[data-org-zoom]");
    if(orgZoom){
      const vp=document.querySelector(".org-viewport");
      const cx=vp?vp.clientWidth/2:400, cy=vp?vp.clientHeight/2:300;
      const act=orgZoom.dataset.orgZoom;
      if(act==="in") orgZoomAt(cx,cy,1.25);
      else if(act==="out") orgZoomAt(cx,cy,0.8);
      else if(act==="fit"){ orgFitView(); }
      else if(act==="reset"){
        orgView.init=false; orgSelected=null; render();
      }
      return; }
    if(e.target.closest("[data-org-close]")){
      orgSelected=null; render(); return; }
    const orgEl=e.target.closest("[data-org]");
    if(orgEl){ if(Date.now()-orgDragMovedAt<250) return;
      const n=orgEl.dataset.org;
      orgSelected=orgSelected===n?null:n;
      if(orgExpanded.has(n))orgExpanded.delete(n); else orgExpanded.add(n);
      render(); return; }
    const gotoEl=e.target.closest("[data-goto]");
    if(gotoEl&&!e.target.closest("a")){ location.hash="#/"+gotoEl.dataset.goto; return; }
    if(e.target.closest("[data-modal-close]")||
       e.target.dataset.modalBack){ state.modalTask=null; render(); return; }

    const hubSend=e.target.closest("[data-hub-send]");
    if(hubSend){
      const slug=hubSend.dataset.hubSend;
      const input=document.getElementById("hub-msg-"+slug);
      const msg=(input&&input.value||"").trim();
      if(!msg){ toast("Write a message first","warning","Agents Hub"); return; }
      hubSend.disabled=true;
      try{
        /* Chat thread থাকলে (0023) message সেই thread-এই যাবে —
           agent poll করে reply দেবে, reply Chats-এ আসবে। Thread
           না থাকলে (brother) cross-task bus আগের মতো। */
        const chatThread=hubSend.dataset.hubChatThread;
        const r=chatThread
          ?await fetch("/api/v1/chat/messages",{method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({thread_key:chatThread,body:msg,
              tenant:slug})})
          :await fetch("/api/v1/cross-tasks",{method:"POST",
            headers:{"Content-Type":"application/json"},
            body:JSON.stringify({to_tenant:slug,
              title:msg.slice(0,200),body:msg})});
        if(!r.ok) throw new Error("send failed "+r.status);
        toast(chatThread
          ?"Sent — "+slug+" will get it in chat and reply there"
          :"Sent — "+slug+" will receive it in its inbox",
          "success","Agents Hub");
        if(input) input.value=""; loadData();
      }catch(err){ toast("Send failed — try again","error","Agents Hub"); }
      hubSend.disabled=false; return;
    }
    const tenantEdit=e.target.closest("[data-tenant-edit]");
    const tenantDelete=e.target.closest("[data-tenant-delete]");
    if(tenantEdit||tenantDelete){
      const slug=(tenantEdit||tenantDelete).dataset.tenantEdit||
        (tenantEdit||tenantDelete).dataset.tenantDelete;
      const name=(tenantEdit||tenantDelete).dataset.tenantName||slug;
      try{
        if(tenantEdit){
          const next=window.prompt("Agent display name:",name);
          if(next===null||!next.trim()) return;
          const kind=window.prompt(
            "Kind (alex / family / external):",
            tenantEdit.dataset.tenantKind||"external");
          if(kind===null) return;
          await accessPost("/api/v1/access/tenants/update",
            {tenant_id:slug,display_name:next.trim(),
             kind:kind.trim().toLowerCase()});
          toast("Agent updated: "+next.trim(),"success","Agents");
        }else{
          const confirm=window.prompt(
            "Delete "+name+"? Its token will stop and it will leave the list; "+
            "history is retained. Type the slug exactly to confirm: "+slug);
          if(confirm===null) return;
          await accessPost("/api/v1/access/tenants/delete",
            {tenant_id:slug,confirm:confirm.trim()});
          if(state.tenantView===slug){ state.tenantView="adiba";
            try{ localStorage.setItem("adiba-tenant-view","adiba"); }
            catch(err){} }
          toast("Agent deleted: "+name+" (history kept)","success","Agents");
        }
        state.agentMenuOpen=null; accessState.data=null;
        await loadData(true);
      }catch(err){ toast(""+(err.message||err),"error","Agent action failed"); }
      render(); return;
    }
    const tenantBtn=e.target.closest("[data-tenant-set]");
    if(tenantBtn){
      /* Avatar menu ও Tenant card — একই handler, একই state (sync)।
         Switch মানে পুরো dashboard সেই agent-এর: data + SSE +
         Brain + chat panel সব নতুন tenant অনুযায়ী। */
      const view=tenantBtn.dataset.tenantSet;
      state.agentMenuOpen=null;
      state.navOpen=false;
      if(view!==state.tenantView){
        state.tenantView=view;
        try{ localStorage.setItem("adiba-tenant-view",view); }catch(err){}
        state.modalTask=null;
        state.chatPanel=null; state.chatThread=null;
        resetBrainForView();
        stopSSE(); startSSE(); loadData(true);
        if(livePaused()) render(); /* OFF: cache-ই stale badgeসহ */
        if(view==="adiba") chatPanelSync.sync(true);
        if(parseRoute().page==="brain") loadBrain();
      }else render();
      return;
    }
    if(e.target.closest("[data-logout]")){
      await fetch("/api/v1/logout",{method:"POST"}).catch(()=>{});
      state.authed=false; state.data=null; stopSSE(); renderLogin(); return;
    }
    if(e.target.closest("[data-copy-report]")){
      try{ await navigator.clipboard.writeText(dailyReportText(state.data));
        toast("Report copied","success","Copied"); }
      catch(err){ toast("Copy failed — select the text and copy manually","error","Copy failed"); }
      return;
    }

    /* Access admin actions (0014): owner session only, server-enforced. */
    if(e.target.closest("[data-evidence-search]")){
      const inp=document.getElementById("evidence-q");
      evidenceState.q=inp?inp.value:evidenceState.q;
      runEvidenceSearch(evidenceState.q); render(); return; }
    if(e.target.closest("[data-perf-refresh]")){
      loadPerformance(true); render(); return; }
    const kpiPeriodBtn=e.target.closest("[data-kpi-period]");
    if(kpiPeriodBtn){
      kpiState.period=kpiPeriodBtn.dataset.kpiPeriod;
      loadKpi(true); render(); return; }
    if(e.target.closest("[data-kpi-refresh]")){
      loadKpi(true); render(); return; }
    const probFilterBtn=e.target.closest("[data-problem-filter]");
    if(probFilterBtn){
      problemState.filter=probFilterBtn.dataset.problemFilter;
      render(); return; }
    if(e.target.closest("[data-problem-refresh]")){
      loadProblems(true); render(); return; }
    const tfAction=e.target.closest(
      "[data-tf-toggle],[data-tf-done-toggle],[data-tf-inner-zoom],"+
      "[data-tf-canvas-zoom],[data-tf-filter],[data-tf-refresh]");
    if(tfAction){
      const impl=routeChunkImpl["task-flow"];
      if(impl) impl.taskFlowHandleClick(e);
      return;
    }
    if(e.target.closest("[data-nm-refresh]")){
      loadNextMoves(true,nextMovesState.scope); render(); return; }
    const nmScope=e.target.closest("[data-nm-scope]");
    if(nmScope){ setNextMovesScope(nmScope.dataset.nmScope); return; }
    if(e.target.closest("[data-nm-select-all]")){
      const data=nextMovesState.data;
      nextMovesState.selected={};
      (data?data.active:[]).forEach(c=>{
        const cid=c.card_key||c.key||c.id;
        if(cid&&String(c.status||"active")!=="dispatched")
          nextMovesState.selected[cid]=true; });
      render(); return; }
    if(e.target.closest("[data-nm-select-clear]")){
      nextMovesState.selected={}; render(); return; }
    if(e.target.closest("[data-nm-dispatch-selected]")){
      if(readOnlyGuard()) return;
      nextMovesDispatchSelected(); return; }
    const nmBtn=e.target.closest("[data-nm-action]");
    if(nmBtn){
      if(readOnlyGuard()) return;
      const act=nmBtn.dataset.nmAction, id=nmBtn.dataset.nmId;
      if(act==="complete"&&typeof confirm==="function"
          &&!confirm("Move this next move to Completed? "
            +"The research pool refills the grid to 15.")) return;
      nextMovesAct(id,act); return; }
    if(e.target.closest("[data-ak-refresh]")){
      loadAdibaKanban(true); render(); return; }
    const akAdv=e.target.closest("[data-ak-advance]");
    if(akAdv){
      /* Interactive pan শেষের click Move চালাবে না (drag-moved
         guard, main Kanban card-এর একই pattern); button থেকে
         শুরু হওয়া click pan-এ আটকায় না — pointerdown handler
         button বাদ দেয়। */
      if(Date.now()-kanbanDragMovedAt<250) return;
      if(readOnlyGuard()) return;
      adibaKanbanAdvance(akAdv.dataset.akAdvance,
        akAdv.dataset.akTo); return; }
    const akProbFilter=e.target.closest("[data-ak-problem-filter]");
    if(akProbFilter){
      adibaKanbanState.problemFilter=
        akProbFilter.dataset.akProblemFilter;
      render(); return; }
    if(e.target.closest("[data-ak-problem-submit]")){
      if(readOnlyGuard()) return;
      adibaKanbanAddProblem(); return; }
    if(e.target.closest("[data-access-refresh]")){
      accessState.data=null; loadAccess(); render(); return; }
    if(e.target.closest("[data-access-raw-close]")){
      accessState.rawOnce=""; render(); return; }
    if(e.target.closest("[data-access-copy]")){
      try{ await navigator.clipboard.writeText(accessState.rawOnce);
        toast("Token copied — store it safely, it will not be shown again","success","Copied"); }
      catch(err){ toast("Copy failed — select the token text manually","error","Copy failed"); }
      return; }
    const accIssue=e.target.closest("[data-access-issue]");
    const accRotate=e.target.closest("[data-access-rotate]");
    const accRevoke=e.target.closest("[data-access-revoke]");
    const accGrant=e.target.closest("[data-access-grant]");
    const accGrantRevoke=e.target.closest("[data-access-grant-revoke]");
    if(accIssue||accRotate||accRevoke||accGrant||accGrantRevoke){
      if(readOnlyGuard()) return;
      if(accessState.busy) return;
      accessState.busy=true; render();
      try{
        let j;
        if(accIssue){
          const sel=document.getElementById("access-agent").value.split("|");
          const scopes=[...document.querySelectorAll("[data-access-scope]:checked")]
            .map(x=>x.dataset.accessScope);
          j=await accessPost("/api/v1/access/tokens",{
            tenant_id:sel[0],agent_key:sel[1],
            label:document.getElementById("access-label").value,
            scopes,
            expires_days:Number(document.getElementById("access-days").value),
            rate_limit_per_min:Number(document.getElementById("access-rate").value)});
          accessState.rawOnce=j.raw_token_once||"";
          toast("Token issued — copy it now, shown once","success","Access");
        }else if(accRotate){
          j=await accessPost("/api/v1/access/tokens/rotate",
            {token_id:accRotate.dataset.accessRotate,expires_days:90});
          accessState.rawOnce=j.raw_token_once||"";
          toast("Token rotated — old token is revoked, copy the new one","success","Access");
        }else if(accRevoke){
          await accessPost("/api/v1/access/tokens/revoke",
            {token_id:accRevoke.dataset.accessRevoke,reason:"revoked from dashboard"});
          toast("Token revoked — it stops working immediately","success","Access");
        }else if(accGrant){
          await accessPost("/api/v1/access/grants",{
            grantor_tenant_id:document.getElementById("grant-from").value,
            grantee_tenant_id:document.getElementById("grant-to").value,
            scope_table:document.getElementById("grant-table").value,
            access_level:document.getElementById("grant-level").value,
            expires_days:Number(document.getElementById("grant-days").value),
            reason:document.getElementById("grant-reason").value});
          toast("Sharing grant approved and recorded","success","Access");
        }else{
          await accessPost("/api/v1/access/grants/revoke",
            {grant_id:accGrantRevoke.dataset.accessGrantRevoke,
             reason:"revoked from dashboard"});
          toast("Grant revoked — access ends immediately","success","Access");
        }
        accessState.data=null; await loadAccess();
      }catch(err){ toast(""+(err.message||err),"error","Access action failed"); }
      accessState.busy=false; render(); return;
    }

    const dslide=e.target.closest("[data-decision-slide]");
    if(dslide){
      const act=dslide.dataset.decisionSlide;
      if(act==="expand"){ state.decisionSlideMinimized=false;
        state.decisionSlideShownAt=Date.now();
        state.decisionSlideSeenKey=null; render(); return; }
      if(act==="next"){ state.decisionSlideIdx++;
        state.decisionSlideShownAt=Date.now(); render(); return; }
      /* dismiss/snooze: critical ৩০ মিনিট, বাকি ৪ ঘণ্টা —
         localStorage-এ থাকে, reload-এও বিরক্ত করবে না */
      const hours=dslide.dataset.critical==="1"?0.5:4;
      state.decisionSlideDismissed[dslide.dataset.key]=
        Date.now()+hours*3600*1000;
      try{ localStorage.setItem("adiba-decision-slide-dismissed",
        JSON.stringify(state.decisionSlideDismissed)); }catch(err){}
      toast(act==="snooze"?"Snoozed 4h — decision stays in the Inbox"
        :hours===0.5?"Dismissed 30 min — critical decision stays in the Inbox"
        :"Dismissed 4h — decision stays in the Inbox",
        "success","Decision slide");
      render(); return;
    }
    const gtab=e.target.closest("[data-goal-tab]");
    if(gtab){ goalState.planTab=gtab.dataset.goalTab; render(); return; }
    const grefresh=e.target.closest("[data-goal-refresh]");
    if(grefresh){ loadGoal(true); return; }
    const gdispatch=e.target.closest("[data-goal-dispatch]");
    if(gdispatch){
      if(readOnlyGuard()) return;
      const key=gdispatch.dataset.goalDispatch;
      const team=gdispatch.dataset.goalTeam||"the team";
      if(!key||goalState.dispatching[key]||goalState.dispatched[key])
        return;
      goalState.dispatching[key]=true; render();
      try{
        const r=await fetch("/api/v1/goal/tasks/dispatch",{method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({task_key:key})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          const res=(j&&j.result)||j||{};
          goalState.dispatched[key]={
            board_task_key:res.board_task_key||"",
            status:res.status||"dispatched"};
          /* Reflect in the loaded payload too, so a later goal
             refetch and this state agree. */
          const plan=(goalState.data&&goalState.data.plan)||{};
          const rows=[...((goalState.data&&goalState.data.tasks)||[]),
            ...(plan.months||[]),...(plan.weeks||[]),
            ...(plan.today||[])];
          for(const row of rows) if(row.key===key){
            row.status=res.status||"dispatched";
            if(res.board_task_key) row.board_task_key=res.board_task_key; }
          toast("Adiba received — dispatched to "+displayOwnerName(res.owner_team||team)+
            (res.already_dispatched?" (already dispatched)":""),
            "success","Dispatched");
          loadData(); /* board counts refresh; goalState preserved */
        }else toast(""+(j.error||"Could not dispatch this work"),
          "error","Dispatch failed");
      }catch(err){ toast("Cannot reach the server","error",
        "Dispatch failed"); }
      delete goalState.dispatching[key]; render();
      return;
    }
    const nrefresh=e.target.closest("[data-next-refresh]");
    if(nrefresh){ loadNextSteps(true); return; }
    const ncompleted=e.target.closest("[data-next-completed]");
    if(ncompleted){
      const sp=ncompleted.dataset.nextCompleted;
      nextStepsState.showCompleted[sp]=
        !nextStepsState.showCompleted[sp];
      render(); return; }
    const ndiscuss=e.target.closest("[data-next-discuss]");
    if(ndiscuss){
      /* Discuss: mentor branch thread-এ context draft prefill,
         Alex নিজে edit করে send করবেন — auto-message নয়। */
      const space=ndiscuss.dataset.nextSpace||"";
      const threads=chatThreads(state.data||{});
      const thread=threads.find(t=>t.thread_key===space)||
        threads.find(t=>t.thread_key==="adiba-main")||threads[0];
      if(!thread){ toast("No chat thread in this view","error",
        "Discuss unavailable"); return; }
      const label=mentorDisplayLabel(space,space);
      const ctx="["+label+" · Next step: "+
        (ndiscuss.dataset.nextTitle||"")+" ("+
        ndiscuss.dataset.nextDiscuss+")] ";
      const draft=state.chatDrafts[thread.thread_key]||"";
      if(!draft.includes(ndiscuss.dataset.nextDiscuss))
        state.chatDrafts[thread.thread_key]=ctx+draft;
      setChatPanel(thread.thread_key);
      state.chatThread=thread.thread_key;
      markChatRead(thread.thread_key);
      state.chatPinBottom=thread.thread_key;
      render();
      const input=document.querySelector(
        "[data-chat-panel] [data-chat-draft]");
      if(input){ input.focus();
        input.setSelectionRange(input.value.length,input.value.length); }
      return; }
    const ndispatch=e.target.closest("[data-next-dispatch]");
    if(ndispatch){
      if(readOnlyGuard()) return;
      const key=ndispatch.dataset.nextDispatch;
      const team=ndispatch.dataset.nextTeam||"the team";
      if(!key||nextStepsState.dispatching[key]||
         nextStepsState.dispatched[key]) return;
      nextStepsState.dispatching[key]=true; render();
      try{
        const r=await fetch("/api/v1/projects/next-steps/dispatch",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({item_key:key})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          const res=(j&&j.result)||j||{};
          nextStepsState.dispatched[key]={
            board_task_key:res.board_task_key||"",
            stage:res.stage||"running"};
          for(const proj of (nextStepsState.data&&
               nextStepsState.data.projects)||[])
            for(const row of proj.items||[]) if(row.key===key){
              row.stage=res.stage||"running";
              if(res.board_task_key)
                row.board_task_key=res.board_task_key; }
          toast("Adiba received — moved to Working, dispatched to "+
            displayOwnerName(res.owner_team||team)+
            (res.already_dispatched?" (already dispatched)":""),
            "success","Dispatched");
          loadData(); loadNextSteps(true);
        }else toast(""+(j.error||"Could not dispatch this next step"),
          "error","Dispatch failed");
      }catch(err){ toast("Cannot reach the server","error",
        "Dispatch failed"); }
      delete nextStepsState.dispatching[key]; render();
      return;
    }
    const learnAction=e.target.closest(
      "[data-learn-play],[data-learn-filter],[data-learn-expand],"+
      "[data-learn-done],[data-learn-dispatch]");
    if(learnAction){
      const impl=routeChunkImpl.learning;
      if(impl) await impl.learningHandleClick(e);
      return;
    }
    const chunkRetry=e.target.closest("[data-chunk-retry]");
    if(chunkRetry){
      loadRouteChunk(chunkRetry.dataset.chunkRetry).catch(()=>{});
      render(); return;
    }
    const discoveryAction=e.target.closest(
      "[data-md-mode],[data-sd-clone],[data-sd-clone-cancel],"+
      "[data-sd-clone-confirm],[data-rd-dispatch],"+
      "[data-rd-dispatch-cancel],[data-rd-dispatch-confirm],"+
      "[data-md-clone],[data-md-clone-cancel],[data-md-clone-confirm]");
    if(discoveryAction){
      const impl=routeChunkImpl["mentor-discovery"];
      if(impl) await impl.discoveryHandleClick(e);
      return;
    }
    const qdSubmit=e.target.closest("[data-qd-submit]");
    if(qdSubmit){
      if(readOnlyGuard()) return;
      const ctx=qdSubmit.dataset.qdSubmit||"home";
      const titleEl=document.querySelector(`[data-qd-title="${ctx}"]`);
      const detailEl=document.querySelector(`[data-qd-detail="${ctx}"]`);
      const teamEl=document.querySelector(`[data-qd-team="${ctx}"]`);
      const priEl=document.querySelector(`[data-qd-priority="${ctx}"]`);
      const title=((titleEl&&titleEl.value)||automationState.draftTitle).trim();
      if(title.length<3){
        automationState.error="Write the work in one clear line first (at least 3 characters).";
        render(); return; }
      automationState.busy=true; automationState.error=""; render();
      try{
        const r=await fetch("/api/v1/automation/quick-dispatch",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({title,
             detail:((detailEl&&detailEl.value)||"").trim(),
             team_key:(teamEl&&teamEl.value)||null,
             priority:(priEl&&priEl.value)||"normal"})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          const res=(j&&j.result)||{};
          automationState.receipt=res;
          automationState.draftTitle=""; automationState.draftDetail="";
          toast("Adiba received — dispatched to "+displayOwnerName(res.owner_team||"the team")
            +(res.tier_c?" (Tier C gate: decision card created)":""),
            "success","Receipt");
          loadData();
        }else{
          automationState.error=j.error||"Could not dispatch this work";
          toast(automationState.error,"error","Dispatch failed");
        }
      }catch(err){
        automationState.error="Cannot reach the server";
        toast(automationState.error,"error","Dispatch failed");
      }
      automationState.busy=false; render();
      return;
    }
    const flowPeriod=e.target.closest("[data-flow-period]");
    if(flowPeriod){
      const period=flowPeriod.dataset.flowPeriod;
      if(["today","week","month"].includes(period)
          &&flowState.period!==period){
        flowState.period=period; render(); }
      return; }
    const gdiscuss=e.target.closest("[data-goal-discuss]");
    if(gdiscuss){
      /* Goal Discuss (step 3): chat draft prefill, auto-message নয়। */
      const threads=chatThreads(state.data||{});
      const thread=threads.find(t=>t.thread_key==="adiba-main")||
        threads[0];
      if(!thread){ toast("No chat thread in this view","error",
        "Discuss unavailable"); return; }
      const ctx="[Goal · "+(gdiscuss.dataset.goalTitle||"")+" ("+
        gdiscuss.dataset.goalDiscuss+")] ";
      const draft=state.chatDrafts[thread.thread_key]||"";
      if(!draft.includes(gdiscuss.dataset.goalDiscuss))
        state.chatDrafts[thread.thread_key]=ctx+draft;
      setChatPanel(thread.thread_key);
      state.chatThread=thread.thread_key;
      markChatRead(thread.thread_key);
      state.chatPinBottom=thread.thread_key;
      render();
      const input=document.querySelector(
        "[data-chat-panel] [data-chat-draft]");
      if(input){ input.focus();
        input.setSelectionRange(input.value.length,input.value.length); }
      return; }
    const autoPause=e.target.closest("[data-automation-pause]");
    if(autoPause){
      if(readOnlyGuard()) return;
      const pause=autoPause.dataset.automationPause==="pause";
      automationState.pausing=true; render();
      try{
        const r=await fetch("/api/v1/automation/pause",
          {method:"POST",headers:{"Content-Type":"application/json"},
           body:JSON.stringify({paused:pause,
             reason:pause?"Paused by Alex from the dashboard":""})});
        const j=await r.json().catch(()=>({}));
        if(r.ok&&j.ok!==false){
          toast(pause?"Automation paused — no auto tasks will be created"
                     :"Automation resumed — trigger engine is running",
            "success","Automation");
          await loadData();
        }else toast(j.error||"Could not change automation state",
          "error","Automation");
      }catch(err){ toast("Cannot reach the server","error","Automation"); }
      automationState.pausing=false; render();
      return;
    }
    const att=e.target.closest("[data-attention]");
    if(att){
      if(readOnlyGuard()) return;
      const action=att.dataset.attention;
      att.disabled=true;
      try{
        const r=await fetch("/api/v1/attention/actions",{method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({item_id:att.dataset.item,action,
            snooze_hours:att.dataset.hours?Number(att.dataset.hours):null})});
        const j=await r.json().catch(()=>({}));
        if(r.ok){
          toast(action==="acknowledge"?"Acknowledged — removed from the active count; Undo is in the Acknowledged section"
            :action==="snooze"?"Snoozed — it will return when the snooze expires"
            :"Cleared — back in the active queue","success","Needs Action updated");
          if(!await loadData()) att.disabled=false;
        }else{ toast(""+(j.error||"Could not update the item"),"error","Update failed"); att.disabled=false; }
      }catch(err){ toast("Cannot reach the server","error","Update failed"); att.disabled=false; }
      return;
    }
    const dec=e.target.closest("[data-decide]");
    if(dec){
      if(readOnlyGuard()) return;
      const key=dec.dataset.key, verdict=dec.dataset.decide;
      const note=(state.drafts[key]||"").trim();
      if(verdict==="note"&&!note){ toast("Write your decision in the note box first, Boss","warning","Decision note is empty"); return; }
      state.submitting[key]=true; render();
      try{
        const r=await fetch("/api/v1/decisions",{method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({request_key:key,verdict,note:note||null})});
        const j=await r.json().catch(()=>({}));
        if(r.ok){
          delete state.drafts[key];
          state.submitting[key]=false;
          toast(verdict==="defer"?"Deferred — Adiba will be notified"
            :"Decision recorded — Adiba has the record and notification",
            "success","Decision sent");
          if(await loadData()) return;
        }else toast(""+(j.error||"Could not send the decision"),
          "error","Decision not sent");
      }catch(err){ toast("Cannot reach the server","error","Decision not sent"); }
      state.submitting[key]=false; render();
      return;
    }
  });
  document.addEventListener("input",e=>{
    if(e.target.dataset&&e.target.dataset.draft!==undefined&&e.target.tagName==="TEXTAREA")
      state.drafts[e.target.dataset.draft]=e.target.value;
    if(e.target.dataset&&e.target.dataset.chatDraft!==undefined){
      state.chatDrafts[e.target.dataset.chatDraft]=e.target.value;
      if(state.chatError&&
        state.chatError.key===e.target.dataset.chatDraft){
        state.chatError=null;
        const box=e.target.closest(".chat-box");
        const err=box&&box.querySelector(".chat-send-error");
        if(err) err.remove();
      }
    }
    if(e.target.dataset&&e.target.dataset.qdTitle!==undefined)
      automationState.draftTitle=e.target.value;
    if(e.target.dataset&&e.target.dataset.qdDetail!==undefined)
      automationState.draftDetail=e.target.value;
    if(e.target.dataset&&e.target.dataset.akDraft!==undefined)
      adibaKanbanState.draft[e.target.dataset.akDraft]=
        e.target.value;
    if(e.target.id==="inbox-search"){
      state.inboxSearch=e.target.value; render();
    }
    if(e.target.id==="global-search"){
      state.searchQ=e.target.value;
      if(parseRoute().page!=="search") location.hash="#/search";
      else render();
    }
  });
  document.addEventListener("change",e=>{
    if(e.target.dataset&&e.target.dataset.nmSelect!==undefined){
      if(e.target.checked)
        nextMovesState.selected[e.target.dataset.nmSelect]=true;
      else delete nextMovesState.selected[e.target.dataset.nmSelect];
      render(); return; }
    if(e.target.dataset&&e.target.dataset.nmTick!==undefined){
      if(readOnlyGuard()){ render(); return; }
      nextMovesAct(e.target.dataset.nmTick,"tick",e.target.checked);
      return; }
    if(e.target.dataset&&e.target.dataset.filter){
      state.kanbanFilter[e.target.dataset.filter]=e.target.value; render();
    }
    if(e.target.dataset&&e.target.dataset.qdTeam!==undefined)
      automationState.draftTeam=e.target.value;
    if(e.target.dataset&&e.target.dataset.qdPriority!==undefined)
      automationState.draftPriority=e.target.value;
    if(e.target.dataset&&e.target.dataset.akDraft!==undefined)
      adibaKanbanState.draft[e.target.dataset.akDraft]=
        e.target.value;
  });
  document.addEventListener("keydown",e=>{
    if(e.key==="Enter"&&e.target.dataset&&
       e.target.dataset.qdTitle!==undefined){
      const btn=document.querySelector(
        `[data-qd-submit="${e.target.dataset.qdTitle}"]`);
      if(btn&&!btn.disabled) btn.click();
      return; }
    const pinKey=e.target.closest&&e.target.closest("[data-pin]");
    if(pinKey&&(e.key==="Enter"||e.key===" ")){
      e.preventDefault(); togglePin(pinKey.dataset.pin); render(); return; }
    if((e.ctrlKey||e.metaKey)&&String(e.key).toLowerCase()==="k"){
      e.preventDefault(); paletteRoot?closePalette():openPalette(); return; }
    if(paletteRoot){
      if(e.key==="Escape"){ closePalette(); return; }
      if(e.key==="ArrowDown"){ e.preventDefault();
        paletteSel=Math.min(paletteSel+1,paletteList.length-1);
        renderPaletteList(); return; }
      if(e.key==="ArrowUp"){ e.preventDefault();
        paletteSel=Math.max(paletteSel-1,0); renderPaletteList(); return; }
      if(e.key==="Enter"){ e.preventDefault();
        paletteAct(paletteList[paletteSel]); return; }
    }
    /* Chat compose (Alex 2026-12-05 ~14:33): Enter = send,
       Shift+Enter = next line. IME composing অবস্থায় Enter send নয়। */
    const chatInput=e.target.closest&&
      e.target.closest("[data-chat-draft]");
    if(chatInput&&e.key==="Enter"&&!e.shiftKey&&!e.isComposing){
      e.preventDefault();
      const box=chatInput.closest(".chat-box");
      const send=box&&box.querySelector("[data-chat-send]");
      if(send&&!send.disabled) send.click();
      return;
    }
    if(e.key==="Escape"&&(state.modalTask||state.navOpen||state.chatPanel||
        state.agentMenuOpen)){
      state.modalTask=null; state.navOpen=false;
      if(state.chatPanel) setChatPanel(null);
      state.agentMenuOpen=null; render(); }
  });
  window.addEventListener("hashchange",()=>{
    markVisibleChatRead(); render(); });
  setInterval(()=>{ /* polling fallback: SSE live হলে redundant
       full-payload refetch নয়; hidden tab-এও নয় (visible ফিরলেই
       নিচের handler resync করে)। SSE offline হলে আগের 60s-ই। */
    if(state.authed&&!document.hidden&&!livePaused()
       &&state.conn!=="live"){
      loadData(); refreshPageLoader(); }
  },60000);
  /* WATCHDOG (Alex 2026-12-06 tick audit): SSE live দেখালেও নীরব
     gap (হারানো event/notify-ছাড়া বদল) থাকলে সর্বোচ্চ ~৩০s-এ
     resync — unchanged payload-এ render skip, তাই খরচ সামান্য। */
  setInterval(()=>{
    if(!state.authed||document.hidden||livePaused()) return;
    /* Silently-dead SSE (2026-12-06 live-fix): server 15s ping
       পাঠায়; 45s কোনো ping/message না এলে stream মৃত ধরে
       restart — onerror না এলেও live badge মিথ্যা থাকবে না। */
    if(state.conn==="live"&&lastSseAt
       &&Date.now()-lastSseAt>45000) startSSE();
    if(Date.now()-lastLoadAt>WATCHDOG_STALE_MS){
      loadData(); refreshPageLoader(); }
  },WATCHDOG_MS);
  /* Running stopwatch ticker (Alex 2026-12-05 23:30): text-only
     update every second; hidden tab skips, next tick self-corrects
     from the absolute start timestamp. */
  setInterval(()=>{ if(!document.hidden) tickStopwatches(); },1000);
  /* Decision slide (Alex ~16:14, শান্ত): ১৫s-এ rotation, ২০s পর
     ছোট pill-এ minimize — always বড় card নয়, বারবার আসে না।
     hover/focus/tab-hidden-এ কিছুই বদলায় না। */
  let dsTick=0;
  setInterval(()=>{
    if(!state.authed||!state.data||document.hidden) return;
    if(state.decisionSlideMinimized) return;
    const el=document.querySelector(".decision-slide");
    if(!el||el.matches(":hover")||el.contains(document.activeElement))
      return;
    dsTick++;
    if(state.decisionSlideShownAt&&
        Date.now()-state.decisionSlideShownAt>20000){
      state.decisionSlideMinimized=true;
    }else if(dsTick%3===0&&decisionSlideItems(state.data).length>1){
      state.decisionSlideIdx++;
    }else return;
    el.outerHTML=decisionSlideHtml(state.data,{hide:
      parseRoute().page==="decisions"||isReadOnlyView()||
      state.data.principal_kind!=="owner"});
  },5000);
  /* Cached last payload: reload-এ সঙ্গে সঙ্গে dashboard (stale badge),
     পেছনে fresh fetch — login/error flash নয় (Alex 2026-12-05)। */
  try{ const cached=localStorage.getItem("adiba-last-payload");
    if(cached&&state.tenantView==="adiba"){
      state.data=JSON.parse(cached); state.authed=true;
      state.dataStale=true; render(); } }catch(e){}
  if(liveManualOff){
    /* Persisted OFF reload: cache paint (উপরে) বা stale empty
       state — কোনো fetch/SSE নয়, ON button-ই পথ। */
    if(!state.data) render(); else updateLiveBadge();
  }else if(liveAutoPaused){
    if(!state.data) render();
  }else loadData().then(ok=>{ if(ok) startSSE(); });
}
/* ===== Layout minimize + drag reorder everywhere (Alex
   2026-12-06 22:56 +06) =====
   সব page-এর প্রতিটা section/card: hover-এই control (drag handle
   + minimize), mouse/touch ধরে drag করে উপরে/নিচে যেকোনো
   জায়গায়, keyboard arrow দিয়েও সরানো যায়। Page function ছোঁয়া
   হয়নি — render()-এর পর post-render enhancement, তাই সব page
   (নতুন page-ও) একই পথে পায়। Planning:
   teams/frontend/DASHBOARD-LAYOUT-MINIMIZE-DRAG-PLANNING-2026-12-06.md
   Persistence v1: localStorage, tenant view + route অনুযায়ী
   (ui_preferences.pref_value 120 অক্ষরে layout JSON ধরে না বলে
   DB sync আলাদা backend dispatch — সৎ সীমা report-এ)।
   Library নয়: নিজের Pointer Events (open-source-first যাচাই —
   SortableJS MIT হলেও CSP 'self' bundle-এ বাইরের code যোগের
   চেয়ে এই হালকা block নিরাপদ)। */
const LAYOUT_EXCLUDE_SEL=".topbar,.app-head,.tenant-banner,"
  +".kanban,.kanban-viewport,.mama-board,.kcol,.layout-ctl,"
  +".decision-slide,.task-drawer,.modal-wrap,.layout-archive";
function layoutSlug(text){
  return String(text||"").toLowerCase()
    .replace(/[0-9]+/g," ")
    .replace(/[^a-z\u0980-\u09ff]+/g,"-")
    .replace(/^-+|-+$/g,"").slice(0,48).replace(/-+$/,"")
    ||"section"; }
function layoutTitleOf(el){
  const h=el.querySelector(":scope > h1,:scope > h2,:scope > h3,"
    +":scope > summary .home-fold-title,:scope > .lbl,"
    +":scope > div > h1,:scope > div > h2");
  let t=h?h.textContent:"";
  if(!t.trim()) t=el.getAttribute("aria-label")||"";
  if(!t.trim()){
    const first=el.querySelector("h1,h2,h3");
    t=first?first.textContent:""; }
  t=String(t||"").replace(/\s+/g," ").trim()
    .replace(/\s*\(\d+[^)]*\)\s*$/,"").slice(0,80);
  if(t) return t;
  const cls=[...el.classList].find(c=>!["card","grid",
    "layout-unit"].includes(c));
  return cls?cls.replace(/-/g," ").replace(/\b\w/g,
    c=>c.toUpperCase()):"Section"; }
function layoutOrderApply(defaultKeys, savedKeys){
  /* Saved ক্রমে known key, unknown (নতুন section) নিজের default
     জায়গার কাছাকাছি — নতুন section হারায় না, মুছে যাওয়া key
     নীরবে বাদ। Pure — contract test এটাই যাচাই করে। */
  const def=(defaultKeys||[]).slice();
  const saved=(savedKeys||[]).filter(k=>def.includes(k));
  const result=saved.slice();
  def.forEach((k,i)=>{
    if(result.includes(k)) return;
    result.splice(Math.min(i,result.length),0,k); });
  return result; }
/* Card archive/restore (Alex 2026-12-06 23:25): cross (×) দিলে
   card মুছে নয় — page-এর নিচে Archive-এ যায়, restore-এ আগের
   জায়গা/ক্রমে ফেরে। Desktop-only (Alex সিদ্ধান্ত 23:25):
   mobile/PWA-তে control/archived অবস্থা প্রয়োগ নয়, desktop-এ
   cross করা card mobile-এ স্বাভাবিক দেখা যাবে। Persistence
   একই localStorage layout prefs (device-based); DB sync নয়। */
function layoutIsDesktop(){
  return typeof window!=="undefined"&&!!window.matchMedia
    &&window.matchMedia("(min-width:761px)").matches; }
function layoutArchiveToggle(arch,key){
  const list=Array.isArray(arch)?arch.slice():[];
  const i=list.indexOf(key);
  if(i>=0) list.splice(i,1); else list.push(key);
  return list; }
/* Archived key saved order-এ আগের index-এ থাকে — restore-এ
   ক্রম হুবহু ফেরে; archive box-এর DOM ক্রম order নষ্ট করে না।
   Pure — contract test যাচাই করে। */
function layoutMergeArchivedOrder(currentKeys,oldKeys,archSet){
  const result=(currentKeys||[]).slice();
  (oldKeys||[]).forEach((k,i)=>{
    if(archSet.has(k)&&!result.includes(k))
      result.splice(Math.min(i,result.length),0,k); });
  return result; }
let layoutArchiveOpen=false;
function layoutPrefsKey(){
  return "adiba-layout-v1:"+(state.tenantView||"adiba"); }
function layoutPrefsLoad(){
  try{
    const raw=JSON.parse(localStorage.getItem(layoutPrefsKey())
      ||"{}");
    return raw&&typeof raw==="object"?raw:{}; }
  catch(e){ return {}; } }
function layoutPrefsSave(all){
  try{ localStorage.setItem(layoutPrefsKey(),
    JSON.stringify(all)); }catch(e){} }
function layoutRouteKey(route){
  route=route||parseRoute();
  return route.page+(route.project?"/"+route.project:"")
    +(route.tab&&route.page==="project"?"/"+route.tab:""); }
function layoutRoutePrefs(route){
  const all=layoutPrefsLoad();
  const key=layoutRouteKey(route);
  const p=all[key]&&typeof all[key]==="object"?all[key]:{};
  return {all,key,order:p.order&&typeof p.order==="object"
      ?p.order:{},
    min:Array.isArray(p.min)?p.min:[],
    arch:Array.isArray(p.arch)?p.arch:[]}; }
function layoutSaveRoute(route,order,min,arch){
  const {all,key}=layoutRoutePrefs(route);
  arch=Array.isArray(arch)?arch:[];
  if(!Object.keys(order).length&&!min.length&&!arch.length)
    delete all[key];
  else all[key]={order,min,arch};
  layoutPrefsSave(all); }
function layoutIsCandidate(el,main){
  if(!el||el===main||!main.contains(el)) return false;
  if(el.closest(LAYOUT_EXCLUDE_SEL)) return false;
  if(el.matches(".card,section")) return true;
  /* Wrapper block: main-এর সরাসরি সন্তান div যার ভিতরে
     card/section আছে (grid, home-below ইত্যাদি) — পুরো block-টা
     drag/minimize হবে, ভিতরের card-ও আলাদা করে হবে। */
  if(el.parentElement===main&&el.tagName==="DIV"
     &&el.querySelector(".card,section")) return true;
  if(el.matches(".grid")&&el.querySelector(".card")) return true;
  return false; }
function layoutCollectUnits(main){
  const seen=new Set(), units=[];
  main.querySelectorAll(".card,section,.grid,main > div")
    .forEach(el=>{
      if(seen.has(el)||!layoutIsCandidate(el,main)) return;
      seen.add(el); units.push(el); });
  return units; }
function layoutParentKey(el,main,unitKeys,containerKeys){
  /* Parent container-এর স্থির key: সবচেয়ে কাছের ancestor unit,
     নইলে main, নইলে container signature। Wrapper div-এর
     ভিতরের card (যেমন analytics side stack, list) ancestor
     unit-এর সরাসরি সন্তানদের সঙ্গে এক group-এ মিশবে না —
     মিশলে saved order apply-তে parent আলাদা বলে পুরো group
     বাদ যেত, reload-এ drag persist হতো না (fixture প্রমাণ)। */
  const parent=el.parentElement;
  if(parent===main) return "main";
  let p=parent,ancestorKey=null,ancestorEl=null;
  while(p&&p!==main){
    if(unitKeys.has(p)){ ancestorKey=unitKeys.get(p);
      ancestorEl=p; break; }
    p=p.parentElement; }
  if(parent===ancestorEl) return ancestorKey;
  const cls=[...parent.classList]
    .filter(c=>c!=="layout-unit").join("-");
  const sig="box:"+(parent.id||cls
    ||parent.tagName.toLowerCase());
  const base=(ancestorKey?ancestorKey+"/":"")+sig;
  if(!containerKeys) return base;
  if(containerKeys.has(parent)) return containerKeys.get(parent);
  const used=[...containerKeys.values()]
    .filter(v=>v===base||v.startsWith(base+"#")).length;
  const key=used?base+"#"+(used+1):base;
  containerKeys.set(parent,key);
  return key; }
const LAYOUT_GRIP_SVG='<svg width="12" height="18" '
  +'viewBox="0 0 12 18" aria-hidden="true" focusable="false">'
  +'<circle cx="3" cy="3" r="1.6"/><circle cx="9" cy="3" r="1.6"/>'
  +'<circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/>'
  +'<circle cx="3" cy="15" r="1.6"/><circle cx="9" cy="15" '
  +'r="1.6"/></svg>';
function layoutCtlHtml(title,minimized,nativeMin,archived){
  if(archived)
    return `<div class="layout-ctl layout-ctl-archived">
    <span class="layout-title">${esc(title)}</span>
    <button type="button" class="layout-restore-btn"
      aria-label="Restore ${esc(title)} to its place"
      title="Restore to its place">Restore</button></div>`;
  return `<div class="layout-ctl">
    <span class="layout-title">${esc(title)}</span>
    <button type="button" class="layout-drag"
    aria-label="Drag to reorder ${esc(title)} — arrow keys move it"
    title="Drag to reorder">${LAYOUT_GRIP_SVG}</button>
    ${nativeMin?""
      :`<button type="button" class="layout-min-btn"
      aria-expanded="${minimized?"false":"true"}"
      aria-label="${minimized?"Expand":"Minimize"} ${esc(title)}"
      title="${minimized?"Expand":"Minimize"}">
      <span aria-hidden="true">${minimized?"+":"–"}</span></button>`}
    <button type="button" class="layout-archive-btn"
      aria-label="Archive ${esc(title)}"
      title="Archive — moves to Archive at the bottom, restore anytime">
      <span aria-hidden="true">×</span></button>
    </div>`; }
/* Default ক্রম (reorder-এর আগে) — শুধু সত্যিই সরানো group-ই
   save হবে, নইলে minimize করলেই সব group-এর order আটকে যেত। */
let layoutDefaultOrder={};
function layoutApply(route){
  if(typeof document==="undefined") return;
  /* Desktop-only (Alex 23:25): mobile-এ layout/archive চাপানো
     নয় — natural order, কোনো control/archived অবস্থা নয়। */
  if(!layoutIsDesktop()) return;
  const main=document.querySelector("main");
  if(!main) return;
  const prefs=layoutRoutePrefs(route);
  const units=layoutCollectUnits(main);
  /* Identity: parentKey/slug (+occurrence) — heading-এর সংখ্যা
     বাদ, তাই live count বদলালে identity বদলায় না। Occurrence
     default DOM ক্রমে গোনা (reorder-এর আগে), প্রতি render-এ
     একই। */
  const unitKeys=new Map(), counts=new Map(),
    containerKeys=new Map();
  for(const el of units){
    const title=layoutTitleOf(el);
    el.dataset.layoutTitle=title;
    const parentKey=layoutParentKey(el,main,unitKeys,containerKeys);
    const base=parentKey+"/"+layoutSlug(title);
    const n=(counts.get(base)||0)+1;
    counts.set(base,n);
    const key=n>1?base+"#"+n:base;
    unitKeys.set(el,key);
    el.dataset.layoutKey=key;
    el.dataset.layoutParent=parentKey;
    el.classList.add("layout-unit"); }
  /* Order: parent group অনুযায়ী saved ক্রমে DOM সরানো —
     innerHTML বসার পরপরই synchronous, paint-এর আগে, তাই
     flicker/scroll jump নয়। */
  const groups=new Map();
  for(const el of units){
    const pk=el.dataset.layoutParent;
    if(!groups.has(pk)) groups.set(pk,[]);
    groups.get(pk).push(el); }
  layoutDefaultOrder={};
  for(const [pk,els] of groups)
    layoutDefaultOrder[pk]=els.map(el=>el.dataset.layoutKey);
  for(const [pk,els] of groups){
    const saved=prefs.order[pk];
    if(!Array.isArray(saved)||!saved.length) continue;
    const byKey=new Map(els.map(el=>[el.dataset.layoutKey,el]));
    const ordered=layoutOrderApply(
      els.map(el=>el.dataset.layoutKey),saved)
      .map(k=>byKey.get(k)).filter(Boolean);
    /* শুধু একই parent-এর unit সরবে; parent আলাদা হলে ওই
       group-এর DOM ছোঁয়া নয়। */
    const parents=new Set(ordered.map(el=>el.parentElement));
    if(parents.size!==1) continue;
    const parent=ordered[0].parentElement;
    const anchor=els[els.length-1].nextSibling;
    for(const el of ordered) parent.insertBefore(el,anchor); }
  /* Minimize + control bar */
  const minSet=new Set(prefs.min);
  const archSet=new Set(prefs.arch);
  for(const el of units){
    const minimized=minSet.has(el.dataset.layoutKey);
    el.classList.toggle("layout-min",minimized);
    const nativeMin=el.matches("details.home-fold,.rmv-strip");
    const ctl=layoutCtlHtml(el.dataset.layoutTitle,minimized,
      nativeMin,archSet.has(el.dataset.layoutKey));
    /* details-এ summary-ই প্রথম সন্তান থাকবে (native fold
       আচরণ), control তার পরে বসে। */
    const summary=el.tagName==="DETAILS"
      ?el.querySelector(":scope > summary"):null;
    if(summary) summary.insertAdjacentHTML("afterend",ctl);
    else el.insertAdjacentHTML("afterbegin",ctl); }
  /* Archive: cross করা unit page-এর একদম নিচে collapsed
     Archive section-এ (label+count, খুঁজে পাওয়া সহজ)। শুধু
     topmost archived unit সরবে — ভিতরের unit সঙ্গে যাবে।
     Realtime re-render-এ prefs থেকে আবার এখানেই আসে, ফিরে
     আসে না। Restore-এ arch থেকে key বাদ + render — order
     phase আগের জায়গা/ক্রমে বসায়। */
  const archivedUnits=units.filter(el=>
    archSet.has(el.dataset.layoutKey)
    &&!units.some(other=>other!==el
      &&archSet.has(other.dataset.layoutKey)
      &&other.contains(el)));
  if(archivedUnits.length){
    const box=document.createElement("details");
    box.className="card layout-archive";
    if(layoutArchiveOpen) box.open=true;
    box.innerHTML=`<summary><span class="layout-archive-title">`
      +`Archive</span> <span class="hint layout-archive-count">`
      +`(${archivedUnits.length})</span>`
      +`<span class="layout-archive-hint">Archived cards — `
      +`restore returns each to its place</span>`
      +`<span class="home-fold-chev" aria-hidden="true"></span>`
      +`</summary><div class="layout-archive-body"></div>`;
    main.appendChild(box);
    const body=box.querySelector(".layout-archive-body");
    for(const el of archivedUnits){
      el.classList.add("layout-archived");
      body.appendChild(el); } }
  /* Reset পথ: layout বদলানো থাকলেই page-এর উপরে ছোট bar */
  if(Object.keys(prefs.order).length||prefs.min.length
      ||prefs.arch.length){
    const bar=document.createElement("div");
    bar.className="layout-reset-bar";
    bar.innerHTML=`<span>Custom layout on this page</span>`
      +`<button type="button" class="layout-reset-btn">`
      +`Reset layout</button>`;
    const topbar=main.querySelector(":scope > .topbar");
    if(topbar) topbar.after(bar); else main.prepend(bar); } }
function layoutSaveFromDom(route,archOverride){
  const main=document.querySelector("main");
  if(!main) return;
  const prefs=layoutRoutePrefs(route);
  const arch=Array.isArray(archOverride)?archOverride:prefs.arch;
  const archSet=new Set(arch);
  const order={}, min=[];
  const groups=new Map();
  main.querySelectorAll(".layout-unit").forEach(el=>{
    /* Archive box-এর ভিতরের unit order/min হিসাবের বাইরে —
       তাদের আগের order index/min অবস্থা prefs থেকে বহন হয়। */
    if(el.closest(".layout-archive")) return;
    const pk=el.dataset.layoutParent;
    if(!groups.has(pk)) groups.set(pk,[]);
    groups.get(pk).push(el);
    if(el.classList.contains("layout-min"))
      min.push(el.dataset.layoutKey); });
  for(const k of prefs.min)
    if(archSet.has(k)&&!min.includes(k)) min.push(k);
  for(const [pk,els] of groups){
    if(els.length<2&&!(prefs.order[pk]||[]).some(k=>archSet.has(k)))
      continue;
    const keys=layoutMergeArchivedOrder(
      els.map(el=>el.dataset.layoutKey),prefs.order[pk],archSet);
    const def=layoutDefaultOrder[pk]||[];
    if(keys.join("\n")!==def.join("\n")) order[pk]=keys; }
  /* Group পুরোপুরি archived হলে আগের order হুবহু থাকে */
  for(const [pk,keys] of Object.entries(prefs.order))
    if(!(pk in order)&&keys.some(k=>archSet.has(k)))
      order[pk]=keys;
  layoutSaveRoute(route,order,min,arch); }
/* Drag state — drag চলাকালে SSE render defer, নইলে ধরা card
   DOM থেকে উধাও হয়ে drag ভেঙে যেত। */
const layoutDrag={active:false,pendingRender:false,unit:null,
  placeholder:null,placeholderIndex:-1,handle:null,pointerId:null,
  startX:0,startY:0,dx:0,dy:0,origNext:null,origParent:null,
  moved:false};
function layoutSiblings(unit){
  const pk=unit.dataset.layoutParent;
  return [...unit.parentElement.children].filter(el=>
    el.classList&&el.classList.contains("layout-unit")
    &&el.dataset.layoutParent===pk); }
function layoutDragStart(e,handle){
  const unit=handle.closest(".layout-unit");
  if(!unit||layoutDrag.active) return;
  layoutDrag.unit=unit; layoutDrag.handle=handle;
  layoutDrag.pointerId=e.pointerId;
  layoutDrag.startX=e.clientX; layoutDrag.startY=e.clientY;
  layoutDrag.moved=false; layoutDrag.active=true;
  layoutDrag.origParent=unit.parentElement;
  layoutDrag.origNext=unit.nextSibling;
  try{ handle.setPointerCapture(e.pointerId); }catch(err){} }
/* Reading-order insertion (drag reflow fix 2026-12-06):
   আগের শর্ত clientX<left+width/2 একা উপরে টানায় fail করত —
   এক-column তালিকায় pointer card-এর উপরের অর্ধেকে থাকলেও
   ডানদিকে থাকলে placeholder নিচেই আটকে থাকত। এখন:
   pointer sibling-এর row-band-এর উপরে হলে তার আগে; একই
   band-এ পাশাপাশি sibling (grid row) থাকলে x-center,
   না থাকলে (block তালিকা) y-center সিদ্ধান্ত নেয়; band-এর
   নিচে হলে পরের sibling। যেকোনো size/span-এ reading order। */
function layoutDragInsertionIndex(rects,x,y){
  const list=rects||[];
  for(let i=0;i<list.length;i++){
    const r=list[i];
    if(y<r.top) return i;
    if(y<=r.bottom){
      const rowMate=list.some((o,j)=>j!==i
        &&o.top<r.bottom&&o.bottom>r.top
        &&(o.right<=r.left+1||o.left>=r.right-1));
      if(rowMate){
        if(x<r.left+r.width/2) return i;
      }else if(y<r.top+r.height/2) return i;
    }
  }
  return list.length; }
/* Grid span হিসাব: card-এর প্রস্থ কয়টা track জুড়ে (gapসহ)।
   Placeholder-এ span না থাকলে বড় card-এর জায়গা ছোট cell
   হয়ে অন্য card ঠিকমতো সরত না — এটাই reflow root cause। */
function layoutGridSpan(width,tracks,gap){
  const list=(tracks||[]).filter(t=>t>0);
  if(!list.length||!(width>0)) return 1;
  /* যেকোনো start track থেকে consecutive track যোগফলের
     সবচেয়ে কাছের span — non-uniform grid-এও ঠিক। */
  let best=1,bestDiff=Infinity;
  for(let start=0;start<list.length;start++){
    let acc=0;
    for(let span=1;start+span<=list.length;span++){
      acc+=list[start+span-1]+(span>1?(gap||0):0);
      const diff=Math.abs(acc-width);
      if(diff<bestDiff){ bestDiff=diff; best=span; } } }
  return best; }
function layoutRectOf(el){
  /* FLIP transform বাদ দিয়ে আসল layout rect — নইলে slide
     চলাকালে insertion হিসাব উল্টে যেত। */
  const r=el.getBoundingClientRect();
  let tx=0,ty=0;
  try{
    const t=getComputedStyle(el).transform;
    if(t&&t!=="none"&&typeof DOMMatrixReadOnly!=="undefined"){
      const m=new DOMMatrixReadOnly(t); tx=m.e; ty=m.f; }
  }catch(e){}
  return {left:r.left-tx,top:r.top-ty,right:r.right-tx,
    bottom:r.bottom-ty,width:r.width,height:r.height}; }
function layoutFlipSiblings(sibs,beforeRects){
  /* Live reflow slide: placeholder সরলে অন্য card হঠাৎ লাফ
     না দিয়ে নিজের জায়গায় সরে যাবে (FLIP, transform-only)।
     Reduced-motion-এ সরাসরি বসবে। */
  if(typeof window!=="undefined"&&window.matchMedia
      &&window.matchMedia("(prefers-reduced-motion:reduce)").matches)
    return;
  for(const el of sibs){
    const before=beforeRects.get(el);
    if(!before) continue;
    const after=layoutRectOf(el);
    const dx=before.left-after.left, dy=before.top-after.top;
    if(!dx&&!dy) continue;
    if(el._layoutFlipTimer) clearTimeout(el._layoutFlipTimer);
    el.style.transition="none";
    el.style.transform=`translate(${dx}px,${dy}px)`;
    void el.getBoundingClientRect();
    el.style.transition="transform .18s ease";
    el.style.transform="";
    el._layoutFlipTimer=setTimeout(()=>{
      el.style.transition=""; el._layoutFlipTimer=null; },200);
  } }
function layoutDragActivate(){
  const unit=layoutDrag.unit;
  const rect=unit.getBoundingClientRect();
  const ph=document.createElement("div");
  ph.className="layout-placeholder";
  ph.setAttribute("aria-hidden","true");
  /* Placeholder = ধরা card-এর হুবহু জায়গা: margin, grid
     span (column+row), align/justify — যেকোনো size-এ অন্য
     card live reflow-তে ঠিক জায়গা ছাড়বে/নেবে। */
  const cs=getComputedStyle(unit);
  const parent=unit.parentElement;
  const pcs=getComputedStyle(parent);
  ph.style.marginTop=cs.marginTop;
  ph.style.marginRight=cs.marginRight;
  ph.style.marginBottom=cs.marginBottom;
  ph.style.marginLeft=cs.marginLeft;
  ph.style.alignSelf=cs.alignSelf;
  ph.style.justifySelf=cs.justifySelf;
  ph.style.height=rect.height+"px";
  const isGrid=/grid/.test(pcs.display);
  if(isGrid){
    if(/span|\//.test(cs.gridColumn))
      ph.style.gridColumn=cs.gridColumn;
    else{
      const tracks=pcs.gridTemplateColumns.split(/\s+/)
        .map(v=>parseFloat(v)).filter(v=>v>0);
      const span=layoutGridSpan(rect.width,tracks,
        parseFloat(pcs.columnGap)||0);
      if(span>1) ph.style.gridColumn="span "+span; }
    if(/span|\//.test(cs.gridRow))
      ph.style.gridRow=cs.gridRow;
    /* Grid-এ প্রস্থ cell/span থেকে আসবে (stretch) — px বেঁধে
       দিলে অন্য column-এ গেলে overflow হতো। */
    ph.style.width="auto";
  }else ph.style.width=rect.width+"px";
  parent.insertBefore(ph,unit);
  layoutDrag.placeholder=ph;
  layoutDrag.placeholderIndex=
    layoutSiblings(unit).indexOf(unit);
  layoutDrag.dx=layoutDrag.startX-rect.left;
  layoutDrag.dy=layoutDrag.startY-rect.top;
  unit.classList.add("layout-dragging");
  unit.style.width=rect.width+"px";
  unit.style.height=rect.height+"px";
  unit.style.left=rect.left+"px";
  unit.style.top=rect.top+"px";
  document.body.classList.add("layout-drag-active"); }
function layoutDragMove(e){
  if(!layoutDrag.active||e.pointerId!==layoutDrag.pointerId)
    return;
  const unit=layoutDrag.unit;
  if(!layoutDrag.moved){
    if(Math.hypot(e.clientX-layoutDrag.startX,
        e.clientY-layoutDrag.startY)<5) return;
    layoutDrag.moved=true;
    layoutDragActivate(); }
  e.preventDefault();
  unit.style.transform=`translate(${
    e.clientX-layoutDrag.startX}px,${
    e.clientY-layoutDrag.startY}px)`;
  /* Placeholder reading-order জায়গায় — index বদলালেই DOM-এ
     সরবে, অন্য card সঙ্গে সঙ্গে live reflow (FLIP slide)। */
  const ph=layoutDrag.placeholder;
  const sibs=layoutSiblings(unit).filter(el=>el!==unit);
  const rects=sibs.map(layoutRectOf);
  const idx=layoutDragInsertionIndex(rects,e.clientX,e.clientY);
  if(idx!==layoutDrag.placeholderIndex){
    const beforeRects=new Map(sibs.map((el,i)=>[el,rects[i]]));
    if(idx<sibs.length)
      sibs[idx].parentElement.insertBefore(ph,sibs[idx]);
    else if(sibs.length){
      const last=sibs[sibs.length-1];
      last.parentElement.insertBefore(ph,last.nextSibling); }
    layoutDrag.placeholderIndex=idx;
    layoutFlipSiblings(sibs,beforeRects); }
  /* Edge auto-scroll: main scroll container-এর কিনারায় গেলে */
  const main=document.querySelector("main");
  if(main){
    const mr=main.getBoundingClientRect();
    if(e.clientY<mr.top+56) main.scrollTop-=14;
    else if(e.clientY>mr.bottom-56) main.scrollTop+=14; } }
function layoutDragEnd(cancel){
  if(!layoutDrag.active) return;
  const unit=layoutDrag.unit, ph=layoutDrag.placeholder;
  const wasMoved=layoutDrag.moved;
  layoutDrag.active=false; layoutDrag.unit=null;
  layoutDrag.placeholder=null; layoutDrag.placeholderIndex=-1;
  layoutDrag.moved=false;
  document.body.classList.remove("layout-drag-active");
  if(unit){
    unit.classList.remove("layout-dragging");
    unit.style.width=""; unit.style.height="";
    unit.style.left=""; unit.style.top="";
    unit.style.transform="";
    if(ph&&ph.parentElement){
      if(cancel&&layoutDrag.origParent)
        layoutDrag.origParent.insertBefore(unit,
          layoutDrag.origNext);
      else ph.parentElement.insertBefore(unit,ph);
      ph.remove(); }
    if(wasMoved&&!cancel) layoutSaveFromDom();
    const handle=unit.querySelector(":scope > .layout-ctl "
      +".layout-drag");
    if(handle&&wasMoved) handle.focus({preventScroll:true}); }
  if(layoutDrag.pendingRender){
    layoutDrag.pendingRender=false;
    render(); } }
function layoutKeyboardMove(handle,key){
  const unit=handle.closest(".layout-unit");
  if(!unit) return false;
  const sibs=layoutSiblings(unit);
  const i=sibs.indexOf(unit);
  let target=null;
  if(key==="ArrowUp"&&i>0) target=i-1;
  else if(key==="ArrowDown"&&i<sibs.length-1) target=i+1;
  else if(key==="Home"&&i>0) target=0;
  else if(key==="End"&&i<sibs.length-1) target=sibs.length-1;
  if(target===null) return false;
  const ref=sibs[target];
  if(target<i) unit.parentElement.insertBefore(unit,ref);
  else unit.parentElement.insertBefore(unit,ref.nextSibling);
  layoutSaveFromDom();
  handle.focus({preventScroll:true});
  return true; }
let layoutHoverUnit=null;
if(typeof document!=="undefined"
   &&document.addEventListener){
  /* Hover: শুধু সবচেয়ে ভিতরের unit-এর control দেখা যাবে —
     nested card-এ ancestor-দের bar একসঙ্গে উঠবে না। */
  document.addEventListener("pointerover",e=>{
    const unit=e.target.closest
      &&e.target.closest(".layout-unit");
    if(unit===layoutHoverUnit) return;
    if(layoutHoverUnit)
      layoutHoverUnit.classList.remove("layout-hover");
    layoutHoverUnit=unit||null;
    if(unit) unit.classList.add("layout-hover"); });
  document.addEventListener("pointerdown",e=>{
    const handle=e.target.closest
      &&e.target.closest(".layout-drag");
    if(handle&&e.button!==2) layoutDragStart(e,handle); });
  document.addEventListener("pointermove",layoutDragMove,
    {passive:false});
  document.addEventListener("pointerup",e=>{
    if(layoutDrag.active
       &&e.pointerId===layoutDrag.pointerId)
      layoutDragEnd(false); });
  document.addEventListener("pointercancel",()=>{
    if(layoutDrag.active) layoutDragEnd(true); });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&layoutDrag.active){
      layoutDragEnd(true); return; }
    const handle=e.target.closest
      &&e.target.closest(".layout-drag");
    if(handle&&["ArrowUp","ArrowDown","Home","End"]
        .includes(e.key)){
      if(layoutKeyboardMove(handle,e.key)) e.preventDefault(); }
  });
  document.addEventListener("click",e=>{
    const minBtn=e.target.closest
      &&e.target.closest(".layout-min-btn");
    if(minBtn){
      const unit=minBtn.closest(".layout-unit");
      if(!unit) return;
      const minimized=unit.classList.toggle("layout-min");
      const title=unit.dataset.layoutTitle||"Section";
      minBtn.setAttribute("aria-expanded",
        minimized?"false":"true");
      minBtn.setAttribute("aria-label",
        (minimized?"Expand ":"Minimize ")+title);
      minBtn.title=minimized?"Expand":"Minimize";
      minBtn.querySelector("span").textContent=
        minimized?"+":"–";
      layoutSaveFromDom();
      return; }
    if(e.target.closest&&e.target.closest(".layout-reset-btn")){
      layoutSaveRoute(null,{},[],[]);
      render(); return; }
    const archBtn=e.target.closest
      &&e.target.closest(".layout-archive-btn");
    if(archBtn){
      const unit=archBtn.closest(".layout-unit");
      if(!unit) return;
      const key=unit.dataset.layoutKey;
      const title=unit.dataset.layoutTitle||"Card";
      layoutSaveFromDom(null,layoutArchiveToggle(
        layoutRoutePrefs(null).arch,key));
      layoutArchiveOpen=false;
      render();
      toast(title+" moved to Archive at the bottom of the page.",
        "info","Archived",{label:"Undo",onClick:()=>{
          layoutSaveFromDom(null,layoutArchiveToggle(
            layoutRoutePrefs(null).arch,key));
          render(); }});
      return; }
    const restoreBtn=e.target.closest
      &&e.target.closest(".layout-restore-btn");
    if(restoreBtn){
      const unit=restoreBtn.closest(".layout-unit");
      if(!unit) return;
      const key=unit.dataset.layoutKey;
      const title=unit.dataset.layoutTitle||"Card";
      layoutSaveFromDom(null,layoutArchiveToggle(
        layoutRoutePrefs(null).arch,key));
      render();
      toast(title+" restored to its place.","success","Restored");
      return; }
    /* Drag handle click-এ card-এর নিজের click (data-goto ইত্যাদি)
       চলবে না */
    if(e.target.closest&&e.target.closest(".layout-ctl"))
      e.stopPropagation();
  },true);
  /* Archive open-state re-render জুড়ে থাকে (session-এ) */
  document.addEventListener("toggle",e=>{
    if(e.target&&e.target.classList
        &&e.target.classList.contains("layout-archive"))
      layoutArchiveOpen=!!e.target.open;
    if(e.target&&e.target.classList
        &&e.target.classList.contains("ov-mentor-fold"))
      state.ovMentorOpen=!!e.target.open;
  },true);
  /* Desktop/mobile breakpoint পার হলে একবার render — mobile-এ
     control/archived উঠে যাবে, desktop-এ ফিরবে। */
  if(typeof window!=="undefined"&&window.matchMedia){
    const mq=window.matchMedia("(min-width:761px)");
    const onMq=()=>{ if(state.authed&&state.data) render(); };
    if(mq.addEventListener) mq.addEventListener("change",onMq);
    else if(mq.addListener) mq.addListener(onMq); }
  /* Drag চলাকালে render defer — SSE update drag ভাঙবে না,
     শেষে একবার render। */
  const renderBeforeLayout=render;
  render=function(){
    if(layoutDrag.active){
      layoutDrag.pendingRender=true; return; }
    renderBeforeLayout(); };
}
/* ===== Developer Mode slice 1b + slice 2 plus + slice 3
   pin/orphan/pickup (Alex 2026-12-06 22:59 +06) =====
   Slice 3: section pin badge (খোলা comment count / Done
   check), orphan তালিকা + reattach সাহায্য, panel-এ pickup
   বয়স। Attention pickup-এর বাকি অংশ: Needs Action item
   (attentionQueue dev-comment-pickup), spawn-actuator তাৎক্ষণিক
   wake + ৫মি SLA, heartbeat check 46।
   Owner-only: button/comment UI শুধু Alex owner session +
   adiba tenant view-তে render হয়; আসল দরজা backend
   _require_owner() + DB actor যাচাই (slice 1a)। Mode on হলে
   প্রতি layout unit (card/section)-এ comment + plus button,
   page-level comment ও New page panel থেকে। Dispatch =
   POST /api/v1/dev-mode/comments (planning API contract);
   receipt ছাড়া "পাঠানো" দাবি নয়, fail হলে draft অক্ষত।
   Composer/panel body-level root-এ — SSE re-render (#app
   innerHTML) draft/focus ছোঁয় না। Layout lane-এর identity
   (data-layout-key) শুধু পড়া হয়, তার code ছোঁয়া নয়।
   Planning: teams/frontend/
   DASHBOARD-DEVELOPER-MODE-PLANNING-2026-12-06.md */
const DEV_KINDS=[["edit","Edit"],["bug","Bug"],["motion","Motion"],
  ["text","Text"],["new_section","New section"],["other","Other"]];
const devState={
  on:(()=>{ try{ return localStorage.getItem("adiba-dev-mode")
      ==="on"; }catch(e){ return false; } })(),
  panelOpen:false, composer:null, composerSeq:0,
  renderedComposerId:0, draft:"", kind:"edit", busy:false,
  error:"", receipt:null, comments:[], loading:false,
  lastFetch:0, fetchError:"", highlightKey:null,
  lastRoute:null, units:[]};
function devIsOwner(D,view){
  const v=view!==undefined?view:state.tenantView;
  return !!(D&&D.principal_kind==="owner"&&v==="adiba"); }
function devOpenCount(){
  return devState.comments.filter(c=>{
    const s=devStatusInfo(c&&(c.board_status||c.status
      ||c.task_status));
    return s.step<3&&s.cls!=="blocked"; }).length; }
function devToggleHtml(D,variant){
  if(!devIsOwner(D)) return "";
  const on=devState.on;
  const toggle=`<button type="button" class="dev-toggle ${esc(variant||"top")}${on?" on":""}"
    data-dev-toggle="1" aria-pressed="${on}"
    aria-label="${on?"Developer mode on — tap to turn off":"Turn Developer mode on"}"
    title="${on?"Developer mode ON — comment on any card or section":"Developer mode — comment on any card, section or page"}">${icon("flask")}<span class="dev-toggle-label">${on?"Developer on":"Developer"}</span></button>`;
  if(!on) return toggle;
  const n=devOpenCount();
  return toggle+`<button type="button" class="dev-panel-btn ${esc(variant||"top")}"
    data-dev-panel="1" aria-expanded="${devState.panelOpen}"
    aria-label="Developer comments and status"
    title="Developer comments — Received, Working, Checking, Done">${icon("message")}<span class="dev-panel-label">Comments</span>${n?`<span class="dev-panel-count">${n>99?"99+":n}</span>`:""}</button>`; }
function devModeApply(v){
  const on=v==="on";
  try{ localStorage.setItem("adiba-dev-mode",on?"on":"off"); }
  catch(e){}
  if(on!==devState.on){
    devState.on=on;
    if(!on){ devState.panelOpen=false; devState.composer=null; }
    render();
    if(on) devFetchComments(true); } }
const devModeSync=makePrefSync({
  key:"dev_mode", cacheKey:"adiba-dev-mode",
  pendingKey:"adiba-dev-mode-pending",
  valid:v=>v==="on"||v==="off",
  current:()=>devState.on?"on":"off",
  apply:v=>devModeApply(v)});
/* Board status -> Alex-এর দেখা ধাপ। একটাই সত্য board task;
   GET join থেকে আসা status-ই এখানে label হয়। */
function devStatusInfo(raw){
  const s=String(raw||"").trim().toLowerCase();
  if(["সম্পন্ন","done","completed","complete"].includes(s))
    return {label:"Done",step:3,cls:"done"};
  if(["verification","checking","check"].includes(s))
    return {label:"Checking",step:2,cls:"checking"};
  if(["চলছে","running","working","in progress"].includes(s))
    return {label:"Working",step:1,cls:"working"};
  if(["blocked"].includes(s))
    return {label:"Blocked",step:1,cls:"blocked"};
  if(["parked"].includes(s))
    return {label:"Parked",step:0,cls:"parked"};
  if(["অনুমোদন-অপেক্ষা","awaiting approval","awaiting_approval",
      "waiting","waiting_tier_c"].includes(s))
    return {label:"Waiting for your Tier C approval",step:0,
      cls:"tierc"};
  return {label:"Received",step:0,cls:"received"}; }
/* Slice 3 pin হিসাব (pure): layout_key -> {open, doneRecent,
   worst}। Open = Done নয় এমন সব (Blocked/Tier C-ও খোলা —
   section-এ চোখে পড়া দরকার)। Done check শুধু সাম্প্রতিক
   (২৪ঘ) Done-এ — board_updated_at backend join থেকে; না
   থাকলে created_at। পুরনো Done-এ pin নয়, panel-এ থাকে। */
const DEV_DONE_CHECK_MS=24*3600*1000;
function devPinInfo(comments,now){
  now=now||Date.now();
  const map={};
  for(const c of comments||[]){
    if(!c||!c.layout_key) continue;
    const info=devStatusInfo(c.board_status||c.status
      ||c.task_status);
    const slot=map[c.layout_key]=map[c.layout_key]
      ||{open:0,doneRecent:0,blocked:0};
    if(info.cls==="done"){
      const t=Date.parse(c.board_updated_at||c.updated_at
        ||c.created_at||"");
      if(Number.isFinite(t)&&now-t<=DEV_DONE_CHECK_MS)
        slot.doneRecent++;
    }else{
      slot.open++;
      if(info.cls==="blocked"||info.cls==="tierc")
        slot.blocked++; } }
  return map; }
function devPinBadgeHtml(slot){
  if(!slot||(!slot.open&&!slot.doneRecent)) return "";
  if(slot.open){
    const n=slot.open>99?"99+":String(slot.open);
    return `<button type="button" class="dev-pin-badge`
      +(slot.blocked?" blocked":"")
      +`" data-dev-pin="1" aria-label="${slot.open} open `
      +`developer comment${slot.open===1?"":"s"} on this section"`
      +` title="${slot.open} open developer comment`
      +(slot.open===1?"":"s")
      +` here — tap for status">${n}</button>`; }
  return `<button type="button" class="dev-pin-badge done"
    data-dev-pin="1" aria-label="Developer comment done on this section"
    title="Done — tap for status and evidence">✓</button>`; }
/* Orphan (pure): বর্তমান route-এর comment যার layout_key এই
   page-এর কোনো unit-এ নেই (heading rename/move)। অন্য
   route-এর orphan সেই route-এ না গেলে বিচার করা যায় না —
   সৎভাবে শুধু current route। Title মিললে possible match
   (reattach সাহায্য; আসল rebind team context দেখে করবে)। */
function devOrphans(comments,route,units){
  if(!route) return [];
  const keys=new Set((units||[]).map(u=>u.key));
  const byTitle={};
  for(const u of units||[])
    if(u.title) byTitle[String(u.title).trim().toLowerCase()]=u;
  const out=[];
  for(const c of comments||[]){
    if(!c||c.route!==route||!c.layout_key) continue;
    if(keys.has(c.layout_key)) continue;
    const info=devStatusInfo(c.board_status||c.status
      ||c.task_status);
    if(info.cls==="done") continue;
    const match=c.section_title
      ?byTitle[String(c.section_title).trim().toLowerCase()]
      :null;
    out.push({comment:c,possibleMatch:match||null}); }
  return out; }
/* Pickup বয়স (pure): Received অবস্থায় কতক্ষণ — ৫মি-তে
   Needs Action high, ১০মি-তে critical/escalation (spawn
   actuator ৫মি SLA breach)। Panel-এ সৎ লাইন। */
function devPickupInfo(c,now){
  now=now||Date.now();
  const info=devStatusInfo(c&&(c.board_status||c.status
    ||c.task_status));
  if(info.cls!=="received") return null;
  const t=Date.parse((c&&c.created_at)||"");
  if(!Number.isFinite(t)) return null;
  const ageMin=Math.max(0,(now-t)/60000);
  const level=ageMin>=10?"critical":ageMin>=5?"high":"waiting";
  return {ageMin,level,
    text:level==="critical"
      ?"Pickup overdue ("+Math.floor(ageMin)
        +"m) — escalated to Adiba/Jamal"
      :level==="high"
      ?"Waiting for pickup ("+Math.floor(ageMin)
        +"m) — Adiba/Jamal alerted, escalates at 10m"
      :"Received — Adiba/Jamal alerted for pickup"}; }
function devReceiptText(r){
  if(!r) return "";
  const gate=r.gate||(r.tier_c?"alex_tier_c":"none");
  const base=r.receipt||r.message
    ||"Received by Adiba — planning, then Frontend Team";
  const key=r.board_task_key
    ?` · board task ${r.board_task_key}`:"";
  const tier=gate==="alex_tier_c"||r.tier_c
    ?" Tier C gate: dispatch is not Tier C approval — nothing executes until you explicitly approve. Demo Gate stays LOCKED."
    :" Dispatch is not Tier C approval — Tier C work waits for your explicit approval. Demo Gate stays LOCKED.";
  return base+key+tier; }
function devRedact(text){
  return String(text||"")
    .replace(/[A-Za-z0-9_\-]{32,}/g,"[redacted]")
    .replace(/\s+/g," ").trim().slice(0,300); }
function devBuildPayload(input){
  const ctx=input.context||{};
  let excerpt=devRedact(ctx.text_excerpt||"");
  const context={route:input.route||null,page:input.page||null,
    layout_key:input.layout_key||null,
    parent_key:input.parent_key||null,
    section_title:input.section_title||null,
    anchor:input.anchor||null,
    class_signature:String(ctx.class_signature||"").slice(0,160),
    text_excerpt:excerpt,
    rect:ctx.rect||null,viewport:ctx.viewport||null,
    mobile:!!ctx.mobile,theme:ctx.theme||null,
    mode:ctx.mode||null,tenant_view:ctx.tenant_view||"adiba",
    scroll_top:ctx.scroll_top||0,
    captured_at:ctx.captured_at||new Date().toISOString()};
  /* Context cap ~4KB — excerpt ছোট করে cap-এর ভিতরে। */
  while(JSON.stringify(context).length>3900
      &&context.text_excerpt.length>20)
    context.text_excerpt=context.text_excerpt.slice(0,
      Math.floor(context.text_excerpt.length/2));
  return {kind:input.kind||"edit",
    route:input.route||null,page:input.page||null,
    layout_key:input.layout_key||null,
    parent_key:input.parent_key||null,
    section_title:input.section_title||null,
    anchor:input.anchor||null,
    body:String(input.body||"").trim(),
    context,idempotency_key:input.idempotency_key}; }
function devIdempotencyKey(){
  try{ if(window.crypto&&crypto.randomUUID)
    return crypto.randomUUID(); }catch(e){}
  return "dev-"+Date.now().toString(36)+"-"
    +Math.random().toString(36).slice(2,12); }
function devCaptureContext(el,route){
  const main=document.querySelector("main");
  let rect=null;
  if(el&&el.getBoundingClientRect){
    const r=el.getBoundingClientRect();
    rect={x:Math.round(r.left),y:Math.round(r.top),
      w:Math.round(r.width),h:Math.round(r.height)}; }
  return {class_signature:el?[...el.classList]
      .filter(c=>!["layout-unit","layout-hover"].includes(c))
      .join(" "):"",
    text_excerpt:el?devRedact(el.textContent):"",
    rect,
    viewport:{w:window.innerWidth,h:window.innerHeight},
    mobile:window.innerWidth<=760,
    theme:document.documentElement.dataset.theme||null,
    mode:document.documentElement.dataset.mode||null,
    tenant_view:state.tenantView,
    scroll_top:main?Math.round(main.scrollTop):0,
    captured_at:new Date().toISOString()}; }
function devComposerHtml(){
  const c=devState.composer;
  if(!c) return "";
  const where=c.kind==="new_page"?"New page"
    :(c.section_title||"This page")
      +(c.route?" · "+c.route:"");
  const chips=DEV_KINDS.map(([k,label])=>
    `<button type="button" class="dev-chip${devState.kind===k?" on":""}"
      data-dev-kind="${k}" aria-pressed="${devState.kind===k}">${label}</button>`).join("")
    +(c.kind==="new_page"
      ?`<span class="dev-chip on" aria-current="true">New page</span>`:"");
  return `<div class="dev-composer-backdrop" data-dev-close="1"></div>
  <section class="dev-composer" role="dialog" aria-modal="true"
    aria-label="Developer comment">
    <header class="dev-composer-head">
      <div><b>${c.anchor&&String(c.anchor).startsWith("after:")
          ?"Add a new section here"
          :c.kind==="new_page"?"Propose a new page"
          :"Developer comment"}</b>
        <small>${esc(where)}</small></div>
      <button type="button" class="dev-x" data-dev-close="1"
        aria-label="Close composer">${icon("x")}</button>
    </header>
    <div class="dev-chips" role="group" aria-label="Comment type">${chips}</div>
    <label class="sr-only" for="dev-composer-body">Your comment for Adiba</label>
    <textarea id="dev-composer-body" class="dev-textarea" rows="5"
      maxlength="4000" aria-label="Your comment for Adiba"
      placeholder="Say exactly what should change here — edit, new section, motion, text, anything. Bengali or English.">${esc(devState.draft)}</textarea>
    <p class="dev-composer-note">Dispatch sends this to Adiba with the
      section context. She plans it and routes it to the Frontend Team.
      Dispatch is not Tier C approval.</p>
    <p class="dev-error" role="alert" ${devState.error?"":"hidden"}>${esc(devState.error)}</p>
    <footer class="dev-composer-foot">
      <button type="button" class="dev-btn ghost" data-dev-close="1">Cancel</button>
      <button type="button" class="dev-btn primary" data-dev-dispatch="1"
        ${devState.busy?"disabled":""}>${icon("send")} ${devState.busy?"Sending…":"Dispatch"}</button>
    </footer>
  </section>`; }
function devPanelItemHtml(c){
  const info=devStatusInfo(c.board_status||c.status
    ||c.task_status);
  const steps=["Received","Working","Checking","Done"]
    .map((label,i)=>`<span class="dev-step${i<info.step?" done":i===info.step?" now":""}"
      ${i===info.step?'aria-current="step"':""}><i></i>${label}</span>`)
    .join("");
  const title=c.section_title||c.title
    ||(c.kind==="new_page"?"New page":c.route||"Page comment");
  const evidence=c.evidence||c.evidence_pointer||c.evidence_link||"";
  const waiting=c.waiting_on||c.blocker_reason||"";
  return `<article class="dev-item">
    <button type="button" class="dev-item-main"
      data-dev-jump="${esc(c.comment_key||c.board_task_key||"")}"
      title="Open this section">
      <span class="dev-item-title">${esc(title)}</span>
      <span class="dev-item-meta">${esc(c.route||"")}${c.kind?" · "+esc(c.kind):""}${c.created_at?" · "+esc(ago(c.created_at)):""}</span>
      ${c.body?`<span class="dev-item-body">${esc(String(c.body).slice(0,220))}</span>`:""}
    </button>
    <div class="dev-steps" aria-label="Status: ${esc(info.label)}">${steps}</div>
    <div class="dev-item-foot">
      <span class="dev-status ${info.cls}">${esc(info.label)}</span>
      ${c.board_task_key?`<code>${esc(c.board_task_key)}</code>`:""}
      ${info.cls==="done"&&evidence
        ?`<span class="dev-evidence">Evidence: ${esc(String(evidence).slice(0,160))}</span>`:""}
      ${(info.cls==="blocked"||info.cls==="parked")&&waiting
        ?`<span class="dev-evidence">${esc(String(waiting).slice(0,160))}</span>`:""}
      ${(()=>{ const p=devPickupInfo(c);
        return p?`<span class="dev-pickup ${p.level}">${esc(p.text)}</span>`:""; })()}
    </div>
  </article>`; }
function devOrphanHtml(){
  const orphans=devOrphans(devState.comments,
    devState.lastRoute,devState.units);
  if(!orphans.length) return "";
  const rows=orphans.map(({comment:c,possibleMatch})=>{
    const ctx=(c.context&&typeof c.context==="object")
      ?c.context:{};
    const excerpt=ctx.text_excerpt
      ?String(ctx.text_excerpt).slice(0,140):"";
    return `<article class="dev-item dev-orphan">
      <span class="dev-item-title">${esc(c.section_title||"Section")}</span>
      <span class="dev-item-meta">Section moved/renamed — needs reattach · ${esc(c.route||"")}</span>
      ${c.body?`<span class="dev-item-body">${esc(String(c.body).slice(0,180))}</span>`:""}
      ${excerpt?`<span class="dev-item-body">Was: ${esc(excerpt)}</span>`:""}
      <span class="dev-evidence">${possibleMatch
        ?"Possible match now: "+esc(possibleMatch.title)
          +" — the team will reattach using the saved context."
        :"No section with that title on this page now — "
          +"the team will find it from the saved context snapshot."}</span>
      ${c.board_task_key?`<div class="dev-item-foot"><code>${esc(c.board_task_key)}</code></div>`:""}
    </article>`; }).join("");
  return `<div class="dev-orphans">
    <b>Needs reattach (${orphans.length})</b>
    <small>These comments' sections moved or were renamed.
      Nothing is lost — context snapshot is saved with each.</small>
    ${rows}</div>`; }
function devPanelHtml(){
  if(!devState.panelOpen) return "";
  const items=devState.comments;
  return `<aside class="dev-panel" role="dialog"
    aria-label="Developer comments">
    <header class="dev-panel-head">
      <div><b>Developer comments</b>
        <small>Received → Working → Checking → Done, live from the board</small></div>
      <button type="button" class="dev-x" data-dev-panel-close="1"
        aria-label="Close comments panel">${icon("x")}</button>
    </header>
    <div class="dev-panel-actions">
      <button type="button" class="dev-btn ghost" data-dev-page-comment="1">${icon("message")} Comment on this page</button>
      <button type="button" class="dev-btn ghost" data-dev-new-page="1">+ New page</button>
      <button type="button" class="dev-btn ghost" data-dev-refresh="1">${icon("refresh")} Refresh</button>
    </div>
    ${devState.receipt?`<p class="dev-receipt" role="status">${icon("check")} <b>Receipt:</b> ${esc(devReceiptText(devState.receipt))}</p>`:""}
    ${devState.fetchError?`<p class="dev-error" role="alert">${esc(devState.fetchError)}</p>`:""}
    ${devOrphanHtml()}
    <div class="dev-panel-list">
      ${devState.loading&&!items.length
        ?`<p class="dev-empty">Loading comments…</p>`
        :items.length?items.map(devPanelItemHtml).join("")
        :`<p class="dev-empty">No developer comments yet. Hover any card or section and tap the comment button, or use + to add a new section.</p>`}
    </div>
  </aside>`; }
function devEnsureRoot(){
  let root=document.getElementById("dev-mode-root");
  if(!root){
    root=document.createElement("div");
    root.id="dev-mode-root";
    root.innerHTML=`<div class="dev-fab-wrap"></div>`
      +`<div class="dev-panel-wrap"></div>`
      +`<div class="dev-composer-wrap"></div>`;
    document.body.appendChild(root); }
  return root; }
function devSyncOverlay(){
  if(typeof document==="undefined"||!document.body) return;
  if(!devState.on||!devIsOwner(state.data)){
    const old=document.getElementById("dev-mode-root");
    if(old) old.remove();
    devState.renderedComposerId=0;
    return; }
  const root=devEnsureRoot();
  root.querySelector(".dev-fab-wrap").innerHTML=
    `<button type="button" class="dev-fab" data-dev-plus-end="1"
      aria-label="Add a new section or feature"
      title="Add a new section or feature">+</button>`;
  root.querySelector(".dev-panel-wrap").innerHTML=devPanelHtml();
  /* Composer DOM শুধু নতুন composer খুললে বদলায় — SSE/panel
     refresh-এ textarea draft ও focus অক্ষত থাকে। */
  const cid=devState.composer?devState.composer.id:0;
  if(cid!==devState.renderedComposerId){
    devState.renderedComposerId=cid;
    root.querySelector(".dev-composer-wrap").innerHTML=
      devComposerHtml();
    if(cid){
      const ta=document.getElementById("dev-composer-body");
      if(ta) ta.focus({preventScroll:true}); } }
  else if(cid){
    const err=root.querySelector(".dev-error");
    if(err){ err.textContent=devState.error;
      err.hidden=!devState.error; }
    const btn=root.querySelector("[data-dev-dispatch]");
    if(btn){ btn.disabled=devState.busy;
      btn.innerHTML=icon("send")+" "
        +(devState.busy?"Sending…":"Dispatch"); } }
  document.querySelectorAll(".dev-panel-count").forEach(el=>{
    const n=devOpenCount();
    el.textContent=n?(n>99?"99+":String(n)):""; }); }
async function devFetchComments(force){
  if(livePaused()||!devState.on||!devIsOwner(state.data)) return;
  const now=Date.now();
  if(devState.loading) return;
  if(!force&&now-devState.lastFetch<4000) return;
  devState.loading=true; devState.lastFetch=now;
  try{
    const r=await fetch("/api/v1/dev-mode/comments?limit=50");
    if(!r.ok) throw new Error("comments "+r.status);
    const j=await r.json();
    const items=Array.isArray(j)?j:(j.items||j.comments||j.data||[]);
    devState.comments=Array.isArray(items)?items:[];
    devState.fetchError="";
  }catch(e){
    /* Backend live না হলে সৎ error — fake list নয়। */
    devState.fetchError="Could not load developer comments ("
      +(e&&e.message?e.message:"network")
      +"). Your dispatched work is still tracked on the board.";
  }finally{
    devState.loading=false;
    devApplyPins();
    devSyncOverlay(); } }
function devOpenComposer(ctx){
  devState.composer={...ctx,id:++devState.composerSeq};
  devState.kind=ctx.kind||"edit";
  devState.draft=""; devState.error=""; devState.busy=false;
  devState.renderedComposerId=0;
  devSyncOverlay(); }
function devCloseComposer(){
  devState.composer=null; devState.draft="";
  devState.error=""; devState.busy=false;
  devSyncOverlay(); }
async function devDispatch(){
  const c=devState.composer;
  if(!c||devState.busy) return;
  const ta=document.getElementById("dev-composer-body");
  const body=(ta?ta.value:devState.draft).trim();
  devState.draft=body;
  if(body.length<3){
    devState.error="Write a little more — at least 3 characters.";
    devSyncOverlay(); return; }
  if(body.length>4000){
    devState.error="Comment is too long — maximum 4000 characters.";
    devSyncOverlay(); return; }
  devState.busy=true; devState.error=""; devSyncOverlay();
  const payload=devBuildPayload({...c,kind:devState.kind,body,
    idempotency_key:c.idempotency_key||devIdempotencyKey()});
  c.idempotency_key=payload.idempotency_key;
  try{
    const r=await fetch("/api/v1/dev-mode/comments",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify(payload)});
    const j=await r.json().catch(()=>null);
    if(!r.ok){
      const msg=(j&&(j.error||j.message))
        ||("Dispatch failed ("+r.status+")");
      throw new Error(msg); }
    const receipt=(j&&j.receipt&&typeof j.receipt==="object")
      ?{...j,...j.receipt}:j;
    devState.receipt=receipt;
    devCloseComposer();
    devState.panelOpen=true;
    devSyncOverlay();
    toast(devReceiptText(receipt),"success","Developer dispatch");
    devFetchComments(true);
    render();
  }catch(e){
    /* Fail: composer খোলা, লেখা অক্ষত, সৎ error। */
    devState.busy=false;
    devState.error="Dispatch did not go through: "
      +(e&&e.message?e.message:"network error")
      +". Your comment is still here — try again.";
    devSyncOverlay(); } }
function devUnitContext(el,route,kind,anchor){
  const routeKey=layoutRouteKey(route);
  return {kind,route:routeKey,page:route.page,
    layout_key:el?el.dataset.layoutKey:null,
    parent_key:el?el.dataset.layoutParent:null,
    section_title:el?el.dataset.layoutTitle:null,
    anchor,context:devCaptureContext(el,route)}; }
/* Pin badge DOM: প্রতি unit-এ পুরনো badge সরিয়ে হিসাবমতো
   নতুন — SSE render ও fetch শেষে দুই পথেই ডাকা হয়, তাই
   status বদল live pin-এ পৌঁছায় (reload নয়)। */
function devApplyPins(){
  if(typeof document==="undefined") return;
  const main=document.querySelector("main");
  if(!main) return;
  const pins=(!devState.on||!devIsOwner(state.data))
    ?{}:devPinInfo(devState.comments);
  main.querySelectorAll(".layout-unit").forEach(el=>{
    el.querySelectorAll(":scope > .dev-pin-badge")
      .forEach(b=>b.remove());
    const html=devPinBadgeHtml(pins[el.dataset.layoutKey]);
    if(html) el.insertAdjacentHTML("beforeend",html); }); }
function devApply(route){
  if(typeof document==="undefined") return;
  if(!devState.on||!devIsOwner(state.data)){
    devSyncOverlay(); return; }
  devModeSync.sync(false);
  devState.lastRoute=layoutRouteKey(route);
  const main=document.querySelector("main");
  devState.units=main
    ?[...main.querySelectorAll(".layout-unit")].map(el=>({
      key:el.dataset.layoutKey||"",
      title:el.dataset.layoutTitle||""}))
    :[];
  if(main){
    main.querySelectorAll(".layout-unit").forEach(el=>{
      if(el.closest(".dev-panel,.dev-composer")) return;
      const title=el.dataset.layoutTitle||"Section";
      if(!el.querySelector(":scope > .dev-comment-btn")){
        const b=document.createElement("button");
        b.type="button"; b.className="dev-comment-btn";
        b.dataset.devComment=el.dataset.layoutKey||"";
        b.setAttribute("aria-label",
          "Comment on "+title+" for Adiba");
        b.title="Comment on this section";
        b.innerHTML=icon("message");
        el.appendChild(b); }
      if(!el.querySelector(":scope > .dev-plus-btn")){
        const p=document.createElement("button");
        p.type="button"; p.className="dev-plus-btn";
        p.dataset.devPlus=el.dataset.layoutKey||"";
        p.setAttribute("aria-label",
          "Add a new section after "+title);
        p.title="Add a new section after this";
        p.textContent="+";
        el.appendChild(p); } });
    if(!main.querySelector(":scope > .dev-plus-slot")){
      const slot=document.createElement("div");
      slot.className="dev-plus-slot";
      slot.innerHTML=`<button type="button" class="dev-plus-slot-btn"
        data-dev-plus-end="1">+ Add a new section or feature here</button>`;
      main.appendChild(slot); } }
  devApplyPins();
  devSyncOverlay();
  devFetchComments(false);
  if(devState.highlightKey){
    const key=devState.highlightKey;
    devState.highlightKey=null;
    const el=[...document.querySelectorAll(".layout-unit")]
      .find(x=>x.dataset.layoutKey===key);
    if(el){
      el.scrollIntoView({behavior:"smooth",block:"center"});
      el.classList.add("dev-highlight");
      setTimeout(()=>el.classList.remove("dev-highlight"),2600);
    }else{
      toast("Section moved or renamed — needs reattach. "
        +"The comment and its context are safe in the panel.",
        "warning","Developer comment"); } } }
if(typeof document!=="undefined"&&document.addEventListener){
  document.addEventListener("input",e=>{
    if(e.target&&e.target.id==="dev-composer-body")
      devState.draft=e.target.value; });
  document.addEventListener("keydown",e=>{
    if(devState.composer&&e.key==="Escape"){
      devCloseComposer(); return; }
    if(devState.composer&&(e.ctrlKey||e.metaKey)
        &&e.key==="Enter"){
      e.preventDefault(); devDispatch(); return; }
    if(!devState.composer&&devState.panelOpen
        &&e.key==="Escape"){
      devState.panelOpen=false; devSyncOverlay(); render(); } });
  document.addEventListener("click",e=>{
    const t=e.target.closest?e.target:null;
    if(!t) return;
    if(t.closest("[data-dev-toggle]")){
      if(!devIsOwner(state.data)) return;
      const next=devState.on?"off":"on";
      devModeApply(next); devModeSync.userSet(next);
      toast(next==="on"
        ?"Developer mode on — comment on any card or section"
        :"Developer mode off");
      return; }
    if(t.closest("[data-dev-panel]")){
      devState.panelOpen=!devState.panelOpen;
      devSyncOverlay(); render();
      if(devState.panelOpen) devFetchComments(true);
      return; }
    if(t.closest("[data-dev-panel-close]")){
      devState.panelOpen=false; devSyncOverlay(); render();
      return; }
    if(t.closest("[data-dev-refresh]")){
      devFetchComments(true); return; }
    if(t.closest("[data-dev-pin]")){
      devState.panelOpen=true;
      devSyncOverlay(); render();
      devFetchComments(true);
      return; }
    if(t.closest("[data-dev-close]")){
      devCloseComposer(); return; }
    const kindBtn=t.closest("[data-dev-kind]");
    if(kindBtn){
      devState.kind=kindBtn.dataset.devKind;
      const ta=document.getElementById("dev-composer-body");
      if(ta) devState.draft=ta.value;
      devState.renderedComposerId=0; devSyncOverlay();
      return; }
    if(t.closest("[data-dev-dispatch]")){
      devDispatch(); return; }
    const route=parseRoute();
    const commentBtn=t.closest("[data-dev-comment]");
    if(commentBtn){
      const unit=commentBtn.closest(".layout-unit");
      devOpenComposer(devUnitContext(unit,route,"edit",null));
      return; }
    const plusBtn=t.closest("[data-dev-plus]");
    if(plusBtn){
      const unit=plusBtn.closest(".layout-unit");
      const key=unit?unit.dataset.layoutKey:"";
      devOpenComposer(devUnitContext(unit,route,
        "new_section","after:"+key));
      return; }
    if(t.closest("[data-dev-plus-end]")){
      devOpenComposer({kind:"new_section",
        route:layoutRouteKey(route),page:route.page,
        layout_key:null,parent_key:null,
        section_title:"End of page",anchor:"end_of_page",
        context:devCaptureContext(
          document.querySelector("main"),route)});
      return; }
    if(t.closest("[data-dev-page-comment]")){
      devOpenComposer({kind:"edit",
        route:layoutRouteKey(route),page:route.page,
        layout_key:null,parent_key:null,
        section_title:"This page",anchor:null,
        context:devCaptureContext(
          document.querySelector("main"),route)});
      return; }
    if(t.closest("[data-dev-new-page]")){
      devOpenComposer({kind:"new_page",route:null,
        page:null,layout_key:null,parent_key:null,
        section_title:"New page",anchor:null,
        context:devCaptureContext(null,route)});
      return; }
    const jump=t.closest("[data-dev-jump]");
    if(jump){
      const key=jump.dataset.devJump;
      const c=devState.comments.find(x=>
        (x.comment_key||x.board_task_key)===key);
      if(c&&c.route&&c.route!=="new-page"){
        devState.highlightKey=c.layout_key||null;
        devState.panelOpen=false;
        const target="#/"+c.route;
        if(location.hash!==target) location.hash=target;
        else render();
        devSyncOverlay();
      }else if(c){
        toast("New page proposal — tracked in this panel "
          +"until Adiba plans it.","info","Developer comment"); }
      return; }
  }); }
if(typeof document!=="undefined") init();
if(typeof module!=="undefined" && module.exports){
  Object.assign(module.exports,{NAV,NAV_SECTIONS,pinnedNav,togglePin,
    pinSpan,sidebarNavHtml,sidebarProjectCounts,projectAggFor,
    mobileAppHead,pushCardHtml,pushState,urlB64ToUint8,restToggleHtml,restModeApply,
    pageGoal,goalStateForTest,pageProjectsNextSteps,
    nextStepsStateForTest,nextStagePill,automationStripHtml,
    quickDispatchHtml,originBadgeHtml,automationStateForTest,
    opsFlowCard,flowStateForTest,goalDispatchHtml,
    pageLearning,loadRouteChunk,prefetchRouteChunk,
    applyRouteChunkData,routeChunkStatus,routeChunkGateHtml,
    ROUTE_CHUNKS,
    learningStateForTest,learningMergeProgress,learningSyncLabel,
    pageProblems,problemStateForTest,problemFilterEntries,problemSorted,
    pageTaskFlow,taskFlowStateForTest,taskFlowNodes,taskFlowNoteHtml,taskFlowCanvasHtml,taskFlowConnectorHtml,taskFlowLayout,taskFlowDoneDropdownHtml,taskFlowInnerView,taskFlowInnerZoom,taskFlowInnerGeom,
    pageNextMoves,nextMovesStateForTest,nmNormalize,nmCardHtml,nmTime,setNextMovesScope,nextMovesDispatchSelected,
    NM_FIXTURE_CARDS,NM_MENTOR_FIXTURE_CARDS,
    pageAdibaKanban,adibaKanbanStateForTest,akNormalize,akStageKey,
    akSeverityKey,akCardHtml,akProblemHtml,akProblemSorted,
    akProblemsFromRegistry,AK_STAGES,AK_FIXTURE_TASKS,
    AK_FIXTURE_PROBLEMS,
    pageMentorDiscovery,
    mentorDiscoveryTotal,mentorDiscoveryRanked,mentorDiscoveryMain,
    mentorDiscoveryCloned,mentorDiscoveryIsCloned,
    mentorDiscoveryStateForTest,
    mentorDiscoveryCandidates,mentorDiscoverySyncFromServer,
    payloadSignature,
    parseAnimatedNumber,formatAnimatedNumber,
    numberMotionDuration,numberMotionValueAt,
    numberMotionAdvance,numberMotionValueElapsed,homeFold,homeFoldCounts,
    homeFoldStateForTest,
    NUMBER_MOTION_SELECTOR,
    pageStrategyDiscovery,strategyDiscoveryCardHtml,
    strategyDiscoveryRanked,strategyDiscoveryStateForTest,
    strategyDiscoverySyncFromServer,discoveryToggleHtml,
    pageRepoDiscovery,repoDiscoveryCardHtml,repoDiscoveryRanked,
    repoDiscoveryStateForTest,repoDiscoverySyncFromServer,
    layoutSlug,layoutOrderApply,layoutCtlHtml,
    layoutDragInsertionIndex,layoutGridSpan,
    layoutArchiveToggle,layoutMergeArchivedOrder,layoutIsDesktop,
    layoutApply,layoutSaveFromDom,layoutRoutePrefs,
    mentorStageCardsHtml,mentorStageStates,MENTOR_STAGE_DEFS,
    mentorLedgerFor,mentorLedgerAge,
    mentorStageFrontierKey,mentorStageWireFraction,
    mentorStageReady,MENTOR_STAGE_PHOTOS,
    dailyAnalyticsData,dailyAnalyticsHtml,
    scrollRenderDecision,deltaRenderWaitMs,
    devIsOwner,devToggleHtml,devStatusInfo,devReceiptText,
    devBuildPayload,devComposerHtml,devPanelHtml,
    devPanelItemHtml,devState,DEV_KINDS,
    devPinInfo,devPinBadgeHtml,devOrphans,devPickupInfo,devOrphanHtml,
    layoutRouteKey,LAYOUT_EXCLUDE_SEL,
    state,livePaused,setLiveMode,liveOnVisibility,liveOnOnline,
    liveBadgeHtml,connBadge,loadData,startSSE,stopSSE,
    scheduleRefetch,refreshPageLoader,loadBrain,loadProblems,
    loadKpi,loadGoal,loadNextSteps,loadNextMoves,loadAdibaKanban,
    loadAccess,loadPerformance,loadTaskFlow,densitySyncFromServer,
    kanbanModeSyncFromServer,overviewPanelSyncFromServer,
    themeSync,schedulePrefResync,bootReconnecting,connDropped,
    markChatRead,prefetchRouteChunk,pushResyncQuiet,devFetchComments,
    voiceKeyStatus,watcherStatus,pushCardHtml,
    liveStateForTest:()=>({manualOff:liveManualOff,
      autoPaused:liveAutoPaused,paused:livePaused(),
      hasSse:!!sse,conn:state.conn,dataStale:state.dataStale})});
  /* Lazy chunk data getter: chunk load hole export-eo live data
     (Node test applyRouteChunkData diye chunk load kore). */
  const chunkGetters={};
  for(const [name,get] of [
      ["LEARNING_UPDATED",()=>LEARNING_UPDATED],
      ["LEARNING_TOPICS",()=>LEARNING_TOPICS],
      ["LEARNING_VIDEOS",()=>LEARNING_VIDEOS],
      ["LEARNING_DISCOVERIES",()=>LEARNING_DISCOVERIES],
      ["LEARNING_TRENDING",()=>LEARNING_TRENDING],
      ["LEARNING_ALL",()=>LEARNING_ALL],
      ["MENTOR_DISCOVERY_UPDATED",()=>MENTOR_DISCOVERY_UPDATED],
      ["MENTOR_DISCOVERY_DIMS",()=>MENTOR_DISCOVERY_DIMS],
      ["MENTOR_DISCOVERY_PHOTOS",()=>MENTOR_DISCOVERY_PHOTOS],
      ["MENTOR_DISCOVERY",()=>MENTOR_DISCOVERY],
      ["MENTOR_DISCOVERY_CLONED_KEYS",()=>{
        const impl=routeChunkImpl["mentor-discovery"];
        return impl?impl.MENTOR_DISCOVERY_CLONED_KEYS:[]; }]])
    chunkGetters[name]={enumerable:true,get};
  Object.defineProperties(module.exports,chunkGetters);
}
