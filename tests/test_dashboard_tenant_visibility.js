/* Tenant visibility test — node backend/tests/test_dashboard_tenant_visibility.js
   Boss 2026-12-05 ~22:40: Hermes tenant-e kichui dekha jacche na.
   Root cause: cross-work Home/Kanban-e chilo na. Ei test proman kore
   prottek tenant panel-e nijer cross/chat/integration dekha jay,
   Adiba/All-e panel nei, deleted tenant hub-e nei, XSS escape hoy. */
"use strict";
const assert = require("assert");
const D = require("../api/dashboard.js");

function fixture(slug, name) {
  return {
    principal_kind: "owner",
    tenants: [
      {slug: "adiba", display_name: "Adiba", kind: "alex", status: "active"},
      {slug, display_name: name, kind: "external", status: "active"}],
    tenant_overview: [
      {slug: "adiba", display_name: "Adiba", kind: "alex", status: "active",
       tasks_open: 10, cross_in_total: 4, cross_out_total: 23},
      {slug, display_name: name, kind: "external", status: "active",
       tasks_open: 1, tasks_done: 0, decisions_pending: 0, blockers_open: 0,
       cross_in_total: 10, cross_in_pending: 1, cross_out_total: 1,
       chat_pending: 0},
      {slug: "news", display_name: "News Agent", kind: "external",
       status: "deleted", tasks_open: 1}],
    cross_tasks: [
      {from_tenant: "adiba", to_tenant: slug, title: "Research task one",
       status: "done", created_at: "2026-12-05T16:00:00Z",
       updated_at: "2026-12-05T16:30:00Z"},
      {from_tenant: "adiba", to_tenant: slug, title: "Pending handover",
       status: "pending", created_at: "2026-12-05T17:00:00Z"},
      {from_tenant: slug, to_tenant: "adiba", title: "Reply from tenant",
       status: "done", created_at: "2026-12-05T17:30:00Z"},
      {from_tenant: "adiba", to_tenant: "other-tenant", title: "Other tenant work",
       status: "done", created_at: "2026-12-05T17:40:00Z"}],
    tasks: [{task_key: slug + "-welcome", title: "Welcome", status: "পাওয়া",
             tenant_id: slug, space_key: slug,
             updated_at: "2026-12-05T09:00:00Z"}],
    spaces: [{space_key: slug, name, tenant_id: slug,
              description: name + " own project space"}],
    lists: [{list_key: slug + "-main", name: "Main", space_key: slug,
             tenant_id: slug}],
    project_milestones: [{milestone_key: slug + "-m1", project_key: slug,
      title: name + " bridge milestone", stage: "live",
      next_action: "heartbeat", tenant_id: slug}],
    teams: [], mentors: [], engines: [], device_metrics: [],
    chat_threads: [{tenant_id: slug, thread_key: slug + "-main",
                    name: name + " — Main", agent_name: name}],
    hub_chat_threads: [{tenant_id: slug, thread_key: slug + "-main",
                        pending_count: 1, unread_count: 2,
                        agent_is_online: false,
                        agent_last_heartbeat_at: null}],
    chat_messages: [{tenant_id: slug, direction: "to_alex",
                     body: "hello", created_at: "2026-12-05T12:00:00Z"}],
    agent_cards: [{tenant_id: slug, agent_key: slug, card_version: "1.0",
                   card: {skills: ["research"]}}],
    security_graph: {nodes: [], blocked: [], blast_radius: {},
      edges: [{from: slug, to: slug, kind: "token",
               scope: "read:own,write:own,task:delegate", level: "own"}]},
    audit_recent: [{tenant_id: slug, acted_at: "2026-12-05T17:35:00Z"}],
    decision_requests: [], blockers: [], chain_events: [],
    journal_agg: [{}], counts: [{}],
  };
}

