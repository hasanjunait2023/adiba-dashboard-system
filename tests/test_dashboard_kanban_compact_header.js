/* Kanban + Mama Queue compact header (Alex 2026-12-06 01:15):
   big title/sub/KPI cards removed, one toolbar row, board gets
   maximum area, left/right scroll visible (height-capped board,
   column-internal vertical scroll). */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
global.localStorage={getItem:()=>null,setItem:()=>{}};
const D=require("../api/dashboard.js");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");
const mk=(status,gate)=>({task_key:"t-"+Math.random(),title:"Task "+status,
  status,gate:gate||"none",team_id:"frontend",assignee_team:"Frontend Team",
  progress_pct:10,receipts:1,created_at:new Date().toISOString(),
  updated_at:new Date().toISOString()});
const data={tasks:[mk("চলছে"),mk("পাওয়া"),mk("সম্পন্ন"),
  mk("অনুমোদন-অপেক্ষা","mama"),mk("চলছে","mama")],
  spaces:[],teams:[{team_key:"frontend",name:"Frontend Team"}],
  tenants:[],tenant_overview:[]};
D.state.tenantView="adiba"; D.state.kanbanMode="normal";
const k=D.pageKanban(data);
assert(k.includes('class="board-toolbar"'),"kanban toolbar");
assert(k.includes('class="board-title"'),"small kanban title");
assert(!k.includes("<h1>"),"no big h1 on kanban");
assert(!k.includes('class="sub"'),"no sub paragraph on kanban");
assert(k.includes("board-normal"),"normal board present");
assert(k.includes("data-kanban-mode"),"mode toggle kept");
const m=D.pageMama(data);
assert(m.includes('class="board-toolbar"'),"mama toolbar");
assert(!m.includes("<h1>"),"no big h1 on mama queue");
assert(!m.includes('class="grid kpis"'),"no big KPI cards on mama queue");
assert(m.includes("board-stat"),"inline stat chips");
assert(m.includes("mama-board"),"mama board present");
/* LR scroll visible: height-capped board + column scroll + scrollbar */
assert(css.includes(".kanban.board-normal{max-height:calc(100dvh - 168px)"),
  "normal board height cap so LR scrollbar stays visible");
assert(css.includes(".mama-board{max-height:calc(100dvh - 168px)}"),
  "mama board maximum height");
assert(css.includes(".board-toolbar{display:flex"),"toolbar css");
console.log("KANBAN_COMPACT_HEADER_TEST_OK");
