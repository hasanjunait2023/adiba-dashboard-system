/* Project Management page test —
   node backend/tests/test_dashboard_project_management.js
   Alex 2026-12-05 ~16:11: Mentor clone Engine-এর roadmap, task list,
   % complete, বাকি কাজ আর automated সুপারিশ। কোনো বানানো সংখ্যা নয়। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

/* Stage mapping — live gate stage মানগুলো */
assert.strictEqual(D.roadmapStageIndex({stage:"extraction-pilot"}), 2);
assert.strictEqual(D.roadmapStageIndex({stage:"spec-freeze"}), 3);
assert.strictEqual(D.roadmapStageIndex({stage:"transcript-batch-a"}), 1);
assert.strictEqual(D.roadmapStageIndex({stage:"pre-registration"}), 4);
assert.strictEqual(D.roadmapStageIndex({stage:"demo-forward-path"}), 7,
  "demo ধাপ আগের keyword-এর চেয়ে এগিয়ে");
assert.strictEqual(D.roadmapStageIndex(null), -1);
assert.strictEqual(D.roadmapStageIndex({stage:""}), -1);
assert.strictEqual(D.roadmapStageIndex({stage:"কিছু-অজানা"}), -1);
assert.strictEqual(D.ROADMAP_STAGES.length, 9);

const now = Date.parse("2026-12-05T16:30:00+06:00");
const payload = {
  spaces: [
    {space_key:"mentor-01", name:"Mentor 01"},
    {space_key:"mentor-02", name:"Mentor 02"},
    {space_key:"backend-infra", name:"Backend/Infra"},
  ],
  mentors: [
    {mentor_id:"MENTOR-001", name:"Inner Circle Trader"},
    {mentor_id:"MENTOR-002", name:"Rayner Teo"},
  ],
  mentor_gates: [
    {mentor_id:"MENTOR-001", stage:"extraction-pilot",
     verdict:"PASS_WITH_CONDITIONS", fidelity_metric:"cohen_kappa",
     fidelity_value:0.871, fidelity_n:24, ready_for_test:0,
     candidate_state:"register-29", spec_state:"not-started",
     next_action:"Candidate register gate সিদ্ধান্ত",
     owner_team:"Mentor 01 team", updated_at:"2026-12-05T14:10:55+06:00"},
  ],
  tasks: [
    {task_key:"m1-done", space_key:"mentor-01", title:"Pilot done",
     status:"সম্পন্ন", progress_pct:100, gate:"mama", receipts:1,
     evidence_link:"report.md", updated_at:"2026-12-05T15:00:00+06:00"},
    {task_key:"m1-run", space_key:"mentor-01", title:"Demo forward path",
     status:"চলছে", progress_pct:10, gate:"mama", receipts:0,
     assignee_team:"Strategy Builder",
     updated_at:"2026-12-05T16:20:00+06:00"},
    {task_key:"m1-blocked", space_key:"mentor-01", title:"Stop evidence",
     status:"blocked", progress_pct:30, gate:"none", receipts:0,
     assignee_team:"Strategy Builder",
     updated_at:"2026-12-05T16:00:00+06:00"},
    {task_key:"m1-wait", space_key:"mentor-01", title:"Gate pack",
     status:"অনুমোদন-অপেক্ষা", progress_pct:90, gate:"mama", receipts:0,
     updated_at:"2026-12-05T15:30:00+06:00"},
    {task_key:"sys-1", space_key:"backend-infra", title:"System কাজ",
     status:"চলছে", progress_pct:50, updated_at:"2026-12-05T16:20:00+06:00"},
  ],
  strategies: [], engines: [], backtest_runs: [],
  decision_requests: [{request_key:"d1", title:"Alex decision",
    status:"pending", created_at:"2026-12-05T10:00:00+06:00"}],
  receipts: [], blockers: [],
};

const sum = D.mentorProjectSummary(D_payload(), payload.spaces[0], now);
function D_payload(){ return payload; }

