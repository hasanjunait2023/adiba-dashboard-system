"use strict";
/* ============================================================
   Virtual Office — Phase 1 (Alex, 2026-12-05)
   Planning: teams/planning/VIRTUAL-OFFICE-PLANNING-2026-12-05.md

   LAZY BY DESIGN: this file and Three.js are loaded only when
   Alex opens #/office. Leaving the page stops the render loop
   and disposes every GPU resource — the rest of the dashboard
   never pays for the office.

   Data: the dashboard's real payload (tasks / teams / tenants /
   chain_events) handed in by dashboard.js on every SSE sync.
   No invented numbers: a team with no open task is honestly
   idle, an offshore agent with no tenant record is honestly
   "awaiting connection".

   Three.js r160 (three.module.min.js) is vendored locally —
   no CDN (CSP script-src 'self'). MIT License, Copyright
   2010-2023 three.js authors; full text in /THREE-LICENSE.txt.
   Geometry is procedural low-poly built in this file, except
   Phase 2 (2026-12-05): the CEO cabin desk set is a custom
   Blender-made glTF asset (ceo-cabin-desk.glb, our own model,
   zero license risk) loaded lazily with the vendored r160
   GLTFLoader; if it fails, the procedural desk stays.
   ============================================================ */
(function(){

const OPEN=["পাওয়া","planning","অনুমোদন-অপেক্ষা","চলছে","verification","blocked"];
const STATUS_RANK={"চলছে":0,"verification":1,"blocked":2,"planning":3,
  "অনুমোদন-অপেক্ষা":4,"পাওয়া":5,"parked":6,"সম্পন্ন":7};
const STATUS_LABEL={"চলছে":"Running","verification":"Verification",
  "blocked":"Blocked","planning":"Planning","পাওয়া":"Received",
  "অনুমোদন-অপেক্ষা":"Awaiting approval","parked":"Parked","সম্পন্ন":"Done"};
const STATUS_COLOR={"চলছে":"#2fbf71","verification":"#3d9bdc",
  "blocked":"#f04e4e","planning":"#7c5cff","পাওয়া":"#f5b301",
  "অনুমোদন-অপেক্ষা":"#ff9f43","parked":"#9aa3b2","সম্পন্ন":"#22b8a6"};
const STALE_MS=30*60*1000, DONE_CELEBRATE_MS=8*60*1000;
/* Activity (Alex 2026-12-05 upgrade): classify from real task/team text */
function activityOf(t,room){
  const x=((t&&t.title)||"")+" "+((room&&room.name)||"")+" "+((room&&room.key)||"");
  if(/trad|portfolio|market|monitor|engine|mentor-0|backtest|signal/i.test(x)&&!/youtube|transcript/i.test(x)) return "trading";
  if(/youtube|transcript|video|learning|mentor|caption/i.test(x)) return "youtube";
  if(/research|deep|thinker|analysis|paper|study/i.test(x)) return "research";
  if(/frontend|backend|dashboard|office|android|windows|software|devops|code|build|deploy/i.test(x)) return "coding";
  if(/planning|hr|coordination|ceo|owner/i.test(x)) return "planning";
  return "working";
}
const ACT_LABEL={trading:"📈 Trading monitoring",youtube:"▶ YouTube · transcript/learning",
  research:"🔍 Research",coding:"💻 Building",planning:"🧭 Planning",working:"⚙ Working"};
const ACT_COLOR={trading:"#2fbf71",youtube:"#f04e4e",research:"#f5b301",
  coding:"#3d9bdc",planning:"#f06292",working:"#22b8a6"};
const MAX_WORKERS=4;              /* avatars per room (+ manager) */
const RM=window.matchMedia&&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function esc(s){return String(s==null?"":s).replace(/[&<>\"']/g,c=>(
  {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function num(v){const n=parseFloat(v);return isNaN(n)?0:n;}
function hash(s){let h=2166136261;const str=String(s||"");
  for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);}
  return (h>>>0)/4294967295;}
function ago(iso){if(!iso)return "—";
  const t=new Date(iso).getTime();if(isNaN(t))return "—";
  const s=Math.max(0,Math.floor((Date.now()-t)/1000));
  if(s<60)return s+"s ago";if(s<3600)return Math.floor(s/60)+"m ago";
  if(s<86400)return Math.floor(s/3600)+"h ago";
  return Math.floor(s/86400)+"d ago";}
function isStale(t){return ["চলছে","verification"].includes(t.status)&&
  !!t.updated_at&&!String(t.task_key||"").startsWith("stale-escalation-")&&
  (Date.now()-new Date(t.updated_at).getTime())>=STALE_MS;}
function teamNameOf(t){return (t&&(t.canonical_team||t.assignee_team))||
  "Unassigned team";}
/* Shared live stopwatch (Alex 2026-12-05 23:30, KPI step 2): the ONE
   component lives in dashboard.js (global stopwatchHtml + its single
   1s ticker, which queries the whole document incl. this detail
   card). Office only calls it — no second clock here. */
function stopwatchOf(t){
  return (typeof window!=="undefined"&&
    typeof window.stopwatchHtml==="function")
    ?window.stopwatchHtml(t):"";
}

/* Team colours: mentor/known teams fixed, rest from a curated
   palette by hash so a new team gets a stable colour. */
const TEAM_COLOR_RULES=[
  [/mentor-01|mentor 01/i,"#3d9bdc"],[/mentor-02|mentor 02/i,"#2fbf71"],
  [/mentor-03|mentor 03/i,"#ff9f43"],[/frontend|virtual-office/i,"#7c5cff"],
  [/backend|software|data-engineering/i,"#38b6c9"],
  [/devops|security/i,"#5b6b8c"],[/research|deep|thinker|conversation/i,"#f5b301"],
  [/planning|hr|ceo-office|owner-advisory/i,"#f06292"],
  [/strategy/i,"#22b8a6"],[/monitoring|qa|risk|red-team/i,"#e05260"],
  [/trading|portfolio|finance/i,"#3fae6a"],[/android|windows/i,"#4a7dd4"],
  [/agent-ecosystem|communicator/i,"#9b6dd6"],[/blocker/i,"#d97742"],
  [/mama/i,"#7a9e5f"],[/alex-owner/i,"#e8a33d"]];
const PALETTE=["#3d9bdc","#7c5cff","#f06292","#2fbf71","#ff9f43","#22b8a6",
  "#e05260","#4a7dd4","#9b6dd6","#3fae6a","#d97742","#38b6c9"];
function teamColor(key,name){
  const s=(key||"")+" "+(name||"");
  for(const [re,c] of TEAM_COLOR_RULES) if(re.test(s)) return c;
  return PALETTE[Math.floor(hash(key||name)*PALETTE.length)%PALETTE.length];
}
const SKINS=["#f2c29b","#eec39f","#e0aa7e","#d9a066","#c98a5a","#a96b42"];
const HAIRS=["#2b2118","#111111","#4a3220","#6b3a8a","#8a8f98","#3a2a1a"];

/* ---------------- module state ---------------- */
const O={
  active:false, mounting:false, THREE:null, renderer:null, scene:null,
  camera:null, raf:0, abort:null, container:null, overlay:null,
  rooms:new Map(),        /* team_key -> room record */
  avatars:new Map(),      /* avatar key -> avatar record */
  seats:[],               /* instanced furniture seat registry */
  screenMesh:null, screenSeatIndex:new Map(),
  selected:null, hoverKey:null, labelsOn:true, lastData:null, teamSignature:"",
  seenChain:new Set(), orbs:[], cam:null, camAnim:null,
  fps:0, fpsFrames:0, fpsAt:0, pixelRatio:1, mountCount:0,
  disposeCount:0, loadMs:null, firstFrameMs:null,
  ceoAsset:null, furnitureInst:null
};
window.__officeDebug=O;   /* proof harness reads fps/counts here */

window.__officeSync=function(data,active){
  O.lastData=data||O.lastData;
  if(!active){ if(O.active||O.mounting) teardown(); return; }
  if(O.active){ reattach(); syncData(O.lastData); return; }
  if(O.mounting) return;
  mount(O.lastData);
};
/* The dashboard re-renders its whole shell on every SSE sync,
   so #office-viewport is a fresh element each time. Move the
   live canvas/overlay/HUD into it — the scene, camera and
   selection survive untouched. */
function reattach(){
  const vp=document.getElementById("office-viewport");
  if(!vp||vp===O.container) return;
  O.container=vp;
  const loading=document.getElementById("office-loading");
  if(loading) loading.remove();
  if(O.renderer) vp.appendChild(O.renderer.domElement);
  if(O.overlay) vp.appendChild(O.overlay);
  if(O.tooltip) vp.appendChild(O.tooltip);
  if(O.hud) vp.appendChild(O.hud);
  resize();
}

/* ---------------- mount / teardown ---------------- */
async function mount(data){
  const vp=document.getElementById("office-viewport");
  if(!vp) return;
  O.mounting=true; O.container=vp;
  const t0=performance.now();
  try{
    if(!O.THREE) O.THREE=await import("/three.module.min.js?v=0.160.0");
  }catch(e){
    O.mounting=false;
    const el=document.getElementById("office-loading");
    if(el) el.textContent="Virtual Office could not load Three.js — "+
      "check the connection and re-enter this page.";
    return;
  }
  /* Alex may have left while the module loaded. */
  if(!document.getElementById("office-viewport")||
     !location.hash.startsWith("#/office")){ O.mounting=false; return; }
  O.loadMs=Math.round(performance.now()-t0);
  const loading=document.getElementById("office-loading");
  if(loading) loading.remove();
  buildScene(data);
  loadCeoAsset();
  O.active=true; O.mounting=false; O.mountCount++;
  O.firstFrameMs=null;
  startLoop();
}
function teardown(){
  O.active=false; O.mounting=false;
  if(O.raf) cancelAnimationFrame(O.raf);
  O.raf=0;
  if(O.abort) O.abort.abort();
  O.abort=null;
  if(O.scene){
    const geos=new Set(), mats=new Set();
    O.scene.traverse(obj=>{
      if(obj.geometry) geos.add(obj.geometry);
      if(obj.material){ (Array.isArray(obj.material)?obj.material:
        [obj.material]).forEach(m=>{ mats.add(m);
          if(m.map) m.map.dispose(); }); }
    });
    geos.forEach(g=>g.dispose());
    mats.forEach(m=>m.dispose());
  }
  if(O.renderer){
    O.renderer.dispose();
    if(O.renderer.domElement&&O.renderer.domElement.parentNode)
      O.renderer.domElement.parentNode.removeChild(O.renderer.domElement);
    if(O.renderer.forceContextLoss) O.renderer.forceContextLoss();
  }
  if(O.overlay&&O.overlay.parentNode)
    O.overlay.parentNode.removeChild(O.overlay);
  if(O.hud&&O.hud.parentNode) O.hud.parentNode.removeChild(O.hud);
  O.hud=null; GEO=null; O.tooltip=null; O.restingSign=null;
  O.renderer=null; O.scene=null; O.camera=null; O.overlay=null;
  O.rooms.clear(); O.avatars.clear(); O.seats=[]; O.orbs=[];
  O.screenMesh=null; O.screenSeatIndex.clear(); O.selected=null;
  O.hoverKey=null;
  O.ceoAsset=null; O.furnitureInst=null; O.roomGlow=null; O.glowRooms=null;
  O.teamSignature=""; O.disposeCount++;
}

/* ---------------- layout ----------------
   Dollhouse floor plan: central plaza (Owner corner, CEO cabin,
   Mama advisory office, lounge + big screen), team rooms in a
   grid around it, offshore island to the south-east. Room size
   13x10, cell 15x12. Deterministic from the team registry. */
const ROOM_W=13, ROOM_D=10, CELL_W=15, CELL_D=12;
function computeLayout(teams){
  const special={}; const regular=[];
  for(const tm of teams){
    if(tm.team_key==="alex-owner") special.owner=tm;
    else if(tm.team_key==="mama-advisory") special.mama=tm;
    else if(tm.team_key==="ceo-office") special.ceoOffice=tm;
    else regular.push(tm);
  }
  const n=Math.max(regular.length,1);
  let cols=Math.max(4,Math.ceil(Math.sqrt(n*1.55)));
  let rows=Math.ceil((n+4)/cols);
  while(cols*rows<n+4) rows++;
  const gridW=cols*CELL_W, gridD=rows*CELL_D;
  const plazaCol=Math.floor((cols-2)/2), plazaRow=Math.floor((rows-2)/2);
  const cellCenter=(c,r)=>({x:-gridW/2+CELL_W*(c+0.5),
                            z:-gridD/2+CELL_D*(r+0.5)});
  const rooms=[]; let idx=0;
  for(let r=0;r<rows;r++) for(let c=0;c<cols;c++){
    if(c>=plazaCol&&c<plazaCol+2&&r>=plazaRow&&r<plazaRow+2) continue;
    if(idx>=regular.length) break;
    const tm=regular[idx++], ctr=cellCenter(c,r);
    rooms.push({key:tm.team_key,name:tm.name,kind:tm.kind||"",
      x:ctr.x,z:ctr.z,w:ROOM_W,d:ROOM_D,color:teamColor(tm.team_key,tm.name),
      team:tm});
  }
  const plazaC={x:-gridW/2+CELL_W*(plazaCol+1),
                z:-gridD/2+CELL_D*(plazaRow+1)};
  /* Plaza buildings: north row Owner | CEO | Mama, lounge south. */
  const plaza={x:plazaC.x,z:plazaC.z,w:CELL_W*2,d:CELL_D*2};
  const buildings=[
    {key:"__owner",name:"Owner — Alex",role:"owner",
     x:plaza.x-9.8,z:plaza.z-6.2,w:9.2,d:9.6,color:"#e8a33d",
     team:special.owner||null},
    {key:"__ceo",name:"CEO Cabin — Adiba",role:"ceo",
     x:plaza.x,z:plaza.z-6.2,w:9.6,d:9.6,color:"#3d6b9b",
     team:special.ceoOffice||null},
    {key:"__mama",name:"Mama — Advisory",role:"mama",
     x:plaza.x+9.8,z:plaza.z-6.2,w:9.2,d:9.6,color:"#7a9e5f",
     team:special.mama||null}];
  const offshore={x:gridW/2-13,z:gridD/2+11,w:27,d:11};
  const resting={x:-gridW/2+15,z:gridD/2+11,w:29,d:11};
  return {rooms,plaza,buildings,offshore,resting,gridW,gridD,
    bounds:{minX:-gridW/2-4,maxX:gridW/2+4,
            minZ:-gridD/2-4,maxZ:offshore.z+offshore.d/2+5}};
}
/* Seat plan inside a room (local coords, +z = south/front).
   Manager north facing the team; workers face north monitors. */
function seatPlan(room){
  const hw=room.w/2, hd=room.d/2;
  return {
    manager:{x:room.x,z:room.z-hd+1.7,seatZ:room.z-hd+0.85,face:0},
    workers:[[-3.1,-0.7],[3.1,-0.7],[-3.1,2.5],[3.1,2.5]].map(([dx,dz])=>({
      x:room.x+dx*(room.w/ROOM_W),z:room.z+dz*(room.d/ROOM_D),
      seatZ:room.z+dz*(room.d/ROOM_D)+0.95,face:Math.PI})),
    report:{x:room.x,z:room.z-hd+3.1,face:Math.PI},
    wander:[[-hw+1.6,hd-1.2],[hw-1.6,hd-1.2],[0,hd-1.0],
            [-hw+1.4,0.8],[hw-1.4,0.8]].map(([dx,dz])=>(
            {x:room.x+dx,z:room.z+dz}))
  };
}

/* ---------------- scene build ---------------- */
function buildScene(data){
  const THREE=O.THREE, vp=O.container;
  const dark=document.documentElement.dataset.mode==="dark";
  const blackTheme=document.documentElement.dataset.theme==="black"&&dark;
  O.renderer=new THREE.WebGLRenderer({antialias:true,powerPreference:"high-performance"});
  O.pixelRatio=Math.min(window.devicePixelRatio||1,2);
  O.renderer.setPixelRatio(O.pixelRatio);
  O.renderer.outputColorSpace=THREE.SRGBColorSpace;
  O.renderer.domElement.className="office-canvas";
  O.renderer.domElement.setAttribute("aria-label",
    "3D virtual office. Drag to pan, scroll to zoom, click a person for details.");
  vp.appendChild(O.renderer.domElement);
  O.tooltip=document.createElement("div");
  O.tooltip.className="office-tooltip"; O.tooltip.style.display="none";
  O.overlay=document.createElement("div");
  O.overlay.className="office-overlay";
  vp.appendChild(O.overlay);
  vp.appendChild(O.tooltip);
  buildHud();

  O.scene=new THREE.Scene();
  O.scene.background=new THREE.Color(blackTheme?0x0b0c0e:dark?0x0b1633:0xdcecfb);
  O.scene.fog=new THREE.Fog(blackTheme?0x0b0c0e:dark?0x0b1633:0xdcecfb,230,560);
  O.camera=new THREE.PerspectiveCamera(46,1,0.1,600);
  const hemi=new THREE.HemisphereLight(0xffffff,dark?0x22335e:0xbcd7f2,1.05);
  O.scene.add(hemi);
  const sun=new THREE.DirectionalLight(0xfff2dd,1.9);
  sun.position.set(60,90,35); O.scene.add(sun);
  const fill=new THREE.DirectionalLight(0xbfd9ff,0.5);
  fill.position.set(-50,60,-40); O.scene.add(fill);

  const teams=(data&&data.teams)||[];
  const layout=computeLayout(teams);
  O.layout=layout;
  O.teamSignature=teams.map(t=>t.team_key).join(",");
  buildEnvironment(layout,dark);
  for(const room of layout.rooms) registerRoom(room,"team");
  for(const b of layout.buildings) registerRoom(b,b.role);
  buildFurniture(layout);
  /* Blob shadows: one instanced mesh for every person. */
  O.shadowMesh=new THREE.InstancedMesh(geometries().shadow,
    new THREE.MeshBasicMaterial({color:0x1d2b4d,transparent:true,
      opacity:0.18}),240);
  O.shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  O.scene.add(O.shadowMesh);
  buildOffshore(layout);
  buildResting(layout);
  buildBigScreen(layout);

  /* Fit = the WHOLE office (Alex 2026-12-05 label fix): bounds
     include the southern Resting Room + Offshore island, which the
     old grid-only fit clipped off the bottom/right. Target is the
     bounds centre; distance covers width AND depth at this aspect
     (a narrow phone honestly zooms further out instead of cropping
     rooms off both sides). */
  const aspect=(vp.clientWidth||1200)/Math.max(1,vp.clientHeight||700);
  const b=layout.bounds, tanHalf=Math.tan(23*Math.PI/180);
  const halfW=(b.maxX-b.minX)/2, halfD=(b.maxZ-b.minZ)/2;
  /* Target sits south of bounds centre: the southern zones are
     closer to the camera and magnify, so a centred target pushed
     them off the bottom while the top sat empty (proof round 1).
     Fit distance caps at 175 — on a phone, fitting all 40 rooms
     made them unreadable; readable working rooms + pan wins. */
  O.fitTarget={x:(b.minX+b.maxX)/2,z:(b.minZ+b.maxZ)/2+6};
  O.fitDist=Math.max(72,Math.min(175,Math.max(
    halfW/(tanHalf*aspect),halfD*0.66/tanHalf)*1.18));
  O.cam={tx:O.fitTarget.x,tz:O.fitTarget.z,dist:O.fitDist,az:0,pol:0.98,
         vx:0,vz:0};
  O.camAnim=null;
  attachControls();
  resize();
  syncData(data,true);
}
function occupancyAnchor(room){
  /* Alex 2026-12-05 ~16:43: occupancy lives at one fixed place
     by the room entrance. It never follows a person or moves
     with zoom; zoom only changes how large that place looks. */
  room.signX=room.x-room.w/2+2.15;
  room.signY=1.55;
  room.signZ=room.z+room.d/2+0.72;
  return room;
}
function makeOccupancyLabel(room,extraClass){
  occupancyAnchor(room);
  const el=document.createElement("button");
  el.className="office-room-label office-occupancy-sign"+extraClass;
  el.type="button";
  el.dataset.staticOccupancy="room-entrance";
  el.setAttribute("aria-label",room.name+" occupancy sign");
  el.addEventListener("click",()=>focusRoom(room));
  O.overlay.appendChild(el);
  room.labelEl=el;
  return el;
}
function registerRoom(room,role){
  room.role=role; room.seats=seatPlan(room);
  room.labelEl=null; room.openCount=0; room.runningCount=0;
  room.overflow=0; room.doneCount=0;
  O.rooms.set(room.key,room);
  makeOccupancyLabel(room,role!=="team"?" special":"");
}
function mat(color,opts){return new O.THREE.MeshLambertMaterial(
  Object.assign({color},opts||{}));}
function box(w,h,d,color,x,y,z,parent,opts){
  const THREE=O.THREE;
  const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat(color,opts));
  m.position.set(x,y,z); (parent||O.scene).add(m); return m;
}
function buildEnvironment(layout,dark){
  const THREE=O.THREE, b=layout.bounds;
  const blackTheme=document.documentElement.dataset.theme==="black"&&dark;
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(700,700),
    mat(blackTheme?0x101114:dark?0x12224d:0xcfe4f7));
  ground.rotation.x=-Math.PI/2; ground.position.y=-0.32;
  O.scene.add(ground);
  /* Main floor slab + plaza carpet + corridor tint */
  box(layout.gridW+3,0.32,layout.gridD+3,blackTheme?0x15161a:dark?0x1a2c58:0xf4f8fd,
      0,-0.16,0);
  box(layout.plaza.w-0.6,0.1,layout.plaza.d-0.6,blackTheme?0x1b1c21:dark?0x243a75:0xdcecfb,
      layout.plaza.x,0.03,layout.plaza.z);
  /* Room floors + walls (instanced where repeated) */
  const allRooms=[...layout.rooms,...layout.buildings];
  const floorGeo=new THREE.BoxGeometry(1,0.12,1);
  const floors=new THREE.InstancedMesh(floorGeo,
    new THREE.MeshLambertMaterial({color:0xffffff}),allRooms.length);
  const wallGeo=new THREE.BoxGeometry(1,1,1);
  const walls=new THREE.InstancedMesh(wallGeo,
    new THREE.MeshLambertMaterial({color:0xffffff}),allRooms.length*3);
  const glass=new THREE.InstancedMesh(wallGeo,
    new THREE.MeshLambertMaterial({color:0x9fd0f2,transparent:true,
      opacity:0.32}),allRooms.length*2);
  /* Fixed occupancy signs, instanced: board + colour stripe + posts */
  const signBoards=new THREE.InstancedMesh(wallGeo,
    new THREE.MeshLambertMaterial({color:0xffffff}),allRooms.length);
  const signStripes=new THREE.InstancedMesh(wallGeo,
    new THREE.MeshLambertMaterial({color:0xffffff}),allRooms.length);
  const signPosts=new THREE.InstancedMesh(wallGeo,
    mat(0x7a6a55),allRooms.length*2);
  /* Working-room lighting (Alex 2026-12-05 ~16:57): one instanced
     additive glow per room — floor wash + light bar on the north
     wall. Idle rooms are black (= invisible with additive blending);
     a working room pulses green so Alex sees at a glance where
     work is happening. One extra draw call for every room. */
  const roomGlow=new THREE.InstancedMesh(wallGeo,
    new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,
      opacity:0.68,blending:THREE.AdditiveBlending,depthWrite:false}),
    allRooms.length*2);
  O.roomGlow=roomGlow; O.glowRooms=allRooms;
  const M=new THREE.Matrix4(),Q=new THREE.Quaternion(),
        S=new THREE.Vector3(),P=new THREE.Vector3(),C=new THREE.Color();
  let wi=0,gi=0;
  allRooms.forEach((room,i)=>{
    const tint=new THREE.Color(room.color).lerp(
      new THREE.Color(dark?0x1c2c55:0xffffff),dark?0.72:0.86);
    P.set(room.x,0.06,room.z); S.set(room.w,1,room.d);
    M.compose(P,Q,S); floors.setMatrixAt(i,M); floors.setColorAt(i,tint);
    const wallC=new THREE.Color(room.color).lerp(
      new THREE.Color(dark?0x2a3d75:0xffffff),dark?0.55:0.62);
    const hw=room.w/2,hd=room.d/2,H=2.7;
    const wall=(x,z,sx,sz,h)=>{
      P.set(x,h/2,z);S.set(sx,h,sz);M.compose(P,Q,S);
      walls.setMatrixAt(wi,M);walls.setColorAt(wi,wallC);wi++;};
    wall(room.x,room.z-hd,room.w,0.28,H);                    /* north */
    wall(room.x-hw,room.z,0.28,room.d,H);                    /* west */
    wall(room.x+hw,room.z,0.28,room.d,H);                    /* east */
    /* south glass with a door gap in the middle */
    const seg=(room.w-2.2)/2;
    [[room.x-hw+seg/2],[room.x+hw-seg/2]].forEach(([x])=>{
      P.set(x,0.55,room.z+hd);S.set(seg,1.1,0.16);M.compose(P,Q,S);
      glass.setMatrixAt(gi,M);gi++;});
    /* colour stripe on the north wall = team identity */
    box(room.w,0.34,0.34,new THREE.Color(room.color).getHex(),
        room.x,H+0.05,room.z-hd);
    /* Fixed occupancy sign by the entrance (HTML text sits on
       this exact board; neither moves when Alex zooms). */
    occupancyAnchor(room);
    P.set(room.signX,1.08,room.signZ); S.set(3.7,0.92,0.18);
    M.compose(P,Q,S); signBoards.setMatrixAt(i,M);
    P.set(room.signX,1.58,room.signZ); S.set(3.7,0.16,0.2);
    M.compose(P,Q,S); signStripes.setMatrixAt(i,M);
    signStripes.setColorAt(i,new THREE.Color(room.color));
    [-1.45,1.45].forEach((dx,j)=>{
      P.set(room.signX+dx,0.36,room.signZ); S.set(0.16,0.72,0.16);
      M.compose(P,Q,S); signPosts.setMatrixAt(i*2+j,M);});
    room.glowIndex=i;
    P.set(room.x,0.2,room.z); S.set(room.w-0.3,0.07,room.d-0.3);
    M.compose(P,Q,S); roomGlow.setMatrixAt(i*2,M);
    roomGlow.setColorAt(i*2,new THREE.Color(0x000000));
    P.set(room.x,2.98,room.z-hd); S.set(room.w,0.26,0.3);
    M.compose(P,Q,S); roomGlow.setMatrixAt(i*2+1,M);
    roomGlow.setColorAt(i*2+1,new THREE.Color(0x000000));
  });
  floors.instanceMatrix.needsUpdate=true;
  walls.instanceMatrix.needsUpdate=true;
  glass.instanceMatrix.needsUpdate=true;
  signBoards.instanceMatrix.needsUpdate=true;
  signStripes.instanceMatrix.needsUpdate=true;
  if(signStripes.instanceColor) signStripes.instanceColor.needsUpdate=true;
  signPosts.instanceMatrix.needsUpdate=true;
  roomGlow.instanceMatrix.needsUpdate=true;
  if(roomGlow.instanceColor) roomGlow.instanceColor.needsUpdate=true;
  O.scene.add(floors,walls,glass,signBoards,signStripes,signPosts,roomGlow);
  /* Plaza cabins get a partial roof slab so CEO/Owner/Mama
     read as distinct cabins from the wide view. */
  for(const b of layout.buildings)
    box(b.w+0.5,0.22,b.d*0.52,new THREE.Color(b.color).getHex(),
        b.x,3.05,b.z-b.d*0.24);
  /* Lounge: sofas, meeting table, plants in the plaza south */
  const pz=layout.plaza.z+6.4,px=layout.plaza.x;
  box(7.5,0.5,2.6,0x8a6a4a,px,0.45,pz);                       /* table */
  box(7.9,0.16,3.0,0xa9825e,px,0.78,pz);
  [[-2.6,-2.1],[0,-2.1],[2.6,-2.1],[-2.6,2.1],[0,2.1],[2.6,2.1]]
    .forEach(([dx,dz])=>box(1.15,0.55,1.15,0x5b8fd6,px+dx,0.42,pz+dz));
  [[-11.5,3.4],[11.5,3.4],[-11.5,9.6],[11.5,9.6]].forEach(([dx,dz])=>{
    box(3.4,0.75,1.3,0x7c5cff,px+dx,0.5,layout.plaza.z+dz);
    box(3.4,0.85,0.35,0x6a4ae0,px+dx,0.95,layout.plaza.z+dz+0.55);});
}

