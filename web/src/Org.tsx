import { useEffect, useMemo, useState } from "react";
import { getJson, tenantParam } from "./tenant";

// Org route port. Parity target: old pageOrg/orgSections — chain
// Alex -> Adiba -> section -> team -> Manager -> agents, layout
// labels, live/open/done counts. ORG_BASE below is extracted
// verbatim from api/dashboard.js; registry mentor-clone teams are
// appended like orgSections. Data: /api/v1/dashboard?tenant= (C3)
// teams[] + team_work_stats[] + tasks[]. Read-only slice: pan/zoom
// canvas stays on the old UI; sections render as cards here.
type OrgTeam = { name: string; manager: string; resp: string; agents: string[] };
type OrgSection = { section: string; teams: OrgTeam[] };
const ORG_BASE: OrgSection[] = [
 {section:"Strategy & Mentors",teams:[
   {name:"Strategy Builder",manager:"Extraction Lead",resp:"Mentor video → exact machine-readable strategy, fidelity",
    agents:["Visual Analyst","Audio/Transcript Analyst","Semantics/Concept Mapper","Rule Formalizer A","Rule Formalizer B","Ambiguity Registrar","Strategy Engineer","Validation Scientist"]},
   {name:"Inner Circle Trader (ICT) — ICT Concepts · Mentor 01 team",manager:"Branch Manager",resp:"Inner Circle Trader (ICT) research → rules",
    agents:["Transcript Researcher","Rule Formalizer A","Rule Formalizer B","QA Checker"]},
   {name:"Rayner Teo — Price Action Trading · Mentor 02 team",manager:"Branch Manager",resp:"Rayner Teo main-path closure → spec",
    agents:["Transcript Researcher","Rule Formalizer A","Rule Formalizer B","QA Checker"]},
   {name:"The Trading Channel — Market Structure & Support/Resistance · Mentor 03 team",manager:"Branch Manager",resp:"The Trading Channel Batch A → extraction",
    agents:["Transcript Researcher","Numeric Auditor","Rule Formalizer A","Rule Formalizer B"]},
   {name:"Research Team",manager:"Lead Researcher",resp:"Evidence, source verification, mentor research",
    agents:["Deep Researcher","Source Verifier","Market Researcher","Mentor Researcher","Knowledge Curator"]},
   {name:"Deep Analysis",manager:"Analysis Lead",resp:"Root cause, opposing argument, decision packs",
    agents:["Analyst","Devil's Advocate"]},
   {name:"R&D Department",manager:"Central R&D Lead",resp:"Experiment registry, standards, falsification review",
    agents:["Mentor R&D Cells","Experiment Registrar","Falsification Reviewer"]}]},
 {section:"Engineering",teams:[
   {name:"Software Development",manager:"Tech Lead / Architect",resp:"Backend, API, Rust, database, releases",
    agents:["Backend Engineer","Rust Engineer","Frontend Engineer","Database Engineer","API / Contract Designer","Code Reviewer","Release / Maintenance Engineer"]},
   {name:"Backend team",manager:"Database Engineer",resp:"PostgreSQL system DB + API (P12)",
    agents:["API Engineer","Migration Engineer","Backup Engineer"]},
   {name:"Frontend Team",manager:"UI Architect",resp:"Dashboard premium UI, motion, anti-slop QA",
    agents:["Visual Designer","Interaction/Motion Designer","Frontend Engineer","Design-System Engineer","Visual QA / Anti-Slop Reviewer"]},
   {name:"DevOps/Infrastructure",manager:"Lead DevOps / SRE",resp:"VPS/PC compute routing, backup, tunnels",
    agents:["Monitoring Engineer","Backup & Recovery Engineer","Release Engineer","Capacity Planner"]},
   {name:"Data Engineering",manager:"Lead Data Engineer",resp:"Candle store, ingest, data quality",
    agents:["Ingest Engineer","Storage / Query Engineer","Live Feed Monitor"]},
   {name:"Windows Software",manager:"Team Lead / Architect",resp:"Local PC software, installer, access",
    agents:["PowerShell & Installer Engineer",".NET Desktop Engineer","Python Packaging Engineer","Release/Update & CI Engineer","PC Access & Security Engineer","QA / Windows Test Engineer"]},
   {name:"Android Application",manager:"Android Lead / Architect",resp:"Android app, Compose UI, release",
    agents:["Compose UI Engineer","Data/Backend Integration Engineer","Build & Release Engineer","QA / Test Engineer","Product/UX + Play Store"]}]},
 {section:"Operations",teams:[
   {name:"HR Coordination",manager:"HR Lead / Registry Keeper",resp:"Assignment, capacity, elastic workforce",
    agents:["Skill Matcher","Capacity / Resource Planner","Coordinator","Work Assigner / Dispatcher","Performance Tracker","Recruitment / Training Planner"]},
   {name:"Communicators",manager:"Adiba (direct)",resp:"Work routing between team groups, handoff packets",
    agents:["C-Research","C-Engineering","C-Trading","C-Operations"]},
   {name:"Monitoring",manager:"Monitoring Lead",resp:"Agent/project/engine KPIs, alerts",
    agents:["Agent Performance Monitor","Project Monitor","Engine/Demo Monitor","KPI Analyst","Alert Manager"]},
   {name:"Trading Operations",manager:"Head of Trading Operations",resp:"Desk, sessions, orders, reconciliation",
    agents:["Desk Operator","Session Manager","Order / Execution Monitor","Reconciliation Officer","Incident Responder"]},
   {name:"Portfolio Management",manager:"Portfolio Manager",resp:"Engine accounting, scale/hold/retire",
    agents:["Allocation Analyst","Correlation / Diversification Analyst","Performance Analyst","Capital Planner"]},
   {name:"Finance",manager:"Finance Lead / Cost Tracker",resp:"Demo vs real accounting, never mixed",
    agents:["Business Performance Analyst"]},
   {name:"Knowledge & Documentation",manager:"Documentation Lead",resp:"Index, memory, documentation",
    agents:["Knowledge Curator","Lesson Archivist","Index/Search Keeper","Memory Keeper"]}]},
 {section:"Governance & Advisory",teams:[
   {name:"Mama (advisory)",manager:"Mama",resp:"Strict overseer, gates, verdicts — advisory, not in command chain",
    agents:["Review Triage","Replica Summarizers"]},
   {name:"QA / Scientific Validation",manager:"Lead Validation Scientist",resp:"Independent validation, falsification",
    agents:["Backtest Auditor","QA Engineer","Statistical Reviewer","Release Gate Keeper"]},
   {name:"Risk & Compliance",manager:"Chief Risk Officer",resp:"Risk gates, kill-switch, legal watch",
    agents:["Drawdown Monitor","Compliance Auditor","Kill-Switch Guardian","Exposure Tracker","Legal/Regulatory Watch"]},
   {name:"Security",manager:"Chief Security Officer",resp:"Audits, secrets, threat models",
    agents:["Access & Credential Guardian","Security Auditor","Incident Responder","Supply-Chain Reviewer"]},
   {name:"Red Team",manager:"Red Team Lead",resp:"Independent challenge, not under Mama",
    agents:["Attacker — data","Attacker — code/risk","Attacker — process"]},
   {name:"Planning Team",manager:"Lead Planner",resp:"Premortem, scenarios, decision analysis",
    agents:["Scenario Planner","Risk Planner","Resource / Capacity Planner","Timeline Planner","Decision Analyst"]},
   {name:"Thinker / Conversation Support",manager:"Context Tracker",resp:"Live call thinking, forward planning",
    agents:["Thinker","Planner","Researcher","Risk Checker","Decision Pack Preparer","Follow-up Tracker"]},
   {name:"Owner Advisory / Founder Office",manager:"Guide",resp:"Alex dream, guide, business thinking",
    agents:["Owner Researcher","Mentor / Coach","Desire / Dream Keeper","Business Thinker","Engine Thinker","Project Thinker","Idea Scout","Internet Watcher","Reporter"]},
   {name:"CEO Office",manager:"Chief of Staff",resp:"Chief of staff, pending tracking, verification",
    agents:["Decision & Pending Tracker","Report Synthesizer","Verification Officer"]},
   {name:"Blocker-Solver",manager:"Solver Lead",resp:"Never-give-up escalation unit",
    agents:["Solver Analyst"]}]}];
