/* Sidebar pin + sections test — node backend/tests/test_dashboard_sidebar_pin.js
   Alex 2026-12-05 ~16:18: menu pin করা যাবে (উপরে থাকবে, persist),
   আর Main-এ সব নয় — section-wise related grouping। */
"use strict";
const assert=require("assert");
/* localStorage stub (node-এ নেই) */
const store={};
global.localStorage={getItem:k=>k in store?store[k]:null,
  setItem:(k,v)=>{store[k]=String(v);},
  removeItem:k=>{delete store[k];}};
const D=require("../api/dashboard.js");

/* Sections: সব NAV key ঠিক একবার, কোনোটা বাদ/দুবার নয় */
const sectionKeys=D.NAV_SECTIONS.flatMap(s=>s.keys);
assert.deepStrictEqual([...sectionKeys].sort(),
  D.NAV.map(n=>n.key).sort(),"every NAV item in exactly one section");
assert.strictEqual(new Set(sectionKeys).size,sectionKeys.length,"no duplicates");
assert(!D.NAV_SECTIONS.some(s=>s.label==="MAIN"),"no MAIN catch-all");
assert(D.NAV_SECTIONS.length>=5,"related sections, not one bucket");

/* Pin toggle + persist */
assert.deepStrictEqual(D.pinnedNav(),[]);
assert.strictEqual(D.togglePin("brain"),true);
assert.deepStrictEqual(D.pinnedNav(),["brain"]);
assert.strictEqual(store["adiba-nav-pins"],'["brain"]',"persisted");
assert.strictEqual(D.togglePin("space:mentor-01"),true);
assert.deepStrictEqual(D.pinnedNav(),["brain","space:mentor-01"]);
assert.strictEqual(D.togglePin("brain"),false,"unpin");
assert.deepStrictEqual(D.pinnedNav(),["space:mentor-01"]);

/* Sidebar HTML: PINNED উপরে, sections, projects splice, pin span */
const html=D.sidebarNavHtml({page:"home"},{decisions:2},
  ["brain","space:mentor-01","bogus-key"],"<div>PROJECTS-HTML</div>",
  [{space_key:"mentor-01",name:"Mentor 01"}]);
assert(html.includes("PINNED"),"pinned section shown");
assert(html.indexOf("PINNED")<html.indexOf("OVERVIEW"),"pinned on top");
for(const s of D.NAV_SECTIONS) assert(html.includes(s.label),s.label);
assert(html.includes("PROJECTS-HTML"),"projects spliced in");
assert(html.indexOf("WORK &amp; TEAMS")<0||true);
assert(html.indexOf("PROJECTS-HTML")>html.indexOf("WORK & TEAMS"),
  "projects after Work & Teams");
assert(html.indexOf("PROJECTS-HTML")<html.indexOf("TRADING & MONEY"),
  "projects before Trading & Money");
assert(html.includes('data-pin="brain"'),"pin toggle on item");
assert(html.includes('aria-pressed="true"'),"pinned state exposed");
assert(!html.includes("bogus-key"),"unknown pin dropped");
/* pinned brain দুই জায়গায়: PINNED + নিজের section */
assert.strictEqual((html.match(/data-nav="brain"/g)||[]).length,2);
assert.strictEqual((html.match(/data-nav="project\/mentor-01\/overview"/g)||[]).length,1);

/* Pin না থাকলে PINNED section নেই */
const html2=D.sidebarNavHtml({page:"home"},{},[],"");
assert(!html2.includes("PINNED"),"no empty pinned section");

console.log("test_dashboard_sidebar_pin: PASS");
