import { useEffect, useMemo, useState } from "react";

// Agents Hub + Team Workload port (Phase 4). Parity target: old
// pageAgents (owner-only, deleted tenants filtered, counts, cross
// rows, security graph blast radius) and pageTeam (canonical teams,
// queue alarm >3 / urgent >4, Unassigned bucket, idle honest).
// Data: /api/v1/dashboard tenant_overview[] + cross_tasks[] +
// agent_cards[] + security_graph + teams[] + tasks[].
// Read-only slice: tenant switching and hub send stay on old UI.
type Overview = { slug?: string; tenant_id?: string; display_name?: string; kind?: string; status?: string;
  tasks_running?: number; tasks_open?: number; tasks_blocked?: number; tasks_done?: number;
  decisions_pending?: number; cross_in_total?: number; cross_out_total?: number;
  cross_in_pending?: number; chat_pending?: number };
type Cross = { from_tenant?: string; to_tenant?: string; title?: string; status?: string };
type Team = { team_key: string; name?: string; kind?: string; is_standing?: boolean };
type Task = { team_id?: string; status?: string; title?: string; progress_pct?: number };
type Payload = { principal_kind?: string; tenant_view?: string; tenant_overview?: Overview[];
  cross_tasks?: Cross[]; agent_cards?: Array<{ tenant_id?: string; card?: { skills?: string[] } }>;
  security_graph?: { edges?: Array<{ from?: string; to?: string; kind?: string; scope?: string; level?: string }>;
    blast_radius?: Record<string, string[]>; blocked?: Array<{ from?: string; to?: string }> };
  teams?: Team[]; tasks?: Task[] };