/* Furniture is instanced across every room: one draw call per
   part type. Monitor screens carry per-instance colour so a
   running desk glows green, blocked red, idle grey. */
function buildFurniture(layout){
  const THREE=O.THREE;
  const desks=[];   /* {x,z,face,roomKey,seatId} */
  const addDesk=(room,seat,seatId)=>desks.push(
    {x:seat.x,z:seat.z,face:seat.face,roomKey:room.key,seatId});
  for(const room of layout.rooms){
    addDesk(room,room.seats.manager,room.key+":mgr");
    room.seats.workers.forEach((s,i)=>addDesk(room,s,room.key+":w"+i));
  }
  for(const b of layout.buildings){
    addDesk(b,b.seats.manager,b.key+":mgr");
    addDesk(b,b.seats.workers[0],b.key+":w0");
    addDesk(b,b.seats.workers[1],b.key+":w1");
  }
  O.seats=desks;
  const n=desks.length;
  const parts={
    top:[new THREE.BoxGeometry(2.5,0.14,1.15),0xe8dcc8],
    leg:[new THREE.BoxGeometry(0.14,0.78,0.95),0x9a8a72],
    monitor:[new THREE.BoxGeometry(1.25,0.78,0.08),0x2b3446],
    chairSeat:[new THREE.BoxGeometry(0.85,0.14,0.8),0x46536e],
    chairBack:[new THREE.BoxGeometry(0.85,0.95,0.13),0x39465e],
    pot:[new THREE.CylinderGeometry(0.34,0.27,0.55,8),0xc47b58],
    leaf:[new THREE.IcosahedronGeometry(0.62,0),0x3fae6a]
  };
  const inst={};
  for(const [name,[geo,color]] of Object.entries(parts)){
    const count=name==="leg"?n*2:(name==="pot"||name==="leaf")?
      layout.rooms.length*2+8:n;
    inst[name]=new THREE.InstancedMesh(geo,mat(color),count);
    O.scene.add(inst[name]);
  }
  O.screenMesh=new THREE.InstancedMesh(
    new THREE.BoxGeometry(1.12,0.65,0.03),
    new THREE.MeshBasicMaterial({color:0xffffff}),n);
  O.scene.add(O.screenMesh);
  const M=new THREE.Matrix4(),Q=new THREE.Quaternion(),
        E=new THREE.Euler(),S=new THREE.Vector3(1,1,1),
        P=new THREE.Vector3(),C=new THREE.Color(0x39465e);
  const set=(mesh,i,x,y,z,ry)=>{
    E.set(0,ry||0,0);Q.setFromEuler(E);P.set(x,y,z);
    M.compose(P,Q,S);mesh.setMatrixAt(i,M);};
  desks.forEach((d,i)=>{
    const fx=Math.sin(d.face),fz=Math.cos(d.face); /* facing dir */
    const rx=Math.cos(d.face),rz=-Math.sin(d.face);
    set(inst.top,i,d.x,0.82,d.z,d.face);
    set(inst.leg,i*2,d.x-rx*1.05,0.39,d.z-rz*1.05,d.face);
    set(inst.leg,i*2+1,d.x+rx*1.05,0.39,d.z+rz*1.05,d.face);
    set(inst.monitor,i,d.x+fx*0.32,1.32,d.z+fz*0.32,d.face);
    set(O.screenMesh,i,d.x+fx*0.26,1.32,d.z+fz*0.26,d.face);
    O.screenMesh.setColorAt(i,C);
    O.screenSeatIndex.set(d.seatId,i);
    const cx=d.x-fx*1.05,cz=d.z-fz*1.05;
    set(inst.chairSeat,i,cx,0.52,cz,d.face);
    set(inst.chairBack,i,cx-fx*0.42,1.02,cz-fz*0.42,d.face);
  });
  /* Plants: room corners + plaza */
  const plantSpots=[];
  for(const room of layout.rooms){
    plantSpots.push([room.x-room.w/2+0.9,room.z-room.d/2+0.9]);
    plantSpots.push([room.x+room.w/2-0.9,room.z+room.d/2-0.9]);
  }
  [[-13.5,-10],[13.5,-10],[-13.5,10.5],[13.5,10.5],
   [-6,10.8],[6,10.8],[-13.5,0],[13.5,0]].forEach(([dx,dz])=>
    plantSpots.push([layout.plaza.x+dx,layout.plaza.z+dz]));
  plantSpots.forEach(([x,z],i)=>{
    set(inst.pot,i,x,0.28,z,0);
    set(inst.leaf,i,x,1.25,z,hash(x+","+z)*3);
  });
  O.furnitureInst=inst;   /* Phase 2 CEO-desk swap hides instances */
  for(const mesh of Object.values(inst)) mesh.instanceMatrix.needsUpdate=true;
  O.screenMesh.instanceMatrix.needsUpdate=true;
  if(O.screenMesh.instanceColor) O.screenMesh.instanceColor.needsUpdate=true;
}
function setScreen(seatId,colorHex){
  if(!O.screenMesh) return;
  const i=O.screenSeatIndex.get(seatId);
  if(i==null) return;
  O.screenMesh.setColorAt(i,new O.THREE.Color(colorHex));
  if(O.screenMesh.instanceColor) O.screenMesh.instanceColor.needsUpdate=true;
}
/* Phase 2 (2026-12-05): custom Blender glTF CEO desk set replaces
   the procedural CEO-cabin desk. Lazy: loader + GLB fetch only on
   #/office mount. Any failure leaves the procedural desk in place
   (honest fallback, recorded on O.ceoAsset for the proof harness).
   Blender asset: chair at glTF +z, monitors at -z, so the group
   rotates face+PI to put the chair behind the desk. */
