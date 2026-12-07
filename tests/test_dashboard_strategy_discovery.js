/* Strategy Discovery toggle (Alex 2026-12-06 02:45 +06):
   Mentor Discovery page-e Mentor/Strategy toggle; strategy card
   data contract onujayi; DB-te data na thakle honest empty state,
   bhua card noy. node backend/tests/test_dashboard_strategy_discovery.js */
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

/* Toggle present on mentor side, mentor side unchanged */
D.mentorDiscoveryStateForTest({mode:"mentor"});
const mentorHtml = D.pageMentorDiscovery(data);
assert.ok(mentorHtml.includes('data-md-mode="mentor"'), "toggle mentor button");
assert.ok(mentorHtml.includes('data-md-mode="strategy"'), "toggle strategy button");
assert.ok(mentorHtml.includes("Clone the Mentor"), "mentor side intact");
assert.ok((mentorHtml.match(/data-md-clone=/g)||[]).length>=6,
          "mentor clone per card intact");

/* Strategy side with no DB data: honest empty state, no fake cards */
D.mentorDiscoveryStateForTest({mode:"strategy"});
D.strategyDiscoveryStateForTest({candidates:null,sync:"offline",
  receipt:null,error:"",confirm:"",busy:""});
const emptyHtml = D.pageMentorDiscovery(data);
assert.ok(emptyHtml.includes("Strategy Discovery"), "strategy title");
assert.ok(emptyHtml.includes("No strategies in the database yet"),
          "honest empty state");
assert.ok(!emptyHtml.includes("data-sd-clone="),
          "no fake strategy clone buttons when empty");
assert.ok(!emptyHtml.includes("Clone the Mentor"),
          "mentor cards hidden on strategy side");
assert.ok(emptyHtml.includes('data-md-mode="mentor"'),
          "toggle back to mentor present");

/* Strategy card from the data contract */
const sample = {id:"strat-1",name:"Opening Range Breakout",
  author:"Example Author",source_url:"https://example.com/orb",
  logic_summary:"Break of the first 15m range with volume filter.",
  result_evidence:"Author claims 58% win rate, no audit attached.",
  evidence_status:"NOT_VERIFIED",
  resources:["Paper: ORB study","Code: github example"],
  why_us:"Mechanical rules fit our 15m execution stack.",
  score:72,
  score_breakdown:{clarity:{value:16,max:20,reason:"Fixed rules"},
                   evidence:{value:8,max:20,reason:"Unaudited claims"}},
  red_flags:["Results not independently verified"],
  automation_fit:"High — fully mechanical entry and exit.",
  system_alignment:"Fits Exness indices, Dhaka London session.",
  license:"MIT",status:"shortlisted",rank:1};
const card = D.strategyDiscoveryCardHtml(sample,1,false);
for(const s of ["Opening Range Breakout","Example Author",
    "https://example.com/orb","Break of the first 15m range",
    "58% win rate","NOT_VERIFIED","Paper: ORB study",
    "Mechanical rules fit","72","Fixed rules","Unaudited claims",
    "Results not independently verified","fully mechanical",
    "Dhaka London session","MIT","Clone the Strategy",
    'data-sd-clone="strat-1"'])
  assert.ok(card.includes(s), "card shows: "+s);
assert.ok(card.includes('rel="noopener noreferrer"'), "safe source link");

/* Strategy side renders DB candidates ranked, clone per card */
D.strategyDiscoveryStateForTest({candidates:[
  {...sample,id:"strat-2",name:"Second Strategy",score:60,rank:2},
  sample],sync:"synced"});
const stratHtml = D.pageMentorDiscovery(data);
assert.ok(stratHtml.indexOf("Opening Range Breakout") <
          stratHtml.indexOf("Second Strategy"), "ranked by rank/score");
assert.strictEqual((stratHtml.match(/data-sd-clone=/g)||[]).length,2,
          "clone button per strategy card");
assert.ok(!stratHtml.includes("No strategies in the database yet"),
          "empty state gone when data present");

/* Non-owner: clone disabled */
const roCard = D.strategyDiscoveryCardHtml(sample,1,true);
assert.ok(roCard.includes("disabled"), "non-owner strategy clone disabled");

/* Wiring: toggle + clone endpoint + honest pending state in source */
/* Slice A: page logic lazy chunk-e — src = core + chunk */
const src = fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8")
  + fs.readFileSync(path.join(__dirname,"../api/chunk-mentor-discovery-data.js"),"utf8");
assert.ok(src.includes("data-md-mode"), "toggle handler wired");
assert.ok(src.includes("/api/v1/strategy-discovery/candidates"),
          "strategy candidates endpoint wired");
assert.ok(src.includes("/api/v1/strategy-discovery/clone"),
          "strategy clone endpoint wired");
assert.ok(src.includes("Clone endpoint pending"),
          "honest pending state when endpoint missing");
const css = fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");
assert.ok(css.includes(".md-toggle"), "toggle css");
assert.ok(css.includes(".sd-empty"), "empty state css");

/* Reset shared state so other suites see the mentor side */
D.mentorDiscoveryStateForTest({mode:"mentor"});
D.strategyDiscoveryStateForTest({candidates:null,sync:"idle"});
console.log("strategy-discovery toggle test PASS");
