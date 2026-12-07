/* Avatar agent switcher test — node backend/tests/test_dashboard_avatar_switcher.js
   Alex 2026-12-05 ~15:28: avatar click -> agent list -> dashboard
   সেই agent-এর view; Tenant card-এর সঙ্গে একই data-tenant-set। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

const data = {principal_kind: "owner", tenants: [
  {slug: "adiba", display_name: "Adiba", kind: "ceo", status: "active"},
  {slug: "hermes", display_name: "Hermes", kind: "agent", status: "active"},
  {slug: "news", display_name: "News", kind: "agent", status: "suspended"}]};

/* currentAgent: identity view অনুযায়ী বদলায় */
assert.deepStrictEqual(D.currentAgent(data, "adiba"),
  {key: "adiba", name: "Adiba", sub: "CEO · Command Center"});
assert.strictEqual(D.currentAgent(data, "hermes").name, "Hermes");
assert.strictEqual(D.currentAgent(data, "all").name, "All agents");
/* registry-তে না থাকা slug-এও ভাঙে না */
assert.strictEqual(D.currentAgent(data, "brother").name, "brother");

/* Sidebar switcher: Adiba photo avatar + menu-তে সব tenant + All,
   badge, current check, একই data-tenant-set (Tenant card sync) */
const side = D.agentSwitcherHtml(data, "side", "adiba", true);
assert(side.includes('data-agent-switcher="side"'), "side toggle");
assert(side.includes("adiba-avatar.webp"), "Adiba photo avatar");
assert(side.includes('aria-expanded="true"'), "expanded state");
for (const slug of ["adiba", "hermes", "news", "all"])
  assert(side.includes(`data-tenant-set="${slug}"`), "menu item " + slug);
assert(side.includes("pill tenant"), "tenant badge");
assert(side.includes('aria-checked="true"'), "current checked");
assert(side.includes("suspended"), "status shown honestly");
assert.strictEqual((side.match(/agent-menu-item/g) || []).length, 4,
  "registry auto: 3 tenant + All");

/* অন্য agent view: identity সেই agent, check সেখানে */
const top = D.agentSwitcherHtml(data, "top", "hermes", true);
assert(top.includes('data-agent-switcher="top"'), "top toggle");
assert(top.includes("Hermes"), "topbar identity Hermes");
const hermesItem = top.split('data-tenant-set="hermes"')[0].split("<button").pop();
assert(hermesItem.includes('aria-checked="true"'), "Hermes checked");

/* Menu বন্ধ থাকলে menu markup নেই */
assert(!D.agentSwitcherHtml(data, "side", "adiba", false)
  .includes("agent-menu-item"), "closed menu empty");

/* Agent principal: switcher নেই, শুধু নিজের identity (side) */
const agentData = {principal_kind: "agent",
  tenants: [{slug: "hermes", display_name: "Hermes"}]};
assert.strictEqual(
  D.agentSwitcherHtml(agentData, "top", "hermes", true), "");
const agentSide = D.agentSwitcherHtml(agentData, "side", "hermes", true);
assert(agentSide.includes("Hermes") && !agentSide.includes("data-tenant-set"),
  "agent sees own identity only");

/* XSS: display_name escape হয় */
const evil = {principal_kind: "owner", tenants: [
  {slug: "x1", display_name: "<script>alert(1)</script>",
   kind: "agent", status: "active"}]};
assert(!D.agentSwitcherHtml(evil, "side", "x1", true)
  .includes("<script>alert"), "display_name escaped");

/* Alex 2026-12-05 16:01: শুধু Brother (+All) read-only,
   Hermes/News/Adiba interactive */
assert.strictEqual(D.isReadOnlyView("brother"), true);
assert.strictEqual(D.isReadOnlyView("all"), true);
assert.strictEqual(D.isReadOnlyView("hermes"), false);
assert.strictEqual(D.isReadOnlyView("news"), false);
assert.strictEqual(D.isReadOnlyView("adiba"), false);
assert.strictEqual(D.currentAgent(data,"hermes").sub,
  "Agent view · interactive");

console.log("AVATAR_SWITCHER_TEST_OK");
