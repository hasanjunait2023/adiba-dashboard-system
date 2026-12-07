/* Tenant edit/delete test (Alex 2026-12-05 ~16:28):
   avatar menu + Settings দুই জায়গাতেই edit/delete; Adiba delete নয়। */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");
const data = {principal_kind: "owner", tenants: [
  {slug: "adiba", display_name: "Adiba", kind: "alex", status: "active"},
  {slug: "hermes", display_name: "Hermes", kind: "external", status: "active"},
  {slug: "sara", display_name: "সারা", kind: "external", status: "active"},
  {slug: "brother", display_name: "Brother", kind: "family", status: "active"},
  {slug: "news", display_name: "News Agent", kind: "external", status: "active"}]};

const menu = D.agentSwitcherHtml(data, "side", "sara", true);
for (const slug of ["adiba", "hermes", "sara", "brother", "news"])
  assert(menu.includes(`data-tenant-edit="${slug}"`), "menu edit " + slug);
for (const slug of ["hermes", "sara", "brother", "news"])
  assert(menu.includes(`data-tenant-delete="${slug}"`), "menu delete " + slug);
assert(!menu.includes('data-tenant-delete="adiba"'), "Adiba delete নয়");
assert(!menu.includes('data-tenant-delete="all"'), "All delete নয়");
assert(menu.includes("সারা"), "Sara menu-তে আছে");

const settings = D.tenantAdminHtml(data);
assert(settings.includes("Agents / Tenants (5)"), "settings count");
for (const slug of ["hermes", "sara", "news"])
  assert(settings.includes(`data-tenant-delete="${slug}"`), "settings delete " + slug);
assert(settings.includes('data-tenant-edit="sara"'), "settings Sara edit");
assert(!settings.includes('data-tenant-delete="adiba"'), "settings Adiba delete নয়");
assert.strictEqual(D.tenantAdminHtml({principal_kind: "agent", tenants: []}), "",
  "agent principal admin card পায় না");
assert.strictEqual(D.isReadOnlyView("sara"), false, "Sara interactive");

console.log("TENANT_EDIT_DELETE_TEST_OK");
