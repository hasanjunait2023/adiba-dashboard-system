import { useCallback, useEffect, useMemo, useState } from "react";

// Task Flow route port (Phase 4). Parity target: old
// chunk-task-flow.js pageTaskFlow — Live Task Flow, not-done tasks
// newest-first (API limit 30), filters All open / Running / Blocked
// with counts, Completed today (Asia/Dhaka) dropdown, each task a
// title note with connected notes under it (origin → hops/branches
// → roadmap, latest 8), "No chain record" honesty, team unknown
// label, deterministic branch rule (explicit branch:/help: note, or
// dispatch/handoff from an earlier actor). Data: /api/v1/task-flow.
// Read-only slice: the animated pan/zoom canvas + inner zoom stay
// on the old UI in this preview; notes render as a connected list.
// Default UI unchanged.
type FlowEvent = {
  from_actor?: string; to_actor?: string;
  from_team?: string | null; to_team?: string | null;
  event_type?: string; note?: string; occurred_at?: string;
};
type FlowTask = {
  task_key: string; title?: string; status?: string;
  canonical_team?: string; assignee_team?: string;
  assignee_agent?: string; progress_pct?: number;
  created_at?: string; updated_at?: string; completed_at?: string;
  events?: FlowEvent[];
};
type DoneToday = {
  task_key: string; title?: string; canonical_team?: string;
  assignee_team?: string; assignee_agent?: string;
  completed_at?: string; evidence_link?: string;
};
type Payload = { tasks?: FlowTask[]; completed_today?: DoneToday[]; completed_today_count?: number };

const ACTIVE = ["চলছে", "verification"];
const STATUS_LABEL: Record<string, string> = {
  "পাওয়া": "Received", planning: "Planning",
  "অনুমোদন-অপেক্ষা": "Awaiting Approval", "চলছে": "Running",
  verification: "Verification", "সম্পন্ন": "Done",
  blocked: "Blocked", parked: "Parked",
};
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "time not recorded");

type Node = { actor: string; team: string | null; kind: string; at?: string; branch: boolean };
function nodesOf(task: FlowTask): Node[] {
  const events = (task.events ?? [])
    .filter((e) => e && (e.from_actor || e.to_actor))
    .slice()
    .sort((a, b) => String(a.occurred_at ?? "").localeCompare(String(b.occurred_at ?? "")));
  if (!events.length) return [];
  const nodes: Node[] = [];
  const first = events[0];
  nodes.push({
    actor: first.from_actor || "Unknown", team: first.from_team ?? null,
    kind: /^adiba$/i.test(String(first.from_actor ?? "").trim()) ? "Origin · CEO / Pilot" : "Origin (as recorded)",
    at: first.occurred_at || task.created_at, branch: false,
  });
  events.forEach((e, i) => {
    const to = String(e.to_actor ?? "").trim();
    if (!to) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.actor === to && i > 0) return;
    const explicit = /^\s*(branch|help)\s*:/i.test(String(e.note ?? ""));
    const from = String(e.from_actor ?? "").trim();
    const earlier = nodes.slice(0, -1).some((n) => n.actor === from);
    const branch = explicit || (earlier && prev?.actor !== from &&
      ["dispatch", "handoff"].includes(e.event_type ?? ""));
    nodes.push({
      actor: to, team: e.to_team ?? null,
      kind: branch ? "Branch / help (recorded)" : e.event_type || "handoff",
      at: e.occurred_at, branch: !!branch,
    });
  });
  return nodes;
}

