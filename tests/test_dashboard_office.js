/* Virtual Office Phase 1 contract test —
   node backend/tests/test_dashboard_office.js
   Alex 2026-12-05: #/office lazy 3D office; Three.js vendored
   (MIT, no CDN); leaving the page stops rendering + disposes;
   real payload only (mock lives in the sandbox harness). */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const api = p => fs.readFileSync(path.join(__dirname, "../api", p), "utf8");
const js = api("dashboard.js"), css = api("dashboard.css"),
      office = api("office.js"), app = api("app.py");
const deploy = fs.readFileSync(
  path.join(__dirname, "../deploy/deploy_dashboard.sh"), "utf8");

// route + nav + page shell
assert(js.includes('{key:"office",label:""+icon("building")+" Virtual Office"}'),
  "office in NAV");
assert(js.includes("office:pageOffice"), "office in pages map");
assert(js.includes("function pageOffice(D)"), "pageOffice shell exists");
assert(js.includes('id="office-viewport"'), "viewport container");
assert(js.includes("officeAfterRender();"), "render hook wired");
// lazy: office.js injected only on the office route, never in HTML
assert(js.includes('assetUrl("asset-office-js","/office.js")'),
  "lazy versioned script injection");
assert(js.includes('parseRoute().page==="office"'),
  "load gated on office route");
assert(!api("dashboard.html").includes('<script src="/office.js"'),
  "office.js not loaded by initial HTML (site stays fast)");
assert(!api("dashboard.html").includes("three"),
  "three.js not in initial HTML");
// teardown on leave: sync(false) -> cancel RAF + dispose
assert(office.includes("window.__officeSync"), "sync entry point");
assert(office.includes("cancelAnimationFrame(O.raf)"), "RAF stopped");
assert(office.includes("forceContextLoss"), "GL context released");
assert(office.includes("geos.forEach(g=>g.dispose())"), "geometries disposed");
// vendored three, MIT, dynamic import (lazy), no CDN anywhere
assert(office.includes('import("/three.module.min.js?v=0.160.0")'),
  "three loaded lazily from local vendor file");
assert(!/https?:\/\//.test(office.replace(/\/\*[\s\S]*?\*\//g, "")),
  "no external URL in office.js code");
const three = api("three.module.min.js");
assert(three.includes("SPDX-License-Identifier: MIT"),
  "three MIT header intact");
assert(api("THREE-LICENSE.txt").includes("The MIT License"),
  "full MIT licence vendored");
// server allowlist + cache + deploy list
for (const f of ["/office.js", "/three.module.min.js", "/THREE-LICENSE.txt"])
  assert(app.includes(`"${f}"`), "app.py serves " + f);
assert(app.includes('"three.module.min.js":'), "three cache policy");
for (const f of ["office.js", "three.module.min.js", "THREE-LICENSE.txt"])
  assert(deploy.includes(f), "deploy script ships " + f);
// real data states, honest empty/offshore handling
for (const st of ["চলছে", "verification", "blocked", "সম্পন্ন"])
  assert(office.includes(st), "status mapped: " + st);
assert(office.includes("Awaiting connection"),
  "offshore honest not-connected state");
assert(office.includes("READ-ONLY"), "brother read-only badge");
assert(office.includes("isStale"), "stale sleeping state");
assert(!office.includes("mock"), "no mock data in production office.js");
// performance caps from planning
assert(office.includes("Math.min(window.devicePixelRatio||1,2)"),
  "pixelRatio capped at 2");
assert(office.includes("prefers-reduced-motion"), "reduced motion respected");
assert(office.includes("MAX_WORKERS=4"), "avatars per room capped");
assert(office.includes("InstancedMesh"), "furniture instanced");
// interaction: zoom/pan/pinch/click detail/room focus
assert(office.includes("pickAt"), "avatar click picking");
assert(office.includes("focusRoom"), "room focus");
assert(office.includes("pinch"), "pinch zoom");
assert(css.includes(".office-viewport{"), "viewport css");
assert(css.includes(".office-card{"), "head card css");
assert(css.includes("@media (max-width:760px)"), "mobile css present");

// Phase 2 (2026-12-05): Blender glTF CEO desk, lazy + fallback
assert(office.includes('import("/gltf-loader.js?v=0.160.0")'),
  "GLTFLoader loaded lazily from local vendor file");
assert(office.includes('"/ceo-cabin-desk.glb?v=20261205"'),
  "CEO desk GLB versioned local asset");
assert(office.includes("fallback-procedural"),
  "procedural desk fallback on GLB failure");
assert(office.includes('d.seatId==="__ceo:mgr"'),
  "swap targets CEO manager seat");
const glb = fs.readFileSync(path.join(__dirname,
  "../api/ceo-cabin-desk.glb"));
assert(glb.slice(0, 4).toString() === "glTF", "GLB magic bytes");
assert(glb.length < 600000, "GLB size budget");
for (const f of ["/gltf-loader.js", "/buffer-geometry-utils.js",
                 "/ceo-cabin-desk.glb"])
  assert(app.includes(`"${f}"`), "app.py serves " + f);
for (const f of ["gltf-loader.js", "buffer-geometry-utils.js",
                 "ceo-cabin-desk.glb"])
  assert(deploy.includes(f), "deploy script ships " + f);
