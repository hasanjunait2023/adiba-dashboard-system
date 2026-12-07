import { useEffect, useMemo, useState } from "react";

// Decisions route port (Phase 4). Parity target: old pageDecisions +
// decisionCard — pending/deferred oldest first, age pill yellow at
// 24h / red at 72h, Tier C pill, context/options/recommendation/
// risk, then Decision history with search (title/note/verdict) and
// Adiba ack column. Data: existing /api/v1/dashboard payload
// decision_requests[] + decision_responses[].
// Read-only slice (same rule as Kanban/Chats): submitting a verdict
// (POST /api/v1/decisions) stays on the old UI until parity rows
// verify — each card links there. Default UI unchanged.
type DecisionRequest = {
  request_key?: string;
  task_key?: string;
  title?: string;
  context?: string;
  options?: Array<{ key?: string; label?: string } | string>;
  recommendation?: string;
  risk_note?: string;
  tier?: string;
  status?: string;
  requested_by?: string;
  deferred_until?: string;
  created_at?: string;
};
type DecisionResponse = {
  request_key?: string;
  verdict?: string;
  note?: string;
  decided_at?: string;
  acknowledged_at?: string;
  acknowledged_by?: string;
};

function ageOf(r: DecisionRequest): { level: "ok" | "warn" | "bad"; label: string } {
  const t = r.created_at ? new Date(r.created_at).getTime() : NaN;
  if (!Number.isFinite(t)) return { level: "ok", label: "age unknown" };
  const ms = Math.max(0, Date.now() - t);
  const hours = ms / 3600000;
  const level = hours >= 72 ? "bad" : hours >= 24 ? "warn" : "ok";
  const label = hours >= 24 ? `pending ${Math.floor(hours / 24)}d ${Math.floor(hours % 24)}h`
    : hours >= 1 ? `pending ${Math.floor(hours)}h` : `pending ${Math.max(1, Math.floor(ms / 60000))}m`;
  return { level, label };
}
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString() : "—");

export function Decisions() {
  const [requests, setRequests] = useState<DecisionRequest[] | null>(null);
  const [responses, setResponses] = useState<DecisionResponse[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [tenantView, setTenantView] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard?slice=decisions", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((payload: Record<string, unknown>) => {
        if (cancelled) return;
        setRequests(Array.isArray(payload.decision_requests) ? (payload.decision_requests as DecisionRequest[]) : []);
        setResponses(Array.isArray(payload.decision_responses) ? (payload.decision_responses as DecisionResponse[]) : []);
        setTenantView(typeof payload.tenant_view === "string" ? payload.tenant_view : null);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);

  const { pending, given, shown } = useMemo(() => {
    const all = requests ?? [];
    const pending = all
      .filter((r) => r.status === "pending" || r.status === "deferred")
      .sort((a, b) => new Date(a.created_at ?? 0).getTime() - new Date(b.created_at ?? 0).getTime());
    const given = all.filter((r) => r.status === "decision_given");
    const q = query.trim().toLowerCase();
    const respFor = (key?: string) => responses.find((r) => r.request_key === key);
    const shown = q
      ? given.filter((r) => {
          const resp = respFor(r.request_key);
          return [r.title, r.context, r.request_key, resp?.note, resp?.verdict]
            .some((s) => String(s ?? "").toLowerCase().includes(q));
        })
      : given;
    return { pending, given, shown };
  }, [requests, responses, query]);
  const respFor = (key?: string) => responses.find((r) => r.request_key === key);

  return (
    <main className="main">
      <h1>Decision Inbox{tenantView ? <> <span className="pill">{tenantView}</span></> : null}</h1>
      <p className="muted">
        Boss, every decision awaiting you, oldest first. The age pill turns{" "}
        <b>yellow at 24h</b> and <b>red at 72h</b>. Write a note and send —
        pending becomes decision-given, and Adiba gets the record and notification at once.
      </p>
      {error && <div className="card" role="alert">Could not load decisions ({error}). <a href="/?ui=v1#/decisions">Open in current dashboard</a></div>}
      {!requests && !error && <p className="muted">Loading…</p>}
      {requests && pending.length === 0 && (
        <div className="card"><h2>No pending decisions</h2><p className="muted">When a new decision is needed, Adiba will send it here.</p></div>
      )}
      {pending.map((r) => {
        const age = ageOf(r);
        const opts = Array.isArray(r.options) ? r.options : [];
        return (
          <div className="card decision-card" key={r.request_key}>
            <div className="rowflex">
              <h2>{r.title ?? r.request_key}</h2>
              <span className="pillrow">
                {r.tier === "tier_c" && <span className="pill urgent">Tier C</span>}
                <span className={`pill sla-${age.level}`} title="Pending age — yellow at 24h, red at 72h">
                  {age.label}{age.level === "bad" ? " · SLA 72h exceeded" : age.level === "warn" ? " · SLA 24h exceeded" : ""}
                </span>
                <span className="pill">{r.status === "deferred" ? "Deferred" : "Pending"}</span>
              </span>
            </div>
            <p className="small muted">
              Requested by {r.requested_by || "Adiba"} · {fmt(r.created_at)}
              {r.task_key ? <> · Task: <code>{r.task_key}</code></> : null}
              {r.deferred_until && r.status === "deferred" ? <> · Review again: {fmt(r.deferred_until)}</> : null}
            </p>
            {r.context && <p>{r.context}</p>}
            {opts.length > 0 && (
              <div><b>Option:</b>
                <ul>{opts.map((o, i) => (
                  <li key={i}><b>{typeof o === "string" ? "" : o.key ?? ""}</b> {typeof o === "string" ? o : o.label ?? ""}</li>
                ))}</ul>
              </div>
            )}
            {r.recommendation && <p><b>Adiba's recommendation:</b> {r.recommendation}</p>}
            {r.risk_note && <p><b>Risk:</b> {r.risk_note}</p>}
            <p className="small muted">
              <a href="/?ui=v1#/decisions">Decide in current dashboard</a> — Approve / Reject /
              Send note only / Later stay there in this preview. Sending moves pending →
              decision-given, with record, audit and a notification to Adiba. Approve does
              not mean trade — execution still passes the Tier C gate.
            </p>
          </div>
        );
      })}
      {requests && (
        <div className="card">
          <h2>Decision history <span className="muted small">({query.trim() ? `${shown.length} of ${given.length} match` : given.length})</span></h2>
          <label className="sr-only" htmlFor="inbox-search">Search decision history</label>
          <input id="inbox-search" className="search-input" type="search"
            placeholder="Search history — title, note or verdict…"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          {shown.length > 0 ? (
            <table className="history-table">
              <thead><tr><th>Decision</th><th>Verdict / Note</th><th>When</th><th>Adiba ack</th></tr></thead>
              <tbody>
                {shown.map((r) => {
                  const resp = respFor(r.request_key);
                  return (
                    <tr key={r.request_key}>
                      <td><b>{r.title}</b><div className="small muted">{r.request_key}</div></td>
                      <td><span className="pill">{resp?.verdict || "—"}</span>
                        {resp?.note && <div className="small">{resp.note}</div>}</td>
                      <td className="small">{fmt(resp?.decided_at)}</td>
                      <td className="small">{resp?.acknowledged_at ? `✓ ${resp.acknowledged_by || "Adiba"}` : "pending"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : query.trim() ? (
            <p className="muted">No history matches “{query.trim()}” — try a different title, note or verdict word.</p>
          ) : (
            <p className="muted">No decisions given yet — your first decision will start the history here.</p>
          )}
        </div>
      )}
    </main>
  );
}