async function loadCeoAsset(){
  const scene=O.scene;
  O.ceoAsset={state:"loading"};
  try{
    const {GLTFLoader}=await import("/gltf-loader.js?v=0.160.0");
    const gltf=await new GLTFLoader().loadAsync(
      "/ceo-cabin-desk.glb?v=20261205");
    if(O.scene!==scene||!O.active&&!O.mounting){
      gltf.scene.traverse(o=>{ if(o.geometry) o.geometry.dispose();
        if(o.material) o.material.dispose(); });
      return;
    }
    const i=O.seats.findIndex(d=>d.seatId==="__ceo:mgr");
    if(i<0) throw new Error("CEO seat not found");
    const desk=O.seats[i], THREE=O.THREE, inst=O.furnitureInst;
    const zero=new THREE.Matrix4().makeScale(0,0,0);
    for(const name of ["top","monitor","chairSeat","chairBack"])
      inst[name].setMatrixAt(i,zero);
    inst.leg.setMatrixAt(i*2,zero);
    inst.leg.setMatrixAt(i*2+1,zero);
    O.screenMesh.setMatrixAt(i,zero);
    for(const name of ["top","leg","monitor","chairSeat","chairBack"])
      inst[name].instanceMatrix.needsUpdate=true;
    O.screenMesh.instanceMatrix.needsUpdate=true;
    const g=gltf.scene;
    g.position.set(desk.x,0.12,desk.z+0.35);
    g.rotation.y=desk.face+Math.PI;
    let meshes=0;
    g.traverse(o=>{ if(o.isMesh) meshes++; });
    scene.add(g);
    O.ceoAsset={state:"loaded",meshes,seatId:desk.seatId};
  }catch(e){
    O.ceoAsset={state:"fallback-procedural",
      error:String(e&&e.message||e)};
  }
}
/* Offshore island: Hermes, News Agent, Brother (read-only).
   Honest state from the tenants payload; no fake activity. */
const OFFSHORE=[
  {key:"hermes",name:"Hermes",match:/hermes/i,color:"#38b6c9"},
  {key:"news",name:"News Agent",match:/news/i,color:"#f5b301"},
  {key:"brother",name:"Brother's Agent",match:/brother/i,color:"#9b6dd6",
   badge:"READ-ONLY"}];
function buildOffshore(layout){
  const THREE=O.THREE, isl=layout.offshore;
  const water=new THREE.Mesh(new THREE.PlaneGeometry(isl.w+26,isl.d+18),
    mat(0x7cc4ff,{transparent:true,opacity:0.75}));
  water.rotation.x=-Math.PI/2;
  water.position.set(isl.x,-0.22,isl.z); O.scene.add(water);
  box(isl.w,0.5,isl.d,0xf2e3c2,isl.x,0.02,isl.z);            /* sand */
  box(isl.w-2.4,0.16,isl.d-2.4,0xfbf4e2,isl.x,0.32,isl.z);  /* deck */
  /* bridge from the main floor */
  const bridgeZ0=layout.gridD/2+1.5, bridgeZ1=isl.z-isl.d/2;
  for(let z=bridgeZ0;z<bridgeZ1;z+=1.15)
    box(3.2,0.18,0.95,0xa9825e,isl.x-isl.w/2+4,0.12,z);
  /* palms */
  [[-isl.w/2+1.6,-isl.d/2+1.6],[isl.w/2-1.6,-isl.d/2+1.6],
   [-isl.w/2+1.6,isl.d/2-1.6],[isl.w/2-1.6,isl.d/2-1.6]].forEach(([dx,dz])=>{
    const trunk=new THREE.Mesh(
      new THREE.CylinderGeometry(0.16,0.24,3.4,7),mat(0x9a7a52));
    trunk.position.set(isl.x+dx,1.9,isl.z+dz);
    trunk.rotation.z=dx>0?-0.14:0.14; O.scene.add(trunk);
    const crown=new THREE.Mesh(new THREE.IcosahedronGeometry(1.35,0),
      mat(0x2fbf71));
    crown.position.set(isl.x+dx+(dx>0?-0.45:0.45),3.9,isl.z+dz);
    crown.scale.y=0.62; O.scene.add(crown);
  });
  OFFSHORE.forEach((agent,i)=>{
    const x=isl.x+(i-1)*8.2, z=isl.z-0.6;
    const room={key:"__offshore_"+agent.key,name:agent.name,role:"offshore",
      x,z,w:7.6,d:7.6,color:agent.color,agent,team:null,
      seats:{manager:{x,z:z-1.2,seatZ:z-2.05,face:0},
             workers:[],report:{x,z:z+1.2,face:Math.PI},
             wander:[{x:x-2.4,z:z+2.6},{x:x+2.4,z:z+2.6},{x,z:z+3.1}]}};
    room.labelEl=null;room.openCount=0;room.runningCount=0;
    room.overflow=0;room.doneCount=0;
    O.rooms.set(room.key,room);
    makeOccupancyLabel(room," offshore");
    box(3.7,0.92,0.18,0xffffff,room.signX,1.08,room.signZ);
    box(3.7,0.16,0.2,new THREE.Color(agent.color).getHex(),
        room.signX,1.58,room.signZ);
    /* cabana: posts + roof, desk + monitor */
    [[-3.2,-3.2],[3.2,-3.2],[-3.2,3.2],[3.2,3.2]].forEach(([dx,dz])=>
      box(0.22,4.1,0.22,0x9a7a52,x+dx,2.35,z+dz));
    const roof=new THREE.Mesh(new THREE.ConeGeometry(4.7,1.6,4),
      mat(new THREE.Color(agent.color).getHex()));
    roof.position.set(x,5.1,z); roof.rotation.y=Math.PI/4;
    roof.scale.set(1,1,0.82); O.scene.add(roof);
    box(2.5,0.14,1.15,0xe8dcc8,x,0.95,z-1.2);
    box(1.25,0.78,0.08,0x2b3446,x,1.45,z-0.88);
    box(0.85,0.14,0.8,0x46536e,x,0.65,z-2.25);
    box(0.85,0.95,0.13,0x39465e,x,1.15,z-2.67);
  });
  const sign=document.createElement("div");
  sign.className="office-zone-sign";
  sign.textContent="OFFSHORE ZONE";
  O.overlay.appendChild(sign);
  O.offshoreSign={el:sign,x:isl.x,z:isl.z-isl.d/2-1.4};
}
/* Big Resting Room (Alex upgrade): idle teammates rest here,
   working people stay inside their team room. */
