/* Developer Mode Slice 3 contract — pin badge, orphan,
   attention pickup (planning Slice 3, Alex 2026-12-06).
   node backend/tests/test_dashboard_dev_mode_slice3.js
   Apply-এর আগে (deploy freeze window বাকি) SKIP ছাপে;
   DEV_SLICE3_REQUIRE=1 দিলে hard fail — fixture/live যাচাইয়ে
   সেটাই ব্যবহার হবে, skip-কে PASS বলে চালানো নয়। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dash = require("../api/dashboard.js");
if (typeof dash.devPinInfo !== "function") {
  const msg = "dev-mode slice3 contract: SKIP (slice 3 not "
    + "applied to dashboard.js yet — freeze window pending)";
  if (process.env.DEV_SLICE3_REQUIRE === "1") {
    console.error(msg.replace("SKIP", "FAIL"));
    process.exit(1);
  }
  console.log(msg);
  process.exit(0);
}
const js = fs.readFileSync(path.join(__dirname,
  "../api/dashboard.js"), "utf8");
const css = fs.readFileSync(path.join(__dirname,
  "../api/dashboard.css"), "utf8");
const app = fs.readFileSync(path.join(__dirname,
  "../api/app.py"), "utf8");
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };
const NOW = Date.parse("2026-12-06T23:30:00+06:00");
const iso = ms => new Date(NOW - ms).toISOString();
const MIN = 60000;

/* Pin হিসাব: open count, blocked, recent Done check, পুরনো
   Done-এ pin নয়, layout_key ছাড়া comment pin-এ নয়। */
const pins = dash.devPinInfo([
  {layout_key: "main/a", board_status: "পাওয়া"},
  {layout_key: "main/a", board_status: "চলছে"},
  {layout_key: "main/b", board_status: "blocked"},
  {layout_key: "main/c", board_status: "সম্পন্ন",
   board_updated_at: iso(30 * MIN)},
  {layout_key: "main/d", board_status: "সম্পন্ন",
   board_updated_at: iso(48 * 3600 * 1000)},
  {layout_key: null, board_status: "পাওয়া"},
  {layout_key: "main/e", board_status: "অনুমোদন-অপেক্ষা"},
], NOW);
ok(pins["main/a"].open === 2, "pin open count 2");
ok(pins["main/b"].open === 1 && pins["main/b"].blocked === 1,
   "blocked counts open+blocked");
ok(pins["main/c"].doneRecent === 1 && pins["main/c"].open === 0,
   "recent done check");
ok(!pins["main/d"] || (!pins["main/d"].open
   && !pins["main/d"].doneRecent), "old done no pin");
ok(pins["main/e"].blocked === 1, "tier c waiting amber pin");
const badge2 = dash.devPinBadgeHtml(pins["main/a"]);
ok(badge2.includes("dev-pin-badge") && badge2.includes(">2<"),
   "badge count rendered");
ok(badge2.includes("data-dev-pin"), "badge opens panel");
const badgeDone = dash.devPinBadgeHtml(pins["main/c"]);
ok(badgeDone.includes("dev-pin-badge done")
   && badgeDone.includes("✓"), "done check badge");
ok(dash.devPinBadgeHtml(null) === "", "no slot no badge");
ok(dash.devPinBadgeHtml({open: 0, doneRecent: 0}) === "",
   "empty slot no badge");
ok(dash.devPinBadgeHtml({open: 150, blocked: 0})
   .includes("99+"), "badge cap 99+");

/* Orphan: current route-এ key না মিললে, Done বাদ, অন্য route
   বাদ, title মিললে possible match। */
const units = [{key: "main/a", title: "Today Focus"},
               {key: "main/b", title: "Renamed Section"}];
const orphans = dash.devOrphans([
  {comment_key: "c1", route: "home", layout_key: "main/a",
   board_status: "চলছে", section_title: "Today Focus"},
  {comment_key: "c2", route: "home", layout_key: "main/old",
   board_status: "পাওয়া", section_title: "Renamed Section"},
  {comment_key: "c3", route: "home", layout_key: "main/gone",
   board_status: "চলছে", section_title: "Vanished"},
  {comment_key: "c4", route: "home", layout_key: "main/old2",
   board_status: "সম্পন্ন", section_title: "Done Old"},
  {comment_key: "c5", route: "trading", layout_key: "main/x",
   board_status: "পাওয়া", section_title: "Other Route"},
  {comment_key: "c6", route: "home", layout_key: null,
   board_status: "পাওয়া", section_title: "Page level"},
], "home", units);
ok(orphans.length === 2, "orphan count current route open only");
ok(orphans[0].possibleMatch
   && orphans[0].possibleMatch.key === "main/b",
   "orphan possible match by title");
ok(orphans[1].possibleMatch === null, "orphan no match honest");

