/* Utilization KPI headline test (Alex 2026-12-06 04:49 +06)
   node backend/tests/test_dashboard_utilization_kpi_headline.js
   Fixture data only — labelled fixture, never live numbers. */
"use strict";
const assert=require("assert");
const D=require("../api/dashboard.js");

const base={
  tenant_view:"adiba", tasks:[], spaces:[], mentors:[],
  decision_requests:[], chain_events:[], journal_agg:[],
  headline_counts:[{tenant_id:"adiba",total_tasks:100,
    running_count:11,verification_count:14,done_count:50,
    done_today:5,blocked_count:1,parked_count:2,ready_count:3,
    alarm_tasks:0,actionable_queue_tasks:4,queue_tasks:6,
    justified_wait_tasks:2,mama_open_count:2,
    recurring_active_count:0,
    verification_oldest_age_seconds:828,
    verification_p50_age_seconds:246,
    verification_p95_age_seconds:828}],
  mentor_gates:[
    {tenant_id:"adiba",mentor_id:"MENTOR-001",ready_for_test:0,
     updated_at:"2026-12-06T04:00:00+06:00"},
    {tenant_id:"adiba",mentor_id:"MENTOR-002",ready_for_test:0,
     updated_at:"2026-12-06T04:00:00+06:00"},
    /* পুরনো row — সর্বশেষটাই জিতবে, দ্বিগুণ যোগ নয় */
    {tenant_id:"adiba",mentor_id:"MENTOR-002",ready_for_test:9,
     updated_at:"2026-12-05T04:00:00+06:00"},
    /* অন্য tenant — adiba view-তে ঢুকবে না */
    {tenant_id:"zara",mentor_id:"MENTOR-009",ready_for_test:7,
     updated_at:"2026-12-06T04:00:00+06:00"}],
  flow_metrics:{mama:{verdict_latency:{count:12,
    median_seconds:5400,p90_seconds:14400}}}};

let html=D.utilizationKpiHeadlineHtml(base);
assert(html.includes('data-utilization-kpi-headline="1"'),"strip marker");
assert(html.includes("READY_FOR_TEST"),"ready label");
assert(/data-util-kpi="ready-for-test"[\s\S]*?<div class="num">0<\/div>/
  .test(html),"ready sum 0 from latest rows only");
assert(html.includes("2 mentor gate record(s)"),"gate record count");
assert(html.includes("Mama verdict latency"),"latency label");
assert(html.includes("1.5h median"),"latency median");
assert(html.includes("p90 4.0h"),"latency p90");
assert(html.includes("n=12"),"latency denominator");
assert(html.includes("WIP / cap"),"wip label");
assert(html.includes("25 / 40"),"wip = running 11 + verification 14, cap 40");
assert(html.includes("target 24"),"wip target 24");
assert(html.includes("Verification age (oldest)"),"age label");
assert(html.includes("14m"),"oldest age 828s from headline_counts");
assert(html.includes("oldest of 14 in verification"),"age denominator");
assert(!/busy\s*%|%\s*busy|teams busy/i.test(html),
  "no all-teams-busy % headline");

/* Home (Alex 2026-12-06 22:25): Today Focus prominent উপরে,
   util strip ছোট compact হয়ে তার নিচে */
const home=D.pageHome(base);
assert(home.includes('data-utilization-kpi-headline="1"'),"home strip");
assert(home.indexOf("today-strip")<
  home.indexOf('data-utilization-kpi-headline="1"'),
  "today focus above compact util strip");
assert(home.includes("home-util-compact"),"util compact wrapper");
assert(!/busy\s*%|%\s*busy/i.test(home),"home has no busy % headline");

/* UNKNOWN সৎ label: data নেই মানে বানানো সংখ্যা নয় */
html=D.utilizationKpiHeadlineHtml({tenant_view:"adiba",tasks:[],
  headline_counts:[{tenant_id:"adiba",total_tasks:3,running_count:1,
    verification_count:2,verification_oldest_age_seconds:null}],
  mentor_gates:[],flow_metrics:null});
assert((html.match(/UNKNOWN/g)||[]).length>=3,
  "ready+latency+age UNKNOWN without data");
assert(html.includes("3 / 40"),"wip still from aggregate");
assert(html.includes("not invented"),"honest unknown note");

/* আংশিক gate data (একটা null) = UNKNOWN, আংশিক যোগ মোট নয় */
html=D.utilizationKpiHeadlineHtml(Object.assign({},base,{
  mentor_gates:[
    {tenant_id:"adiba",mentor_id:"MENTOR-001",ready_for_test:2,
     updated_at:"2026-12-06T04:00:00+06:00"},
    {tenant_id:"adiba",mentor_id:"MENTOR-002",ready_for_test:null,
     updated_at:"2026-12-06T04:00:00+06:00"}]}));