function buildResting(layout){
  const r=layout.resting; if(!r) return;
  box(r.w,0.5,r.d,0xffe3c2,r.x,0.02,r.z);
  box(r.w-2,0.16,r.d-2,0xfff6e8,r.x,0.32,r.z);
  for(let i=0;i<6;i++){ const x=r.x-r.w/2+3.2+i*4.6;
    box(3.6,0.75,1.5,0xf06292,x,0.75,r.z-2.6);
    box(3.6,1.0,0.4,0xd94f83,x,1.25,r.z-3.35);
    box(3.6,0.75,1.5,0x7c5cff,x,0.75,r.z+2.6);
    box(3.6,1.0,0.4,0x6a4ae0,x,1.25,r.z+3.35); }
  [[-r.w/2+1.4,-r.d/2+1.4],[r.w/2-1.4,-r.d/2+1.4],
   [-r.w/2+1.4,r.d/2-1.4],[r.w/2-1.4,r.d/2-1.4]].forEach(([dx,dz])=>{
    box(0.8,1.1,0.8,0xc47b58,r.x+dx,0.85,r.z+dz);
    const leaf=new O.THREE.Mesh(new O.THREE.IcosahedronGeometry(0.85,0),mat(0x3fae6a));
    leaf.position.set(r.x+dx,2.1,r.z+dz); O.scene.add(leaf); });
  const sign=document.createElement("div");
  sign.className="office-zone-sign resting-sign";
  sign.textContent="RESTING ROOM";
  O.overlay.appendChild(sign);
  O.restingSign={el:sign,x:r.x,z:r.z-r.d/2-1.2};
  const room={key:"__resting",name:"Resting Room",role:"resting",
    x:r.x,z:r.z,w:r.w,d:r.d,color:"#f06292",team:null,
    seats:{manager:{x:r.x,z:r.z,seatZ:r.z,face:0},workers:[],
      report:{x:r.x,z:r.z,face:0},
      wander:[{x:r.x-8,z:r.z},{x:r.x+8,z:r.z},{x:r.x,z:r.z+1}]}};
  room.labelEl=null;room.openCount=0;room.runningCount=0;
  room.overflow=0;room.doneCount=0;room.restingCount=0;
  O.rooms.set(room.key,room);
  makeOccupancyLabel(room," resting");
  box(3.7,0.92,0.18,0xffffff,room.signX,1.08,room.signZ);
  box(3.7,0.16,0.2,0xf06292,room.signX,1.58,room.signZ);
}
function restingSpot(i){
  const r=O.layout.resting, col=i%6, row=Math.floor(i/6)%2;
  return {x:r.x-r.w/2+3.2+col*4.6,z:r.z+(row?1.55:-1.55),
          face:row?Math.PI:0};
}
/* Plaza big screen: live company numbers on a canvas texture,
   redrawn only when the payload changes. */
function buildBigScreen(layout){
  const THREE=O.THREE;
  const canvas=document.createElement("canvas");
  canvas.width=512; canvas.height=256;
  O.screenCanvas=canvas;
  const tex=new THREE.CanvasTexture(canvas);
  tex.colorSpace=THREE.SRGBColorSpace;
  const frame=box(11.4,5.6,0.35,0x1d2b4d,layout.plaza.x,6.6,
                  layout.plaza.z-11.6);
  const screen=new THREE.Mesh(new THREE.PlaneGeometry(10.8,5.1),
    new THREE.MeshBasicMaterial({map:tex}));
  screen.position.set(layout.plaza.x,6.6,layout.plaza.z-11.4);
  O.scene.add(screen);
  box(0.4,4.2,0.4,0x39465e,layout.plaza.x-4.6,2.1,layout.plaza.z-11.6);
  box(0.4,4.2,0.4,0x39465e,layout.plaza.x+4.6,2.1,layout.plaza.z-11.6);
  O.bigScreenTex=tex;
}
function drawBigScreen(data,counts){
  if(!O.screenCanvas) return;
  const ctx=O.screenCanvas.getContext("2d");
  const g=ctx.createLinearGradient(0,0,512,256);
  g.addColorStop(0,"#0b2a5e"); g.addColorStop(1,"#123a7d");
  ctx.fillStyle=g; ctx.fillRect(0,0,512,256);
  ctx.fillStyle="#7cc4ff"; ctx.font="700 25px system-ui,sans-serif";
  ctx.fillText("ADIBA COMMAND CENTER",26,44);
  ctx.fillStyle="#ffffff"; ctx.font="800 54px system-ui,sans-serif";
  ctx.fillText(counts.running+" running",26,112);
  ctx.font="600 27px system-ui,sans-serif"; ctx.fillStyle="#cfe6ff";
  ctx.fillText(counts.verification+" in verification · "+
               counts.blocked+" blocked",26,156);
  ctx.fillText(counts.doneToday+" done · "+counts.open+" open tasks",26,196);
  ctx.fillStyle="#ffd98a"; ctx.font="700 24px system-ui,sans-serif";
  ctx.fillText("Goal $500K / 6 months · Demo LOCKED",26,234);
  if(O.bigScreenTex) O.bigScreenTex.needsUpdate=true;
}

/* ---------------- avatars ----------------
   Low-poly stylized humanoid from shared geometries:
   torso, head, hair, 2 arms, 2 legs, blob shadow. Pose and
   motion are driven by the avatar's live task state. */
let GEO=null;
function geometries(){
  if(GEO) return GEO;
  const THREE=O.THREE;
  GEO={
    torso:new THREE.BoxGeometry(0.64,0.74,0.38),
    head:new THREE.SphereGeometry(0.31,14,11),
    hair:new THREE.SphereGeometry(0.335,14,9,0,Math.PI*2,0,Math.PI*0.55),
    hairLong:new THREE.BoxGeometry(0.56,0.85,0.2),
    arm:new THREE.BoxGeometry(0.2,0.68,0.22),
    leg:new THREE.BoxGeometry(0.24,0.62,0.26),
    skirt:new THREE.CylinderGeometry(0.34,0.52,0.62,10),
    shadow:new THREE.CircleGeometry(0.48,18),
    paper:new THREE.BoxGeometry(0.52,0.66,0.04),
    badge:new THREE.SphereGeometry(0.17,10,8),
    ring:new THREE.RingGeometry(0.55,0.72,24)
  };
  return GEO;
}
function makeAvatar(spec){
  const THREE=O.THREE, geo=geometries();
  const g=new THREE.Group();
  const h=hash(spec.name);
  const skin=spec.skin||SKINS[Math.floor(h*SKINS.length)%SKINS.length];
  const hair=spec.hair||HAIRS[Math.floor(hash(spec.name+"h")*HAIRS.length)%HAIRS.length];
  const body=new THREE.Group(); g.add(body);
  const torso=new THREE.Mesh(geo.torso,mat(spec.color));
  torso.position.y=1.02; body.add(torso);
  if(spec.collar){
    const collar=new THREE.Mesh(new THREE.BoxGeometry(0.4,0.16,0.42),
      mat(0xffffff));
    collar.position.y=1.36; body.add(collar);
  }
  let skirt=null;
  if(spec.skirt){
    skirt=new THREE.Mesh(geo.skirt,mat(spec.color));
    skirt.position.y=0.62; body.add(skirt);
  }
  const headG=new THREE.Group(); headG.position.y=1.68; body.add(headG);
  const head=new THREE.Mesh(geo.head,mat(skin)); headG.add(head);
  const hairMesh=new THREE.Mesh(geo.hair,mat(hair));
  hairMesh.position.y=0.045; headG.add(hairMesh);
  if(spec.longHair){
    const lh=new THREE.Mesh(geo.hairLong,mat(hair));
    lh.position.set(0,-0.28,-0.24); headG.add(lh);
  }
  const mkLimb=(geoPart,color,x,y)=>{
    const pivot=new THREE.Group(); pivot.position.set(x,y,0);
    const limb=new THREE.Mesh(geoPart,mat(color));
    limb.position.y=-0.3; pivot.add(limb); body.add(pivot);
    return pivot;
  };
  const armL=mkLimb(geo.arm,spec.color,-0.44,1.3);
  const armR=mkLimb(geo.arm,spec.color,0.44,1.3);
  const legColor=spec.legColor||0x39465e;
  const legL=mkLimb(geo.leg,legColor,-0.17,0.66);
  const legR=mkLimb(geo.leg,legColor,0.17,0.66);
  if(spec.skirt){ legL.visible=false; legR.visible=false; }
  const paper=new THREE.Mesh(geo.paper,mat(0xffffff));
  paper.position.set(0,1.05,0.48); paper.rotation.x=-0.35;
  paper.visible=false; body.add(paper);
  /* Angry-Birds-style cute face: eyes + cheeks */
  [-0.11,0.11].forEach(dx=>{
    const eye=new THREE.Mesh(new THREE.SphereGeometry(0.055,8,8),mat(0xffffff));
    eye.position.set(dx,0.03,0.28); headG.add(eye);
    const pupil=new THREE.Mesh(new THREE.SphereGeometry(0.028,8,8),mat(0x1d2433));
    pupil.position.set(dx,0.03,0.33); headG.add(pupil);
    const cheek=new THREE.Mesh(new THREE.SphereGeometry(0.07,8,8),
      mat(0xf2a0a0,{transparent:true,opacity:0.75}));
    cheek.position.set(dx*1.9,-0.1,0.24); cheek.scale.z=0.4; headG.add(cheek);
  });
  /* activity props (toggled by live activity) */
  const propTrade=new THREE.Group();
  [-0.85,0.85].forEach(dx=>{ const m=new THREE.Mesh(
    new THREE.BoxGeometry(0.95,0.62,0.07),mat(0x123a2a));
    m.position.set(dx,1.35,0.95); m.rotation.y=dx>0?-0.35:0.35; propTrade.add(m); });
  propTrade.visible=false; body.add(propTrade);
  const propPlay=new THREE.Mesh(new THREE.ConeGeometry(0.34,0.6,3),
    new THREE.MeshBasicMaterial({color:0xf04e4e}));
  propPlay.position.set(0,2.55,0); propPlay.rotation.z=-Math.PI/2;
  propPlay.visible=false; g.add(propPlay);
  const propPapers=new THREE.Group();
  for(let i=0;i<3;i++){ const pp=new THREE.Mesh(geo.paper,mat(0xffffff));
    pp.position.set(-0.7+i*0.12,0.92+i*0.05,0.75); pp.rotation.x=-1.2;
    pp.rotation.z=i*0.25; propPapers.add(pp); }
  propPapers.visible=false; body.add(propPapers);
  const badge=new THREE.Mesh(geo.badge,
    new THREE.MeshBasicMaterial({color:0xf04e4e}));
  badge.position.y=2.32; badge.visible=false; g.add(badge);
  const ring=new THREE.Mesh(geo.ring,
    new THREE.MeshBasicMaterial({color:0x3d9bdc,transparent:true,
      opacity:0.85,side:THREE.DoubleSide}));
  ring.rotation.x=-Math.PI/2; ring.position.y=0.05;
  ring.visible=false; g.add(ring);
  g.traverse(obj=>{ obj.userData.avatarKey=spec.key; });
  O.scene.add(g);
  const card=document.createElement("div");
  card.className="office-card"; card.style.display="none";
  card.addEventListener("click",()=>selectAvatar(spec.key,true));
  O.overlay.appendChild(card);
  const nameEl=document.createElement("div");
  nameEl.className="office-name"; nameEl.textContent=spec.name;
  nameEl.style.display="none";
  O.overlay.appendChild(nameEl);
  const av={key:spec.key,name:spec.name,role:spec.role,roomKey:spec.roomKey,
    group:g,body,headG,armL,armR,legL,legR,paper,badge,ring,card,nameEl,propTrade,propPlay,propPapers,activity:"working",
    cardHtml:"",state:"idle",task:null,tasks:[],detail:null,
    x:spec.x,z:spec.z,face:spec.face||0,target:null,seatId:spec.seatId||null,
    phase:hash(spec.key)*Math.PI*2,wanderAt:0,speed:2.6,celebrateUntil:0};
  g.position.set(spec.x,0,spec.z);
  g.rotation.y=av.face;
  O.avatars.set(spec.key,av);
  return av;
}
function removeAvatar(av){
  O.scene.remove(av.group);
  av.group.traverse(obj=>{
    if(obj.material) obj.material.dispose(); /* geometries are shared */
  });
  av.card.remove(); av.nameEl.remove();
  if(O.selected===av.key) O.selected=null;
  if(O.hoverKey===av.key) O.hoverKey=null;
  O.avatars.delete(av.key);
}
/* Pose targets per state; animate() eases limbs toward them so
   state changes read as movement, not teleports. */
