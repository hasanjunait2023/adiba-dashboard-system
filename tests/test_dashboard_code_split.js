/* dashboard.js code-split slice 1 contract (2026-12-06).
   Planning: teams/frontend/DASHBOARD-CODE-SPLIT-PLANNING-2026-12-06.md
   LEARNING_* + MENTOR_DISCOVERY_* curated data core theke lazy
   chunk-e; data verbatim (block hash), loader versioned+ekbar+
   error/retry, html-e chunk script tag nei (lazy proman),
   app.py route+cache+versioned, deploy list, SW precache noy.
   node backend/tests/test_dashboard_code_split.js */
"use strict";
const assert = require("assert");
const fs = require("fs"), path = require("path"),
  crypto = require("crypto");
const api = p => fs.readFileSync(path.join(__dirname, "../api", p), "utf8");
const core = api("dashboard.js"), html = api("dashboard.html"),
  app = api("app.py"), sw = api("sw.js");
const deploy = fs.readFileSync(
  path.join(__dirname, "../deploy/deploy_dashboard.sh"), "utf8");
const learnChunk = api("chunk-learning-data.js");
const mentorChunk = api("chunk-mentor-discovery-data.js");
const taskFlowChunk = api("chunk-task-flow.js");

/* Data core-e nei, chunk-e ache (sample + declaration) */
for (const probe of ["learn-orchestration", "trend-retail-agentic",
                     "const LEARNING_TOPICS=[", "const LEARNING_VIDEOS=[",
                     "const LEARNING_DISCOVERIES=[",
                     "const LEARNING_TRENDING=["]) {
  assert.ok(!core.includes(probe), "core-e learning data nei: " + probe);
  assert.ok(learnChunk.includes(probe), "chunk-e learning data: " + probe);
}
for (const probe of ["const MENTOR_DISCOVERY=[",
                     "const MENTOR_DISCOVERY_DIMS=[",
                     "const MENTOR_DISCOVERY_PHOTOS={"]) {
  assert.ok(!core.includes(probe), "core-e mentor data nei: " + probe);
  assert.ok(mentorChunk.includes(probe), "chunk-e mentor data: " + probe);
}

/* Verbatim block hash: soranor age dashboard.js block-er hash-i
   chunk marker-er majher block-er hash (2026-12-06 migration
   proman; data refresh hole hash ichha kore update korte hobe). */
function blockHash(chunkSrc) {
  const inner = chunkSrc.split("/*__CHUNK_DATA_START__*/\n")[1]
    .split("/*__CHUNK_DATA_END__*/")[0];
  return crypto.createHash("sha256").update(inner).digest("hex");
}
assert.strictEqual(blockHash(learnChunk),
  "7cfdfad5ec45d19c0e0968ace51ce66390e271927d922952bc4fc1f8648b64bb",
  "learning block verbatim hash");
assert.strictEqual(blockHash(mentorChunk),
  "3fdc69d26bf1139b30f4b51a1f0f970f184eb822e93737e166dc5019081ffbd6",
  "mentor block verbatim hash");

/* HTML: versioned meta ache, chunk script tag nei (lazy) */
for (const [meta, file] of [
    ["asset-chunk-learning-data-js", "/chunk-learning-data.js"],
    ["asset-chunk-mentor-discovery-data-js",
     "/chunk-mentor-discovery-data.js"],
    ["asset-chunk-task-flow-js", "/chunk-task-flow.js"]]) {
  assert.ok(html.includes(
    `<meta name="${meta}" content="${file}">`), "meta " + meta);
  assert.ok(!html.includes(`<script src="${file}"`),
            "chunk script tag nei: " + file);
}

/* app.py: STATIC_FILES + cache + versioned asset */
for (const file of ["chunk-learning-data.js",
                    "chunk-mentor-discovery-data.js",
                    "chunk-task-flow.js"]) {
  assert.ok(app.includes(`"/${file}":`), "STATIC_FILES " + file);
  assert.ok(app.includes(`"${file}":\n        "public, max-age=30`),
            "cache " + file);
  const versioned = app.split("_VERSIONED_ASSETS = (")[1].split(")")[0];
  assert.ok(versioned.includes(`"${file}"`), "versioned " + file);
  assert.ok(deploy.includes(file), "deploy list " + file);
  /* SW precache noy — lazy uddeshyo; versioned URL runtime
     cache-first ager niyomei pabe */
  const shell = sw.split("const SHELL = [")[1].split("];")[0];
  assert.ok(!shell.includes(file), "SW precache-e nei " + file);
}
assert.ok(sw.includes('url.searchParams.has("v")'),
          "SW versioned runtime cache rule ache");