/* % হিসাব — roadmap ধাপ ৩/৯ চলমান => সম্পন্ন ২/৯ = 22% */
assert.strictEqual(sum.stageIdx, 2);
assert.strictEqual(sum.roadmapPct, 22);
assert.strictEqual(sum.roadmapRemaining.length, 7);
assert.strictEqual(sum.roadmapRemaining[0].key, "extraction");
/* Task % = 1/4 = 25%, বাকি ৩টা — system task ঢোকেনি */
assert.strictEqual(sum.taskPct, 25);
assert.strictEqual(sum.done.length, 1);
assert.strictEqual(sum.remaining.length, 3);
assert.strictEqual(sum.blocked.length, 1);
assert.strictEqual(sum.receiptLess.length, 1);
assert.strictEqual(sum.engines.length, 0);

/* সুপারিশ ক্রম: blocked আগে, তারপর receipt-less, gate next action,
   শেষে READY_FOR_TEST ০ সতর্কতা */
const recs = D.projectRecommendation(sum);
assert(/unblock/i.test(recs[0].text), "blocked আগে: " + recs[0].text);
assert(recs.some(r => r.text.includes("record the receipt")));
assert(recs.some(r => r.text.includes("Gate next action")));
assert(recs[recs.length-1].text.includes("READY_FOR_TEST is 0"));

/* Gate row নেই => UNKNOWN, roadmap % নয়, বানানো সংখ্যা নয় */
const sum2 = D.mentorProjectSummary(payload, payload.spaces[1], now);
assert.strictEqual(sum2.gate, null);
assert.strictEqual(sum2.roadmapPct, null);
assert.strictEqual(sum2.taskPct, null, "task নেই => % null");

/* Page render — মূল অংশগুলো আছে, system bucket project নয় */
const html = D.pageProjects(payload);
for (const needle of ["Project Development / Management",
    "Roadmap overview", "Automated monitoring", "Mentor 01",
    "Inner Circle Trader", "22% complete", "Remaining work:",
    "Stop evidence", "Automated recommendation", "Demo Gate", "LOCKED",
    "No Engine or strategy yet"])
  assert(html.includes(needle), "page-এ নেই: " + needle);
assert(!html.includes("System কাজ"), "system task mentor page-এ leak নয়");
assert(!html.includes("Backend/Infra"), "system bucket project নয়");

/* খালি payload — crash নয়, সৎ খালি অবস্থা */
const empty = D.pageProjects({spaces:[], tasks:[], mentor_gates:[],
  mentors:[], engines:[], decision_requests:[], receipts:[], blockers:[]});
assert(empty.includes("No mentor projects in this view"));


/* ---- Project Next Steps section (0028, Alex 2026-12-05 রাত) ---- */
const nsPayload={projects:[
  {space_key:"mentor-01",mentor_id:"MENTOR-001",
   progress:{next_done:1,next_total:3,next_pct:33,
     stage_counts:{research:1,analysis:0,planning:0,ready:1,done:1}},
   items:[
     {key:"m01-research",title:"Stop evidence research",stage:"research",
      owner_team:"mentor-01-team",priority:"high",sort_order:2,
      why:"stop blocked",evidence_ref:"gate conditions",gate:"none"},
     {key:"m01-ready",title:"Candidate register gate pack",stage:"ready",
      owner_team:"mentor-01-team",priority:"high",sort_order:1,
      why:"register gated",evidence_ref:"PILOT-REPORT.md",gate:"mama"}],
   completed:[{key:"m01-done",title:"Pilot finished",stage:"done",
     completion_evidence:"pilot-report.md",
     board_task_key:"next-m01-done",completed_at:"2026-12-05T15:00:00+06:00"}],
   completed_count:1},
  {space_key:"mentor-02",mentor_id:"MENTOR-002",
   progress:{next_done:0,next_total:1,next_pct:0,
     stage_counts:{research:0,analysis:0,planning:0,ready:0}},
   items:[{key:"m02-queued",title:"Holdout labeling",stage:"queued",
     owner_team:"qa-scientific-validation",priority:"normal",
     sort_order:1,why:"Mama condition",gate:"none"}],
   completed:[],completed_count:0}]};
