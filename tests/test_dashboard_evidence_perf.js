/* Evidence search + Performance UI test
   node backend/tests/test_dashboard_evidence_perf.js */
"use strict";
const assert=require("assert");
const D=require("../api/dashboard.js");

/* খালি অবস্থা: search box + সৎ নির্দেশনা, owner perf card */
let html=D.pageEvidence({principal_kind:"owner"});
assert(html.includes('id="evidence-q"'),"search input");
assert(html.includes("data-evidence-search"),"search button");
assert(html.includes("Evidence search"),"search heading");
assert(html.includes("Performance"),"performance card");
assert(html.includes("data-perf-refresh"),"refresh button");

/* ফলাফল render + escape */
D.evidenceStateForTest({q:"mentor",searched:"mentor",loading:false,error:"",
  items:[{title:"Mentor <b>01</b> gate",source_type:"task",
    source_key:"mentor01",evidence_ref:"tasks/mentor01",
    snippet:"spec gate evidence",tenant_id:"adiba",
    updated_at:new Date().toISOString()}]});
html=D.pageEvidence({principal_kind:"owner"});
assert(html.includes("Mentor &lt;b&gt;01&lt;/b&gt; gate"),"title escaped");
assert(html.includes("spec gate evidence"),"snippet shown");
assert(html.includes("tasks/mentor01"),"evidence ref shown");

/* ফলাফল নেই: সৎ empty state */
D.evidenceStateForTest({items:[],searched:"zzz"});
html=D.pageEvidence({principal_kind:"owner"});
assert(html.includes("No evidence found"),"honest empty state");

/* Performance populated: p95, pool, jobs, pg_stat */
D.evidenceStateForTest({perfAt:Date.now(),perf:{
  routes:[{route:"GET /api/v1/dashboard",count:42,errors:1,
    p50_ms:12.3,p95_ms:88.8,p99_ms:120,max_ms:200}],
  pool:{pool_connects:100,direct_connects:5,pool_fallbacks:0},
  background_jobs:{succeeded:9,queued:1},
  tenant_overview_summary:{rows:5,
    refreshed_at:new Date().toISOString()},
  pg_stat_statements:{queries:[{calls:7,mean_exec_time_ms:3.2,
    max_exec_time_ms:9.1,total_exec_time_ms:22.4,
    query:"SELECT * FROM tasks"}]}}});
html=D.pageEvidence({principal_kind:"owner"});
assert(html.includes("88.8 ms"),"p95 shown");
assert(html.includes("GET /api/v1/dashboard"),"route shown");
assert(html.includes("SELECT * FROM tasks"),"top query shown");
assert(html.includes("succeeded 9"),"job counts shown");

/* Agent principal: performance owner-only বার্তা, সংখ্যা নয় */
html=D.pageEvidence({principal_kind:"agent"});
assert(html.includes("Owner-only"),"owner-only note");
assert(!html.includes("88.8 ms"),"no metrics leak to agent view");

console.log("test_dashboard_evidence_perf PASS");
