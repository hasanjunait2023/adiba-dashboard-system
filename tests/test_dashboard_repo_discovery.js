/* Repository Discovery toggle (Alex 2026-12-06; board
   repo-discovery-toggle-20261206): Mentor Discovery page-e third
   mode Repositories; ranking card DB contract onujayi; DB-te data
   na thakle honest empty state, bhua card noy; dispatch confirm ->
   POST -> receipt; dispatched/non-owner disabled.
   node backend/tests/test_dashboard_repo_discovery.js */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path");
const D = require("../api/dashboard.js");
/* Code-split (2026-12-06): curated data lazy chunk-e — Node-e
   chunk load kore core-e apply, browser-e loader eki kaj kore. */
D.applyRouteChunkData("mentor-discovery",
  require("../api/chunk-mentor-discovery-data.js"));
const data = {tasks:[],teams:[],decision_requests:[],receipts:[],
  blockers:[],decision_responses:[],device_metrics:[],mentor_gates:[],
  attention_actions:[],chain_events:[],journal_agg:[],engines:[],
  mentors:[],principal_kind:"owner"};

/* Toggle: third mode present on mentor + strategy sides, both intact */
D.mentorDiscoveryStateForTest({mode:"mentor"});
const mentorHtml = D.pageMentorDiscovery(data);
for(const m of ["mentor","strategy","repositories"])
  assert.ok(mentorHtml.includes(`data-md-mode="${m}"`),
            "toggle button: "+m);
assert.ok(mentorHtml.includes("Repositories"), "repositories label");
assert.ok(mentorHtml.includes("Clone the Mentor"), "mentor side intact");
D.mentorDiscoveryStateForTest({mode:"strategy"});
D.strategyDiscoveryStateForTest({candidates:null,sync:"offline",
  receipt:null,error:"",confirm:"",busy:""});
const stratHtml = D.pageMentorDiscovery(data);
assert.ok(stratHtml.includes('data-md-mode="repositories"'),
          "toggle repositories on strategy side");
assert.ok(stratHtml.includes("No strategies in the database yet"),
          "strategy side intact");

/* Repositories side, no DB data: honest empty state, no fake cards */
D.mentorDiscoveryStateForTest({mode:"repositories"});
D.repoDiscoveryStateForTest({candidates:null,sync:"offline",
  receipt:null,error:"",confirm:"",busy:""});
const emptyHtml = D.pageMentorDiscovery(data);
assert.ok(emptyHtml.includes("Repository Discovery"), "repo title");
assert.ok(emptyHtml.includes("No repositories in the database yet"),
          "honest empty state");
assert.ok(!emptyHtml.includes("data-rd-dispatch="),
          "no fake dispatch buttons when empty");
assert.ok(!emptyHtml.includes("Clone the Mentor"),
          "mentor cards hidden on repositories side");
assert.ok(emptyHtml.includes('data-md-mode="mentor"'),
          "toggle back to mentor present");

/* Ranking card from the data contract */
const sample = {id:"freqtrade",name:"freqtrade",owner:"freqtrade",
  repo_url:"https://github.com/freqtrade/freqtrade",
  category:"engine",description:"Open-source crypto trading bot.",
  stars:42000,license:"GPL-3.0",last_activity:"2026-12-01",
  score:78,status:"shortlisted",rank:1,
  evidence_status:"not_verified",
  score_breakdown:{
    license:{score:13,max:15,reason:"GPL-3.0, usable with care"},
    maintenance:{score:14,max:15,reason:"Active weekly commits"},
    security:{score:12,max:15,reason:"No key custody needed"},
    fit:{score:16,max:20,reason:"Crypto spot, not Exness FX"},
    evidence:{score:10,max:20,reason:"Backtest claims NOT_VERIFIED"},
    integration:{score:13,max:15,reason:"Python, fits our stack"}},
  built_strategy:{name:"FreqAI example strategies",
    evidence_status:"not_verified",
    summary:"Example strategies ship in-repo, results unaudited."},
  how_it_helps:"Backtest + hyperopt engine we can reuse for BTC/ETH/SOL.",
  red_flags:["GPL copyleft on derived code","No audited live record"],
  dispatch_status:"not_dispatched"};