/* Orphan panel HTML: reattach লেখা, body escaped। */
dash.devState.comments = [
  {comment_key: "c2", route: "home", layout_key: "main/old",
   board_status: "পাওয়া", section_title: "Renamed <Section>",
   body: "<script>x</script> fix", board_task_key: "dev-mode-o",
   context: {text_excerpt: "old visible text"}}];
dash.devState.lastRoute = "home";
dash.devState.units = units;
const orphanHtml = dash.devOrphanHtml();
ok(orphanHtml.includes("Needs reattach (1)"), "orphan heading");
ok(orphanHtml.includes("Section moved/renamed"),
   "orphan explanation");
ok(!orphanHtml.includes("<script>x</script>"),
   "orphan body escaped");
ok(orphanHtml.includes("dev-mode-o"), "orphan board key");
dash.devState.comments = [];
ok(dash.devOrphanHtml() === "", "no orphan no section");

/* Pickup ঘড়ি: <5 waiting, 5-10 high, >=10 critical;
   Working হলে pickup লাইন নয়। */
const p1 = dash.devPickupInfo(
  {board_status: "পাওয়া", created_at: iso(2 * MIN)}, NOW);
ok(p1.level === "waiting" && p1.text.includes("alerted"),
   "pickup waiting line");
const p2 = dash.devPickupInfo(
  {board_status: "planning", created_at: iso(7 * MIN)}, NOW);
ok(p2.level === "high" && p2.text.includes("escalates at 10m"),
   "pickup high at 5m+");
const p3 = dash.devPickupInfo(
  {board_status: "পাওয়া", created_at: iso(15 * MIN)}, NOW);
ok(p3.level === "critical" && p3.text.includes("overdue"),
   "pickup critical at 10m+");
ok(dash.devPickupInfo(
  {board_status: "চলছে", created_at: iso(15 * MIN)}, NOW) === null,
   "working no pickup line");
ok(dash.devPickupInfo(
  {board_status: "অনুমোদন-অপেক্ষা", created_at: iso(15 * MIN)},
  NOW) === null, "tier c wait is not pickup");

/* Needs Action attention item: dev comment পাওয়া হলেই item,
   severity বয়সে বাড়ে, চলছে হলে item নয়। */
function queueWith(task) {
  return dash.attentionQueue({
    tasks: [task], attention_tasks: [task], receipts: [],
    decision_requests: [], decision_responses: [], blockers: [],
    team_work_stats: [], attention_actions: [],
  }, NOW);
}
const devTask = mins => ({
  task_key: "dev-mode-test", tenant_id: "adiba",
  title: "Dev Mode: edit on home / Today Focus",
  status: "পাওয়া", trigger_type: "dev_mode_comment",
  gate: "none", priority: "high", assignee_agent: "Jamal",
  assignee_team: "Frontend Team", team_id: "frontend",
  created_at: iso(mins * MIN), updated_at: iso(mins * MIN),
  progress_changed_at: iso(mins * MIN), receipts: 1,
  spawn_receipts: 0, is_recurring: false, is_ready: false});
let q = queueWith(devTask(1));
let item = q.find(i => i.kind === "dev-comment-pickup");
ok(item, "needs action item immediately on dispatch");
ok(item.severity === "medium", "fresh pickup medium");
ok(item.owner === "Adiba/Jamal", "pickup owner Adiba/Jamal");
q = queueWith(devTask(7));
item = q.find(i => i.kind === "dev-comment-pickup");
ok(item && item.severity === "high", "5m+ pickup high");
q = queueWith(devTask(12));
item = q.find(i => i.kind === "dev-comment-pickup");
ok(item && item.severity === "critical", "10m+ pickup critical");
const working = devTask(12); working.status = "চলছে";
working.spawn_receipts = 1;
q = queueWith(working);
ok(!q.find(i => i.kind === "dev-comment-pickup"),
   "picked up: item gone");
const tierc = devTask(12);
tierc.status = "অনুমোদন-অপেক্ষা"; tierc.gate = "alex_tier_c";
q = queueWith(tierc);
ok(!q.find(i => i.kind === "dev-comment-pickup"),
   "tier c comment not pickup item (approval path)");

/* Wiring: pin DOM live পথ (render + fetch), backend clause। */
ok(js.includes("devApplyPins();"), "pin apply wired");
ok(js.includes("data-dev-pin"), "pin click handler");
ok(css.includes(".dev-pin-badge{"), "pin css");
ok(css.includes(".dev-pin-badge.done{"), "done pin css");
ok(css.includes(".dev-orphan{"), "orphan css");
ok(app.includes("dev_mode_comment")
   && app.includes("board_updated_at"),
   "app attention clause + done clock");

console.log(`dev-mode slice3 contract: ${n}/${n} PASS`);