/* Loader wiring core-e */
for (const probe of ["function loadRouteChunk(key)",
                     "function applyRouteChunkData(key,data)",
                     "function routeChunkGateHtml(key,title)",
                     "function prefetchRouteChunk(key)",
                     "navigator.connection.saveData",
                     "prefers-reduced-motion",
                     'data-chunk-retry=',
                     "asset-chunk-learning-data-js",
                     "asset-chunk-mentor-discovery-data-js",
                     "asset-chunk-task-flow-js"])
  assert.ok(core.includes(probe), "loader wiring: " + probe);

/* Slice A (2026-12-06): page logic-o chunk-e, core-e gate/stub.
   Logic verbatim (marker block hash = soranor ager core block). */
for (const probe of ["function learningCardHtml",
                     "function learningSectionHtml",
                     "Mark learned", "data-learn-dispatch=\"${esc(item.key)}\""]) {
  assert.ok(!core.includes(probe), "core-e learning logic nei: " + probe);
  assert.ok(learnChunk.includes(probe), "chunk-e learning logic: " + probe);
}
for (const probe of ["function mentorDiscoveryCardHtml",
                     "function pageStrategyDiscovery",
                     "function pageRepoDiscovery",
                     "No strategies in the database yet",
                     "No repositories in the database yet",
                     "Clone the Mentor"]) {
  assert.ok(!core.includes(probe), "core-e discovery logic nei: " + probe);
  assert.ok(mentorChunk.includes(probe), "chunk-e discovery logic: " + probe);
}
for (const probe of ["function pageLearning(D){",
                     "function pageMentorDiscovery(D){",
                     "routeChunkImpl", "createLearningPage",
                     "createDiscoveryPage", "learningHandleClick",
                     "discoveryHandleClick"])
  assert.ok(core.includes(probe), "core gate/stub: " + probe);
function segHash(chunkSrc, marker) {
  const inner = chunkSrc.split("/*__" + marker + "_START__*/\n")[1]
    .split("/*__" + marker + "_END__*/")[0];
  return crypto.createHash("sha256").update(inner).digest("hex");
}
/* Live ON/OFF (Junait 2026-12-08 17:20): learning sync-e
   __adibaLivePaused gate — ichchakrito bodol, tai hash re-pin.
   Ager verbatim hash chhilo
   685e3320e3f7633ba7ad54d982efe956d5a6c3bc4d98c5cf6244bb9afec10097. */
assert.strictEqual(segHash(learnChunk, "LEARNING_LOGIC"),
  "264747fcdda70cccc25f5aad5f69a4e8ef6c8a8e80f3d68aace1cb4ae0e590a9",
  "learning logic verbatim hash");
assert.strictEqual(segHash(learnChunk, "LEARNING_PAGE"),
  "4ed745d0423d0e21d2a13478996713b1dfb35094a4d21a60e08fa84baede0a06",
  "pageLearning verbatim hash");
assert.strictEqual(segHash(learnChunk, "LEARNING_HANDLER"),
  "b7d53e82eea6657d1b6de5665c0b9723f0cb197179bd6dae4bb572d505d0cfbb",
  "learning handler verbatim hash");
/* FEBE2305 (2026-12-06 23:05 loop): score-ring null honesty —
   discovery logic-e ichchakrito bodol, tai hash re-pin.
   Ager verbatim hash chhilo
   9bd5e709587fdf9679fb075a1091631f6379aca6115376c437dc05b7dde44ca1. */
/* Live ON/OFF (Junait 2026-12-08 17:20): discovery sync-gulote
   __adibaLivePaused gate — ichchakrito bodol, tai hash re-pin.
   Ager verbatim hash chhilo
   6a3cc4befd50635d6038a6932dd6b66baa9df166ade63da50e12ae1cadab03f3. */