function poseFor(av,t){
  const s=av.state, moving=!!av.target;
  const p={bodyY:0,lean:0,headX:0,headZ:0,armLX:0,armRX:0,armLZ:0.08,
           armRZ:-0.08,legLX:0,legRX:0};
  if(O.hoverKey===av.key){
    /* Hovered employee stands up to face Alex while the detail
       card is shown, whatever seated/resting pose they had. */
    p.bodyY=0.04; p.lean=-0.03; p.headX=-0.04;
    p.armLX=-0.32; p.armRX=-0.32; p.armLZ=0.34; p.armRZ=-0.34;
    if(!RM) p.bodyY+=Math.sin(t*2.2+av.phase)*0.018;
    return p;
  }
  if(moving){
    const w=RM?0:Math.sin(t*9+av.phase);
    p.legLX=w*0.62; p.legRX=-w*0.62;
    p.armLX=-w*0.5; p.armRX=w*0.5;
    p.bodyY=RM?0:Math.abs(Math.cos(t*9+av.phase))*0.07;
    if(s==="verification"){ p.armLX=-0.95; p.armRX=-0.95; }
    return p;
  }
  switch(s){
    case "typing":
      p.bodyY=-0.34; p.lean=0.14;
      p.legLX=-1.35; p.legRX=-1.35;
      p.armLX=-1.05+(RM?0:Math.sin(t*11+av.phase)*0.16);
      p.armRX=-1.05+(RM?0:Math.cos(t*12.3+av.phase)*0.16);
      p.headX=0.16+(RM?0:Math.sin(t*1.7+av.phase)*0.05);
      break;
    case "sleeping":
      p.bodyY=-0.36; p.lean=0.42; p.headX=0.55; p.headZ=0.3;
      p.legLX=-1.35; p.legRX=-1.35;
      p.armLX=-1.25; p.armRX=-1.25;
      break;
    case "blocked":
      p.bodyY=-0.3; p.lean=0.2; p.headX=0.42;
      p.legLX=-1.3; p.legRX=-1.3;
      p.armLX=-0.35; p.armRX=-0.35; p.armLZ=0.3; p.armRZ=-0.3;
      if(!RM) p.headZ=Math.sin(t*2.2+av.phase)*0.09;
      break;
    case "waiting":
      p.armLX=-0.55; p.armRX=-0.55; p.armLZ=0.75; p.armRZ=-0.75;
      p.headX=0.08;
      if(!RM){ p.bodyY=Math.sin(t*1.4+av.phase)*0.02;
               p.headZ=Math.sin(t*0.7+av.phase)*0.1; }
      break;
    case "verification":
      p.armLX=-0.95; p.armRX=-0.95; p.headX=0.1;
      if(!RM) p.bodyY=Math.sin(t*2+av.phase)*0.025;
      break;
    case "celebrating":
      p.armLX=-2.9; p.armRX=-2.9; p.armLZ=0.5; p.armRZ=-0.5;
      p.headX=-0.18;
      if(!RM){ p.bodyY=Math.abs(Math.sin(t*6+av.phase))*0.34;
               p.armLZ=0.5+Math.sin(t*6+av.phase)*0.35;
               p.armRZ=-0.5-Math.cos(t*6+av.phase)*0.35; }
      break;
    case "resting":
      p.bodyY=-0.3; p.lean=-0.22; p.headX=-0.12; p.headZ=0.18;
      p.legLX=-1.15; p.legRX=-1.15; p.armLX=-0.25; p.armRX=-0.25;
      p.armLZ=0.55; p.armRZ=-0.55;
      if(!RM) p.bodyY+=-0.3+0.3+Math.sin(t*1.1+av.phase)*0.015;
      break;
    case "reading":
      p.bodyY=-0.34; p.lean=0.1; p.legLX=-1.35; p.legRX=-1.35;
      p.armLX=-0.85; p.armRX=-0.85; p.headX=0.3;
      if(!RM) p.headZ=Math.sin(t*0.9+av.phase)*0.08;
      break;
    default: /* idle */
      if(!RM){ p.bodyY=Math.sin(t*1.6+av.phase)*0.02;
               p.armLX=Math.sin(t*1.6+av.phase)*0.06;
               p.armRX=-Math.sin(t*1.6+av.phase)*0.06;
               p.headZ=Math.sin(t*0.55+av.phase)*0.12; }
  }
  return p;
}
function ease(cur,target,k){return cur+(target-cur)*k;}
function animateAvatar(av,t,dt){
  const hovered=O.hoverKey===av.key;
  if(hovered&&O.cam) av.faceTarget=O.cam.az;
  /* walk toward target (paused while hovered: they stand still) */
  if(av.target&&!hovered){
    const dx=av.target.x-av.x,dz=av.target.z-av.z;
    const dist=Math.hypot(dx,dz);
    if(dist<0.12){
      av.x=av.target.x; av.z=av.target.z;
      if(av.target.face!=null) av.faceTarget=av.target.face;
      av.target=null;
    }else{
      const step=Math.min(dist,av.speed*dt);
      av.x+=dx/dist*step; av.z+=dz/dist*step;
      av.faceTarget=Math.atan2(dx,dz);
    }
  }
  if(av.faceTarget!=null){
    let d=av.faceTarget-av.face;
    while(d>Math.PI)d-=Math.PI*2;
    while(d<-Math.PI)d+=Math.PI*2;
    av.face+=d*Math.min(1,dt*7);
    if(Math.abs(d)<0.02) av.faceTarget=null;
  }
  /* idle wander inside the room */
  if(!RM&&!hovered&&!av.target&&av.state==="idle"&&t>av.wanderAt){
    const room=O.rooms.get(av.roomKey);
    if(room&&room.seats.wander.length){
      const spot=room.seats.wander[
        Math.floor(Math.random()*room.seats.wander.length)];
      av.target={x:spot.x+(Math.random()-0.5)*1.4,
                 z:spot.z+(Math.random()-0.5)*0.8};
      av.wanderAt=t+4+Math.random()*7;
    }
  }
  if(av.state==="celebrating"&&Date.now()>av.celebrateUntil&&
     av.task&&av.task.status==="সম্পন্ন"){
    av.state="idle"; av.hasCard=false; av.cardHtml="";
    av.card.style.display="none";
  }
  const p=poseFor(av,t), k=Math.min(1,dt*9);
  av.body.position.y=ease(av.body.position.y,p.bodyY,k);
  av.body.rotation.x=ease(av.body.rotation.x,p.lean,k);
  av.headG.rotation.x=ease(av.headG.rotation.x,p.headX,k);
  av.headG.rotation.z=ease(av.headG.rotation.z,p.headZ,k);
  av.armL.rotation.x=ease(av.armL.rotation.x,p.armLX,k);
  av.armR.rotation.x=ease(av.armR.rotation.x,p.armRX,k);
  av.armL.rotation.z=ease(av.armL.rotation.z,p.armLZ,k);
  av.armR.rotation.z=ease(av.armR.rotation.z,p.armRZ,k);
  av.legL.rotation.x=ease(av.legL.rotation.x,p.legLX,k);
  av.legR.rotation.x=ease(av.legR.rotation.x,p.legRX,k);
  av.paper.visible=av.state==="verification"||av.state==="reading";
  av.badge.visible=av.state==="blocked";
  if(av.badge.visible&&!RM)
    av.badge.scale.setScalar(1+Math.sin(t*5+av.phase)*0.22);
  const working=["typing","verification","reading"].includes(av.state);
  av.ring.visible=working||hovered||O.selected===av.key||av.state==="blocked";
  av.ring.material.color.set(hovered||O.selected===av.key?"#3d9bdc":
    av.state==="blocked"?"#f04e4e":(ACT_COLOR[av.activity]||"#2fbf71"));
  if(working&&!RM) av.ring.scale.setScalar(1+Math.sin(t*4+av.phase)*0.16);
  else av.ring.scale.setScalar(1);
  av.propTrade.visible=working&&av.activity==="trading";
  av.propPlay.visible=working&&av.activity==="youtube";
  if(av.propPlay.visible&&!RM) av.propPlay.position.y=2.55+Math.sin(t*3+av.phase)*0.08;
  av.propPapers.visible=working&&(av.activity==="research"||av.activity==="planning");
  av.group.position.set(av.x,0,av.z);
  av.group.rotation.y=av.face;
}

/* ---------------- data sync ----------------
   Desired-state diff: payload in, avatars added/removed/moved.
   A status change becomes a walk (e.g. verification = walk to
   the manager's desk and report), never a teleport. */
/* Single idle/working definition, identical to dashboard.js
   teamWorkState and idle_scan.team_work_state (2026-12-06):
   working = running+verification>=1; queued-not-working =
   active 0, raw queue (received+planning) >=1;
   waiting-not-idle = active 0, queue 0, justified wait
   (awaiting approval/blocked/parked) >=1 — justified record,
   never idle; idle-empty = all three 0.
   idleTeams = queued + empty = idle_scan idle_total;
   waiting-not-idle is counted and labelled separately.
   Office queue is raw received+planning (idle_scan definition);
   dashboard queue is actionable (Ready + alarm excluded), so
   the HUD label says "raw queue" instead of hiding the delta. */
function teamWorkState(active,queue,justifiedWait){
  if(active>0) return "working";
  if(queue>0) return "queued-not-working";
  return justifiedWait>0?"waiting-not-idle":"idle-empty";
}
function taskState(t){
  if(!t) return "idle";
  if(isStale(t)) return "sleeping";
  switch(t.status){
    case "চলছে": return "typing";
    case "verification": return "verification";
    case "blocked": return "blocked";
    case "planning": case "পাওয়া": case "অনুমোদন-অপেক্ষা":
      return "waiting";
    case "সম্পন্ন": return "celebrating";
    default: return "idle";
  }
}
function darken(hex,f){
  const c=new O.THREE.Color(hex); c.multiplyScalar(f);
  return "#"+c.getHexString();
}
function syncData(data,first){
  if(!data||!O.scene) return;
  const teams=data.teams||[];
  const signature=teams.map(t=>t.team_key).join(",");
  if(!first&&signature!==O.teamSignature){
    /* Registry changed under us: rebuild the floor plan,
       keep the camera where Alex left it. */
    const cam=O.cam, keep={...cam};
    teardown(); O.lastData=data;
    mount(data).then(()=>{ if(O.cam) Object.assign(O.cam,keep); });
    return;
  }
  const tasks=data.tasks||[];
  const byTeam=new Map();
  for(const t of tasks){
    const key=t.team_id||"__unassigned";
    if(!byTeam.has(key)) byTeam.set(key,[]);
    byTeam.get(key).push(t);
  }
  const desired=new Map();   /* avatar key -> spec */
  const counts={running:0,verification:0,blocked:0,open:0,doneToday:0,
                idleTeams:0,workingTeams:0,queuedNotWorkingTeams:0,
                idleEmptyTeams:0,waitingNotIdleTeams:0};
  const todayStart=new Date(); todayStart.setHours(0,0,0,0);
  for(const t of tasks){
    if(OPEN.includes(t.status)) counts.open++;
    if(t.status==="চলছে") counts.running++;
    if(t.status==="verification") counts.verification++;
    if(t.status==="blocked") counts.blocked++;
    if(t.status==="সম্পন্ন"&&t.updated_at&&
       new Date(t.updated_at)>=todayStart) counts.doneToday++;
  }
  for(const room of O.rooms.values()){
    if(room.role==="team") syncTeamRoom(room,byTeam.get(room.key)||[],
                                       desired,counts);
  }
  syncSpecials(data,byTeam,desired,counts);
  syncOffshore(data,desired);
  /* remove avatars no longer desired */
  for(const av of [...O.avatars.values()])
    if(!desired.has(av.key)) removeAvatar(av);
  /* create / update */
  for(const spec of desired.values()){
    let av=O.avatars.get(spec.key);
    if(!av) av=makeAvatar(spec);
    av.name=spec.name; av.nameEl.textContent=spec.name;
    av.tasks=spec.tasks||[]; av.task=spec.task||null;
    av.activity=activityOf(spec.task,O.rooms.get(spec.roomKey)); av.roomKey=spec.roomKey;
    av.detail=spec.detail||null; av.seatId=spec.seatId||av.seatId;
    const newState=spec.state;
    if(av.state!==newState||first){
      av.state=newState;
      if(newState==="celebrating")
        av.celebrateUntil=Date.now()+9000;
      if(spec.spot) av.target={x:spec.spot.x,z:spec.spot.z,
                               face:spec.spot.face};
    }else if(spec.spot&&!av.target&&
             Math.hypot(av.x-spec.spot.x,av.z-spec.spot.z)>2.6&&
             newState!=="idle"){
      av.target={x:spec.spot.x,z:spec.spot.z,face:spec.spot.face};
    }
    updateCard(av,spec);
    if(spec.seatId) setScreen(spec.seatId,spec.screen||"#39465e");
  }
  const restRoom=O.rooms.get("__resting");
  if(restRoom) restRoom.restingCount=[...desired.values()]
    .filter(d=>d.state==="resting").length;
  updateRoomLabels();
  updateHud(counts,data);
  drawBigScreen(data,counts);
  if(O.selected&&O.avatars.has(O.selected)) renderDetail(O.selected);
  chainOrbs(data,first);
  O.counts=counts;
}
function syncTeamRoom(room,teamTasks,desired,counts){
  const open=teamTasks.filter(t=>OPEN.includes(t.status))
    .sort((a,b)=>(STATUS_RANK[a.status]-STATUS_RANK[b.status])||
      String(b.updated_at||"").localeCompare(String(a.updated_at||"")));
  const recentDone=teamTasks.filter(t=>t.status==="সম্পন্ন"&&t.updated_at&&
    Date.now()-new Date(t.updated_at).getTime()<DONE_CELEBRATE_MS)
    .sort((a,b)=>String(b.updated_at).localeCompare(String(a.updated_at)));
  room.openCount=open.length;
  room.runningCount=open.filter(t=>t.status==="চলছে").length;
  room.verifyCount=open.filter(t=>t.status==="verification").length;
  room.blockedCount=open.filter(t=>t.status==="blocked").length;
  room.doneCount=teamTasks.filter(t=>t.status==="সম্পন্ন").length;
  room.queueCount=open.filter(t=>t.status==="পাওয়া"||
    t.status==="planning").length;
  room.justifiedWaitCount=open.filter(t=>
    t.status==="অনুমোদন-অপেক্ষা"||t.status==="blocked"||
    t.status==="parked").length;
  room.workState=teamWorkState(room.runningCount+room.verifyCount,
    room.queueCount,room.justifiedWaitCount);
  if(room.workState==="working") counts.workingTeams++;
  else if(room.workState==="queued-not-working"){
    counts.queuedNotWorkingTeams++; counts.idleTeams++;
  }else if(room.workState==="waiting-not-idle"){
    counts.waitingNotIdleTeams++;
  }else{ counts.idleEmptyTeams++; counts.idleTeams++; }
  /* Manager / coordinator */
  const mgrState=room.runningCount?"typing":
    open.some(t=>t.status==="verification")?"verification":"idle";
  desired.set(room.key+":mgr",{
    key:room.key+":mgr",name:room.name+" Coordinator",role:"manager",
    roomKey:room.key,color:darken(room.color,0.72),
    x:room.seats.manager.x,z:room.seats.manager.seatZ,face:0,
    seatId:room.key+":mgr",state:mgrState==="verification"?"waiting":mgrState,
    spot:{x:room.seats.manager.x,z:room.seats.manager.seatZ,face:0},
    screen:room.runningCount?"#2fbf71":"#39465e",
    tasks:open,task:open[0]||null,
    detail:{kind:"manager",room}});
  /* Workers grouped by assignee so one person = one avatar */
  const groups=new Map();
  for(const t of open){
    const who=(t.assignee_agent||"").trim()||("task:"+t.task_key);
    if(!groups.has(who)) groups.set(who,[]);
    groups.get(who).push(t);
  }
  const groupList=[...groups.entries()];
  room.overflow=Math.max(0,groupList.length-MAX_WORKERS);
  groupList.slice(0,MAX_WORKERS).forEach(([who,ts],i)=>{
    const top=ts[0], seat=room.seats.workers[i];
    const state=taskState(top);
    const name=who.startsWith("task:")?
      room.name.replace(/\s+(Team|team)$/,"")+" agent":who;
    const spot=state==="verification"
      ?{x:room.seats.report.x+(i-1.5)*0.9,z:room.seats.report.z,face:Math.PI}
      :{x:seat.x,z:seat.seatZ,face:Math.PI};
    desired.set(room.key+":w:"+who,{
      key:room.key+":w:"+who,name,role:"worker",roomKey:room.key,
      color:room.color,x:seat.x,z:seat.seatZ,face:Math.PI,
      seatId:room.key+":w"+i,state,spot,tasks:ts,task:top,
      screen:state==="typing"?"#2fbf71":state==="blocked"?"#f04e4e":
        state==="sleeping"?"#7a8499":state==="verification"?"#3d9bdc":
        "#f5b301",
      detail:{kind:"worker",room}});
  });
  /* Celebration slot for a just-finished task, else one idle
     teammate so an empty room still reads honestly as idle. */
  const used=Math.min(groupList.length,MAX_WORKERS);
  if(recentDone.length&&used<MAX_WORKERS){
    const t=recentDone[0], seat=room.seats.workers[used];
    const who=(t.assignee_agent||"").trim()||
      room.name.replace(/\s+(Team|team)$/,"")+" agent";
    desired.set(room.key+":done",{
      key:room.key+":done",name:who,role:"worker",roomKey:room.key,
      color:room.color,x:seat.x,z:seat.seatZ+0.6,face:0,
      seatId:room.key+":w"+used,state:"celebrating",
      spot:{x:seat.x,z:seat.seatZ+0.6,face:0},tasks:[t],task:t,
      screen:"#22b8a6",detail:{kind:"worker",room}});
  }else if(!open.length){
    const idx=[...desired.keys()].filter(k=>k.endsWith(":idle")).length;
    const spot=restingSpot(idx);
    desired.set(room.key+":idle",{
      key:room.key+":idle",name:room.name+" (resting)",role:"worker",
      roomKey:"__resting",color:room.color,x:spot.x,z:spot.z,
      face:spot.face,seatId:room.key+":w0",state:"resting",
      spot,tasks:[],task:null,
      screen:"#39465e",detail:{kind:"idle",room}});
  }
}
function syncSpecials(data,byTeam,desired,counts){
  const tasks=data.tasks||[];
  const pending=(data.decision_requests||[])
    .filter(r=>["pending","deferred"].includes(r.status));
  const mamaQueue=tasks.filter(t=>t.gate==="mama"&&OPEN.includes(t.status));
  const ceoRoom=O.rooms.get("__ceo"), ownerRoom=O.rooms.get("__owner"),
        mamaRoom=O.rooms.get("__mama");
  if(ceoRoom){
    ceoRoom.openCount=counts.open; ceoRoom.runningCount=counts.running;
    desired.set("__adiba",{
      key:"__adiba",name:"Adiba — CEO",role:"ceo",roomKey:"__ceo",
      color:"#3d6b9b",skirt:true,longHair:true,skin:"#f2c29b",
      hair:"#2b2118",collar:true,
      x:ceoRoom.seats.manager.x,z:ceoRoom.seats.manager.seatZ,face:0,
      seatId:"__ceo:mgr",state:counts.running?"typing":"idle",
      spot:{x:ceoRoom.seats.manager.x,z:ceoRoom.seats.manager.seatZ,face:0},
      screen:"#3d9bdc",tasks:[],task:null,
      detail:{kind:"adiba",counts,pending:pending.length}});
  }
  if(ownerRoom){
    ownerRoom.openCount=pending.length; ownerRoom.runningCount=0;
    desired.set("__alex",{
      key:"__alex",name:"Alex — Owner",role:"owner",roomKey:"__owner",
      color:"#e8a33d",skin:"#eec39f",hair:"#1d1d22",collar:true,
      x:ownerRoom.seats.manager.x,z:ownerRoom.seats.manager.seatZ,face:0,
      seatId:"__owner:mgr",
      state:pending.length?"waiting":"reading",
      spot:{x:ownerRoom.seats.manager.x,z:ownerRoom.seats.manager.seatZ,
            face:0},
      screen:"#e8a33d",tasks:pending.map(r=>({title:r.title,
        status:"অনুমোদন-অপেক্ষা",task_key:r.task_key||r.request_key,
        progress_pct:0})),task:null,
      detail:{kind:"alex",pending}});
  }
  if(mamaRoom){
    mamaRoom.openCount=mamaQueue.length;
    mamaRoom.runningCount=mamaQueue.filter(t=>t.status==="চলছে").length;
    desired.set("__mama",{
      key:"__mama",name:"Mama — Advisor",role:"mama",roomKey:"__mama",
      color:"#5f7f47",skin:"#e8b48c",hair:"#cfd2d6",collar:true,
      x:mamaRoom.seats.manager.x,z:mamaRoom.seats.manager.seatZ,face:0,
      seatId:"__mama:mgr",state:mamaQueue.length?"reading":"idle",
      spot:{x:mamaRoom.seats.manager.x,z:mamaRoom.seats.manager.seatZ,
            face:0},
      screen:"#7a9e5f",tasks:mamaQueue,task:mamaQueue[0]||null,
      detail:{kind:"mama",queue:mamaQueue}});
  }
}
function syncOffshore(data,desired){
  const tenants=data.tenants||[], tasks=data.tasks||[];
  for(const agent of OFFSHORE){
    const room=O.rooms.get("__offshore_"+agent.key);
    if(!room) continue;
    const tenant=tenants.find(t=>agent.match.test(t.slug||"")||
                                 agent.match.test(t.display_name||""));
    const mine=tenant?tasks.filter(t=>t.tenant_id===tenant.slug&&
      OPEN.includes(t.status)):[];
    room.openCount=mine.length;
    room.runningCount=mine.filter(t=>t.status==="চলছে").length;
    room.tenant=tenant||null;
    const top=mine[0]||null;
    desired.set("__offshore_"+agent.key+":av",{
      key:"__offshore_"+agent.key+":av",name:agent.name,role:"offshore",
      roomKey:room.key,color:agent.color,
      x:room.seats.manager.x,z:room.seats.manager.seatZ,face:0,
      state:top?taskState(top):(tenant?"idle":"waiting"),
      spot:{x:room.seats.manager.x,z:room.seats.manager.seatZ,face:0},
      tasks:mine,task:top,
      detail:{kind:"offshore",agent,tenant}});
  }
}

