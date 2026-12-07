/* Goal mobile months scroll row + Evidence/Alerts compact
   (Alex 2026-12-06): scoped pattern, honest zero/Demo LOCKED/
   attention lifecycle/evidence search অপরিবর্তিত। */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
global.localStorage={getItem:()=>null,setItem:()=>{}};
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");
/* Goal mobile months এক সারি scroll row */
assert(css.includes("main.page-goal .goal-months{display:flex;flex-wrap:nowrap;"),
  "goal months mobile flex row");
assert(css.includes("overflow-x:auto;scroll-snap-type:x mandatory;"),
  "goal months scroll + snap");
assert(css.includes("main.page-goal .goal-months .kpi{flex:0 0 72%;min-width:0;"),
  "goal month card peek width");
assert(js.includes("goal-months"),"goal months markup kept");
assert(js.includes("LOCKED"),"demo gate locked kept");
assert(js.includes("not income"),"honest demo note kept");
/* Evidence compact scoped, search/registry/perf kept */
assert(css.includes("main.page-evidence>.card{padding:14px 16px;margin-bottom:10px!important}"),
  "evidence card compact");
assert(css.includes("main.page-evidence .evidence-hit{padding:8px 10px;border-radius:12px}"),
  "evidence hit compact");
assert(css.includes("main.page-evidence .grid.kpis .kpi .num{font-size:1.3rem}"),
  "perf kpi num compact");
assert(js.includes("evidenceRegistryCard(D)"),"evidence registry kept");
assert(js.includes("performanceCardHtml(D)"),"performance card kept");
assert(js.includes("data-evidence-search"),"evidence search kept");
assert(js.includes("Owner-only"),"perf owner-only kept");
/* Alerts compact scoped, lifecycle kept */
assert(css.includes("main.page-alerts>.card{padding:14px 16px}"),
  "alerts card compact");
assert(css.includes("main.page-alerts .att-row{padding:8px 10px;margin:6px 0;gap:8px}"),
  "alerts row compact");
assert(js.includes("attentionQueue(D, now)"),"attention queue kept");
assert(js.includes("data-attention"),"attention actions kept");
assert(js.includes("Nothing needs action"),"alerts empty state kept");
console.log("GOAL_MONTHS_EVIDENCE_ALERTS_COMPACT_TEST_OK");
