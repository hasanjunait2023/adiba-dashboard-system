/* UI audit harness (perf plan §12): mock API payload → সব route × desktop/tablet/mobile।
   চালানো: node tests/e2e/ui_audit.js api <out-dir>  (Playwright pre-installed)
   রিপোর্ট: page error, horizontal overflow, clipped text, ছোট tap target, render ms, DOM size + screenshot। */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const API = process.argv[2], OUT = process.argv[3];
const now = Date.now(), iso = ms => new Date(ms).toISOString();
const ST = ["চলছে","todo","blocked","done","review","parked"];
const teams=["Planning","Backend","Frontend","Trading-Research","Ops"];
const longT="একটি অনেক লম্বা task title যেটা কার্ডে ঠিকমতো wrap/ellipsis হয় কিনা দেখার জন্য — VeryLongUnbrokenIdentifier_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789";
const tasks=[...Array(500)].map((_,i)=>({tenant_id:"adiba",space:"sp"+(i%6),list:"l"+(i%10),task_key:"T-"+i,
 title:i%17===0?longT:"Task "+i+" — engine backtest review",status:ST[i%6],assignee_team:teams[i%5],team:teams[i%5],
 device:["new_vps","laptop","phone"][i%3],gate:"none",receipts:i%3,priority:["P0","P1","P2"][i%3],
 updated_at:iso(now-i*600e3),created_at:iso(now-i*900e3),completed_at:i%6===3?iso(now-i*300e3):null,chain_count:i%4}));
const D={generated_at:iso(now),tenant_id:"adiba",tenant_view:"adiba",principal_kind:"owner",
 spaces:[...Array(6)].map((_,i)=>({tenant_id:"adiba",space_key:"sp"+i,name:i===0?"Mentor: Very Long Mentor Project Name For Sidebar Overflow":"Project "+i,sort_order:i})),
 lists:[...Array(10)].map((_,i)=>({list_key:"l"+i,name:"List "+i,space_key:"sp"+(i%6)})),
 tasks, subtasks:[], chain_events:tasks.slice(0,200).map((t,i)=>({event_key:"e"+i,task_key:t.task_key,from_actor:"A",to_actor:"B",occurred_at:t.updated_at,kind:"handoff"})),
 receipts:[], blockers:tasks.filter(t=>t.status==="blocked").slice(0,20).map((t,i)=>({blocker_key:"b"+i,task_key:t.task_key,title:"Blocker "+i,reason:"waiting",status:"OPEN",opened_at:t.updated_at})),
 decision_requests:[...Array(8)].map((_,i)=>({request_key:"d"+i,title:"Decision "+i+" "+(i===0?longT:""),status:"pending",tier:"tier_c",created_at:iso(now-i*3600e3)})),
 decision_responses:[], teams:teams.map(t=>({name:t,team_key:t.toLowerCase()})),
 device_metrics:[{device_key:"new_vps",label:"New VPS",online:true,checked_at:iso(now),cpu:42,mem:61,disk:70},{device_key:"laptop",label:"Laptop",online:false,checked_at:iso(now-9e6)}],
 engines:[...Array(5)].map((_,i)=>({engine_key:"E"+i,name:"Engine "+i,status:"research"})),
 mentors:[...Array(6)].map((_,i)=>({mentor_key:"m"+i,name:"Mentor "+i})),
 chat_threads:[...Array(5)].map((_,i)=>({thread_key:"c"+i,title:"Thread "+i,unread_count:i,last_message_at:iso(now-i*6e5)})),
 chat_messages:[], hub_chat_threads:[], counts:{}, headline_counts:[], hourly_task_counts:[], daily_task_counts:[],
 hourly_new_tasks:[], hourly_completed_tasks:[], team_work_stats:[], tenants:[{tenant_id:"adiba",name:"Adiba"}],
 tenant_projects:[], journal_agg:[], journal_recent:[], journal_by_mentor:[], journal_by_engine:[], journal_periods:[],
 nodes:[], edges:[], backtest_runs:[], strategies:[], risk_configs:[], mentor_gates:[], audit_recent:[], scheduled_tasks:[],
 project_milestones:[], parked_tasks:[], mentor_resource_ledger:[], cross_tasks:[], automation_counts:{}, approvals:[],
 agent_cards:[], trading_rules:[], sections:[], presence_sla:null, mama_breakdown:null, decisions:[], board_truth:null,
 automation_settings:null, automation_events:[], attention_tasks:[], attention_actions:[], security_graph:null,
 tenant_overview:[], deploy:{}, host:{}, flow_metrics:null, evidence_registry:null, ops_health:null};
