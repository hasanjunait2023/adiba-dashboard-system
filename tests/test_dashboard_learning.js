/* Alex Learning page — node backend/tests/test_dashboard_learning.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
/* Code-split (2026-12-06): curated data lazy chunk-e — Node-e
   chunk load kore core-e apply, browser-e loader eki kaj kore. */
D.applyRouteChunkData("learning",
  require("../api/chunk-learning-data.js"));
const data = {tasks:[],teams:[],decision_requests:[],receipts:[],
  blockers:[],decision_responses:[],device_metrics:[],mentor_gates:[],
  attention_actions:[],chain_events:[],journal_agg:[],engines:[],
  mentors:[],principal_kind:"owner"};

assert.ok(D.NAV.some(n=>n.key==="learning"), "NAV has learning");
assert.ok(D.NAV_SECTIONS.some(s=>s.keys.includes("learning")),
          "sidebar section has learning");
assert.ok(D.LEARNING_TOPICS.length>=6, "topics present");
assert.ok(D.LEARNING_DISCOVERIES.length>=6, "discoveries present");
for(const d of D.LEARNING_DISCOVERIES){
  assert.ok(/^https:\/\/(github\.com|www\.youtube\.com|www\.anthropic\.com)\//.test(d.url),
            "real source url: "+d.url);
  assert.ok(d.action.length>=10 && d.why.length>=10, "card complete");
}
const html = D.pageLearning(data);
assert.ok(html.includes("Learning — Alex's development"));
assert.ok(html.includes("This week&#39;s focus"));
assert.ok(html.includes("Agentic AI mastery path"));
assert.ok(html.includes("Discoveries — GitHub"));
assert.ok(html.includes('data-learn-dispatch="learn-orchestration"'));
assert.ok(html.includes('data-learn-dispatch="disc-mcp"'));
assert.ok(html.includes("https://github.com/modelcontextprotocol"));
assert.ok(html.includes('rel="noopener noreferrer"'), "safe external links");
assert.ok(html.includes("Quick dispatch"), "free dispatch box present");
assert.ok(D.LEARNING_TRENDING.length>=6, "trending present");
assert.ok(html.includes("Trending now — AI"), "trending section");
assert.ok(html.includes('data-learn-dispatch="trend-consensus-trap"'));
for(const t of D.LEARNING_TRENDING)
  assert.ok(/^https:\/\//.test(t.url), "trending url: "+t.url);
assert.ok(!html.includes("<script>"), "no raw script");
// read-only view locks dispatch
const ro = D.pageLearning({...data,principal_kind:"tenant"});
assert.ok(ro.includes("disabled"), "non-owner dispatch disabled");
/* interactive upgrade 2026-12-05: graphical cards + YouTube player */
assert.ok(D.LEARNING_VIDEOS.length>=5, "videos present");
for(const v of D.LEARNING_VIDEOS){
  assert.ok(/^[A-Za-z0-9_-]{11}$/.test(v.videoId), "video id format: "+v.videoId);
  assert.strictEqual(v.url, "https://www.youtube.com/watch?v="+v.videoId);
  assert.ok(html.includes('data-learn-play="'+v.videoId+'"'), "play button "+v.key);
  assert.ok(html.includes("https://i.ytimg.com/vi/"+v.videoId+"/mqdefault.jpg"),
            "lazy thumbnail "+v.key);
  assert.ok(html.includes('data-learn-dispatch="'+v.key+'"'), "video dispatch "+v.key);
}
assert.ok(!html.includes("<iframe"), "no iframe until click (lazy player)");
/* Slice A: page logic lazy chunk-e — src = core + chunk */
const src = require("fs").readFileSync(
  require("path").join(__dirname,"../api/dashboard.js"),"utf8")
  + require("fs").readFileSync(
  require("path").join(__dirname,"../api/chunk-learning-data.js"),"utf8");
assert.ok(src.includes("https://www.youtube-nocookie.com/embed/"),
          "nocookie embed on click");
assert.ok(!src.includes("youtube.com/embed/"), "no plain youtube embed");
for(const f of ["all","mastery","video","github","article","trending"])
  assert.ok(html.includes('data-learn-filter="'+f+'"'), "filter "+f);
assert.ok((html.match(/class="learn-card /g)||[]).length>=31, "31 large cards");
assert.ok((html.match(/Key takeaways/g)||[]).length>=31, "takeaways visible");
assert.ok((html.match(/data-learn-done=/g)||[]).length>=31, "mark learned");
assert.ok((html.match(/data-learn-expand=/g)||[]).length>=31, "expandable detail");
assert.ok(!html.includes("saved on this device only"),
          "old device-only label gone (DB-sync)");
assert.ok(html.includes("data-learn-sync-label"), "sync status label");
/* DB-sync merge (0033): server truth, pending on top, migration */
let m=D.learningMergeProgress(
  [{card_key:"learn-mcp",learned:true},
   {card_key:"learn-evals",learned:false}],
  {"learn-mcp":true,"learn-cost":true},{});
assert.deepStrictEqual(m.done,{"learn-mcp":true},
  "server wins over stale cache");
assert.deepStrictEqual(m.toPush,{},"nothing to push when in sync");
m=D.learningMergeProgress(
  [{card_key:"learn-mcp",learned:true}],{},
  {"learn-mcp":false,"learn-cost":true});
assert.deepStrictEqual(m.done,{"learn-cost":true},
  "offline pending unmark+mark applied");
assert.deepStrictEqual(m.toPush,
  {"learn-mcp":false,"learn-cost":true},"pending pushed to server");
m=D.learningMergeProgress([],{"learn-mcp":true,"learn-cost":true},{});
assert.deepStrictEqual(m.done,{"learn-mcp":true,"learn-cost":true},
  "empty server keeps local marks");
assert.deepStrictEqual(m.toPush,{"learn-mcp":true,"learn-cost":true},
  "empty server migrates localStorage marks to DB");
m=D.learningMergeProgress(
  [{card_key:"learn-mcp",learned:false}],{"learn-mcp":true},{});
assert.deepStrictEqual(m.done,{},
  "tombstone unmark beats stale cache (no resurrection)");
assert.deepStrictEqual(m.toPush,{},"tombstone needs no push");
assert.ok(src.includes('"/api/v1/learning/progress"'),
          "frontend calls learning progress API");
assert.ok(src.includes("adiba-learning-pending"),
          "offline pending queue present");
assert.ok(html.includes("Watch &amp; learn"), "watch section");
assert.ok(html.includes("Demo Gate stays LOCKED"), "tier C note intact");
for(const item of D.LEARNING_ALL()){
  assert.ok(item.takeaways && item.takeaways.length===3, "3 takeaways "+item.key);
  assert.ok(item.effort && item.cat && item.icon, "effort/cat/icon "+item.key);
  assert.ok(item.action.length>=10 && item.why.length>=10, "card complete "+item.key);
}
const appPy = require("fs").readFileSync(
  require("path").join(__dirname,"../api/app.py"),"utf8");
assert.ok(appPy.includes("frame-src https://www.youtube-nocookie.com"),
          "CSP allows nocookie frame only");
assert.ok(appPy.includes("https://i.ytimg.com"), "CSP allows thumbnails");
assert.ok(appPy.includes("frame-ancestors 'none'"), "CSP frame-ancestors kept");
/* DB-sync API (0033): owner-only GET+POST, narrow DB door */
assert.ok((appPy.match(/\/api\/v1\/learning\/progress/g)||[]).length>=4,
          "learning progress endpoint documented + routed");
assert.ok(appPy.includes("set_learning_progress(%s, %s)"),
          "write goes through SECURITY DEFINER door");
const mig=require("fs").readFileSync(require("path").join(
  __dirname,"../migrations/0033_learning_progress.sql"),"utf8");
assert.ok(mig.includes("FORCE ROW LEVEL SECURITY"), "RLS forced");
assert.ok(mig.includes("IS DISTINCT FROM 'Alex'"), "owner-only door");
assert.ok(mig.includes("REVOKE INSERT, UPDATE, DELETE"),
          "api role has no direct write");
assert.ok(!/grant.*sharing|tenant_select_grant/i.test(mig),
          "no sharing-grant policy for owner progress");
/* curation 2026-12-06: 5 new verified cards + AutoGen correction */
assert.ok(html.includes("Curated 2026-12-06"), "updated date");
for(const k of ["vid-build-skills","disc-orca","disc-node9",
                "trend-autogen-archived","trend-mcp-bad-arguments"])
  assert.ok(html.includes('data-learn-dispatch="'+k+'"'), "new card "+k);
assert.ok(html.includes("https://github.com/stablyai/orca"), "orca url");
assert.ok(html.includes("https://github.com/node9-ai/node9-proxy"), "node9 url");
assert.ok(html.includes("https://posthog.com/mcp/leaderboard"), "posthog url");
assert.ok(html.includes("ARCHIVED 2026-11-20"), "autogen archived correction");
assert.ok(!html.includes("Reference design for agent-to-agent discussion"),
          "stale autogen recommendation gone");
assert.strictEqual(D.LEARNING_ALL().length, 36, "36 cards total");
console.log("PASS test_dashboard_learning");
