/* Topbar chat dropdown test — node backend/tests/test_dashboard_topbar_chat_dropdown.js
   Alex 2026-12-06 19:47: topbar-এর সব chat avatar সারি বদলে একটা
   compact Chat button + dropdown, space বাঁচাতে। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const data = {chat_threads: [
  {thread_key:"adiba", agent_name:"Adiba", name:"Adiba",
   unread_count:3, pending_count:0},
  {thread_key:"mama", agent_name:"Mama", name:"Mama",
   unread_count:0, pending_count:1},
  {thread_key:"zara", agent_name:"Zara", name:"Zara",
   unread_count:2, pending_count:0},
]};

/* বন্ধ: শুধু compact button, avatar সারি নেই, মোট unread badge */
const closed = D.chatStripHtml(data, false);
assert(closed.includes('data-chat-menu-toggle="1"'), "compact toggle");
assert(closed.includes('aria-expanded="false"'), "collapsed state");
assert(closed.includes('aria-haspopup="menu"'), "menu semantics");
assert(!closed.includes("chat-menu-panel"), "no panel when closed");
assert(!closed.includes("data-chat-open"), "no avatar row when closed");
assert(closed.includes('class="chat-avatar-badge">5<'),
  "total unread badge on button");

/* খোলা: dropdown-এ সব agent, status, footer link */
const open = D.chatStripHtml(data, true);
assert(open.includes("chat-menu-panel"), "dropdown renders");
assert(open.includes('aria-expanded="true"'), "expanded state");
assert(open.includes('data-chat-open="adiba"'), "adiba row opens panel");
assert(open.includes('data-chat-open="mama"'), "mama row");
assert(open.includes('data-chat-open="zara"'), "zara row");
assert(open.includes("3 unread"), "per-agent unread status");
assert(open.includes("Reply pending"), "pending status");
assert(open.includes('data-nav="chats"'), "all-chats footer");
assert(open.includes("3 agents · 5 unread"), "head summary");

/* খালি thread: কিছুই render নয় (আগের আচরণ) */
assert.strictEqual(D.chatStripHtml({chat_threads:[]}, true), "");

/* unread না থাকলে badge নেই */
const quiet = D.chatStripHtml({chat_threads:[
  {thread_key:"adiba", agent_name:"Adiba", name:"Adiba",
   unread_count:0, pending_count:0}]}, false);
assert(!quiet.includes("chat-avatar-badge"), "no badge at zero");

/* footer/nav click-এ dropdown বন্ধ + SSE render-এ list scroll থাকে */
const src = require("fs").readFileSync(
  require("path").join(__dirname, "../api/dashboard.js"), "utf8");
assert(src.includes('if(nav){ state.navOpen=false; state.chatMenuOpen=false;'),
  "nav closes chat dropdown");
assert(src.includes('".chat-menu-list"'), "dropdown scroll preserved");

console.log("topbar chat dropdown: all assertions passed");
