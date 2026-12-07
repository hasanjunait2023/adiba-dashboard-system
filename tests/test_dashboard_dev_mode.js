/* Developer Mode slice 1b + slice 2 plus contract
   node backend/tests/test_dashboard_dev_mode.js
   Alex 2026-12-06 22:59 +06: owner-only Developer button beside
   Adiba name (off normal / on colorful), comment on every
   card/section/page, plus button new section, Dispatch receipt
   with Tier C text, status Received->Working->Checking->Done. */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const js = fs.readFileSync(path.join(__dirname,
  "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname,
  "../api/dashboard.css"), "utf8");
const dash = require("../api/dashboard.js");
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

// Owner gate: only Alex owner session + adiba view renders UI.
ok(dash.devIsOwner({principal_kind: "owner"}, "adiba"),
   "owner adiba view");
ok(!dash.devIsOwner({principal_kind: "agent"}, "adiba"),
   "agent principal no dev UI");
ok(!dash.devIsOwner({principal_kind: "owner"}, "brother"),
   "brother read-only view no dev UI");
ok(!dash.devIsOwner({principal_kind: "owner"}, "all"),
   "all view no dev UI");
ok(!dash.devIsOwner(null, "adiba"), "no payload no dev UI");
ok(dash.devToggleHtml({principal_kind: "agent"}, "side") === "",
   "agent: sidebar button not rendered");
ok(dash.devToggleHtml({principal_kind: "agent"}, "top") === "",
   "agent: topbar button not rendered");

// Toggle: off normal, on colorful + Comments panel button.
dash.devState.on = false; dash.devState.comments = [];
const off = dash.devToggleHtml({principal_kind: "owner"}, "side");
ok(off.includes("Developer") && !off.includes("Developer on"),
   "off label normal");
ok(off.includes('aria-pressed="false"'), "off aria-pressed");
ok(!off.includes("data-dev-panel"), "off: no panel button");
dash.devState.on = true;
const on = dash.devToggleHtml({principal_kind: "owner"}, "top");
ok(on.includes("Developer on"), "on label");
ok(on.includes('class="dev-toggle top on"'), "on class colorful");
ok(on.includes("data-dev-panel"), "on: comments panel button");
ok(css.includes(".dev-toggle.on{")
   && css.includes("linear-gradient(100deg,#38bdf8,#a78bfa"),
   "on gradient CSS");

// Status mapping: board truth -> Received/Working/Checking/Done.
ok(dash.devStatusInfo("পাওয়া").label === "Received", "received");
ok(dash.devStatusInfo("planning").step === 0, "planning received");
ok(dash.devStatusInfo("চলছে").label === "Working", "working");
ok(dash.devStatusInfo("verification").label === "Checking",
   "checking");
ok(dash.devStatusInfo("সম্পন্ন").label === "Done", "done");
ok(dash.devStatusInfo("সম্পন্ন").step === 3, "done step");
ok(dash.devStatusInfo("blocked").label === "Blocked", "blocked");
ok(dash.devStatusInfo("অনুমোদন-অপেক্ষা").label
   .includes("Tier C"), "tier c waiting label");
ok(dash.devStatusInfo("waiting_tier_c").cls === "tierc",
   "backend waiting_tier_c");

// Receipt: Tier C text always, board key shown, no fake approval.
const r1 = dash.devReceiptText({receipt: "Received by Adiba",
  board_task_key: "dev-mode-x", gate: "none"});
ok(r1.includes("dev-mode-x"), "receipt board key");
ok(r1.includes("Dispatch is not Tier C approval"),
   "receipt tier c disclaimer");
const r2 = dash.devReceiptText({board_task_key: "dev-mode-y",
  gate: "alex_tier_c", tier_c: true});
ok(r2.includes("Tier C gate"), "tier c gate receipt");
ok(r2.includes("nothing executes until you explicitly approve"),
   "tier c no execute");
ok(r2.includes("Demo Gate stays LOCKED"), "demo locked text");

// Payload: contract fields, anchor, cap + secret redact.
const payload = dash.devBuildPayload({
  kind: "new_section", route: "home", page: "home",
  layout_key: "main/today-focus", parent_key: "main",
  section_title: "Today Focus", anchor: "after:main/today-focus",
  body: "  Add a chart here  ", idempotency_key: "idem-1",
  context: {text_excerpt: "token " + "A".repeat(48) + " visible",
    class_signature: "card home-today", mobile: true}});
ok(payload.kind === "new_section", "payload kind");
ok(payload.anchor === "after:main/today-focus", "plus anchor");
ok(payload.body === "Add a chart here", "body trimmed");
ok(payload.idempotency_key === "idem-1", "idempotency key");
ok(!payload.context.text_excerpt.includes("A".repeat(48)),
   "secret-like excerpt redacted");
ok(payload.context.text_excerpt.includes("[redacted]"),
   "redact marker");
const big = dash.devBuildPayload({kind: "edit", route: "home",
  body: "x".repeat(50), idempotency_key: "i2",
  context: {text_excerpt: "word ".repeat(2000)}});
