/* Mentor Discovery page — node backend/tests/test_dashboard_mentor_discovery.js */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
/* Code-split (2026-12-06): curated data lazy chunk-e — Node-e
   chunk load kore core-e apply, browser-e loader eki kaj kore. */
D.applyRouteChunkData("mentor-discovery",
  require("../api/chunk-mentor-discovery-data.js"));
const data = {tasks:[],teams:[],decision_requests:[],receipts:[],
  blockers:[],decision_responses:[],device_metrics:[],mentor_gates:[],
  attention_actions:[],chain_events:[],journal_agg:[],engines:[],
  mentors:[],principal_kind:"owner"};

assert.ok(D.NAV.some(n=>n.key==="mentor-discovery"), "NAV has mentor-discovery");
assert.ok(D.NAV_SECTIONS.some(s=>s.keys.includes("mentor-discovery")),
          "sidebar section has mentor-discovery");
assert.ok(D.MENTOR_DISCOVERY.length>=6, "shortlist present");
assert.strictEqual(D.MENTOR_DISCOVERY_DIMS.length,5,"5 scoring dimensions");
for(const m of D.MENTOR_DISCOVERY){
  assert.ok(m.name && m.key, "candidate named");
  assert.ok(/^https:\/\//.test(m.channelUrl||"")||/^https:\/\//.test(m.website||"")||m.channelUrl==="UNKNOWN", "real link or honest UNKNOWN: "+m.name);
  assert.ok(m.coreStrategy && m.automationFit, "strategy+fit: "+m.name);
  assert.ok((m.resources||[]).length>=2, "resources shortlist: "+m.name);
  assert.ok(m.chance, "chance note: "+m.name);
  for(const [k] of D.MENTOR_DISCOVERY_DIMS){
    const v=m.scores[k];
    assert.ok(Number.isFinite(v)&&v>=0&&v<=20, "score range "+m.name+" "+k);
    assert.ok((m.scoreReasons[k]||"").length>=8,
              "score reason "+m.name+" "+k);
  }
  const t=D.mentorDiscoveryTotal(m);
  assert.ok(t>0&&t<=100,"total range "+m.name);
}
/* Cloned exclusion (Alex 2026-12-06 14:28): main discovery-তে
   শুধু shortlisted; cloned আলাদা section, main count-এ নয়। */
const ranked=D.mentorDiscoveryMain();
for(let i=1;i<ranked.length;i++)
  assert.ok(D.mentorDiscoveryTotal(ranked[i-1])>=D.mentorDiscoveryTotal(ranked[i]),
            "main ranked descending");
const clonedList=D.mentorDiscoveryCloned();
assert.ok(clonedList.length>=1,"cloned section non-empty (fallback)");
for(const m of ranked)
  assert.ok(!D.mentorDiscoveryIsCloned(m),
            "main excludes cloned: "+m.key);
for(const k of D.MENTOR_DISCOVERY_CLONED_KEYS)
  assert.ok(!ranked.some(m=>m.key===k),
            "cloned key not in main: "+k);
assert.strictEqual(ranked.length+clonedList.length,
  D.MENTOR_DISCOVERY.length,"main+cloned = curated total");
const html=D.pageMentorDiscovery(data);
assert.ok(html.includes("Mentor Discovery"),"title");
assert.ok(html.includes("Clone the Mentor"),"clone button");
assert.ok((html.match(/data-md-clone=/g)||[]).length>=6,"clone per card");
assert.ok(html.includes("Already cloned"),"cloned section heading");
assert.ok(html.indexOf("Already cloned")>
  html.indexOf('data-md-key="'+ranked[0].key+'"'),
  "cloned section after main grid");
for(const m of clonedList)
  assert.ok(html.indexOf('data-md-key="'+m.key+'"')>
    html.indexOf("Already cloned"),
    "cloned card inside cloned section: "+m.key);
assert.ok(html.includes('rel="noopener noreferrer"'),"safe external links");
assert.ok(html.includes("Resources shortlist"),"resources section");
assert.ok(html.includes("Profitable chance"),"chance section");
assert.ok(html.includes("Demo Gate stays LOCKED"),"honest gate note");
assert.ok(!html.includes("<script>"),"no raw script");
const ro=D.pageMentorDiscovery({...data,principal_kind:"tenant"});
assert.ok(ro.includes("disabled"),"non-owner clone disabled");
/* Slice A: page logic lazy chunk-e — src = core + chunk */
const src=require("fs").readFileSync(
  require("path").join(__dirname,"../api/dashboard.js"),"utf8")
  +require("fs").readFileSync(
  require("path").join(__dirname,"../api/chunk-mentor-discovery-data.js"),"utf8");
assert.ok(src.includes("data-md-clone-confirm"),"confirm step wired");
assert.ok(src.includes("/api/v1/mentor-discovery/clone"),
  "clone endpoint wired");
assert.ok(src.includes("/api/v1/mentor-discovery/candidates"),
  "candidate DB wired");
assert.ok(src.includes("Cloning…"),"cloning state on card");
const css=require("fs").readFileSync(
  require("path").join(__dirname,"../api/dashboard.css"),"utf8");
assert.ok(css.includes(".md-card"),"card css");
assert.ok(css.includes(".md-score"),"score ring css");
console.log("mentor-discovery test PASS ("+D.MENTOR_DISCOVERY.length+" candidates)");

/* Photos (Alex 2026-12-06 02:04): প্রত্যেক mentor-এর ছবি hero-তে,
   file সত্যিই আছে, alt=name, lazy load। */
const fs2=require("fs"), path2=require("path");
for(const m of D.MENTOR_DISCOVERY){
  const p=D.MENTOR_DISCOVERY_PHOTOS[m.key];
  assert.ok(p&&p.src&&p.kind,"photo entry "+m.name);
  assert.ok(fs2.existsSync(path2.join(__dirname,"../api",p.src.slice(1))),
            "photo file exists "+p.src);
}
/* Refill 2026-12-06: নতুন ৫ mentor-এর ছবিও self-hosted fileসহ। */
for(const k of ["al-brooks","linda-raschke","trading-rush","andrew-aziz","anna-coulling"]){
  const p=D.MENTOR_DISCOVERY_PHOTOS[k];
  /* Versioned filename policy (2026-12-06): content বদলালে -v<N>,
     পুরনো overwrite নয়; pattern + file-exists দুটোই বাধ্যতামূলক। */
  assert.ok(p&&new RegExp("^/mentor-"+k+"(-v\\d+)?\\.webp$").test(p.src)
    &&p.kind,"refill photo entry "+k+" "+(p&&p.src));
  assert.ok(fs2.existsSync(path2.join(__dirname,"../api",p.src.slice(1))),
            "refill photo file exists "+p.src);
}
assert.strictEqual(D.MENTOR_DISCOVERY_PHOTOS["andrew-aziz"].src,
  "/mentor-andrew-aziz-v2.webp","andrew v2 versioned src");
assert.strictEqual(D.MENTOR_DISCOVERY_PHOTOS["anna-coulling"].src,
  "/mentor-anna-coulling-v2.webp","anna v2 versioned src");
for(const k in D.MENTOR_DISCOVERY_PHOTOS)
  assert.ok(/^\/mentor-[a-z-]+(-v\d+)?\.webp$/
    .test(D.MENTOR_DISCOVERY_PHOTOS[k].src),
    "versioned filename pattern "+k);
assert.ok((html.match(/class="md-photo"/g)||[]).length===D.MENTOR_DISCOVERY.length,
          "photo hero per card");
assert.ok(html.includes('loading="lazy"')&&html.includes('loading="eager"'),"eager top3 + lazy rest");
assert.ok(html.includes("md-hero-title"),"hero title overlay");
assert.ok(css.includes(".md-hero"),"hero css");
assert.ok(css.includes(".md-chip"),"chip css");
console.log("mentor-discovery photos PASS ("+D.MENTOR_DISCOVERY.length+" photos)");