const ORG_LAYOUTS = [
  { key: "flow", label: "Flow Board →" },
  { key: "topdown", label: "Top-Down Tree ↓" },
  { key: "radial", label: "Radial Roundup ◎" },
  { key: "metro", label: "Metro Lines" },
  { key: "cluster", label: "Cluster Board" },
  { key: "pyramid", label: "Pyramid Layers" }];

type Payload = { teams?: Array<{ team_key?: string; name?: string;
    kind?: string; is_standing?: boolean; tenant_id?: string }>;
  team_work_stats?: Array<Record<string, number | string | null>>;
  tasks?: Array<{ team_id?: string; status?: string; title?: string;
    task_key?: string; progress_pct?: number }>;
  tenant_view?: string };
export function Org() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState("flow");
  const [selected, setSelected] = useState<string | null>(null);
  const [expandAll, setExpandAll] = useState(false);
  useEffect(() => {
    getJson<Payload>("/api/v1/dashboard?" + tenantParam()).then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);
  const sections = useMemo<OrgSection[]>(() => {
    const core = new Set(["mentor-01-team", "mentor-02-team", "mentor-03-team"]);
    const clones = (data?.teams || []).filter((t) => t.kind === "mentor" &&
      /^mentor-[a-z0-9]+(?:-[a-z0-9]+)*-team$/.test(t.team_key || "") &&
      !core.has(t.team_key || ""));
    if (!clones.length) return ORG_BASE;
    return ORG_BASE.map((sec, i) => i !== 0 ? sec : { section: sec.section,
      teams: sec.teams.slice(0, 4).concat(clones.map((t) => ({
        name: t.name || t.team_key || "", manager: "Branch Manager",
        resp: "Mentor Discovery clone — intake → rules → spec",
        agents: ["Transcript Researcher", "Rule Formalizer A",
          "Rule Formalizer B", "QA Checker"] })), sec.teams.slice(4)) });
  }, [data]);
  const statsFor = (name: string) => {
    const reg = (data?.teams || []).find((t) =>
      (t.name || "").toLowerCase() === name.toLowerCase());
    const rows = (data?.team_work_stats || []).filter((s) =>
      (reg?.team_key && s.team_id === reg.team_key) ||
      String(s.canonical_team || "").toLowerCase() === name.toLowerCase());
    const sum = (f: string) => rows.some((s) => s[f] != null)
      ? rows.reduce((a, s) => a + (Number(s[f]) || 0), 0) : null;
    const mine = reg?.team_key
      ? (data?.tasks || []).filter((t) => t.team_id === reg.team_key) : [];
    return { key: reg?.team_key || null,
      runningN: sum("running_count") ?? mine.filter((t) => t.status === "চলছে").length,
      openN: sum("open_count") ?? mine.filter((t) => t.status !== "সম্পন্ন").length,
      doneN: sum("done_count") ?? mine.filter((t) => t.status === "সম্পন্ন").length,
      openList: mine.filter((t) => t.status !== "সম্পন্ন") };
  };
  const allTeams = sections.flatMap((x) => x.teams);
  const liveCount = allTeams.filter((t) => statsFor(t.name).runningN > 0).length;
  const agentCount = allTeams.reduce((n, t) => n + t.agents.length + 1, 0);
  const canonCount = (data?.teams || []).filter((t) => t.is_standing).length;
  const sel = selected ? sections.flatMap((sec) =>
    sec.teams.filter((t) => t.name === selected)
      .map((t) => ({ sec, t })))[0] : null;
  return <main className="main main-wide">
    <h1>Organization Tree</h1>
    <p className="muted">{canonCount || allTeams.length} teams · {agentCount} agent roles · {liveCount} working now. Drag to pan, scroll to zoom, click a team for details — canvas in the <a href="/?ui=v1#/org">current dashboard</a>.{data?.tenant_view ? <> Tenant view: <span className="pill">{data.tenant_view}</span></> : null}{" "}
      <button className="btn" onClick={() => setExpandAll(!expandAll)}>
        {expandAll ? "Collapse all agents" : "Expand all agents"}</button></p>
    <div className="board-toolbar" role="group" aria-label="Organization tree layout">
      {ORG_LAYOUTS.map((l) => <button key={l.key} aria-pressed={layout === l.key}
        className={`btn${layout === l.key ? " on" : ""}`}
        onClick={() => setLayout(l.key)}>{l.label}</button>)}
    </div>
    {error && <div className="card" role="alert">Could not load organization data ({error}). <a href="/?ui=v1#/org">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading…</p>}
    <div className="grid">
      <div className="card"><b>Alex</b><div className="small muted">Owner — final decisions, Tier C</div></div>
      <div className="card"><b>Adiba</b><div className="small muted">CEO / Pilot — runs the whole company</div></div>
      <div className="card"><b>Mama (advisory)</b><div className="small muted">Strict overseer — gates &amp; verdicts, advisory only</div></div>
    </div>
    {sel && <div className="card" style={{ marginTop: 16 }}>
      <button className="btn" aria-label="Close" onClick={() => setSelected(null)}>×</button>
      <h2>{sel.t.name}</h2>
      <p className="small muted">Chain: Alex → Adiba → {sel.sec.section} → {sel.t.name} → Manager: {sel.t.manager} → {sel.t.agents.length} agents</p>
      <p><b>Responsibility:</b> {sel.t.resp}</p>
      <p className="small"><b>Agents:</b> {sel.t.manager} (manager), {sel.t.agents.join(", ")}</p>
      {(() => { const st = statsFor(sel.t.name); return <>
        <p className="small muted">Running {st.runningN} · open {st.openN} · done {st.doneN}{st.key ? <> · canonical team <code>{st.key}</code></> : " · no canonical team in registry yet"}</p>
        {st.openList.length
          ? <ul className="done-list">{st.openList.slice(0, 6).map((x, i) =>
              <li key={i}>{x.title} <span className="pill">{x.status}</span>{" "}
                <span className="small muted">{x.progress_pct || 0}%</span></li>)}</ul>
          : <p className="small muted">No open board tasks for this team right now.</p>}</>; })()}
    </div>}
    {sections.map((sec) => {
      const secLive = sec.teams.filter((t) => statsFor(t.name).runningN > 0).length;
      return <section key={sec.section} style={{ marginTop: 20 }}>
        <div className="rowflex"><h2>{sec.section}</h2>
          <span className="small muted">{sec.teams.length} teams · {secLive} live now</span></div>
        <div className="grid">{sec.teams.map((t) => {
          const st = statsFor(t.name), live = st.runningN > 0;
          const open = expandAll || selected === t.name;
          return <div className="card" key={t.name} role="button" tabIndex={0}
            aria-expanded={open}
            onClick={() => setSelected(selected === t.name ? null : t.name)}>
            <b>{t.name}</b>
            <div className="small">Manager: <b>{t.manager}</b></div>
            <p className="small">{t.resp}</p>
            <p className="small muted">{live ? `● Working now: ${st.runningN} running` : "Idle"} · open {st.openN} · done {st.doneN} · {t.agents.length + 1} agents {open ? "▾" : "▸ click for agents"}</p>
            {open && <p className="small"><b>{t.manager}</b> <span className="small muted">(manager)</span>{t.agents.length ? ", " + t.agents.join(", ") : ""}</p>}
          </div>; })}</div>
      </section>; })}
    <p className="small muted" style={{ marginTop: 16 }}>Drag = pan · Scroll = zoom · Click team = details</p>
  </main>;
}
