/* Overview panel DB-sync + expand shortcut contract test —
   node backend/tests/test_dashboard_overview_panel_db_sync.js
   Alex 2026-12-06: panel open/min পছন্দ ui_preferences
   overview_panel=open|min (migration 0060), সব device-এ একই;
   localStorage cache/offline pending, DB load-এ জেতে, SSE live।
   Expand detail থেকে team Kanban (team filter) ও project page
   shortcut। Density/mode sync অপরিবর্তিত থাকারও যাচাই। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "../api/dashboard.css"), "utf8");

// sync functions exist, endpoint + payload shape exact
assert(js.includes("async function overviewPanelSyncFromServer(force)"),
  "overview sync-from-server exists");
assert(js.includes("async function overviewPanelPushToServer(v)"),
  "overview push exists");
assert(js.includes('body:JSON.stringify({key:"overview_panel",value:v})'),
  "push payload key/value");
// DB wins on load; pending (offline choice) wins over stale server;
// empty DB migrates an explicit local choice up once (default নয়)
assert(js.includes("overviewPanelApply(server)"), "DB value applied on load");
assert(js.includes("overviewPanelApply(pending)"),
  "offline pending choice applied");
assert(js.includes("overviewLocalPreference()"),
  "explicit local choice read for first migration");
assert(js.includes("await overviewPanelPushToServer(local)"),
  "first-run explicit local choice migrates to DB");
// pending queue persisted, cleared only on ack
assert(js.includes('"adiba-overview-panel-pending"'), "pending queue key");
assert(js.includes("if(overviewPanelPending()===v) overviewPanelSetPending(null)"),
  "pending cleared only when ack matches");
// toggle: immediate UI + cache + push, stale-fetch guard timestamp
assert(js.includes("overviewPanelPushToServer(next)"), "toggle pushes to DB");
assert(js.includes("overviewPanelSyncState.lastLocalAt=Date.now()"),
  "local toggle timestamp guards stale fetch");
// boot/auth sync + SSE live + online retry (same ui_preferences door)
assert(js.includes("overviewPanelSyncFromServer(false)"),
  "sync after authenticated load");
assert(js.includes("overviewPanelSyncFromServer(true)"),
  "forced sync on SSE/online");
// cache still instant at boot, screen-size default unchanged
assert(js.includes('localStorage.getItem("adiba-overview-panel")'),
  "boot cache read");
// no-op apply avoids re-render churn on own SSE echo
assert(js.includes("if(nextOpen!==state.overviewOpen){"),
  "apply renders only on change");
// density/mode sync untouched by the overview mirror
assert(js.includes('body:JSON.stringify({key:"kanban_density",value:v})'),
  "density push payload unchanged");
assert(js.includes('body:JSON.stringify({key:"kanban_mode",value:v})'),
  "mode push payload unchanged");

// expand shortcuts: team detail -> Kanban (team filter), project
// detail -> project page; handler clears stale filters
const T0 = Date.parse("2026-12-06T01:30:00+06:00");
const payload = {
  tenant_view: "adiba",
  team_work_stats: [{tenant_id: "adiba", canonical_team: "Frontend Team",
    total_tasks: 10, queue_tasks: 1, delivered_today: 2, running_count: 1,
    verification_count: 0, blocked_count: 0, scheduled_count: 0,
    incoming_today: 3, workers_running: 1, work_seconds_today: 3600,
    avg_delivery_seconds_today: 900, current_title: "Panel sync",
    current_project: "System", current_status: "চলছে",
    current_started_at: new Date(T0 - 600e3).toISOString()}],
  tenant_projects: [{tenant_id: "adiba", space_key: "mentor-01",
    name: "Mentor 01", tasks_total: 40, tasks_done: 10, tasks_running: 2,
    tasks_blocked: 0, tasks_queue: 3, workers_running: 2, teams_running: 1,
    delivered_today: 1, incoming_today: 2,
    last_instruction_at: new Date(T0 - 600e3).toISOString(),
    oldest_running_started_at: new Date(T0 - 3600e3).toISOString()}],
  tasks: []};
const teamOpen = D.overviewPanelHtml(payload, T0,
  {open: true, expand: {type: "team", key: "Frontend Team"}});
assert(teamOpen.includes('data-overview-kanban-team="Frontend Team"'),
  "team detail Open Kanban shortcut");
assert(teamOpen.includes("Open Kanban"), "Open Kanban label");
const projOpen = D.overviewPanelHtml(payload, T0,
  {open: true, expand: {type: "project", key: "mentor-01"}});
assert(projOpen.includes('href="#/project/mentor-01/overview"'),
  "project detail project-page shortcut");
assert(projOpen.includes("Open project page"), "Open project page label");
assert(js.includes("[data-overview-kanban-team]"), "kanban shortcut handler");
assert(js.includes("team:ovKanban.dataset.overviewKanbanTeam"),
  "kanban shortcut sets team filter");
assert(css.includes(".ov-shortcut"), "shortcut style");

console.log("OVERVIEW_PANEL_DB_SYNC_TEST_OK");