/* Employee detail card: HTML overlay shown only for the one
   employee Alex is hovering. Zooming alone never reveals cards. */
function updateCard(av,spec){
  const t=av.task;
  let html="";
  if(av.role==="ceo"){
    const d=av.detail||{};
    html=`<span class="avatar char adiba-photo adiba-live" role="img" aria-label="Adiba"><img src="/adiba-avatar.webp?v=20261205v4" alt=""></span><b>Adiba · CEO</b><span>${d.counts?d.counts.running:0} running · `+
      `${d.pending||0} decisions for Alex</span>`;
  }else if(av.role==="owner"){
    const n=(av.detail&&av.detail.pending||[]).length;
    html=`<b>Alex · Owner</b><span>${n?n+" decision(s) waiting for you, Boss":
      "No decisions waiting"}</span>`;
  }else if(av.role==="mama"){
    const n=(av.detail&&av.detail.queue||[]).length;
    html=`<b>Mama · Advisor</b><span>${n?n+" pack(s) in review queue":
      "Review queue clear"}</span>`;
  }else if(av.role==="offshore"){
    const d=av.detail||{};
    html=`<b>${esc(av.name)}${d.agent&&d.agent.badge?
      ` <em class="office-badge">${esc(d.agent.badge)}</em>`:""}</b>`+
      `<span>${d.tenant?(t?esc(t.title):"Connected · idle"):
        "Awaiting connection"}</span>`;
  }else if(av.role==="manager"){
    const room=O.rooms.get(av.roomKey);
    html=`<b>${esc(av.name)}</b><span>${room?room.openCount:0} open · `+
      `${room?room.runningCount:0} running in team</span>`;
  }else if(t){
    const stale=isStale(t);
    const pct=Math.max(0,Math.min(100,num(t.progress_pct)));
    html=`<b>${esc(av.name)}</b>`+
      `<span class="office-card-task">${esc(t.title)}</span>`+
      `<span class="office-working-pill">${av.state==="typing"?"● WORKING":
        esc(STATUS_LABEL[t.status]||t.status).toUpperCase()} · ${
        esc(ACT_LABEL[av.activity]||"")}</span>`+
      `<span class="office-card-meta"><i style="background:${
        STATUS_COLOR[t.status]||"#9aa3b2"}"></i>${
        stale?"STALE · sleeping":esc(STATUS_LABEL[t.status]||t.status)}`+
      `${av.tasks.length>1?" · +"+(av.tasks.length-1)+" more":""}</span>`+
      `<span class="office-bar"><i style="width:${pct}%;background:${
        STATUS_COLOR[t.status]||"#9aa3b2"}"></i></span>`;
  }else{
    const room=O.rooms.get(av.roomKey);
    html=`<b>${esc(av.name)}</b><span>${
      av.state==="resting"?"💤 Resting — no open task":
      av.state==="celebrating"?"🎉 Just finished":
      "Idle — no open task"}</span>`+
      (room?`<span>${esc(room.name)}</span>`:"");
  }
  if(html!==av.cardHtml){ av.cardHtml=html; av.card.innerHTML=html; }
  av.hasCard=!!html;
}
function updateRoomLabels(){
  for(const room of O.rooms.values()){
    /* Lighting state from real counts only (Alex ~16:57):
       running = green blink, verification = blue, blocked = red,
       anything else = lights off. CEO cabin follows company-wide
       running; Mama follows her review queue. */
    room.lightState=
      room.role==="ceo"?(room.runningCount?"running":"idle"):
      room.role==="mama"?(room.openCount?"verification":"idle"):
      room.role==="owner"?(room.openCount?"waiting":"idle"):
      room.runningCount?"running":
      room.verifyCount?"verification":
      room.blockedCount?"blocked":"idle";
    if(!room.labelEl) continue;
    let sub="";
    if(room.role==="team")
      sub=room.runningCount?"● "+room.runningCount+" working":
        room.verifyCount?"● "+room.verifyCount+" verification":
        room.blockedCount?"● "+room.blockedCount+" blocked":
        room.openCount?room.openCount+" open":"○ idle";
    else if(room.role==="offshore")
      sub=room.runningCount?"● "+room.runningCount+" working":
        room.tenant?(room.openCount?room.openCount+" open":"idle")
        :"not connected";
    else if(room.role==="ceo") sub="● "+room.runningCount+" running";
    else if(room.role==="owner") sub=room.openCount?
      room.openCount+" decision waiting":"clear";
    else if(room.role==="resting") sub=(room.restingCount||0)+" resting";
    else if(room.role==="mama") sub=room.openCount?
      room.openCount+" in review":"queue clear";
    /* Short sign names (label fix): the plaza cabins sit 9.8 units
       apart, so "CEO Cabin — Adiba" could never fit beside Owner. */
    const shortName=room.role==="ceo"?"CEO — Adiba":
      room.role==="mama"?"Mama Advisory":
      room.name.replace(/\s+(Team|team)$/,"")
        .replace("Infrastructure","Infra")
        .replace("Management","Mgmt")
        .replace("Conversation Support / Thinker","Conversation/Thinker")
        .replace("QA & Scientific Validation","QA & Validation")
        .replace("Knowledge & Documentation","Knowledge & Docs")
        .replace("Virtual Office / 3D Experience","Virtual Office / 3D")
        .replace(/Quality Gate Team \(Bugfinder.*$/,"Quality Gate");
    const html=`<b>${esc(shortName)}</b><span>${esc(sub)}</span>`;
    if(room.labelHtml!==html){ room.labelHtml=html;
      room.labelEl.innerHTML=html; room.labelW=0; }
    room.labelEl.classList.toggle("is-working",
      room.lightState==="running");
    room.labelEl.classList.toggle("is-attention",
      room.lightState==="blocked"||room.lightState==="waiting");
    room.labelEl.style.borderTopColor=room.color;
  }
}
/* Pulse the working rooms' lighting. Additive black = off, so
   idle rooms cost nothing visually; reduced-motion gets a steady
   glow instead of a blink. */
function updateRoomLighting(t){
  if(!O.roomGlow||!O.glowRooms) return;
  const THREE=O.THREE;
  if(!O._glowColor) O._glowColor=new THREE.Color();
  const C=O._glowColor;
  for(const room of O.glowRooms){
    if(room.glowIndex==null) continue;
    let hex=0x000000,intensity=0;
    if(room.lightState==="running"){
      hex=0x2fbf71;
      intensity=RM?0.7:0.5+0.5*(0.5+0.5*Math.sin(t*3.4));
    }else if(room.lightState==="verification"){
      hex=0x3d9bdc;
      intensity=RM?0.4:0.3+0.28*(0.5+0.5*Math.sin(t*2.2));
    }else if(room.lightState==="blocked"||room.lightState==="waiting"){
      hex=room.lightState==="blocked"?0xf04e4e:0xff9f43;
      intensity=RM?0.45:0.32+0.36*(0.5+0.5*Math.sin(t*2.6));
    }
    C.setHex(hex).multiplyScalar(intensity);
    O.roomGlow.setColorAt(room.glowIndex*2,C);
    C.setHex(hex).multiplyScalar(Math.min(1,intensity*1.5));
    O.roomGlow.setColorAt(room.glowIndex*2+1,C);
  }
  if(O.roomGlow.instanceColor) O.roomGlow.instanceColor.needsUpdate=true;
}
/* ---------------- HUD + detail ---------------- */
function buildHud(){
  const hud=document.createElement("div");
  hud.className="office-hud";
  hud.innerHTML=
    `<div class="office-hud-stats" id="office-hud-stats">Loading live office…</div>
     <div class="office-hud-controls">
       <button type="button" data-office-zoom="out" aria-label="Zoom out">−</button>
       <button type="button" data-office-zoom="in" aria-label="Zoom in">+</button>
       <button type="button" data-office-fit="1">Fit</button>
       <button type="button" data-office-labels="1" aria-pressed="true">Labels</button>
     </div>
     <div class="office-feed" id="office-feed"></div>
     <div class="office-perf" id="office-perf"></div>
     <div class="office-detail" id="office-detail" hidden></div>`;
  O.container.appendChild(hud);
  O.hud=hud;
  hud.addEventListener("click",e=>{
    const zoom=e.target.closest("[data-office-zoom]");
    if(zoom){ zoomBy(zoom.dataset.officeZoom==="in"?0.78:1.28); return; }
    if(e.target.closest("[data-office-fit]")){ fitView(); return; }
    const labels=e.target.closest("[data-office-labels]");
    if(labels){ O.labelsOn=!O.labelsOn;
      labels.setAttribute("aria-pressed",String(O.labelsOn)); return; }
    if(e.target.closest("[data-office-close]")) selectAvatar(null,false);
  });
}
function updateHud(counts,data){
  const el=document.getElementById("office-hud-stats");
  if(el) el.innerHTML=
    `<span class="office-chip run">${counts.running} running</span>`+
    `<span class="office-chip verify">${counts.verification} verification</span>`+
    `<span class="office-chip blocked">${counts.blocked} blocked</span>`+
    `<span class="office-chip" title="Idle = queued-not-working + idle-empty (idle_scan idle_total); waiting-not-idle is justified wait, not idle. Office queue is raw received+planning; dashboard queue is actionable (Ready + alarm excluded).">${counts.open} open · ${counts.workingTeams} teams working · ${counts.queuedNotWorkingTeams} queued (raw queue), not working · ${counts.waitingNotIdleTeams} waiting, not idle · ${counts.idleEmptyTeams} idle-empty (${counts.idleTeams} idle)</span>`;
  const feed=document.getElementById("office-feed");
  if(feed){
    const events=(data.chain_events||[]).slice(0,4);
    feed.innerHTML=events.length?`<b>Live chain</b>`+events.map(e=>
      `<div>${esc(e.from_actor||"?")} → ${esc(e.to_actor||"?")} · `+
      `${esc(e.event_type||"")} <span>${ago(e.occurred_at)}</span></div>`
      ).join(""):"";
  }
}
function selectAvatar(key,focus){
  O.selected=key;
  if(!key){ const d=document.getElementById("office-detail");
    if(d) d.hidden=true; return; }
  renderDetail(key);
  if(focus){
    const av=O.avatars.get(key);
    if(av) animateCam(av.x,av.z,Math.min(O.cam.dist,42));
  }
}
function taskListHtml(tasks,limit){
  if(!tasks||!tasks.length)
    return `<p class="office-detail-empty">No open tasks right now.</p>`;
  return `<ul class="office-detail-tasks">`+tasks.slice(0,limit||6).map(t=>
    `<li><i style="background:${STATUS_COLOR[t.status]||"#9aa3b2"}"></i>`+
    `<a href="#" data-task="${esc(t.task_key)}">${esc(t.title)}</a>`+
    `<span>${esc(STATUS_LABEL[t.status]||t.status||"")} · `+
    `${num(t.progress_pct)}%</span>${stopwatchOf(t)}</li>`).join("")+
    (tasks.length>(limit||6)?`<li class="office-detail-empty">+`+
      (tasks.length-(limit||6))+" more on the Kanban board</li>":"")+"</ul>";
}
function renderDetail(key){
  const av=O.avatars.get(key), el=document.getElementById("office-detail");
  if(!av||!el) return;
  const room=O.rooms.get(av.roomKey);
  const d=av.detail||{};
  let body="";
  if(d.kind==="manager"||d.kind==="idle"){
    body=`<p>${room.openCount} open · ${room.runningCount} running · `+
      `${room.doneCount} done total${room.overflow?
      " · +"+room.overflow+" more people queued (room shows first "+
      MAX_WORKERS+")":""}</p>`+taskListHtml(av.tasks);
  }else if(d.kind==="adiba"){
    body=`<p>CEO of the company — dispatching and coordinating. `+
      `${d.counts.running} tasks running, ${d.counts.verification} in `+
      `verification, ${d.counts.blocked} blocked, `+
      `${d.pending} decision(s) waiting for Alex.</p>`;
  }else if(d.kind==="alex"){
    body=d.pending.length?`<p>Decisions waiting for you, Boss:</p>`+
      taskListHtml(av.tasks):`<p>No decisions waiting. `+
      `The company is running itself.</p>`;
  }else if(d.kind==="mama"){
    body=`<p>Advisory review gate. ${d.queue.length} pack(s) in queue.</p>`+
      taskListHtml(d.queue);
  }else if(d.kind==="offshore"){
    body=`<p>${d.agent.badge?`<span class="office-badge">${esc(d.agent.badge)}</span> `:""}`+
      `${d.tenant?"Connected tenant <code>"+esc(d.tenant.slug)+"</code> · "+
        esc(d.tenant.status||"active")+".":
        "Not connected yet — this desk lights up when the agent joins."}</p>`+
      taskListHtml(av.tasks);
  }else{
    const t=av.task;
    body=t?`<p class="office-detail-task">${esc(t.title)}</p>
      <p><span class="office-chip" style="border-color:${
        STATUS_COLOR[t.status]||"#9aa3b2"}">${
        esc(STATUS_LABEL[t.status]||t.status)}</span>
      ${num(t.progress_pct)}% · updated ${ago(t.updated_at)}
      ${isStale(t)?" · <b>STALE</b>":""} ${stopwatchOf(t)}</p>
      <p class="office-detail-meta">Team ${esc(teamNameOf(t))} · device ${
        esc(t.device||"—")} · gate ${esc(t.gate||"none")}</p>
      <p><a href="#" data-task="${esc(t.task_key)}">Open task details →</a></p>
      ${av.tasks.length>1?"<p>Also carrying:</p>"+
        taskListHtml(av.tasks.slice(1),4):""}`
      :`<p>Idle right now — no open task.</p>`;
  }
  el.innerHTML=`<button type="button" class="office-detail-close"
      data-office-close="1" aria-label="Close details">×</button>
    <h3>${esc(av.name)}</h3>
    <p class="office-detail-room">${esc(room?room.name:"")}</p>${body}`;
  el.hidden=false;
}
/* Chain-event orbs: a new dispatch/handoff flies from the
   sender's room to the receiver's room (when both map). */
function roomForActor(actor){
  if(!actor) return null;
  const a=String(actor).toLowerCase();
  if(/adiba/.test(a)) return O.rooms.get("__ceo");
  if(/alex|owner/.test(a)) return O.rooms.get("__owner");
  if(/mama/.test(a)) return O.rooms.get("__mama");
  for(const room of O.rooms.values()){
    if(room.role!=="team") continue;
    if(a.includes(room.key.toLowerCase())||
       a.includes(room.name.toLowerCase())||
       room.name.toLowerCase().includes(a)) return room;
  }
  for(const av of O.avatars.values())
    if(av.name.toLowerCase()===a) return O.rooms.get(av.roomKey);
  return null;
}
function chainOrbs(data,first){
  const events=data.chain_events||[];
  for(const e of events.slice(0,30)){
    const id=e.event_key||(e.task_key+"|"+e.occurred_at);
    if(O.seenChain.has(id)) continue;
    O.seenChain.add(id);
    if(first||RM||O.orbs.length>=3) continue;
    if(!["dispatch","handoff","submit","verify"].includes(e.event_type))
      continue;
    const from=roomForActor(e.from_actor), to=roomForActor(e.to_actor);
    if(!from||!to||from===to) continue;
    const THREE=O.THREE;
    const orb=new THREE.Mesh(new THREE.SphereGeometry(0.42,12,10),
      new THREE.MeshBasicMaterial({color:0xffd98a}));
    orb.position.set(from.x,3.4,from.z);
    O.scene.add(orb);
    O.orbs.push({mesh:orb,from:{x:from.x,z:from.z},
                 to:{x:to.x,z:to.z},t:0});
  }
  if(O.seenChain.size>400)
    O.seenChain=new Set([...O.seenChain].slice(-200));
}

/* ---------------- camera + controls ---------------- */
function applyCam(){
  const c=O.cam;
  const sp=Math.sin(c.pol),cp=Math.cos(c.pol);
  O.camera.position.set(
    c.tx+Math.sin(c.az)*sp*c.dist,
    cp*c.dist+2,
    c.tz+Math.cos(c.az)*sp*c.dist);
  O.camera.lookAt(c.tx,0.8,c.tz);
}
function clampCam(){
  const c=O.cam,b=O.layout.bounds;
  c.dist=Math.max(16,Math.min(300,c.dist));
  c.pol=Math.max(0.55,Math.min(1.32,c.pol));
  c.tx=Math.max(b.minX,Math.min(b.maxX,c.tx));
  c.tz=Math.max(b.minZ,Math.min(b.maxZ,c.tz));
}
function animateCam(tx,tz,dist){
  if(RM){ O.cam.tx=tx;O.cam.tz=tz;if(dist)O.cam.dist=dist;clampCam();return; }
  O.camAnim={from:{tx:O.cam.tx,tz:O.cam.tz,dist:O.cam.dist},
             to:{tx,tz,dist:dist||O.cam.dist},t:0};
}
function focusRoom(room){ animateCam(room.x,room.z+2,46); }
function fitView(){
  const t=O.fitTarget||{x:O.layout.plaza.x,z:O.layout.plaza.z+9};
  animateCam(t.x,t.z,O.fitDist||118);
  O.cam.az=0; O.cam.pol=0.98;
}
function zoomBy(f){ animateCam(O.cam.tx,O.cam.tz,O.cam.dist*f); }
function groundPoint(clientX,clientY){
  const THREE=O.THREE, rect=O.renderer.domElement.getBoundingClientRect();
  const ndc=new THREE.Vector2(
    ((clientX-rect.left)/rect.width)*2-1,
    -((clientY-rect.top)/rect.height)*2+1);
  const ray=new THREE.Raycaster();
  ray.setFromCamera(ndc,O.camera);
  const plane=new THREE.Plane(new THREE.Vector3(0,1,0),0);
  const hit=new THREE.Vector3();
  return ray.ray.intersectPlane(plane,hit)?hit:null;
}
function attachControls(){
  const el=O.renderer.domElement;
  O.abort=new AbortController();
  const sig={signal:O.abort.signal};
  const pointers=new Map();
  let drag=null,pinch=null;
  el.style.touchAction="none";
  el.addEventListener("pointerdown",e=>{
    el.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    O.camAnim=null;
    if(pointers.size===2){
      const pts=[...pointers.values()];
      pinch={d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),
             cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
      drag=null;
    }else{
      drag={x:e.clientX,y:e.clientY,moved:false,
            orbit:e.button===2||e.button===1||e.shiftKey,
            ground:groundPoint(e.clientX,e.clientY)};
    }
  },sig);
  el.addEventListener("pointermove",e=>{
    if(!pointers.has(e.pointerId)){ hoverAt(e.clientX,e.clientY); return; }
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pinch&&pointers.size===2){
      const pts=[...pointers.values()];
      const d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y);
      if(pinch.d>0) O.cam.dist*=pinch.d/d;
      const cx=(pts[0].x+pts[1].x)/2,cy=(pts[0].y+pts[1].y)/2;
      panByPixels(cx-pinch.cx,cy-pinch.cy);
      pinch={d,cx,cy}; clampCam(); return;
    }
    if(!drag) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(Math.hypot(dx,dy)>4) drag.moved=true;
    if(!drag.moved) return;
    if(drag.orbit){
      O.cam.az-=dx*0.005;
      O.cam.pol-=dy*0.004;
    }else{
      const now=groundPoint(e.clientX,e.clientY);
      if(now&&drag.ground){
        O.cam.tx-=now.x-drag.ground.x;
        O.cam.tz-=now.z-drag.ground.z;
      }else panByPixels(dx,dy);
    }
    drag.x=e.clientX; drag.y=e.clientY;
    clampCam();
  },sig);
  const endPointer=e=>{
    const wasDrag=drag;
    pointers.delete(e.pointerId);
    if(pointers.size<2) pinch=null;
    if(pointers.size===0){
      drag=null;
      if(wasDrag&&!wasDrag.moved&&e.type==="pointerup")
        pickAt(e.clientX,e.clientY);
    }
  };
  el.addEventListener("pointerup",endPointer,sig);
  el.addEventListener("pointercancel",endPointer,sig);
  el.addEventListener("pointerleave",clearHover,sig);
  el.addEventListener("contextmenu",e=>e.preventDefault(),sig);
  el.addEventListener("wheel",e=>{
    e.preventDefault(); O.camAnim=null;
    const before=groundPoint(e.clientX,e.clientY);
    O.cam.dist*=e.deltaY<0?0.9:1.11;
    clampCam(); applyCam();
    const after=groundPoint(e.clientX,e.clientY);
    if(before&&after){ O.cam.tx+=before.x-after.x;
                       O.cam.tz+=before.z-after.z; clampCam(); }
  },{passive:false,signal:O.abort.signal});
  document.addEventListener("keydown",e=>{
    if(!O.active||!e.target.closest||
       !e.target.closest("#office-viewport")) return;
    const step=O.cam.dist*0.08;
    if(e.key==="ArrowLeft"){O.cam.tx-=step;}
    else if(e.key==="ArrowRight"){O.cam.tx+=step;}
    else if(e.key==="ArrowUp"){O.cam.tz-=step;}
    else if(e.key==="ArrowDown"){O.cam.tz+=step;}
    else if(e.key==="+"||e.key==="="){O.cam.dist*=0.85;}
    else if(e.key==="-"){O.cam.dist*=1.18;}
    else if(e.key==="0"){fitView();return;}
    else if(e.key==="Escape"){selectAvatar(null,false);return;}
    else return;
    e.preventDefault(); clampCam();
  },sig);
  window.addEventListener("resize",resize,sig);
}
function panByPixels(dx,dy){
  const scale=O.cam.dist/900;
  const sin=Math.sin(O.cam.az),cos=Math.cos(O.cam.az);
  O.cam.tx-=(dx*cos-dy*sin)*scale;
  O.cam.tz-=(dx*sin+dy*cos)*scale;
}
let hoverAtMs=0;
function clearHover(){
  O.hoverKey=null;
  if(O.tooltip) O.tooltip.style.display="none";
}
function hoverAt(clientX,clientY){
  const now=performance.now();
  if(now-hoverAtMs<35||!O.tooltip) return;
  hoverAtMs=now;
  const THREE=O.THREE, rect=O.renderer.domElement.getBoundingClientRect();
  const ndc=new THREE.Vector2(((clientX-rect.left)/rect.width)*2-1,
    -((clientY-rect.top)/rect.height)*2+1);
  const ray=new THREE.Raycaster(); ray.setFromCamera(ndc,O.camera);
  const hits=ray.intersectObjects(
    [...O.avatars.values()].map(a=>a.group),true);
  if(hits.length){
    const av=O.avatars.get(hits[0].object.userData.avatarKey);
    if(av){
      /* The one hovered employee stands up; projectLabels shows
         only this employee's detail card. No duplicate tooltip. */
      O.hoverKey=av.key;
      O.tooltip.style.display="none";
      O.renderer.domElement.style.cursor="pointer";
      return;
    }
  }
  clearHover();
  O.renderer.domElement.style.cursor="";
}
function pickAt(clientX,clientY){
  const THREE=O.THREE, rect=O.renderer.domElement.getBoundingClientRect();
  const ndc=new THREE.Vector2(
    ((clientX-rect.left)/rect.width)*2-1,
    -((clientY-rect.top)/rect.height)*2+1);
  const ray=new THREE.Raycaster();
  ray.setFromCamera(ndc,O.camera);
  const groups=[...O.avatars.values()].map(a=>a.group);
  const hits=ray.intersectObjects(groups,true);
  if(hits.length){
    selectAvatar(hits[0].object.userData.avatarKey,true);
    return;
  }
  const ground=groundPoint(clientX,clientY);
  if(ground){
    for(const room of O.rooms.values()){
      if(Math.abs(ground.x-room.x)<=room.w/2&&
         Math.abs(ground.z-room.z)<=room.d/2){
        focusRoom(room); return;
      }
    }
  }
  selectAvatar(null,false);
}
function resize(){
  if(!O.renderer||!O.container) return;
  const w=O.container.clientWidth||800,h=O.container.clientHeight||560;
  O.renderer.setSize(w,h,false);
  O.camera.aspect=w/h;
  O.camera.updateProjectionMatrix();
  /* Label sizes are cached for declutter; a resize (or the mobile
     48px tap-target breakpoint) can change them. */
  for(const room of O.rooms.values()) room.labelW=0;
  if(O.offshoreSign) O.offshoreSign.w=0;
}
/* ---------------- render loop ---------------- */
const _v={x:0,y:0,z:0};
function project(x,y,z,out){
  const THREE=O.THREE;
  const v=new THREE.Vector3(x,y,z).project(O.camera);
  const w=O.container.clientWidth,h=O.container.clientHeight;
  out.x=(v.x*0.5+0.5)*w; out.y=(-v.y*0.5+0.5)*h;
  out.behind=v.z>1;
  return out;
}
function startLoop(){
  let last=performance.now();
  const frame=now=>{
    if(!O.active) return;
    O.raf=requestAnimationFrame(frame);
    const dt=Math.min(0.05,(now-last)/1000); last=now;
    const t=now/1000;
    if(O.camAnim){
      const a=O.camAnim; a.t+=dt/0.85;
      const k=a.t>=1?1:1-Math.pow(1-a.t,3);
      O.cam.tx=a.from.tx+(a.to.tx-a.from.tx)*k;
      O.cam.tz=a.from.tz+(a.to.tz-a.from.tz)*k;
      O.cam.dist=a.from.dist+(a.to.dist-a.from.dist)*k;
      if(a.t>=1) O.camAnim=null;
      clampCam();
    }
    applyCam();
    updateRoomLighting(t);
    for(const av of O.avatars.values()) animateAvatar(av,t,dt);
    if(O.shadowMesh){
      if(!O._shadowTmp){ const T=O.THREE;
        O._shadowTmp={M:new T.Matrix4(),
          Q:new T.Quaternion().setFromEuler(new T.Euler(-Math.PI/2,0,0)),
          S:new T.Vector3(1,1,1),P:new T.Vector3()}; }
      const {M,Q,S,P}=O._shadowTmp;
      let si=0;
      for(const av of O.avatars.values()){
        if(si>=240) break;
        P.set(av.x,0.05,av.z); M.compose(P,Q,S);
        O.shadowMesh.setMatrixAt(si++,M);
      }
      O.shadowMesh.count=si;
      O.shadowMesh.instanceMatrix.needsUpdate=true;
    }
    for(let i=O.orbs.length-1;i>=0;i--){
      const orb=O.orbs[i]; orb.t+=dt/1.7;
      if(orb.t>=1){
        O.scene.remove(orb.mesh);
        orb.mesh.geometry.dispose(); orb.mesh.material.dispose();
        O.orbs.splice(i,1); continue;
      }
      const k=orb.t;
      orb.mesh.position.set(
        orb.from.x+(orb.to.x-orb.from.x)*k,
        3.4+Math.sin(k*Math.PI)*4.5,
        orb.from.z+(orb.to.z-orb.from.z)*k);
    }
    O.renderer.render(O.scene,O.camera);
    if(O.firstFrameMs==null)
      O.firstFrameMs=Math.round(performance.now()-(O.mountStartedAt||now));
    projectLabels();
    /* FPS + adaptive pixel ratio: keep it smooth on weak GPUs,
       never let the office drag the whole site down. */
    O.fpsFrames++;
    if(now-O.fpsAt>1000){
      O.fps=Math.round(O.fpsFrames*1000/(now-O.fpsAt));
      O.fpsFrames=0; O.fpsAt=now;
      const perf=document.getElementById("office-perf");
      if(perf) perf.textContent=O.fps+" fps · "+
        O.avatars.size+" people · "+O.rooms.size+" rooms · "+
        rendererInfo();
      if(O.fps<28&&O.pixelRatio>1){
        O.pixelRatio=Math.max(1,O.pixelRatio-0.5);
        O.renderer.setPixelRatio(O.pixelRatio); resize();
      }
    }
  };
  O.mountStartedAt=performance.now();
  O.fpsAt=performance.now(); O.fpsFrames=0;
  O.raf=requestAnimationFrame(frame);
}
function rendererInfo(){
  try{ return O.renderer.info.render.calls+" draw calls"; }
  catch(e){ return ""; }
}
/* Label priority for declutter (label fix 2026-12-05): what Alex
   must read first wins its exact anchor; lower signs nudge. */
