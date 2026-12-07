/* Goal/Reports KPI compact (Alex 2026-12-06): scoped pattern,
   honest zero/Demo LOCKED/report draft অপরিবর্তিত। */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
global.localStorage={getItem:()=>null,setItem:()=>{}};
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");
/* Goal compact scoped */
assert(css.includes("main.page-goal .goal-hero{gap:14px;margin-bottom:10px;padding:14px 16px}"),
  "goal hero compact");
assert(css.includes("main.page-goal .goal-hero-big{font-size:1.9rem}"),
  "goal hero big compact");
assert(css.includes("main.page-goal .goal-months .kpi{padding:12px 14px}"),
  "goal months kpi compact padding");
assert(css.includes("main.page-goal .goal-months .kpi .num{font-size:1.3rem!important}"),
  "goal months num beats inline 1.5rem");
assert(css.includes("main.page-goal .goal-months .kpi .num{font-size:1.05rem!important}"),
  "goal months mobile num compact");
assert(js.includes("Demo Gate"),"demo gate kept");
assert(js.includes("LOCKED"),"demo gate locked kept");
assert(js.includes("not income"),"honest demo note kept");
assert(js.includes("Tier C stays with Alex"),"tier c note kept");
/* Reports compact scoped, draft/copy kept */
assert(css.includes("main.page-reports>.card{padding:14px 16px}"),
  "reports card compact");
assert(css.includes("main.page-reports pre.report{max-height:300px"),
  "reports pre compact height");
assert(css.includes("main.page-reports pre.report{max-height:260px"),
  "reports pre mobile compact height");
assert(js.includes("dailyReportText(D)"),"daily draft kept");
assert(js.includes("data-copy-report"),"copy button kept");
assert(js.includes("No report archive in the DB yet"),
  "honest archive empty state kept");
console.log("GOAL_REPORTS_COMPACT_TEST_OK");
