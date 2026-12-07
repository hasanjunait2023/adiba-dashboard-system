/* Mobile Kanban filter scroll row + Devices/Trading compact
   (Alex 2026-12-06): toolbar এক সারি, filter horizontal scroll;
   Devices stat strip এক সারি; Trading KPI ছোট + 6-grid 3+3. */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
global.localStorage={getItem:()=>null,setItem:()=>{}};
const D=require("../api/dashboard.js");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");
/* Mobile toolbar: nowrap + filters scroll row, title hidden */
assert(css.includes(".board-toolbar{flex-wrap:nowrap;overflow:hidden}"),
  "mobile toolbar one row");
assert(css.includes(".board-title{display:none}"),
  "mobile board title hidden (app-head names the page)");
assert(css.includes(".board-toolbar:not(:has(.filters))"),
  "mama chips scroll row");
/* Devices compact strip */
assert(css.includes(".dev-stat{flex:1 0 134px}"),
  "mobile dev-stats one scroll row");
assert(css.includes("main.page-devices .dev-stat{padding:10px 14px"),
  "dev-stat compact padding");
const dev=D.pageDevices({tasks:[],device_metrics:[]});
assert(dev.includes('class="dev-stats"'),"devices stat strip kept");
assert(dev.includes("Live devices"),"devices stat content kept");
/* Trading compact KPI + even 6-grid */
assert(css.includes("main.page-trading .grid.kpis.kpis-6"),
  "trading 6-kpi even grid css");
const tr=D.pageTrading({tasks:[],engines:[],mentors:[],counts:[],
  journal_agg:[],journal_periods:[],journal_recent:[],
  journal_by_engine:[],journal_by_mentor:[],backtest_runs:[]});
assert(tr.includes('class="grid kpis kpis-6"'),"trading kpis-6 markup");
assert(tr.includes("LOCKED"),"demo gate locked still shown");
assert(tr.includes("Engines: 0"),"honest zero kept");
/* Kanban filters markup unchanged (scroll is CSS) */
const k=D.pageKanban({tasks:[],spaces:[],teams:[],tenants:[],
  tenant_overview:[]});
assert(k.includes('class="filters"'),"kanban filters present");
assert(k.includes("data-kanban-mode"),"mode toggle kept in scroll row");
console.log("MOBILE_FILTER_COMPACT_TEST_OK");