const CT={".js":"text/javascript",".css":"text/css",".html":"text/html",".webmanifest":"application/manifest+json",".woff2":"font/woff2"};
const pages=["home","chats","agents","trading","projects","decisions","kanban","timeline","team","kpi","org","office","brain","alignment","chain","task-flow","blockers","mama","risk","finance","goal","devices","reports","alerts","audit","problems","next-moves","adiba-kanban","settings","access","evidence","learning","mentor-discovery","project/sp0/overview","search"];
const VPS={desktop:{width:1440,height:900},tablet:{width:820,height:1180},mobile:{width:390,height:844}};
(async()=>{
 const b=await chromium.launch(); const results=[];
 for(const [vpName,vp] of Object.entries(VPS)){
  const ctx=await b.newContext({viewport:vp,deviceScaleFactor:1,serviceWorkers:"block"});
  await ctx.route("**/*",async r=>{
   const u=new URL(r.request().url()); let p=u.pathname;
   if(p==="/api/v1/dashboard") return r.fulfill({json:D});
   if(p==="/api/v1/board/events") return r.fulfill({status:200,headers:{"content-type":"text/event-stream"},body:"retry: 600000\n\n"});
   if(p.startsWith("/api/")) return r.fulfill({json:r.request().method()==="GET"?{items:[],total:0}:{ok:true}});
   if(p==="/"||p==="/board") p="/dashboard.html";
   const f=path.join(API,p); if(fs.existsSync(f)&&fs.statSync(f).isFile()) return r.fulfill({body:fs.readFileSync(f),headers:{"content-type":CT[path.extname(f)]||"application/octet-stream"}});
   return r.fulfill({status:404,body:""});
  });
  const page=await ctx.newPage(); const errs=[];
  page.on("pageerror",e=>errs.push({type:"pageerror",msg:String(e.message).slice(0,200)}));
  page.on("console",m=>{ if(m.type()==="error"&&!/404|Failed to load resource/.test(m.text())) errs.push({type:"console",msg:m.text().slice(0,200)}); });
  await page.goto("http://adiba.test/"); await page.waitForSelector(".shell",{timeout:20000}).catch(()=>{});
  for(const pg of pages){
   errs.length=0;
   const t0=Date.now(); await page.evaluate(h=>{location.hash="#/"+h;},pg); await page.waitForTimeout(700);
   const m=await page.evaluate(()=>{
    const vw=document.documentElement.clientWidth, se=document.scrollingElement;
    const out={docOverflowX:se.scrollWidth-vw, offRight:[], clipped:0, smallTaps:0, overlapsFixed:0};
    const isScrollable=el=>{for(let a=el.parentElement;a;a=a.parentElement){const s=getComputedStyle(a);if(/(auto|scroll|hidden|clip)/.test(s.overflowX)&&a!==document.body&&a!==document.documentElement)return true;}return false;};
    for(const el of document.querySelectorAll("main *, aside *, .topbar *")){
     const r=el.getBoundingClientRect(); if(!r.width||!r.height) continue;
     const s=getComputedStyle(el); if(s.visibility==="hidden"||s.display==="none") continue;
     if(r.right>vw+2&&!isScrollable(el)&&out.offRight.length<6) out.offRight.push((el.className&&String(el.className).slice(0,40))||el.tagName);
     if(el.children.length===0&&!el.closest(".sr-only")&&el.textContent.trim()&&el.scrollWidth>el.clientWidth+2&&s.textOverflow!=="ellipsis"&&/(hidden|clip)/.test(s.overflowX)) out.clipped++;
     if(vw<500&&(el.tagName==="BUTTON"||el.tagName==="A")&&(r.height<32||r.width<32)) out.smallTaps++;
    }
    out.domNodes=document.getElementsByTagName("*").length;
    out.empty=!document.querySelector("main")||document.querySelector("main").innerText.trim().length<20;
    return out;});
   const ms=await page.evaluate(()=>{const t=performance.now(); window.dispatchEvent(new HashChangeEvent("hashchange")); return performance.now()-t;});
   results.push({vp:vpName,page:pg,renderMs:Math.round(ms),...m,errors:[...errs]});
   if(["home","kanban","task-flow","chats","devices"].includes(pg)) await page.screenshot({path:`${OUT}/${vpName}-${pg.replace(/\//g,"_")}.png`});
  }
  await ctx.close();
 }
 await b.close(); fs.writeFileSync(OUT+"/results.json",JSON.stringify(results,null,1));
 for(const r of results){ const bad=r.docOverflowX>0||r.offRight.length||r.errors.length||r.clipped||r.empty||(r.smallTaps>5);
  if(bad) console.log(`${r.vp.padEnd(7)} ${r.page.padEnd(22)} render=${r.renderMs}ms dom=${r.domNodes} ovX=${r.docOverflowX} off=${JSON.stringify(r.offRight)} clip=${r.clipped} taps<32=${r.smallTaps} empty=${r.empty} err=${JSON.stringify(r.errors.slice(0,2))}`); }
 const rm=results.filter(r=>r.vp==="desktop").map(r=>[r.page,r.renderMs,r.domNodes]).sort((a,b)=>b[1]-a[1]).slice(0,10); console.log("SLOWEST desktop renders (ms, DOM nodes):",JSON.stringify(rm));
})();
