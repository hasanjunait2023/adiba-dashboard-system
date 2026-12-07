/* Kanban density DB-sync contract test —
   node backend/tests/test_dashboard_density_db_sync.js
   Alex 2026-12-06: density preference DB-তে sync, সব device-এ একই;
   localStorage cache/offline fallback, DB load-এ জেতে, SSE live। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");

// sync functions exist, endpoint + payload shape exact
assert(js.includes("async function densitySyncFromServer(force)"),
  "density sync-from-server exists");
assert(js.includes("async function densityPushToServer(v)"),
  "density push exists");
assert(js.includes('fetch("/api/v1/preferences"'),
  "preferences endpoint used");
assert(js.includes('body:JSON.stringify({key:"kanban_density",value:v})'),
  "push payload key/value");
// DB wins on load; pending (offline choice) wins over stale server;
// empty DB migrates a local comfortable up once
assert(js.includes("densityApply(server)"), "DB value applied on load");
assert(js.includes("densityApply(pending)"),
  "offline pending choice applied");
assert(js.includes('await densityPushToServer("comfortable")'),
  "first-run local comfortable migrates to DB");
// pending queue persisted, cleared only on ack
assert(js.includes('"adiba-density-pending"'), "pending queue key");
assert(js.includes("if(densityPending()===v) densitySetPending(null)"),
  "pending cleared only when ack matches");
// toggle: immediate UI + cache + push, focus restore kept
assert(js.includes("densityPushToServer(next)"), "toggle pushes to DB");
assert(js.includes("densitySyncState.lastLocalAt=Date.now()"),
  "local toggle timestamp guards stale fetch");
// boot/auth sync + SSE live + online retry
assert(js.includes("densitySyncFromServer(false)"),
  "sync after authenticated load");
assert(js.includes('e.data.indexOf(":ui_preferences:")>-1'),
  "SSE tenant:ui_preferences:op event handled");
assert(js.includes("densitySyncFromServer(true)"),
  "forced sync on SSE/online");
// cache still instant at boot, compact default unchanged
assert(js.includes('localStorage.getItem("adiba-kanban-density")==="comfortable"'),
  "boot cache read, compact default");
// no-op apply avoids re-render churn on own SSE echo
assert(js.includes('if(next!==state.kanbanDensity){ state.kanbanDensity=next;'),
  "apply renders only on change");

console.log("DENSITY_DB_SYNC_TEST_OK");