assert.strictEqual(segHash(mentorChunk, "DISCOVERY_LOGIC"),
  "638ea518c0e5e0282f7585ae3f681b3611ee8afffd2417d41445f645539651e6",
  "discovery logic verbatim hash");
assert.strictEqual(segHash(mentorChunk, "DISCOVERY_HANDLER"),
  "9de1044c65edc17c7c547e64f9b7d8f241ab5118005bcb4aa3ac10e636c0f4b0",
  "discovery handler verbatim hash");
/* md5-pin deploy guard wiring (fixture: test_deploy_md5_pin.sh) */
for (const probe of ["--expect-md5", "check_md5_pins", "SNAPSHOT_MD5",
                     "md5 pin mismatch"])
  assert.ok(deploy.includes(probe), "deploy md5-pin guard: " + probe);
/* Dependency-atomic guard (slice A checker shorto): core/chunk
   subset REFUSE, scope-er sob file-e pin (fixture:
   test_deploy_md5_pin.sh) */
for (const probe of ["CHUNK_FILES=", "dependency-atomic",
                     "EXPLICIT_SCOPE", "MISSING_CHUNKS", "UNPINNED"])
  assert.ok(deploy.includes(probe), "deploy atomic guard: " + probe);

/* Slice (kha) task-flow: page logic chunk-e, core-e gate/stub.
   Logic verbatim (marker block hash = soranor ager core block,
   2026-12-06 migration proman). */
for (const probe of ["function taskFlowNodes",
                     "function taskFlowCanvasHtml",
                     "function taskFlowNoteHtml",
                     'fetch("/api/v1/task-flow?limit=30',
                     "data-tf-single-canvas",
                     "Completed today"]) {
  assert.ok(!core.includes(probe), "core-e task-flow logic nei: " + probe);
  assert.ok(taskFlowChunk.includes(probe),
            "chunk-e task-flow logic: " + probe);
}
for (const probe of ["function pageTaskFlow(D){",
                     "createTaskFlowPage", "taskFlowHandleClick",
                     '"task-flow":{meta:"asset-chunk-task-flow-js"'])
  assert.ok(core.includes(probe), "core gate/stub: " + probe);
/* Live ON/OFF (Junait 2026-12-08 17:20): loadTaskFlow-e
   __adibaLivePaused gate — ichchakrito bodol, tai hash re-pin.
   Ager verbatim hash chhilo
   f073034e401729729f67ddbf34132b4bd14272868d4cdefa4065a4569d6caaf9. */
assert.strictEqual(segHash(taskFlowChunk, "TASKFLOW_LOGIC"),
  "db1ccef71c286913f610387343dfd11262caca4d8705f4885429a1da59f87ff2",
  "task-flow logic verbatim hash");
assert.strictEqual(segHash(taskFlowChunk, "TASKFLOW_PAGE"),
  "fe3f8a666ba2d051975be99c0c8edabe0db32fdecf92785c59efedfd4aff0096",
  "pageTaskFlow verbatim hash");
/* R32 scroll smoothness (review loop): the two task-flow wheel
   listeners moved from document-level {passive:false} to the core
   wheelZoom(sel,h) helper (element-scoped) — the only change in the
   block; previous verbatim hash 518beec4…baf01. */
assert.strictEqual(segHash(taskFlowChunk, "TASKFLOW_GESTURES"),
  "ab7ffbb3edff26f772bb5197efa8a893f57fb55acd05a77906dec15ba11a90ce",
  "task-flow gestures verbatim hash");
assert.strictEqual(segHash(taskFlowChunk, "TASKFLOW_CLICK"),
  "435164ba2f718569c89a2799b3e90883142187d3f8b6bbdb2e7912ad74e1a20b",
  "task-flow click verbatim hash");

/* Fixture: skeleton -> error+retry -> stub load -> data -> render.
   Sot label: khali data sotyo bole dekhano noy. */
const D = require("../api/dashboard.js");
const data = {tasks:[],teams:[],decision_requests:[],receipts:[],
  blockers:[],decision_responses:[],device_metrics:[],mentor_gates:[],
  attention_actions:[],chain_events:[],journal_agg:[],engines:[],
  mentors:[],principal_kind:"owner"};