assert(api("gltf-loader.js").includes(
  "from '/three.module.min.js?v=0.160.0'"),
  "loader import rewritten to vendored three");

// Alex 2026-12-05 ~16:43: zoom alone never opens employee cards;
// hovered employee stands up and only their detail card shows;
// room occupancy is a static entrance sign at every zoom.
assert(office.includes("O.hoverKey===av.key&&av.hasCard"),
  "employee card is hover-only");
assert(!office.includes("showCards") && !office.includes("cardPriority"),
  "no zoom-gated employee cards remain");
assert(office.includes("Hovered employee stands up"),
  "hovered employee stands up");
assert(office.includes("paused while hovered: they stand still"),
  "hovered employee stops moving");
assert(office.includes('dataset.staticOccupancy="room-entrance"'),
  "occupancy sign has fixed entrance anchor");
assert(office.includes("project(room.signX,room.signY,room.signZ,out)"),
  "occupancy projected from static anchor");
assert(!office.includes("dist<36"),
  "occupancy sign does not disappear on zoom-in");
assert(css.includes(".office-occupancy-sign{"),
  "static occupancy sign css");
assert(css.includes(".office-card{position:absolute;left:0;top:0;width:168px;pointer-events:none"),
  "hover card cannot steal pointer / flicker");

// Alex 2026-12-05 ~16:57 screenshot: label jungle unreadable.
// Wide view shows only rooms needing his eye; idle signs return on
// zoom-in; working room lighting blinks green (verification blue,
// blocked red), idle lights off, reduced-motion steady.
assert(office.includes("wide&&room.role===\"team\"&&!room.openCount"),
  "idle team signs hidden at wide view");
assert(office.includes("updateRoomLighting(t)"),
  "room lighting animated in render loop");
assert(office.includes("room.lightState===") &&
  office.includes("0x2fbf71") && office.includes("0xf04e4e"),
  "working green / blocked red lighting states");
assert(office.includes("AdditiveBlending"),
  "glow is additive so idle black is invisible");
assert(office.includes("RM?0.7:"),
  "reduced motion gets steady glow, not blink");
assert(css.includes(".office-occupancy-sign.is-working{"),
  "working sign stands out");
assert(css.includes("border-radius:99px;border-top-width:1px"),
  "occupancy sign is a compact one-line pill");

// Alex 2026-12-05 18:34 label fix: audit found Owner/CEO/Planning/
// Backend pills overlapping, Offshore sign clipped right, Resting +
// Live chain cut off below. Declutter + viewport clamp + fit over
// the full bounds (Resting/Offshore included) must stay.
assert(office.includes("function labelPriority(room)"),
  "label declutter priority exists");
assert(office.includes("Math.max(w/2+6,Math.min(vw-w/2-6,x))"),
  "labels clamped inside viewport (no edge clipping)");
assert(office.includes("hideIfStuck"),
  "low-priority sign hides instead of covering a working sign");
assert(office.includes("O.fitTarget={x:(b.minX+b.maxX)/2"),
  "fit targets full bounds centre incl. Resting/Offshore");
assert(office.includes("halfW/(tanHalf*aspect)"),
  "fit distance covers scene width at this aspect");
assert(office.includes('sign.textContent="OFFSHORE ZONE"'),
  "offshore zone sign short enough not to clip");
assert(office.includes("O.restingSign.el.style.display=\"none\""),
  "duplicate Resting zone sign removed (occupancy sign remains)");
assert(office.includes('"CEO — Adiba"') &&
  office.includes('"not connected"'),
  "short honest sign text for plaza/offshore");
assert(css.includes("height:min(68vh,820px)"),
  "viewport fits fold so Live chain feed is not clipped");
assert(css.includes("max-width:min(210px,calc(100vw - 32px))"),
  "occupancy pill cannot exceed phone viewport");

// Idle definition unified with dashboard/idle_scan (2026-12-06):
// working / queued-not-working / waiting-not-idle / idle-empty,
// idle = queued+empty (idle_scan idle_total), waiting আলাদা।
assert(office.includes(
  "function teamWorkState(active,queue,justifiedWait)"),
  "office uses single teamWorkState definition");
assert(office.includes(
  'return justifiedWait>0?"waiting-not-idle":"idle-empty"'),
  "four-state definition matches dashboard/idle_scan");
assert(office.includes("room.workState=teamWorkState(room.runningCount+room.verifyCount"),
  "room state from active+queue");
assert(office.includes("counts.queuedNotWorkingTeams++; counts.idleTeams++;") &&
  office.includes("counts.idleEmptyTeams++; counts.idleTeams++;") &&
  office.includes("counts.waitingNotIdleTeams++;") &&
  !office.includes("counts.waitingNotIdleTeams++; counts.idleTeams++;"),
  "idleTeams = queued + empty; waiting headline idle-তে নয়");
assert(!office.includes("if(!open.length) counts.idleTeams++;"),
  "old no-open-task idle definition removed");
assert(office.includes("queued (raw queue), not working") &&
  office.includes("waiting, not idle") &&
  office.includes("idle-empty (${counts.idleTeams} idle)"),
  "HUD shows four-state split + raw queue label");

console.log("OFFICE_TEST_OK");