function labelPriority(room){
  if(room.lightState==="blocked"||room.lightState==="waiting") return 0;
  if(room.lightState==="running") return 1;
  if(room.lightState==="verification") return 2;
  if(room.role==="ceo"||room.role==="owner"||room.role==="mama") return 3;
  if(room.role==="offshore"||room.role==="resting") return 4;
  return room.openCount?5:6;
}
function projectLabels(){
  const out={x:0,y:0,behind:false};
  const vw=O.container.clientWidth||800, vh=O.container.clientHeight||560;
  const narrow=vw<640;
  /* Declutter (Alex 2026-12-05 label fix): audit screenshot showed
     Owner/CEO/Planning/Backend pills stacked on each other and the
     Offshore sign clipped off the right edge. Every visible label
     is now (1) clamped inside the viewport — no edge clipping —
     and (2) placed in priority order; a sign that would overlap an
     already-placed one nudges vertically in small steps (its static
     entrance anchor never moves — only screen-space collision
     avoidance). If it still cannot fit at the wide view, a
     low-priority team sign hides until zoom-in instead of covering
     a working room's sign. Deterministic per camera position, so
     signs do not jitter frame to frame. Sizes are cached and only
     re-measured when the sign text changes or the viewport resizes. */
  const placed=[];
  /* HUD elements are blockers too: a sign must never sit under the
     stats chips, zoom controls, Live chain feed or perf pill
     (proof round 1: Resting Room sign covered the feed). Rects are
     cached 500ms so the render loop does not thrash layout. */
  const nowMs=performance.now();
  if(!O._hudRects||nowMs-(O._hudRectAt||0)>500){
    O._hudRectAt=nowMs; O._hudRects=[];
    const vr=O.container.getBoundingClientRect();
    const els=["office-hud-stats","office-feed","office-perf"]
      .map(id=>document.getElementById(id));
    if(O.hud) els.push(O.hud.querySelector(".office-hud-controls"));
    for(const el of els){
      if(el&&el.offsetParent!==null){
        const r=el.getBoundingClientRect();
        if(r.width) O._hudRects.push({x1:r.left-vr.left-4,
          y1:r.top-vr.top-4,x2:r.right-vr.left+4,
          y2:r.bottom-vr.top+4});
      }
    }
  }
  for(const r of O._hudRects) placed.push(r);
  const overlapArea=(a,b)=>{
    const x=Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1);
    const y=Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1);
    return x>0&&y>0?x*y:0; };
  const place=(el,x,y,w,h,priority,hideIfStuck)=>{
    const cx=Math.max(w/2+6,Math.min(vw-w/2-6,x));
    const step=h+6, maxShift=narrow?168:126;
    let best=null;
    for(const k of [0,-1,1,-2,2,-3,3,-4,4,-5,5]){
      if(Math.abs(k*step)>maxShift) continue;
      const cy=y+k*step;
      if(cy<h+6||cy>vh-6) continue;
      const rect={x1:cx-w/2-2,y1:cy-h-2,x2:cx+w/2+2,y2:cy+2};
      let area=0;
      for(const p of placed) area+=overlapArea(rect,p);
      if(area===0){ best={cx,cy,rect}; break; }
      if(!best||area<best.area) best={cx,cy,rect,area};
    }
    if(!best||(best.area>0&&hideIfStuck)){
      el.style.display="none"; return false; }
    placed.push(best.rect);
    el.style.display="block";
    el.style.transform=`translate(-50%,-100%) translate(${
      best.cx.toFixed(1)}px,${best.cy.toFixed(1)}px)`;
    el.style.opacity="1";
    return true;
  };
  for(const av of O.avatars.values()){
    /* Alex 2026-12-05 ~16:43: zooming must not pop employee
       cards open. Exactly one card can show — the hovered
       employee, who is standing up in poseFor(). */
    if(O.hoverKey===av.key&&av.hasCard){
      project(av.x,2.9,av.z,out);
      if(out.behind) av.card.style.display="none";
      else{
        av.card.style.display="block";
        place(av.card,out.x,out.y,
          av.card.offsetWidth||168,av.card.offsetHeight||92,-1,false);
      }
    }else av.card.style.display="none";
    av.nameEl.style.display="none";
  }
  /* Clarity (Alex 2026-12-05 ~16:57 screenshot): 39 two-line cards
     at the wide view were an unreadable jungle. Wide view now shows
     only rooms that need Alex's eye — working / verification /
     blocked / open, plus Owner, CEO, Mama, offshore, resting.
     Idle team signs return as soon as he zooms in, still on their
     fixed entrance anchor. Working rooms also blink (lighting). */
  const wide=O.cam&&O.cam.dist>78;
  const scale=narrow&&wide?0.8:wide?0.9:1;
  const items=[];
  for(const room of O.rooms.values()){
    if(!room.labelEl) continue;
    if(!O.labelsOn||(wide&&room.role==="team"&&!room.openCount)){
      room.labelEl.style.display="none"; continue; }
    project(room.signX,room.signY,room.signZ,out);
    if(out.behind){ room.labelEl.style.display="none"; continue; }
    if(!room.labelW){
      room.labelEl.style.display="block";
      room.labelW=room.labelEl.offsetWidth||140;
      room.labelH=room.labelEl.offsetHeight||26;
    }
    items.push({el:room.labelEl,x:out.x,y:out.y,
      w:room.labelW*scale,h:room.labelH*scale,
      priority:labelPriority(room),room});
  }
  /* Offshore zone title: lowest priority, nudges/hides first.
     No Resting zone sign any more — its occupancy sign already
     says "Resting Room · N resting" (duplicate clutter removed). */
  if(O.restingSign) O.restingSign.el.style.display="none";
  if(O.offshoreSign){
    if(O.labelsOn&&wide){
      project(O.offshoreSign.x,4.6,O.offshoreSign.z,out);
      if(out.behind) O.offshoreSign.el.style.display="none";
      else{
        if(!O.offshoreSign.w){
          O.offshoreSign.el.style.display="block";
          O.offshoreSign.w=O.offshoreSign.el.offsetWidth||150;
          O.offshoreSign.h=O.offshoreSign.el.offsetHeight||26;
        }
        items.push({el:O.offshoreSign.el,x:out.x,y:out.y,
          w:O.offshoreSign.w,h:O.offshoreSign.h,priority:7,room:null});
      }
    }else O.offshoreSign.el.style.display="none";
  }
  items.sort((a,b)=>a.priority-b.priority||a.y-b.y);
  for(const it of items){
    const hideIfStuck=it.priority>=5||(narrow&&wide)||
      (narrow&&it.priority>=2&&it.room&&it.room.role==="team");
    if(place(it.el,it.x,it.y,it.w,it.h,it.priority,hideIfStuck)&&
       scale!==1)
      it.el.style.transform+=` scale(${scale})`;
    if(it.room)
      it.el.style.zIndex=it.room.lightState==="running"?"18":"12";
  }
}
})();
