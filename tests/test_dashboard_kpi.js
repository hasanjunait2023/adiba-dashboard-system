/* KPI page UI test (2026-12-06)
   node backend/tests/test_dashboard_kpi.js */
"use strict";
const assert=require("assert");
const D=require("../api/dashboard.js");

/* খালি/loading অবস্থা: period filter + সৎ বার্তা, বানানো সংখ্যা নয় */
D.kpiStateForTest({period:"week",data:null,error:"",loading:false,
  at:0,tenant:"adiba",loadedPeriod:"week"});
let html=D.pageKpi({principal_kind:"owner"});
assert(html.includes("KPI — Team"),"heading");
for(const p of ["today","week","month","all"])
  assert(html.includes(`data-kpi-period="${p}"`),"period "+p);
assert(html.includes("data-kpi-refresh"),"refresh");
assert(html.includes("Reading KPI"),"honest loading");

/* error অবস্থা */
D.kpiStateForTest({error:"http 503"});
html=D.pageKpi({principal_kind:"owner"});
assert(html.includes("KPI data unavailable"),"honest error");

/* populated: totals, low_sample, team/agent table, unscored,
   evidence rate, মাত্রা, recent score, escape */
const row=(name,over)=>Object.assign({name,completed:10,running:2,
  open:3,stale:1,evidence_rate:0.8,evidence_count:8,
  duration:{count:10,avg_seconds:3600,median_seconds:1800,
    p90_seconds:7200},
  cycle:{count:9,avg_seconds:3000,median_seconds:1500,
    p90_seconds:6000},
  rework_rate:0.1,rework_tasks:1,rework_events:1,rework_basis_n:10,
  score:{n:3,weighted_avg:85.4,simple_avg:84,low_sample:true,
    red_line_count:0,
    dimensions:{quality:4,accuracy:4.3,speed:3.7,rework:5,
      improvement:3.3},
    dimension_points:{quality:24,accuracy:21.5,speed:11,
      rework:15,improvement:10}}},over||{});
D.kpiStateForTest({error:"",at:Date.now(),data:{
  period:"week",tenant_view:"adiba",truncated:false,
  totals:{completed:416,running:35,open:106,stale:2,
    scored_in_period:3,scored_completed:0,unscored_completed:416,
    score:{n:3,weighted_avg:85.375,simple_avg:85.33,
      low_sample:true,red_line_count:0,
      dimensions:{quality:4,accuracy:4.7,speed:4,rework:5,
        improvement:3.7}}},
  top:{most_work:{names:["Frontend Team"],completed:75,tie:false},
    least_work:null,
    best_score:{names:["CEO Office"],value:88,n:{"CEO Office":1},
      low_sample:true,tie:false},
    best_quality:{names:["CEO Office","Finance"],value:4,
      low_sample:true,tie:true}},
  teams:[row("Frontend <b>Team</b>"),
    row("Backend Team",{score:{n:7,weighted_avg:90,simple_avg:89,
      low_sample:false,red_line_count:1,
      dimensions:{quality:4.5,accuracy:4.5,speed:4,rework:4.5,
        improvement:4}}})],
  agents:[row("Agent One")],
  recent_scores:[{task_key:"assignment-1",team:"CEO Office",
    total_score:88,quality:4,accuracy:5,speed:4,rework:5,
    improvement:4,difficulty:"medium",red_line:false,
    scorer:"Monitoring Team",reason:"evidence verified",
    evidence:"teams/monitoring/LEADERBOARD.md",
    created_at:new Date().toISOString()}],
  definitions:{score:"difficulty-weighted; n<5 low_sample"},
  data_quality:{unknown_team_tasks:0,unknown_agent_tasks:400,
    completed_without_completed_at:2}}});
html=D.pageKpi({principal_kind:"owner"});
assert(html.includes("416"),"completed total");
assert(html.includes("Unscored completed"),"unscored card");
assert(html.includes("low sample · n=3"),"low sample badge");
assert(html.includes("n=7"),"enough sample badge");
assert(html.includes("red line 1"),"red line shown");
assert(html.includes("Frontend &lt;b&gt;Team&lt;/b&gt;"),"name escaped");
assert(html.includes("80%"),"evidence rate");
assert(html.includes("30m"),"median duration");
assert(html.includes("4.0 / 4.3 / 3.7 / 5.0 / 3.3"),"dimensions");
assert(html.includes("CEO Office"),"best score highlight");
assert(html.includes("assignment-1"),"recent score");
assert(html.includes("evidence verified"),"score reason");
assert(html.includes("unknown agent 400"),"data quality honest");
assert(html.includes("never a ranking"),"no ranking claim");

/* helper সৎ মান */
assert.strictEqual(D.kpiDur(null),"—");
assert.strictEqual(D.kpiDur(45),"45s");
assert.strictEqual(D.kpiDur(3600),"1h");
assert.strictEqual(D.kpiPct(null),"—");
assert.strictEqual(D.kpiPct(0.856),"86%");

console.log("test_dashboard_kpi PASS");