D.nextStepsStateForTest({data:nsPayload,error:"",loading:false,
  dispatched:{},dispatching:{},showCompleted:{}});
const html2=D.pageProjects({...payload,principal_kind:"owner"});
/* ক্রম: Roadmap overview-র পরে Next steps, তারপর Automated monitoring */
assert(html2.indexOf("Roadmap overview")<
       html2.indexOf("Next steps by project"),"overview-র পরে next steps");
assert(html2.indexOf("Next steps by project")<
       html2.indexOf("Automated monitoring"),"monitor-এর আগে next steps");
for(const needle of ["Next steps by project","Candidate register gate pack",
    "Stop evidence research","Next steps: 1/3 done","Research 1","Ready 1",
    "Mama gate","Completed (1)","Discuss","Roadmap 22%"])
  assert(html2.includes(needle),"next-steps-এ নেই: "+needle);
/* Ready আগে, pipeline পরে */
assert(html2.indexOf("Candidate register gate pack")<
       html2.indexOf("Stop evidence research"),"Ready item আগে");
/* completed মূল list-এ অদৃশ্য (collapsed বন্ধ থাকলে title-ও নয়) */
assert(!html2.includes("Pilot finished"),"completed অদৃশ্য");
D.nextStepsStateForTest({showCompleted:{"mentor-01":true}});
const html3=D.pageProjects({...payload,principal_kind:"owner"});
assert(html3.includes("Pilot finished")&&
       html3.includes("pilot-report.md"),"completed history evidenceসহ");
D.nextStepsStateForTest({showCompleted:{}});
/* Ready-only dispatch: ready সক্রিয়, research/queued disabled */
assert(/data-next-dispatch="m01-ready"(?![^>]*disabled)/.test(html2),
  "ready dispatch সক্রিয়");
assert(/data-next-dispatch="m01-research"[^>]*disabled/.test(html2),
  "research dispatch disabled");
assert(/data-next-dispatch="m02-queued"[^>]*disabled/.test(html2),
  "queued dispatch disabled");
/* discuss সব stage-এ */
assert(html2.includes('data-next-discuss="m01-research"'));
assert(html2.includes('data-next-discuss="m02-queued"'));
/* read-only view-তে dispatch disabled */
const htmlRO=D.pageProjects({...payload,principal_kind:"agent"});
assert(/data-next-dispatch="m01-ready"[^>]*disabled/.test(htmlRO),
  "agent view dispatch disabled");
/* Dispatch bug fix (Alex 2026-12-05 23:07): dispatched/running item
   Working section-এ সরে, Ready list-এ থাকে না */
const nsWorking=JSON.parse(JSON.stringify(nsPayload));
nsWorking.projects[0].items[1].stage="running";
nsWorking.projects[0].items[1].board_task_key="next-m01-ready";
nsWorking.projects[0].items[1].board_status="চলছে";
D.nextStepsStateForTest({data:nsWorking,dispatched:{},showCompleted:{}});
const htmlW=D.pageProjects({...payload,principal_kind:"owner"});
assert(htmlW.includes("Working now (1)"),"Working section আছে");
assert(htmlW.indexOf("Working now")<
       htmlW.indexOf("Candidate register gate pack"),
  "dispatched item Working-এর নিচে");
assert(htmlW.indexOf("Candidate register gate pack")<
       htmlW.indexOf("Stop evidence research"),
  "Working item upcoming-এর আগে আলাদা section-এ");
assert(!/data-next-dispatch="m01-ready"(?![^>]*disabled)/.test(htmlW),
  "working item আবার dispatch নয়");
