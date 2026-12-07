/* Team-count truth (Alex 2026-12-06 04:20): Live Overview 44,
   guideline gate 38, idle_scan 40 — তিন সংজ্ঞা। Canonical একটাই:
   registry active standing+mentor। Owner/advisory/project bucket
   team নয়, task না থাকলেও canonical team count-এ থাকে। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const teams = [];
for (let i = 0; i < 35; i++)
  teams.push({tenant_id: "adiba", team_key: "standing-" + i,
    name: "Standing " + i, kind: "standing", is_standing: true});
for (let i = 0; i < 5; i++)
  teams.push({tenant_id: "adiba", team_key: "mentor-" + i + "-team",
    name: "Mentor " + i + " team", kind: "mentor", is_standing: true});
teams.push(
  {tenant_id: "adiba", team_key: "alex-owner", name: "Alex (Tier C)",
   kind: "owner", is_standing: false},
  {tenant_id: "adiba", team_key: "mama-advisory",
   name: "Mama (advisory)", kind: "advisory", is_standing: false},
  {tenant_id: "adiba", team_key: "rnd", name: "R&D",
   kind: "project", is_standing: false},
  {tenant_id: "adiba", team_key: "quality-upgrade",
   name: "Quality Upgrade", kind: "project", is_standing: false});

const payload = {
  tenant_view: "adiba", teams,
  team_work_stats: [
    {tenant_id: "adiba", canonical_team: "Standing 0",
     running_count: 2, verification_count: 0, total_tasks: 9},
    {tenant_id: "adiba", canonical_team: "Alex (Tier C)",
     running_count: 3, verification_count: 0, total_tasks: 5},
    {tenant_id: "adiba", canonical_team: "Mama (advisory)",
     running_count: 1, verification_count: 0, total_tasks: 1},
    {tenant_id: "adiba", canonical_team: "Unassigned team",
     running_count: 1, verification_count: 0, total_tasks: 2}],
  tasks: [{task_key: "x1", title: "Owner task", status: "চলছে",
    tenant_id: "adiba", canonical_team: "Alex (Tier C)",
    assignee_team: "Alex (Tier C)"}]};

assert.strictEqual(D.canonicalTeams(payload).length, 40,
  "canonical = 35 standing + 5 mentor");
const ov = D.overviewTeams(payload, Date.now());
assert.strictEqual(ov.totalTeams, 40,
  "Live Overview total = canonical 40, not 44 buckets");
assert.strictEqual(ov.teams.length, 40);
assert.ok(!ov.teams.some(t => t.team === "Alex (Tier C)"),
  "owner is not a team card");
assert.ok(!ov.teams.some(t => t.team === "Unassigned team"));
assert.strictEqual(ov.runningTeams, 1,
  "only canonical team running counts as working team");
console.log("test_dashboard_team_count_truth: PASS");
