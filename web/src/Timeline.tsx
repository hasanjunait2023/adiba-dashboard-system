import { useEffect, useMemo, useState } from "react";

// Timeline route port (Phase 4). Parity target: old pageTimeline —
// tasks sorted by created_at ascending, each bar from
// started_at||created_at to completed_at||now positioned over the
// full span, colour = status (STATUS_META), title + team + status
// pill. Data: existing /api/v1/dashboard payload tasks[].
// Perf slice: rows capped (old UI rendered every task — F6); the
// header keeps the true total and the cap is stated, not hidden.
// Read-only: task detail stays on old UI; default UI unchanged.
type Task = {
  task_key?: string;
  title?: string;
  status?: string;
  canonical_team?: string;
  assignee_team?: string;
  created_at?: string;
  started_at?: string;
  completed_at?: string;
};

// Same colours/labels as old dashboard.js STATUS_META.
const STATUS_META: Record<string, { color: string; label: string }> = {
  "পাওয়া": { color: "#f5b301", label: "Received" },
  planning: { color: "#7c5cff", label: "Planning" },
  "অনুমোদন-অপেক্ষা": { color: "#ff9f43", label: "Awaiting Approval" },
  "চলছে": { color: "#2fbf71", label: "Running" },
  verification: { color: "#3d9bdc", label: "Verification" },
  "সম্পন্ন": { color: "#22b8a6", label: "Done" },
  blocked: { color: "#f04e4e", label: "Blocked" },
  parked: { color: "#9aa3b2", label: "Parked" },
};

const ROW_CAP = 200;
const teamNameOf = (t: Task) => t.canonical_team || t.assignee_team || "Unassigned team";
const time = (iso?: string) => {
  const ms = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(ms) ? ms : null;
};

export function Timeline() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard?slice=timeline", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((payload: Record<string, unknown>) => {
        if (!cancelled) setTasks(Array.isArray(payload.tasks) ? (payload.tasks as Task[]) : []);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);

  const view = useMemo(() => {
    if (!tasks) return null;
    const dated = tasks
      .filter((t) => time(t.created_at) !== null)
      .sort((a, b) => (time(a.created_at) ?? 0) - (time(b.created_at) ?? 0));
    if (!dated.length) return { rows: [], start: 0, end: Date.now(), total: 0 };
    const start = Math.min(...dated.map((t) => time(t.created_at) ?? 0));
    const end = Date.now();
    // Most recent ROW_CAP rows; span still covers every task.
    return { rows: dated.slice(-ROW_CAP), start, end, total: dated.length };
  }, [tasks]);

  return (
    <main className="main main-wide">
      <h1>Timeline</h1>
      <p className="muted">Each task from creation to now/completion; colour = status.</p>
      {error && <div className="card" role="alert">Could not load timeline ({error}). <a href="/?ui=v1#/timeline">Open in current dashboard</a></div>}
      {!tasks && !error && <p className="muted">Loading…</p>}
      {view && view.total === 0 && (
        <div className="card"><h2>No tasks</h2><p className="muted">Dispatch work and it will appear here on the timeline.</p></div>
      )}
      {view && view.total > 0 && (
        <div className="card">
          <p className="muted small">
            Showing {view.rows.length} of {view.total} tasks (most recent) · Start{" "}
            {new Date(view.start).toLocaleString()} → now
          </p>
          {view.rows.map((t) => {
            const span = Math.max(1, view.end - view.start);
            const s = time(t.started_at) ?? time(t.created_at) ?? view.start;
            const e = time(t.completed_at) ?? view.end;
            const left = Math.max(0, ((s - view.start) / span) * 100);
            const width = Math.min(Math.max(1.5, ((e - s) / span) * 100), 100 - left);
            const meta = STATUS_META[t.status ?? ""] ?? { color: "#9aa3b2", label: t.status ?? "—" };
            return (
              <div className="timeline-row" key={t.task_key ?? `${t.title}-${t.created_at}`}>
                <div>
                  <a href={`/?ui=v1#/kanban`} title="Task detail opens in the current dashboard"><b>{t.title ?? t.task_key ?? "Untitled"}</b></a>
                  <div className="small muted">{teamNameOf(t)}</div>
                </div>
                <div className="tl-track" aria-hidden="true">
                  <div className="tl-bar" style={{ left: `${left}%`, width: `${width}%`, background: meta.color }} />
                </div>
                <span className="pill">{meta.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </main>
  );
}
