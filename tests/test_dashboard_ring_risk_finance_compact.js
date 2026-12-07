/* Devices app-hero ring text fit + Risk/Finance KPI compact
   (Alex 2026-12-06): ring font inner circle-এর মাপে, Risk/
   Finance scoped compact, honest zero/Demo LOCKED অপরিবর্তিত। */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
global.localStorage={getItem:()=>null,setItem:()=>{}};
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");
/* Ring: font scaled to compact ring, no wrap/clip */
assert(css.includes(".app-hero-ring b{font-size:.92rem;white-space:nowrap}"),
  "ring big text scaled + nowrap");
assert(css.includes(".app-hero-ring{width:56px;height:56px}"),
  "mobile ring slightly larger");
assert(css.includes(".app-hero-ring>span{width:45px;height:45px}"),
  "mobile ring inner 45px");
assert(css.includes(".app-hero-ring b{font-size:.8rem}"),
  "mobile ring big text fits inner");
assert(css.includes(".app-hero-ring small{font-size:.5rem"),
  "mobile ring label fits inner");
/* Risk compact scoped */
assert(css.includes("main.page-risk .kpi{padding:12px 14px}"),
  "risk kpi compact padding");
assert(css.includes("main.page-risk .grid.cols3>.kpi:last-child{grid-column:1/-1}"),
  "risk mobile 2+1 grid");
const risk=js;
assert(risk.includes("LOCKED"),"demo gate locked still shown");
assert(risk.includes("Per-trade risk"),"per-trade risk kept");
assert(risk.includes("Tier C"),"tier c note kept");
/* Finance compact scoped, project tab untouched by selector */
assert(css.includes("main.page-finance .kpi{padding:12px 14px}"),
  "finance kpi compact padding");
assert(css.includes("main.page-finance .grid.kpis>.kpi:first-child .num{font-size:1.7rem}"),
  "finance first kpi num compact");
const fin=js;
assert(fin.includes("Demo profit is not real income"),
  "honest demo note kept");
assert(fin.includes('class="grid kpis"'),"finance kpi grid kept");
console.log("RING_RISK_FINANCE_COMPACT_TEST_OK");