assert.strictEqual(D.LEARNING_TOPICS.length, 0, "core khali default");
assert.strictEqual(D.MENTOR_DISCOVERY.length, 0, "core khali default");
assert.strictEqual(D.applyRouteChunkData("learning",
  {LEARNING_TOPICS:[],LEARNING_VIDEOS:[],LEARNING_DISCOVERIES:[],
   LEARNING_TRENDING:[]}), false, "khali chunk ready noy");
/* Data thakleo page impl na thakle/bhanga hole ready noy */
assert.strictEqual(D.applyRouteChunkData("learning",
  {LEARNING_TOPICS:[1],LEARNING_VIDEOS:[1],LEARNING_DISCOVERIES:[1],
   LEARNING_TRENDING:[1]}), false, "impl chara chunk ready noy");
assert.strictEqual(D.applyRouteChunkData("learning",
  {LEARNING_TOPICS:[1],LEARNING_VIDEOS:[1],LEARNING_DISCOVERIES:[1],
   LEARNING_TRENDING:[1],
   createLearningPage:()=>{ throw new Error("broken"); }}),
  false, "bhanga impl ready noy");
assert.strictEqual(D.LEARNING_TOPICS.length, 0,
  "impl fail-e data mutate noy");

/* Task-flow impl-only chunk: khali/bhanga/impl-charha ready noy */
assert.strictEqual(D.applyRouteChunkData("task-flow", {}), false,
  "khali task-flow chunk ready noy");
assert.strictEqual(D.applyRouteChunkData("task-flow",
  {createTaskFlowPage: () => ({})}), false,
  "impl-charha task-flow chunk ready noy");
assert.strictEqual(D.applyRouteChunkData("task-flow",
  {createTaskFlowPage: () => { throw new Error("broken"); }}),
  false, "bhanga task-flow impl ready noy");
assert.throws(() => D.taskFlowNodes({}), /chunk not loaded/,
  "chunk charha delegator sot error");
const tfSkeleton = D.pageTaskFlow(data);
assert.ok(tfSkeleton.includes('aria-busy="true"'),
  "task-flow loading skeleton");
assert.ok(tfSkeleton.includes("Loading Task Flow data"),
  "task-flow sot loading label");
assert.ok(!tfSkeleton.includes("data-tf-refresh"),
  "chunk charha canvas/toolbar noy");
const tfErr = D.pageTaskFlow(data);
assert.ok(tfErr.includes('data-chunk-retry="task-flow"'),
  "task-flow error-e retry button");
assert.ok(tfErr.includes('role="alert"'), "task-flow sot error label");

const skeleton = D.pageLearning(data);
assert.ok(skeleton.includes('aria-busy="true"'), "loading skeleton");
assert.ok(skeleton.includes("Loading Learning data"), "sot loading label");
assert.ok(!skeleton.includes("data-learn-dispatch"),
          "data chara card noy");
const errGate = D.pageLearning(data);
assert.ok(errGate.includes('data-chunk-retry="learning"'),
          "error-e retry button");
assert.ok(errGate.includes('role="alert"'), "sot error label");

