/* Kanban mode DB-sync contract test —
   node backend/tests/test_dashboard_kanban_mode_db_sync.js
   Alex 2026-12-06: Normal/Interactive mode preference DB-তে sync
   (ui_preferences kanban_mode, migration 0057), সব device-এ একই;
   localStorage cache/offline fallback, DB load-এ জেতে, SSE live।
   Density sync অপরিবর্তিত থাকারও যাচাই। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");

// sync functions exist, endpoint + payload shape exact
assert(js.includes("async function kanbanModeSyncFromServer(force)"),
  "mode sync-from-server exists");
assert(js.includes("async function kanbanModePushToServer(v)"),
  "mode push exists");
assert(js.includes('body:JSON.stringify({key:"kanban_mode",value:v})'),
  "push payload key/value");
// DB wins on load; pending (offline choice) wins over stale server;
// empty DB migrates a local interactive up once
assert(js.includes("kanbanModeApply(server)"), "DB value applied on load");
assert(js.includes("kanbanModeApply(pending)"),
  "offline pending choice applied");
assert(js.includes('await kanbanModePushToServer("interactive")'),
  "first-run local interactive migrates to DB");
// pending queue persisted, cleared only on ack
assert(js.includes('"adiba-kanban-mode-pending"'), "pending queue key");
assert(js.includes("if(kanbanModePending()===v) kanbanModeSetPending(null)"),
  "pending cleared only when ack matches");
// toggle: immediate UI + cache + push, focus restore kept
assert(js.includes("kanbanModePushToServer(next)"), "toggle pushes to DB");
assert(js.includes("kanbanModeSyncState.lastLocalAt=Date.now()"),
  "local toggle timestamp guards stale fetch");
// boot/auth sync + SSE live + online retry (same ui_preferences door)
assert(js.includes("kanbanModeSyncFromServer(false)"),
  "sync after authenticated load");
assert(js.includes("kanbanModeSyncFromServer(true)"),
  "forced sync on SSE/online");
// cache still instant at boot, normal default unchanged
assert(js.includes('localStorage.getItem("adiba-kanban-mode")==="interactive"'),
  "boot cache read, normal default");
// no-op apply avoids re-render churn on own SSE echo
assert(js.includes('if(next!==state.kanbanMode){ state.kanbanMode=next;'),
  "apply renders only on change");
// density sync untouched by the mode mirror
assert(js.includes('body:JSON.stringify({key:"kanban_density",value:v})'),
  "density push payload unchanged");
assert(js.includes("densitySyncFromServer(true)"),
  "density SSE/online sync unchanged");

console.log("KANBAN_MODE_DB_SYNC_TEST_OK");