const OPEN = ["পাওয়া","planning","অনুমোদন-অপেক্ষা","চলছে","verification","blocked","parked"];
const QUEUE = ["পাওয়া","planning"];
export function Agents() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard?slice=agents", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Payload) => { if (!cancelled) setData(j); })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);
  const teams = useMemo(() => {
    if (!data) return [];
    const buckets = new Map<string, { key: string; name: string; kind: string; tasks: Task[] }>();
    for (const tm of data.teams ?? []) buckets.set(tm.team_key, { key: tm.team_key, name: tm.name || tm.team_key, kind: tm.kind || "", tasks: [] });
    for (const t of data.tasks ?? []) {
      if (t.team_id && buckets.has(t.team_id)) buckets.get(t.team_id)!.tasks.push(t);
      else if (t.team_id) buckets.set(t.team_id, { key: t.team_id, name: t.team_id, kind: "", tasks: [t] });
      else { const b = buckets.get("__unassigned") ?? { key: "__unassigned", name: "Unassigned (no canonical team)", kind: "gap", tasks: [] }; b.tasks.push(t); buckets.set("__unassigned", b); }
    }
    return [...buckets.values()].map((b) => ({
      ...b,
      queue: b.tasks.filter((t) => QUEUE.includes(t.status ?? "")).length,
      open: b.tasks.filter((t) => OPEN.includes(t.status ?? "")).length,
      running: b.tasks.filter((t) => t.status === "চলছে"),
      done: b.tasks.filter((t) => t.status === "সম্পন্ন").length,
      blocked: b.tasks.filter((t) => t.status === "blocked").length,
    })).sort((a, b) => b.queue - a.queue || b.open - a.open || a.name.localeCompare(b.name));
  }, [data]);
  const ov = (data?.tenant_overview ?? []).filter((o) => o.status !== "deleted");
  const sg = data?.security_graph ?? {};
  const unassigned = teams.find((t) => t.key === "__unassigned")?.tasks.length ?? 0;
  return (
    <main className="main">
      <h1>Agents Hub</h1>
      <p className="muted">Every agent in one place — message an agent in the <a href="/?ui=v1#/agents">current dashboard</a>; it receives it in its own inbox.{data?.tenant_view ? <> Tenant view: <span className="pill">{data.tenant_view}</span></> : null}</p>
      {error && <div className="card" role="alert">Could not load agents ({error}). <a href="/?ui=v1#/agents">Open in current dashboard</a></div>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && data.principal_kind !== "owner" && <div className="card">Owner view only.</div>}
      {data && data.principal_kind === "owner" && (<>
        <div className="grid">{ov.length ? ov.map((o) => {
          const slug = o.slug || o.tenant_id || "";
          const mine = (data.cross_tasks ?? []).filter((c) => c.to_tenant === slug || c.from_tenant === slug).slice(0, 5);
          const skills = (data.agent_cards ?? []).filter((c) => c.tenant_id === slug).flatMap((c) => c.card?.skills ?? []);
          return (
            <div className="card" key={slug}>
              <h3>{o.display_name || slug} <span className="pill">{slug}</span></h3>
              <p className="small muted">{slug} · {o.kind || ""} · {o.status || ""}</p>
              {skills.map((sk) => <span className="pill" key={sk}>{sk}</span>)}
              <p className="small">Running <b>{o.tasks_running || 0}</b> · Open <b>{o.tasks_open || 0}</b> · Blocked <b>{o.tasks_blocked || 0}</b> · Done <b>{o.tasks_done || 0}</b> · Decisions <b>{o.decisions_pending || 0}</b></p>
              <p className="small">Cross in <b>{o.cross_in_total || 0}</b> · Cross out <b>{o.cross_out_total || 0}</b> · Cross pending <b>{o.cross_in_pending || 0}</b> · Chat pending <b>{o.chat_pending || 0}</b></p>
              {mine.length ? mine.map((c, i) => <div className="small" key={i}><span className="pill">{c.status}</span> {c.from_tenant} → {c.to_tenant} · {c.title}</div>)
                : <p className="small muted">No cross-agent messages yet.</p>}
            </div>);
        }) : <div className="card">No tenant overview yet.</div>}</div>
        <div className="card" style={{ marginTop: 16 }}><h2>Security graph — blast radius</h2>
          {(sg.edges ?? []).length ? (sg.edges ?? []).map((e, i) => <div className="small" key={i}>{e.from} → {e.to} <span className="pill">{e.kind}</span> {e.scope || ""} {e.level || ""}</div>)
            : <p className="small muted">No sharing edges — walls closed by default.</p>}
          {Object.entries(sg.blast_radius ?? {}).map(([k, v]) => <div className="small" key={k}><b>{k}</b> can reach: {v.length ? v.join(", ") : "own tenant only"}</div>)}
          {(sg.blocked ?? []).map((b, i) => <div className="small" key={i}>Blocked pair: {b.from} ✕ {b.to}</div>)}
        </div>
        <h1 style={{ marginTop: 28 }}>Team Workload</h1>
        <p className="muted">{teams.length} teams · queue = Waiting/Planning only, alarm above 3, urgent above 4.{unassigned ? <> <b>{unassigned} task(s) have no canonical team</b> — shown as Unassigned, not hidden.</> : null}</p>
        <div className="grid">{teams.length ? teams.map((tm) => {
          const alarm = tm.queue > 4 ? "queue urgent (>4)" : tm.queue > 3 ? "queue alarm (>3)" : tm.open ? "queue healthy" : "idle";
          const avg = tm.open ? Math.round(tm.tasks.filter((t) => OPEN.includes(t.status ?? "")).reduce((a, t) => a + (t.progress_pct ?? 0), 0) / tm.open) : 0;
          return (
            <div className="card" key={tm.key}>
              <h3>{tm.name} {tm.kind && <span className="pill">{tm.kind}</span>} <span className="pill">{alarm}</span></h3>
              <p className="small muted">queue {tm.queue} · open {tm.open} · running {tm.running.length} · done {tm.done}{tm.blocked ? ` · blocked ${tm.blocked}` : ""}</p>
              <div className="bar"><span style={{ width: `${Math.min(100, tm.queue / 5 * 100)}%` }} /></div>
              <p className="small muted">Average progress (open tasks) {avg}%{tm.key !== "__unassigned" ? <> · <code>{tm.key}</code></> : null}</p>
              {tm.running.length ? <p className="small">Now: {tm.running.map((t) => t.title).join(" · ")}</p>
                : <p className="small muted">Nothing running right now</p>}
            </div>);
        }) : <div className="card">No team data — teams appear here once the board has tasks.</div>}</div>
      </>)}
    </main>
  );
}
