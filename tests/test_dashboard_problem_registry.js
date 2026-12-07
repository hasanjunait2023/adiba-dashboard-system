/* Problem & Decision Registry page UI test (2026-12-06)
   node backend/tests/test_dashboard_problem_registry.js
   Fixture data only — live API contract: GET /api/v1/problem-registry
   {summary, entries[]}. No fixture number may leak into the page
   when data is absent (honest loading/error/empty states). */
"use strict";
const assert=require("assert");
const D=require("../api/dashboard.js");
const fs=require("fs");
const path=require("path");

/* Nav: sidebar entry + section membership */
assert(D.NAV.some(n=>n.key==="problems"),"NAV problems entry");
assert(D.NAV_SECTIONS.some(s=>s.keys.includes("problems")),
  "problems in a sidebar section");

/* Loading state: heading, filters, honest message, no numbers */
D.problemStateForTest({data:null,error:"",loading:false,at:0,
  filter:"all"});
let html=D.pageProblems({principal_kind:"owner"});
assert(html.includes("Problem &amp; Decision Registry"),"heading");
for(const f of ["all","problem","decision","recurred"])
  assert(html.includes(`data-problem-filter="${f}"`),"filter "+f);
assert(html.includes("data-problem-refresh"),"refresh button");
assert(html.includes("Reading the registry"),"honest loading");
assert(!/prob-stat[^>]*>[\s\S]{0,200}?<div class="num">\d/.test(html),
  "no invented summary numbers while loading");

/* Error state: API down (backend slice not live yet) */
D.problemStateForTest({error:"http 404"});
html=D.pageProblems({principal_kind:"owner"});
assert(html.includes("Registry data unavailable"),"honest error");
assert(html.includes("http 404"),"error detail shown");

/* Empty registry */
D.problemStateForTest({error:"",at:Date.now(),data:{
  summary:{total:0,open:0,fixing:0,fixed_verified:0,recurred:0,
    decisions_total:0,decisions_working:0,problems_total:0,
    problems_fixed:0},entries:[]}});
html=D.pageProblems({principal_kind:"owner"});
assert(html.includes("Registry is empty"),"honest empty state");

/* Populated fixture: every contract field rendered + escaped */
const entry=(over)=>Object.assign({
  key:"stale-dashboard-status",kind:"problem",
  title:"Dashboard showed stale task status",
  source:"Alex (voice call)",created_at:"2026-12-05T10:00:00+06:00",
  verify_due_at:"2026-12-07T03:30:00+06:00",
  description:"Running tasks looked stuck at 0%.",
  root_cause:"SSE event missed, no resync watchdog.",
  permanent_fix:"Watchdog resync + stale guard escalation.",
  automation_proof:"heartbeat check 11 + stale_task_guard timer",
  last_verified_at:"2026-12-06T03:30:00+06:00",
  last_verify_result:"pass",recurrence_count:1,
  owner_team:"permanent-fixer",status:"fixed-verified"},over||{});
const entries=[
  entry(),
  entry({key:"recurring-thing",title:"Thing <script>alert(1)</script> came back",
    status:"recurred",recurrence_count:3,last_verify_result:"fail",
    owner_team:"frontend"}),
  entry({key:"open-thing",title:"Open thing",status:"open",
    root_cause:"",permanent_fix:"",automation_proof:"",
    last_verified_at:null,last_verify_result:"",recurrence_count:0}),
  entry({key:"fixing-thing",title:"Fixing thing",status:"fixing"}),
  entry({key:"decision-thing",kind:"decision",
    title:"Black premium default theme",status:"fixed-verified",
    source:"Alex decision",recurrence_count:0})];
D.problemStateForTest({error:"",at:Date.now(),filter:"all",data:{
  summary:{total:5,open:1,fixing:1,fixed_verified:2,recurred:1,
    decisions_total:1,decisions_working:1,problems_total:4,
    problems_fixed:1},entries}});
html=D.pageProblems({principal_kind:"owner"});
for(const label of ["Total entries","Fixed · Verified","Recurred",
    "Open","Fixing","Decisions working"])
  assert(html.includes(label),"summary card "+label);
assert(html.includes("1 / 1"),"decisions working fraction");
assert(html.includes("prob-stat-alert"),"recurred summary alert");
for(const badge of ["Fixed · Verified","Recurred","Open","Fixing",
    "Decision","Problem"])
  assert(html.includes(badge),"badge "+badge);
for(const field of ["Root cause","Permanent fix","Automation proof",
    "Source:","Owner:","Recurrences:","Last re-verified:",
    "re-verify pass","re-verify fail","not verified yet",
    "Not recorded yet","permanent-fixer","Alex (voice call)",
    "Next check due:"])
  assert(html.includes(field),"entry field "+field);
assert(!html.includes("<script>alert(1)</script>"),"title escaped");
assert(html.includes("&lt;script&gt;"),"escaped title visible");
/* Recurred sorts first — Alex sees what came back at the top */
assert(html.indexOf("recurring-thing")<html.indexOf("open-thing"),
  "recurred entry first");
assert(html.indexOf("open-thing")<html.indexOf("fixing-thing"),
  "open before fixing");
assert(html.indexOf("fixing-thing")<html.indexOf("stale-dashboard-status"),
  "fixing before fixed-verified");

/* Filters */
assert.strictEqual(D.problemFilterEntries(entries,"all").length,5);
assert.strictEqual(D.problemFilterEntries(entries,"problem").length,4);
assert.strictEqual(D.problemFilterEntries(entries,"decision").length,1);
assert.strictEqual(D.problemFilterEntries(entries,"recurred").length,1);
D.problemStateForTest({filter:"decision"});
html=D.pageProblems({principal_kind:"owner"});
assert(html.includes("Black premium default theme"),"decision shown");
assert(!html.includes("Open thing"),"problem hidden by decision filter");
D.problemStateForTest({filter:"recurred"});
html=D.pageProblems({principal_kind:"owner"});
assert(html.includes("recurring-thing"),"recurred shown");
assert(!html.includes("Black premium"),"decision hidden by recurred filter");

/* Summary absent: counts derived from entries, never invented */
D.problemStateForTest({filter:"all",data:{entries}});
html=D.pageProblems({principal_kind:"owner"});
assert(html.includes('<div class="num">5</div>'),"derived total");
assert(html.includes("1 / 1"),"derived decisions working");

/* fixed_verified underscore status from API is normalised */
const under=D.problemFilterEntries(
  [entry({status:"fixed_verified"})],"all");
assert(D.problemSorted(under).length===1,"underscore status tolerated");

/* Wiring: route, SSE refresh, click handlers, CSS present */
const js=fs.readFileSync(path.join(__dirname,"..","api","dashboard.js"),
  "utf8");
assert(js.includes("problems:pageProblems"),"route wired");
assert(js.includes('pg==="problems") loadProblems(true)'),
  "SSE refresh wired");
assert(js.includes("[data-problem-filter]"),"filter click wired");
assert(js.includes('fetch("/api/v1/problem-registry")'),
  "live API contract endpoint");
const css=fs.readFileSync(path.join(__dirname,"..","api","dashboard.css"),
  "utf8");
for(const sel of [".prob-summary",".prob-entry",".prob-badge.prob-st-recurred",
    ".prob-filter:focus-visible","prefers-reduced-motion"])
  assert(css.includes(sel),"css "+sel);

console.log("test_dashboard_problem_registry: PASS");