ok(JSON.stringify(big.context).length <= 3900, "context cap 4KB");
const newPage = dash.devBuildPayload({kind: "new_page",
  route: null, page: null, anchor: null, body: "New reports page",
  idempotency_key: "i3", context: {}});
ok(newPage.route === null && newPage.anchor === null,
   "new page null route/anchor (backend contract)");

// Composer: chips, stable textarea id (draft), Dispatch, esc.
dash.devState.composer = {id: 1, kind: "new_section",
  route: "home", section_title: "Today <Focus>",
  anchor: "after:main/today-focus"};
dash.devState.kind = "new_section";
dash.devState.draft = "<script>alert(1)</script>";
dash.devState.error = ""; dash.devState.busy = false;
const comp = dash.devComposerHtml();
ok(comp.includes('id="dev-composer-body"'), "stable textarea id");
ok(comp.includes("Add a new section here"), "plus composer title");
ok(comp.includes("Dispatch"), "dispatch button");
ok(comp.includes("Dispatch is not Tier C approval"),
   "composer tier c note");
ok(!comp.includes("<script>alert(1)</script>"), "draft escaped");
ok(comp.includes("&lt;script&gt;"), "draft esc entities");
ok(comp.includes("Today &lt;Focus&gt;"), "title escaped");
for (const label of ["Edit", "Bug", "Motion", "Text",
                     "New section", "Other"])
  ok(comp.includes(">" + label + "</button>"), "chip " + label);

// Panel: status steps, evidence on Done, body escaped, actions.
dash.devState.panelOpen = true;
dash.devState.receipt = {receipt: "Received by Adiba",
  board_task_key: "dev-mode-z", gate: "none"};
dash.devState.fetchError = ""; dash.devState.loading = false;
dash.devState.comments = [
  {comment_key: "devc-1", kind: "edit", route: "home",
   section_title: "Today Focus", body: "<b>bold</b> change",
   board_status: "চলছে", board_task_key: "dev-mode-a",
   created_at: new Date().toISOString()},
  {comment_key: "devc-2", kind: "new_section", route: "home",
   section_title: "End of page", body: "Add chart",
   board_status: "সম্পন্ন", board_task_key: "dev-mode-b",
   evidence: "teams/frontend/REPORT.md",
   created_at: new Date().toISOString()}];
const panel = dash.devPanelHtml();
ok(panel.includes("Received") && panel.includes("Working")
   && panel.includes("Checking") && panel.includes("Done"),
   "panel status steps");
ok(panel.includes("Comment on this page"), "page comment action");
ok(panel.includes("+ New page"), "new page action");
ok(panel.includes("Evidence: teams/frontend/REPORT.md"),
   "done evidence pointer");
ok(!panel.includes("<b>bold</b> change"), "comment body escaped");
ok(panel.includes("Receipt:"), "panel receipt");
dash.devState.panelOpen = false;
ok(dash.devPanelHtml() === "", "closed panel empty");

// Wiring anchors (re-anchored, lane-safe self-contained block).
ok(js.includes('devToggleHtml(D,"side")'), "sidebar hook");
ok(js.includes('devToggleHtml(D,"top")'), "topbar hook");
ok(js.includes("layoutApply(route);\n  devApply(route);"),
   "render hook after layoutApply");
ok(js.includes('"/api/v1/dev-mode/comments?limit=50"'),
   "GET contract");
ok(js.includes('fetch("/api/v1/dev-mode/comments"'),
   "POST contract");
ok(js.includes("data-dev-comment") || js.includes("devComment"),
   "per-unit comment button");
ok(js.includes("dev-plus-slot"), "end plus slot");
ok(js.includes("dev-fab"), "floating plus");
ok(js.includes('"dev_mode"'), "preference sync key");
ok(js.includes("adiba-dev-mode"), "localStorage cache");
ok(js.includes('e.key==="Escape"'), "esc closes");
ok(js.includes("(e.ctrlKey||e.metaKey)"), "ctrl+enter dispatch");
/* Draft safety: composer lives in body root outside #app, and
   overlay sync does not rewrite composer DOM on refresh. */
ok(js.includes('root.id="dev-mode-root"'), "body-level root");
ok(js.includes("document.body.appendChild(root)"),
   "root outside #app");
ok(js.includes("renderedComposerId"), "composer DOM preserved");

// CSS: mobile bottom sheet, fab above bottom nav, reduced motion,
// minimized unit buttons, hover glow only.
ok(css.includes("@media (max-width:760px)")
   && css.includes(".dev-composer{left:0;right:0;top:auto;bottom:0"),
   "mobile bottom sheet");
ok(css.includes("bottom:92px"), "fab above bottom nav");
ok(css.includes("prefers-reduced-motion:reduce")
   && css.includes(".dev-composer,.dev-panel{animation:none}"),
   "reduced motion");
ok(css.includes(".layout-unit.layout-min>.dev-comment-btn"),
   "minimized unit comment button");
ok(css.includes(".dev-panel{position:fixed"), "panel drawer");

console.log(`dev-mode contract: ${n}/${n} PASS`);
