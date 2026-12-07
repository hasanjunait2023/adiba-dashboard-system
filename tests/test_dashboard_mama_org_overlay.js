/* Indexing fix বাকি ২+৩ (Audit B, 2026-12-06) —
   node backend/tests/test_dashboard_mama_org_overlay.js
   (২) Mama column badge/receipt/awaiting/total capped payload
       নয়, backend mama_breakdown aggregate থেকে।
   (৩) Org team running/open/done capped payload নয়,
       team_work_stats canonical overlay (registry নাম মিলসহ)।
   Fixture: capped payload-এ মাত্র কয়েকটা task, aggregate-এ
   বড় সংখ্যা — surface aggregate সংখ্যাই দেখাতে হবে। */
"use strict";
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const D = require("../api/dashboard.js");
const js = fs.readFileSync(path.join(__dirname, "../api/dashboard.js"), "utf8");
const appPy = fs.readFileSync(path.join(__dirname, "../api/app.py"), "utf8");
const now = Date.now(), iso = ms => new Date(ms).toISOString();

const tasks = [
  {task_key: "mg1", title: "Mama pack awaiting", status: "অনুমোদন-অপেক্ষা",
   assignee_team: "Frontend Team", team_id: "frontend",
   tenant_id: "adiba", gate: "mama", receipts: 1, progress_pct: 80,
   created_at: iso(now - 7200e3), updated_at: iso(now - 60e3)},
  {task_key: "mg2", title: "Mama pack done", status: "সম্পন্ন",
   assignee_team: "Frontend Team", team_id: "frontend",
   tenant_id: "adiba", gate: "mama_then_alex", receipts: 1,
   progress_pct: 100, evidence_link: "ev.md",
   created_at: iso(now - 7200e3), completed_at: iso(now - 600e3),
   updated_at: iso(now - 60e3)},
  {task_key: "fe1", title: "Frontend running", status: "চলছে",
   assignee_team: "Frontend Team", team_id: "frontend",
   tenant_id: "adiba", gate: "none", receipts: 0, progress_pct: 40,
   created_at: iso(now - 7200e3), started_at: iso(now - 3600e3),
   updated_at: iso(now - 60e3)}];

const data = {
  principal_kind: "owner", tenant_view: "adiba",
  spaces: [], lists: [], tasks, decision_requests: [], blockers: [],
  receipts: [], subtasks: [], chain_events: [], counts: [],
  teams: [
    {team_key: "frontend", kind: "engineering", name: "Frontend Team"},
    /* Org নাম "Backend team" ≠ registry নাম "Backend Team" —
       alias key + registry নাম দিয়ে aggregate মিলতে হবে। */
    {team_key: "backend", kind: "engineering", name: "Backend Team"},
    {team_key: "mentor-trader-dale-team", kind: "mentor",
     name: "Trader Dale · Mentor clone team"}],
  /* waiting 40 (parked 3সহ) + working 5 + delivered 7 + done 900
     = total 952; open (parked বাদ) = 37+5+7 = 49। */
  mama_breakdown: [
    {tenant_id: "adiba", total_count: 952, waiting_count: 40,
     working_count: 5, delivered_count: 7, done_count: 900,
     awaiting_count: 33, open_count: 49, with_receipt_count: 44},
    /* অন্য tenant-এর row slug view-তে যোগ হবে না। */
    {tenant_id: "hermes", total_count: 5000, waiting_count: 5000,
     working_count: 0, delivered_count: 0, done_count: 0,
     awaiting_count: 5000, open_count: 5000, with_receipt_count: 5000}],
  team_work_stats: [
    {tenant_id: "adiba", team_id: "frontend",
     canonical_team: "Frontend Team", total_tasks: 500,
     running_count: 17, open_count: 61, done_count: 430,
     parked_count: 9, mama_open_count: 49},
    /* team_id NULL (assignee নাম থেকে canonical) — registry
       নাম "Backend Team" দিয়ে মিলতে হবে। */
    {tenant_id: "adiba", team_id: null, canonical_team: "Backend Team",
     total_tasks: 200, running_count: 9, open_count: 21,
     done_count: 170, parked_count: 9, mama_open_count: 0},
    {tenant_id: "adiba", team_id: "mentor-trader-dale-team",
     canonical_team: "Trader Dale · Mentor clone team",
     total_tasks: 80, running_count: 4, open_count: 12,
     done_count: 65, parked_count: 3, mama_open_count: 0},
    /* অন্য tenant slug view-তে বাদ। */
    {tenant_id: "hermes", team_id: "frontend",
     canonical_team: "Frontend Team", total_tasks: 9999,
     running_count: 999, open_count: 999, done_count: 9000,
     parked_count: 0, mama_open_count: 0}]};

