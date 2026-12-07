/* Theme + chat panel DB-sync contract test —
   node backend/tests/test_dashboard_theme_chat_panel_db_sync.js
   Alex 2026-12-06: theme (6টি) + light/dark mode + খোলা chat
   panel (thread key / closed) ui_preferences দরজায় (migration
   0061), সব device-এ একই; localStorage cache/offline pending,
   DB load-এ জেতে, SSE live। Density/mode/overview অপরিবর্তিত। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");

// generic sync factory + তিনটি preference registration
assert(js.includes("function makePrefSync("), "pref sync factory exists");
assert(js.includes('key:"theme"'), "theme pref registered");
assert(js.includes('key:"theme_mode"'), "theme_mode pref registered");
assert(js.includes('key:"chat_panel"'), "chat_panel pref registered");
assert(js.includes('cacheKey:"adiba-theme"'), "theme cache key");
assert(js.includes('cacheKey:"adiba-mode"'), "mode cache key");
assert(js.includes('cacheKey:"adiba-chat-panel"'), "chat panel cache key");
assert(js.includes('pendingKey:"adiba-theme-pending"'), "theme pending key");
assert(js.includes('pendingKey:"adiba-mode-pending"'), "mode pending key");
assert(js.includes('pendingKey:"adiba-chat-panel-pending"'),
  "chat panel pending key");
// push payload একই endpoint, key/value আকারে
assert(js.includes("body:JSON.stringify({key:cfg.key,value:v})"),
  "push payload key/value");
// DB জেতে, offline pending জেতে, explicit local migrate-up
assert(js.includes("cfg.apply(server)"), "DB value applied on load");
assert(js.includes("cfg.apply(pend)"), "offline pending applied");
assert(js.includes("await sync.push(local)"),
  "explicit local choice migrates to DB");
// user action-এ push: theme dot, mode toggle, chat open/close
assert(js.includes("themeSync.userSet(themeEl.dataset.themeSet)"),
  "theme click pushes");
assert(js.includes("themeModeSync.userSet("), "mode toggle pushes");
assert(js.includes("function setChatPanel("), "central chat panel setter");
assert(js.includes("chatPanelSync.userSet("), "chat panel change pushes");
// boot cache থেকে chat panel restore (শুধু adiba view)
assert(js.includes('localStorage.getItem("adiba-chat-panel")'),
  "chat panel boot cache read");
// SSE/online/load sync hook
assert(js.includes("themeSync.sync(false)"), "theme sync after load");
assert(js.includes("themeSync.sync(true)"), "theme forced sync SSE/online");
assert(js.includes("chatPanelSync.sync(true)"), "chat forced sync SSE/online");
// আগের তিন sync অপরিবর্তিত
assert(js.includes('body:JSON.stringify({key:"kanban_density",value:v})'),
  "density push unchanged");
assert(js.includes('body:JSON.stringify({key:"overview_panel",value:v})'),
  "overview push unchanged");

console.log("THEME_CHAT_PANEL_DB_SYNC_TEST_OK");