D.nextStepsStateForTest({data:nsPayload,dispatched:{},showCompleted:{}});
/* load error — সৎ error card, বানানো item নয় */
D.nextStepsStateForTest({data:null,error:"db unavailable",loading:false});
const htmlErr=D.pageProjects(payload);
assert(htmlErr.includes("Next steps could not be loaded"));
assert(htmlErr.includes("Retry"));
assert(!htmlErr.includes("Candidate register gate pack"));
/* খালি data — সৎ empty state */
D.nextStepsStateForTest({data:{projects:[]},error:"",loading:false});
const htmlEmpty=D.pageProjects(payload);
assert(htmlEmpty.includes("No next steps planned yet"));
D.nextStepsStateForTest({data:null,error:"",loading:false,
  dispatched:{},showCompleted:{}});

/* ---- Running work + team avatars per project card
   (Alex 2026-12-05 23:06): আসল board task থেকে — চলছে/verification
   মানেই এখন কাজ হচ্ছে, blocked/পাওয়া নয়; team avatar stack + নাম;
   running না থাকলে সৎ "No running work"। সব project-এ generic। */
const htmlRun = D.pageProjects(payload);
/* Mentor 01: m1-run চলছে (Strategy Builder); blocked গণনায় নয় */
assert(htmlRun.includes("Running now"), "running অবস্থা card-এ");
assert(htmlRun.includes("pm-run-stack"), "team avatar stack আছে");
assert(htmlRun.includes('title="Strategy Builder"'),
  "avatar tooltip-এ team নাম");
assert(/Running now[^<]*1 task/.test(htmlRun),
  "শুধু চলছে task গণনা, blocked নয়: " +
  (htmlRun.match(/Running now[^<]*/) || [])[0]);
/* Mentor 02: কোনো task নেই => সৎ idle, বানানো running নয় */
assert(htmlRun.includes("No running work"), "idle project-এ সৎ অবস্থা");
/* verification-ও সক্রিয় কাজ, আলাদা করে বলা হয় */
const verSum = D.mentorProjectSummary({tasks:[
  {task_key:"v1", space_key:"mentor-03", title:"Verify pack",
   status:"verification", assignee_team:"QA & Scientific Validation",
   updated_at:"2026-12-05T16:20:00+06:00"}],
  mentors:[], mentor_gates:[], strategies:[], engines:[],
  backtest_runs:[]}, {space_key:"mentor-03", name:"Mentor 03"}, now);
const verHtml = D.projectRunningHtml(verSum, now);
assert(verHtml.includes("In verification now"), "verification label");
assert(verHtml.includes("QA &amp; Scientific Validation"),
  "verification team নাম");
/* অনেক team হলে avatar stack-এ +N overflow, নাম তালিকায় থাকে */
const manyTasks = ["Alpha Team","Beta Team","Gamma Team","Delta Team",
  "Epsilon Team","Zeta Team"].map((team,i)=>({
    task_key:"r"+i, space_key:"mentor-01", title:"Work "+i,
    status:"চলছে", assignee_team:team,
    updated_at:"2026-12-05T16:20:00+06:00"}));
const manySum = D.mentorProjectSummary({tasks:manyTasks, mentors:[],
  mentor_gates:[], strategies:[], engines:[], backtest_runs:[]},
  {space_key:"mentor-01", name:"Mentor 01"}, now);
const manyHtml = D.projectRunningHtml(manySum, now);
assert(manyHtml.includes("+2"), "+N overflow chip: " + manyHtml);
assert.strictEqual((manyHtml.match(/pm-run-avatar/g) || []).length, 4,
  "সর্বোচ্চ ৪টা avatar");
assert(manyHtml.includes("Zeta Team"), "overflow team নামও দেখা যায়");
/* ভবিষ্যৎ project (mentor-04) — hardcode নয়, নিজে থেকেই আসে */
const future = D.pageProjects({...payload,
  spaces:[...payload.spaces, {space_key:"mentor-04", name:"Mentor 04"}],
  tasks:[...payload.tasks, {task_key:"m4-run", space_key:"mentor-04",
    title:"New mentor intake", status:"চলছে", progress_pct:5,
    assignee_team:"Research Team",
    updated_at:"2026-12-05T16:20:00+06:00"}]});
assert(future.includes("Mentor 04") && future.includes("Research Team"),
  "নতুন project-এও running team avatar");

console.log("test_dashboard_project_management: PASS");