for (const [slug, name] of [["hermes", "Hermes"], ["zara", "Zara"],
                            ["sara", "সারা"], ["brother", "Brother"]]) {
  const data = fixture(slug, name);
  const panel = D.tenantPanelHtml(data, slug);
  assert(panel.includes(name + " — own dashboard"), slug + " identity");
  assert(panel.includes("Research task one"), slug + " cross in visible");
  assert(panel.includes("Pending handover"), slug + " pending visible");
  assert(panel.includes("Reply from tenant"), slug + " cross out visible");
  assert(!panel.includes("Other tenant work"),
    slug + " other tenant work must not leak into panel feed");
  /* True total overview থেকে (payload LIMIT 200 undercount fix):
     fixture cross_in_total=10, payload-এ মাত্র 2 in — 10-ই দেখাবে */
  assert(panel.includes("Cross received <b>10</b>"),
    slug + " cross-in true total, not payload count");
  assert(panel.includes("Projects — " + name + "'s own"),
    slug + " project section");
  assert(panel.includes("own project space"), slug + " project space row");
  assert(panel.includes("bridge milestone"), slug + " milestone row");
  assert(panel.includes("Chat &amp; Brain"), slug + " chat/brain section");
  assert(panel.includes("hello"), slug + " chat preview");
  assert(panel.includes("Second Brain"), slug + " brain row");
  assert(panel.includes("Presence"), slug + " presence row");
  assert(panel.includes('href="#/projects"'), slug + " projects link");
  assert(panel.includes('href="#/brain"'), slug + " brain link");
  assert(panel.includes("Integration status"), slug + " integration");
  assert(panel.includes("tenants/" + slug + "/"), slug + " brain path");
  assert(panel.includes("read:own"), slug + " token scopes");
  assert(panel.includes("last activity"), slug + " last activity");
  const w = D.tenantWork(data, slug);
  assert.strictEqual(w.cross.length, 3, slug + " tenantWork scope");
  assert.strictEqual(w.crossPending.length, 1, slug + " pending count");
  /* Adiba-scope page-e honest note, tenant-er nijer pointer shoho */
  const note = D.tenantScopeNoteHtml(data, "trading", slug);
  assert(note.includes("Adiba-system scope"), slug + " scope note");
  assert(note.includes("3 cross-agent tasks"), slug + " note counts");
  assert.strictEqual(D.tenantScopeNoteHtml(data, "home", slug), "",
    slug + " home-e scope note noy (panel ache)");
}

/* Adiba / All view-e panel noy — Adiba A-Z ager motoi */
const hermes = fixture("hermes", "Hermes");
assert.strictEqual(D.tenantPanelHtml(hermes, "adiba"), "");
assert.strictEqual(D.tenantPanelHtml(hermes, "all"), "");
assert.strictEqual(D.tenantScopeNoteHtml(hermes, "trading", "adiba"), "");

/* Brother: read-only + chat thread na thakle sottyo kotha */
const brother = fixture("brother", "Brother");
brother.hub_chat_threads = []; brother.chat_threads = [];
const bPanel = D.tenantPanelHtml(brother, "brother");
assert(bPanel.includes("read-only"), "brother read-only label");
assert(bPanel.includes("no chat thread"), "brother chat honesty");

/* Agents Hub: deleted tenant nei, cross total dekha jay */
const hub = D.pageAgents(hermes);
assert(!hub.includes("News Agent"), "deleted tenant hub-e noy");
assert(hub.includes("Cross in <b>10</b>"), "hub cross-in total");
assert(hub.includes("Hermes"), "hub hermes card");

/* XSS: cross title + display name escape */
const evil = fixture("hermes", "<script>alert(1)</script>");
evil.cross_tasks[0].title = "<img src=x onerror=alert(1)>";
const ePanel = D.tenantPanelHtml(evil, "hermes");
assert(!ePanel.includes("<script>alert"), "name escaped");
assert(!ePanel.includes("<img src=x"), "cross title escaped");

/* Home/Kanban render-e panel boshe (state tenantView diye) */
D.state.tenantView = "hermes";
assert(D.pageHome(hermes).includes("tenant-panel"), "home panel");
assert(D.pageKanban(hermes).includes("tenant-panel"), "kanban panel");
D.state.tenantView = "adiba";
assert(!D.pageHome(hermes).includes("tenant-panel"), "adiba home clean");

/* নতুন agent auto 100%: অজানা slug, কোনো hardcoded তালিকা নয় —
   panel/project/chat/Brain/presence/integration সব generic */
const fresh = fixture("newagent-x", "New Agent X");
fresh.hub_chat_threads = []; fresh.chat_threads = [];
fresh.chat_messages = []; fresh.agent_cards = [];
fresh.security_graph = {nodes: [], blocked: [], blast_radius: {}, edges: []};
const fPanel = D.tenantPanelHtml(fresh, "newagent-x");
assert(fPanel.includes("New Agent X — own dashboard"), "new agent identity");
assert(fPanel.includes("Projects — New Agent X's own"), "new agent projects");
assert(fPanel.includes("tenants/newagent-x/"), "new agent brain path");
assert(fPanel.includes("no chat thread yet"), "new agent chat honesty");
assert(!fPanel.includes("read-only tenant"),
  "new interactive agent-e read-only mislabel noy");
assert(fPanel.includes("no heartbeat yet"), "new agent presence honesty");
assert(fPanel.includes("no agent card yet"), "new agent card honesty");
/* Brain check অসৎ নয়: brain data load না হলে live count দাবি নয় */
assert(fPanel.includes("notes load live there"), "brain honest until loaded");

/* Projects page tenant view: খালি mentor card নয়, নিজের panel */
D.state.tenantView = "hermes";
const projPage = D.pageProjects(hermes);
assert(projPage.includes("tenant-panel"), "projects page tenant panel");
assert(projPage.includes("Projects — Hermes's own"),
  "projects page own project section");
D.state.tenantView = "adiba";
assert(!D.pageProjects(hermes).includes("tenant-panel"),
  "adiba projects clean");

console.log("TENANT_VISIBILITY_TEST_OK");