assert(/data-util-kpi="ready-for-test"[\s\S]*?UNKNOWN/.test(html),
  "partial ready data stays UNKNOWN");

/* verification queue 0 = —, UNKNOWN নয় */
html=D.utilizationKpiHeadlineHtml(Object.assign({},base,{
  headline_counts:[Object.assign({},base.headline_counts[0],
    {verification_count:0,verification_oldest_age_seconds:null})]}));
assert(html.includes("verification queue 0"),"empty verification honest");

/* WIP cap পেরোলে লাল */
html=D.utilizationKpiHeadlineHtml(Object.assign({},base,{
  headline_counts:[Object.assign({},base.headline_counts[0],
    {running_count:30,verification_count:15})]}));
assert(html.includes("45 / 40"),"wip over cap value");
assert(/data-util-kpi="wip-cap"[\s\S]*?var\(--red\)/.test(html),
  "wip over transitional cap is red");

/* boardTotals p50/p95 surface (2026-12-06): headline tenant-স্তরের
   সঠিক percentile_disc মান KPI card-এ উঠবে */
assert(html.includes("WIP / cap"),"fixture sanity");
html=D.utilizationKpiHeadlineHtml(base);
assert(html.includes("p50 4m"),"p50 246s surfaced on KPI card");
assert(html.includes("p95 14m"),"p95 828s surfaced on KPI card");
let agg=D.boardTotals(base);
assert.strictEqual(agg.verificationP50AgeSeconds,246,"boardTotals p50");
assert.strictEqual(agg.verificationP95AgeSeconds,828,"boardTotals p95");
assert.strictEqual(agg.verificationOldestAgeSeconds,828,"oldest unchanged");

/* all-view multi-tenant: merged percentile aggregate থেকে জানা
   যায় না — max-merge সাজানো নয়, null/UNKNOWN; oldest max হুবহু */
const allView=Object.assign({},base,{tenant_view:"all",
  headline_counts:[
    Object.assign({},base.headline_counts[0]),
    {tenant_id:"zara",total_tasks:10,running_count:1,
     verification_count:3,verification_oldest_age_seconds:3600,
     verification_p50_age_seconds:1800,
     verification_p95_age_seconds:3600}]});
agg=D.boardTotals(allView);
assert.strictEqual(agg.verificationOldestAgeSeconds,3600,
  "all-view oldest = max exact");
assert.strictEqual(agg.verificationP50AgeSeconds,null,
  "all-view multi-tenant p50 UNKNOWN not max-merge");
assert.strictEqual(agg.verificationP95AgeSeconds,null,
  "all-view multi-tenant p95 UNKNOWN not max-merge");
html=D.utilizationKpiHeadlineHtml(allView);
assert(html.includes("p50/p95 UNKNOWN"),"KPI card honest UNKNOWN");
assert(!html.includes("p50 30m"),"no fabricated max p50 on card");

/* all-view কিন্তু এক tenant-এই verification (অন্য row null):
   ওই এক row-র percentile-ই হুবহু merged percentile */
agg=D.boardTotals(Object.assign({},base,{tenant_view:"all",
  headline_counts:[
    Object.assign({},base.headline_counts[0]),
    {tenant_id:"zara",total_tasks:10,running_count:1,
     verification_count:0,verification_oldest_age_seconds:null,
     verification_p50_age_seconds:null,
     verification_p95_age_seconds:null}]}));
assert.strictEqual(agg.verificationP50AgeSeconds,246,
  "single non-null tenant p50 exact");
assert.strictEqual(agg.verificationP95AgeSeconds,828,
  "single non-null tenant p95 exact");

/* headline column নেই (পুরনো payload): team fallback এক-row নিয়মে */
agg=D.boardTotals({tenant_view:"adiba",tasks:[],
  headline_counts:[{tenant_id:"adiba",total_tasks:5,
    verification_count:2,verification_oldest_age_seconds:600}],
  team_work_stats:[{tenant_id:"adiba",canonical_team:"Frontend Team",
    total_tasks:5,verification_count:2,
    verification_oldest_age_seconds:600,
    verification_p50_age_seconds:300,
    verification_p95_age_seconds:600}]});
assert.strictEqual(agg.verificationP50AgeSeconds,300,
  "team fallback p50 single row");
assert.strictEqual(agg.verificationP95AgeSeconds,600,
  "team fallback p95 single row");

assert.strictEqual(D.WIP_CAP_TRANSITIONAL,40,"transitional cap 40");
assert.strictEqual(D.WIP_CAP_TARGET,24,"target cap 24");
console.log("test_dashboard_utilization_kpi_headline PASS (fixture)");
