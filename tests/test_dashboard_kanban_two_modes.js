/* Kanban Normal/Interactive modes + living animals removal.
   Alex 2026-12-06 00:07: small character animation deleted; Kanban
   keeps BOTH a normal large canvas (unlimited down + left/right)
   and an n8n/Organization-Tree interactive zoom/pan board. */
"use strict";
const assert=require("assert");
const fs=require("fs"),path=require("path");
global.localStorage={getItem:()=>null,setItem:()=>{}};
const D=require("../api/dashboard.js");
const js=fs.readFileSync(path.join(__dirname,"../api/dashboard.js"),"utf8");
const css=fs.readFileSync(path.join(__dirname,"../api/dashboard.css"),"utf8");

// Living animals are deleted, not merely switched off.
for(const gone of ["animalsMode","adiba-animals","data-animals",
    "animalsToggleHtml","laFriend","laHash","LA_DEFS","la-panda",
    "has-friend","animals-on","animals-playful"])
  assert(!js.includes(gone),"JS still contains "+gone);
for(const gone of [".la-friend",".animals-on",".animals-playful",
    ".kcard.has-friend","@keyframes la-climb"])
  assert(!css.includes(gone),"CSS still contains "+gone);
assert(!D.laFriend&&!D.animalsToggleHtml,"animal exports removed");

// Mode preference: Normal default, Interactive persisted per browser.
assert(js.includes('localStorage.getItem("adiba-kanban-mode")==="interactive"'),
  "interactive preference read");
assert(js.includes('localStorage.setItem("adiba-kanban-mode",next)'),
  "mode preference saved");
assert.strictEqual(D.state.kanbanMode,"normal","normal is default");
D.state.kanbanMode="interactive";
const toggle=D.kanbanModeToggleHtml();
assert(toggle.includes('data-kanban-mode="normal"'),"normal toggle");
assert(toggle.includes('data-kanban-mode="interactive"'),"interactive toggle");
assert(toggle.includes('aria-pressed="true"'),"active mode pressed");

// Both wrappers render the same columns/cards.
const data={tasks:[{task_key:"t1",title:"Task one",status:"চলছে",
  progress_pct:40,assignee_agent:"Frontend Team",updated_at:new Date().toISOString()}],
  spaces:[],teams:[],tenants:[]};
let html=D.pageKanban(data);
assert(html.includes("kanban-viewport"),"interactive viewport");
assert(html.includes("kanban-canvas"),"interactive canvas");
assert(html.includes('data-kanban-zoom="fit"'),"fit control");
assert(html.includes("Task one"),"interactive keeps cards");
D.state.kanbanMode="normal";
html=D.pageKanban(data);
assert(html.includes("kanban board-normal"),"normal board class");
assert(!html.includes("kanban-viewport"),"normal has no zoom viewport");
assert(html.includes("Task one"),"normal keeps cards");

// Interactive behaviour mirrors Organization Tree.
for(const needed of ["function kanbanApplyView()","function kanbanZoomAt(",
    "function kanbanFitView()","kanbanPointers","kanbanDragMovedAt",
    'closest(".kanban-viewport")','data-kanban-zoom'])
  assert(js.includes(needed),"missing "+needed);

// CSS contract, appended after the capped-board/sticky rules.
const blockAt=css.indexOf("Kanban two modes");
assert(blockAt>css.indexOf("Kanban sticky column header"),
  "two-mode CSS wins cascade");
const block=css.slice(blockAt);
assert(block.includes(".kanban.board-normal{max-height:none"),
  "normal board height uncapped");
assert(block.includes("overflow-y:visible"),"normal page scrolls down");
assert(block.includes(".kanban.board-normal>.kcol{overflow-y:visible"),
  "normal columns have no internal vertical scroll");
assert(block.includes(".kanban-viewport{position:relative"),
  "interactive viewport");
assert(block.includes("touch-action:none"),"interactive touch pan/pinch");
assert(block.includes(".kanban-canvas{position:absolute"),
  "interactive transformed canvas");
assert(block.includes("transform-origin:0 0"),"canvas zoom origin");
assert(!/\.kcard:hover\{[^}]*translate/.test(block),"hover glow only");

console.log("KANBAN_TWO_MODES_TEST_OK");