/* ---- ২. Mama page: column badge + header aggregate ---- */
const mama = D.pageMama(data);
assert(mama.includes("Queue open <b>49</b>"),
  "mama queue open = aggregate 49");
assert(mama.includes("With receipt <b>44</b>"),
  "mama with receipt = aggregate 44, not capped payload 2");
assert(mama.includes("Awaiting verdict <b>33</b>"),
  "mama awaiting = aggregate 33, not capped payload 1");
assert(mama.includes("Total <b>952</b>"),
  "mama total = aggregate 952, not capped payload 2");
for (const [state, n] of [["waiting", 40], ["running", 5],
                          ["verification", 7], ["done", 900]])
  assert(mama.includes(`data-state="${state}"`) &&
         mama.includes(`>${n}</span>`),
    `mama ${state} column badge = aggregate ${n}`);
assert(mama.includes('data-done-total="900"'),
  "mama done badge total attr = aggregate 900");

/* fallback: aggregate না থাকলে payload হিসাব (পুরনো payload) */
const mamaFb = D.pageMama({...data, mama_breakdown: [],
  team_work_stats: []});
assert(mamaFb.includes("With receipt <b>2</b>"),
  "mama fallback receipt = payload 2");
assert(mamaFb.includes("Total <b>2</b>"),
  "mama fallback total = payload 2");

/* helper export + সংজ্ঞা */
assert.strictEqual(typeof D.mamaBreakdown, "function",
  "mamaBreakdown helper exported");
const mb = D.mamaBreakdown(data);
assert.deepStrictEqual(
  [mb.waiting, mb.working, mb.delivered, mb.done, mb.awaiting,
   mb.withReceipt, mb.total, mb.open],
  [40, 5, 7, 900, 33, 44, 952, 49], "mamaBreakdown sums in-view rows");
assert.strictEqual(D.mamaBreakdown({...data, mama_breakdown: []}),
  null, "mamaBreakdown null without aggregate");

/* ---- ৩. Org overlay: running/open/done aggregate ---- */
const org = D.pageOrg(data);
assert(org.includes("Working now: 17 running"),
  "org Frontend running = aggregate 17, not capped payload 1");
assert(org.includes("open 61 · done 430"),
  "org Frontend open/done = aggregate");
assert(org.includes("Working now: 9 running"),
  "org Backend running = aggregate via registry name match");
assert(org.includes("open 21 · done 170"),
  "org Backend open/done = aggregate via registry name match");
assert(org.includes("Working now: 4 running"),
  "org clone team running = aggregate");
assert(org.includes("open 12 · done 65"),
  "org clone team open/done = aggregate");
assert(!org.includes("999 running"),
  "org other-tenant stats row excluded in slug view");
/* header live count aggregate running দিয়ে */
assert(/3 working now/.test(org),
  "org header working-now teams = aggregate-live 3");

/* fallback: stats না থাকলে payload হিসাব অপরিবর্তিত */
const orgFb = D.pageOrg({...data, team_work_stats: []});
assert(orgFb.includes("Working now: 1 running"),
  "org fallback running = payload 1");

/* ---- Backend contract ---- */
assert(appPy.includes('"mama_breakdown"'),
  "backend mama_breakdown query exists");
for (const col of ["waiting_count", "working_count", "delivered_count",
                   "awaiting_count", "with_receipt_count"])
  assert(appPy.includes("AS " + col), "backend column " + col);
assert(appPy.includes("AS open_count"),
  "backend team_work_stats open_count column");
assert(js.includes("mama_breakdown"), "frontend reads mama_breakdown");

console.log("MAMA_ORG_OVERLAY_TEST_OK");