export function TaskFlow() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "active" | "blocked">("all");
  const [doneOpen, setDoneOpen] = useState(false);
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});

  const load = useCallback(() => {
    fetch("/api/v1/task-flow?limit=30&tenant=" + encodeURIComponent((() => { try { return localStorage.getItem("adiba-tenant-view") || "adiba"; } catch { return "adiba"; } })()), { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Payload) => { setData(j); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const all = useMemo(() => (data?.tasks ?? []).filter((t) => t.status !== "সম্পন্ন"), [data]);
  const doneToday = data?.completed_today ?? [];
  const doneCount = data?.completed_today_count ?? doneToday.length;
  const counts = {
    all: all.length,
    active: all.filter((t) => ACTIVE.includes(t.status ?? "")).length,
    blocked: all.filter((t) => t.status === "blocked").length,
  };
  const tasks = all.filter((t) =>
    filter === "all" ? true : filter === "active" ? ACTIVE.includes(t.status ?? "") : t.status === "blocked");

  return (
    <main className="main main-wide">
      <h1>Live Task Flow</h1>
      <p className="muted">
        One animated canvas for all live work — no cards. Every task is a title note, and
        under it each step (Adiba origin, team hops, help branches, roadmap) is its own
        individual note, connected top to bottom by lines; tasks stack side by side. New
        work appears on refresh and stays until the work is done, then
        it moves to Completed today. In this preview the connected notes render as a list —
        the pan/zoom canvas stays in the <a href="/?ui=v1#/task-flow">current dashboard</a>.
      </p>
      <div className="board-toolbar" role="group" aria-label="Task flow controls">
        {([["all", "All open"], ["active", "Running"], ["blocked", "Blocked"]] as const).map(([k, label]) => (
          <button key={k} type="button" className={`btn${filter === k ? " on" : ""}`}
            aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {label} ({counts[k]})
          </button>
        ))}
        <button type="button" className={`btn${doneOpen ? " on" : ""}`}
          aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
          Completed today ({doneCount}) {doneOpen ? "▴" : "▾"}
        </button>
        <button type="button" className="btn" onClick={load}>Refresh</button>
      </div>
      {doneOpen && (
        <div className="card" role="region" aria-label="Completed today">
          <h2>Completed today <span className="muted small">(Asia/Dhaka · {doneCount > doneToday.length ? `latest ${doneToday.length} of ${doneCount}` : doneCount})</span></h2>
          {doneToday.length ? (
            <ul className="done-list">
              {doneToday.map((c) => (
                <li key={c.task_key}>
                  <b>{c.title || c.task_key}</b>{" "}
                  <span className="small muted"><code>{c.task_key}</code> · {c.canonical_team || c.assignee_team || "team not recorded"}
                    {c.assignee_agent ? ` · ${c.assignee_agent}` : ""} · ✓ {fmt(c.completed_at)}</span>
                  {c.evidence_link && /^https?:\/\//.test(c.evidence_link) && (
                    <> <a href={c.evidence_link} target="_blank" rel="noopener">Evidence</a></>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No completed tasks today yet. When work passes its gate and is
              done, its node leaves the canvas and appears here.</p>
          )}
        </div>
      )}
      {error && !data && (
        <div className="card" role="alert"><h2>Live Task Flow data unavailable</h2>
          <p className="muted">{error} — nothing is invented here; retry when the API is back.</p></div>
      )}
      {!data && !error && <p className="muted">Reading live task flow…</p>}
      {data && tasks.length === 0 && (
        <div className="card"><h2>Canvas is clear</h2>
          <p className="muted">No open work right now. New work appears here as a title note
            with connected notes under it the moment it is dispatched.</p></div>
      )}
      <div className="flow-grid">
        {tasks.map((task) => {
          const nodes = nodesOf(task);
          const shown = nodes.slice(-8);
          const skipped = nodes.length - shown.length;
          const open = openKeys[task.task_key] ?? (ACTIVE.includes(task.status ?? "") || task.status === "সম্পন্ন");
          const pct = Math.max(0, Math.min(100, Number(task.progress_pct) || 0));
          return (
            <article className="card flow-task" key={task.task_key}>
              <h2>{task.title || task.task_key}</h2>
              <p className="small muted"><code>{task.task_key}</code> · Current team:{" "}
                <b>{task.canonical_team || task.assignee_team || "not assigned"}</b>
                {task.assignee_agent ? ` · ${task.assignee_agent}` : ""}</p>
              <p className="pillrow">
                <span className="pill">{STATUS_LABEL[task.status ?? ""] ?? task.status ?? "Unknown"}</span>
                <span className="pill">{pct}%</span>
              </p>
              <div className="bar"><span style={{ width: `${pct}%` }} /></div>
              <p>
                <button type="button" className="btn" aria-expanded={open}
                  onClick={() => setOpenKeys({ ...openKeys, [task.task_key]: !open })}>
                  {open ? "Hide notes" : "Show connected notes"}
                </button>{" "}
                <span className="small muted">Updated {fmt(task.updated_at)}</span>
              </p>
              {open && (nodes.length === 0 ? (
                <p className="muted">No chain record for this task yet — the connected notes
                  will appear here when dispatch/handoff events are recorded. No edge is
                  drawn without a record.</p>
              ) : (
                <ol className="flow-notes">
                  {skipped > 0 && <li className="small muted">latest 8 of {nodes.length} notes</li>}
                  {shown.map((n, i) => (
                    <li key={i} className={n.branch ? "is-branch" : undefined}>
                      <b>{n.actor}</b> <span className="small muted">{n.team || "team unknown"}</span>{" "}
                      <span className="pill">{n.kind}</span>
                      <div className="small muted">{fmt(n.at)}</div>
                    </li>
                  ))}
                  <li><b>Roadmap</b> <span className="small muted">= the recorded path above
                    ({nodes.length} notes{skipped ? `, latest 8 shown, ${skipped} earlier in the record` : ""}).
                    Future steps are not predicted.</span></li>
                </ol>
              ))}
            </article>
          );
        })}
      </div>
    </main>
  );
}