const card = D.repoDiscoveryCardHtml(sample,1,false);
for(const s of ["freqtrade","#1","42,000","GPL-3.0","engine","78",
    "https://github.com/freqtrade/freqtrade",
    "Open-source crypto trading bot","NOT_VERIFIED",
    "FreqAI example strategies","results unaudited",
    "Backtest + hyperopt engine","GPL copyleft",
    "Active weekly commits","13/15","16/20",
    "Dispatch", 'data-rd-dispatch="freqtrade"'])
  assert.ok(card.includes(s), "card shows: "+s);
assert.ok(card.includes('rel="noopener noreferrer"'), "safe repo link");
assert.ok(!/data-rd-dispatch="freqtrade"[^>]*disabled/.test(card),
          "owner dispatch enabled");

/* Ranked render + dispatch per card; empty state gone */
D.repoDiscoveryStateForTest({candidates:[
  {...sample,id:"second-repo",name:"second-repo",score:60,rank:2},
  sample],sync:"synced"});
const repoHtml = D.pageMentorDiscovery(data);
assert.ok(repoHtml.indexOf("freqtrade") <
          repoHtml.indexOf("second-repo"), "ranked by rank/score");
assert.strictEqual((repoHtml.match(/data-rd-dispatch=/g)||[]).length,2,
          "dispatch button per repo card");
assert.ok(!repoHtml.includes("No repositories in the database yet"),
          "empty state gone when data present");

/* C3: hero ranked count rejected (rank NULL) গুনবে না */
D.repoDiscoveryStateForTest({candidates:[
  sample,
  {...sample,id:"second-repo",name:"second-repo",score:60,rank:2},
  {...sample,id:"bad-repo",name:"bad-repo",score:43,rank:null,
   status:"rejected"}],sync:"synced"});
const heroHtml = D.pageMentorDiscovery(data);
assert.ok(heroHtml.includes("<b>2</b> ranked repositories"),
          "hero count excludes rejected");
assert.ok(heroHtml.includes(
  'learn-progress-num">2</span>'), "progress count excludes rejected");
assert.ok(!heroHtml.includes("<b>3</b> ranked repositories"),
          "rejected not counted as ranked");
assert.ok(heroHtml.includes("bad-repo"),
          "rejected card still shown with reason");

/* Confirm state + receipt */
D.repoDiscoveryStateForTest({confirm:"freqtrade"});
const confirmHtml = D.pageMentorDiscovery(data);
assert.ok(confirmHtml.includes('data-rd-dispatch-confirm="freqtrade"'),
          "confirm button");
assert.ok(confirmHtml.includes("board task"), "confirm explains board task");
D.repoDiscoveryStateForTest({confirm:"",
  receipt:{receipt:"Dispatch started for freqtrade",
           board_task_key:"repo-dispatch-freqtrade-20261206"}});
const receiptHtml = D.pageMentorDiscovery(data);
assert.ok(receiptHtml.includes("repo-dispatch-freqtrade-20261206"),
          "receipt board task key shown");
D.repoDiscoveryStateForTest({receipt:null});

/* Dispatched + non-owner + rejected: dispatch disabled */
const dispatched = D.repoDiscoveryCardHtml(
  {...sample,dispatch_status:"dispatched",
   dispatched_board_task_key:"repo-dispatch-freqtrade-20261206"},1,false);
assert.ok(/data-rd-dispatch="freqtrade"[^>]*disabled/.test(dispatched),
          "dispatched disabled");
assert.ok(dispatched.includes("Dispatched"), "dispatched label");
const roCard = D.repoDiscoveryCardHtml(sample,1,true);
assert.ok(/data-rd-dispatch="freqtrade"[^>]*disabled/.test(roCard),
          "non-owner dispatch disabled");
const rejected = D.repoDiscoveryCardHtml(
  {...sample,status:"rejected"},1,false);
assert.ok(/data-rd-dispatch="freqtrade"[^>]*disabled/.test(rejected),
          "rejected dispatch disabled");

/* Wiring in source: endpoints + mode handling */
/* Slice A: page logic lazy chunk-e — src = core + chunk */
const src = fs.readFileSync(
  path.join(__dirname,"..","api","dashboard.js"),"utf8")
  + fs.readFileSync(
  path.join(__dirname,"..","api","chunk-mentor-discovery-data.js"),"utf8");
for(const s of ["/api/v1/repo-discovery/candidates",
    "/api/v1/repo-discovery/dispatch","candidate_key",
    'data-md-mode="${key}"',"repositories"])
  assert.ok(src.includes(s), "wiring: "+s);
assert.ok(!src.includes("repo-discovery/clone"), "no clone endpoint");

console.log("test_dashboard_repo_discovery: ALL PASS");
