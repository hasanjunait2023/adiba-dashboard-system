import { useEffect, useMemo, useState } from "react";

// Kanban route port (Phase 4). Parity target: old pageKanban columns
// (Waiting/Planning, Awaiting Approval, Ready, Alarm, Running,
// Verification, Blocked/Parked, Done), count badges, task cards
// (title, assignee/team, progress, updated). Data: existing
// /api/v1/dashboard payload tasks[] until Phase 2 slice endpoints land.
// Read-only in this slice: drag/detail/filters stay on old UI until
// their parity rows verify; old UI remains default.
type Task = {
  task_key?: string;
  title?: string;
  status?: string;
  team?: string;
  team_name?: string;
  assignee_agent?: string;
  progress_pct?: number;
  updated_at?: string;
  is_ready?: boolean;
  is_recurring?: boolean;
  gate?: string;
  device?: string;
  trigger_type?: string;
  source_ref?: string;
};

const WAITING = ["পাওয়া", "planning", "অনুমোদন-অপেক্ষা"];
// Same definition as old dashboard.js isAlarmTask/isQueueTask/
// isAwaitingTask — count parity depends on it.
const ALARM_TRIGGER_TYPES = ["queue_pressure", "verdict_record", "stale"];
const isAlarm = (t: Task) =>
  ALARM_TRIGGER_TYPES.includes(t.trigger_type ?? "") ||
  (t.task_key ?? "").startsWith("stale-escalation-") ||
  (t.source_ref ?? "").startsWith("stale-task-guard:");

const COLUMNS: { state: string; title: string; match: (t: Task) => boolean }[] = [
  { state: "waiting", title: "Waiting / Planning",
    match: (t) => WAITING.includes(t.status ?? "") && t.status !== "অনুমোদন-অপেক্ষা" && t.is_ready !== true && !isAlarm(t) },
  { state: "awaiting", title: "Awaiting Approval",
    match: (t) => t.status === "অনুমোদন-অপেক্ষা" && t.is_ready !== true && !isAlarm(t) },
  { state: "ready", title: "Ready (প্রস্তুত)",
    match: (t) => WAITING.includes(t.status ?? "") && t.is_ready === true },
  { state: "alarm", title: "Alarm",
    match: (t) => WAITING.includes(t.status ?? "") && isAlarm(t) },
  { state: "running", title: "Running",
    match: (t) => t.status === "চলছে" && t.is_recurring !== true },
  { state: "verification", title: "Verification",
    match: (t) => t.status === "verification" && t.is_recurring !== true },
  { state: "blocked", title: "Blocked / Parked",
    match: (t) => t.status === "blocked" || t.status === "parked" },
  { state: "done", title: "Done", match: (t) => t.status === "সম্পন্ন" },
];

const CARD_CAP = 50; // per column; badge keeps the true count

function ago(iso?: string): string {
  if (!iso) return "—";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

export function Kanban() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [team, setTeam] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((payload: Record<string, unknown>) => {
        if (cancelled) return;
        setTasks(Array.isArray(payload.tasks) ? (payload.tasks as Task[]) : []);
      })
      .catch(() => {
        if (!cancelled) setError("Live data unavailable.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const teams = useMemo(
    () =>
      [...new Set((tasks ?? []).map((t) => t.team_name ?? t.team ?? "").filter(Boolean))].sort(),
    [tasks],
  );
  const shown = useMemo(
    () => (tasks ?? []).filter((t) => !team || (t.team_name ?? t.team) === team),
    [tasks, team],
  );

  return (
    <main className="main main-wide">
      <div className="board-toolbar">
        <span className="board-title">Kanban</span>
        <label className="sr-only" htmlFor="kanban-filter-team">Filter by team</label>
        <select
          id="kanban-filter-team"
          aria-label="Filter by team"
          value={team}
          onChange={(e) => setTeam(e.target.value)}
        >
          <option value="">All teams</option>
          {teams.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
        <span className="muted small">
          {tasks === null ? "Loading…" : `${shown.length} tasks`}
        </span>
      </div>
      {error ? (
        <section className="card" role="alert">
          <h2>Data unavailable</h2>
          <p className="muted">{error}</p>
        </section>
      ) : null}
      <div className="kanban" aria-label="Adiba Kanban columns — scroll left and right for all stages">
        {COLUMNS.map((col) => {
          const items = shown.filter(col.match);
          return (
            <section className="kcol" data-state={col.state} key={col.state}>
              <h3>
                {col.title}{" "}
                <span className="pill" title={`${items.length} tasks shown`}>
                  {items.length}
                </span>
              </h3>
              {items.length === 0 ? (
                <p className="muted small kempty">Empty</p>
              ) : (
                items.slice(0, CARD_CAP).map((t) => (
                  <article className="kcard" key={t.task_key ?? t.title}>
                    <div className="t">{t.title ?? t.task_key ?? "Task"}</div>
                    <div className="small muted">
                      {t.assignee_agent ?? t.team_name ?? t.team ?? "—"} · updated{" "}
                      {ago(t.updated_at)}
                    </div>
                    <div className="bar" aria-hidden="true">
                      <span style={{ width: `${Math.min(100, Math.max(0, t.progress_pct ?? 0))}%` }} />
                    </div>
                    <div className="small muted">{t.progress_pct ?? 0}%</div>
                  </article>
                ))
              )}
              {items.length > CARD_CAP ? (
                <p className="muted small kempty">
                  +{items.length - CARD_CAP} more in this column
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
    </main>
  );
}