(async () => {
  const scripts = [];
  global.window = {};
  global.location = {hash: "#/learning"};
  global.document = {
    querySelector: sel => ({getAttribute: () =>
      sel.includes("learning")
        ? "/chunk-learning-data.js?v=abc123hash"
        : sel.includes("task-flow")
          ? "/chunk-task-flow.js?v=ghi789hash"
          : "/chunk-mentor-discovery-data.js?v=def456hash"}),
    createElement: () => ({}),
    head: {appendChild: s => scripts.push(s)},
  };
  try {
    /* Ekbar-i load (promise cache), versioned meta URL */
    const p1 = D.loadRouteChunk("learning");
    const p2 = D.loadRouteChunk("learning");
    assert.strictEqual(p1, p2, "promise cache: ekbar load");
    assert.strictEqual(scripts.length, 1, "ekta script-i");
    assert.strictEqual(scripts[0].src,
      "/chunk-learning-data.js?v=abc123hash", "versioned meta URL");
    assert.strictEqual(D.routeChunkStatus("learning"), "loading");
    global.window.__chunk_learning_data =
      require("../api/chunk-learning-data.js");
    scripts[0].onload();
    assert.strictEqual(await p1, true, "load resolve");
    assert.strictEqual(D.routeChunkStatus("learning"), "ready");
    assert.ok(D.LEARNING_TOPICS.length >= 6, "getter-e live data");
    await D.loadRouteChunk("learning");
    assert.strictEqual(scripts.length, 1, "ready hole abar load noy");
    const learnHtml = D.pageLearning(data);
    assert.ok(learnHtml.includes('data-learn-dispatch="learn-orchestration"'),
              "data ele asol page render");

    /* Mentor: error -> retry -> data -> render */
    const mp = D.loadRouteChunk("mentor-discovery");
    assert.strictEqual(scripts.length, 2, "mentor script");
    scripts[1].onerror();
    await assert.rejects(mp, /could not load/, "error reject sot");
    assert.strictEqual(D.routeChunkStatus("mentor-discovery"), "error");
    const mentorErr = D.pageMentorDiscovery(
      {...data, principal_kind:"tenant"});
    assert.ok(mentorErr.includes('data-chunk-retry="mentor-discovery"'),
              "mentor error-e retry");
    assert.ok(!mentorErr.includes("data-md-clone"),
              "data chara mentor card noy");
    const mp2 = D.loadRouteChunk("mentor-discovery");
    assert.strictEqual(scripts.length, 3, "retry-te notun script");
    global.window.__chunk_mentor_discovery_data =
      require("../api/chunk-mentor-discovery-data.js");
    scripts[2].onload();
    assert.strictEqual(await mp2, true, "retry load resolve");
    assert.ok(D.MENTOR_DISCOVERY.length >= 6, "mentor data live");
    assert.ok(D.pageMentorDiscovery(
      {...data, principal_kind:"tenant"})
      .includes("Clone the Mentor"),
              "data ele mentor page render");
    /* Strategy/repo mode chunk load-er pore ager motoi chole */
    D.mentorDiscoveryStateForTest({mode:"strategy"});
    D.strategyDiscoveryStateForTest({candidates:null,sync:"offline",
      receipt:null,error:"",confirm:"",busy:""});
    const stratHtml = D.pageMentorDiscovery(
      {...data, principal_kind:"tenant"});
    assert.ok(stratHtml.includes("Strategy Discovery"),
              "strategy mode render");
    assert.ok(stratHtml.includes("No strategies in the database yet"),
              "strategy honest empty state");
    D.mentorDiscoveryStateForTest({mode:"repositories"});
    D.repoDiscoveryStateForTest({candidates:null,sync:"offline",
      receipt:null,error:"",confirm:"",busy:""});
    const repoHtml = D.pageMentorDiscovery(
      {...data, principal_kind:"tenant"});
    assert.ok(repoHtml.includes("Repository Discovery"),
              "repo mode render");
    assert.ok(repoHtml.includes("No repositories in the database yet"),
              "repo honest empty state");
    D.mentorDiscoveryStateForTest({mode:"mentor"});

    /* Task-flow: error obostha theke retry load -> asol page */
    const tp = D.loadRouteChunk("task-flow");
    assert.strictEqual(scripts.length, 4, "task-flow script");
    assert.strictEqual(scripts[3].src,
      "/chunk-task-flow.js?v=ghi789hash", "task-flow versioned URL");
    assert.strictEqual(D.routeChunkStatus("task-flow"), "loading");
    global.window.__chunk_task_flow =
      require("../api/chunk-task-flow.js");
    scripts[3].onload();
    assert.strictEqual(await tp, true, "task-flow load resolve");
    assert.strictEqual(D.routeChunkStatus("task-flow"), "ready");
    const tfHtml = D.pageTaskFlow(data);
    assert.ok(tfHtml.includes("Live Task Flow"),
      "chunk ele task-flow page render");
    assert.ok(tfHtml.includes('data-tf-refresh="1"'),
      "task-flow toolbar render");
    assert.ok(!tfHtml.includes('aria-busy="true"'),
      "ready hole skeleton noy");
    assert.strictEqual(D.taskFlowNodes({events:[]}).hasChain, false,
      "delegator chunk impl-e jay");
  } finally {
    delete global.document; delete global.window;
    delete global.location;
  }
  console.log("code-split contract test PASS");
})().catch(e => { console.error(e); process.exit(1); });
