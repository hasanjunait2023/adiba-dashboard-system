import { useEffect, useState } from "react";
import { fmtDate, getJson, tenantView } from "./tenant";

// Voice Calls route port. Old UI has no #/voice-calls hash route —
// voice-call.js is a call overlay; this read-only list mirrors its
// data source GET /api/v1/voice-calls (owner only; calls[] with
// call_key/source/subject/status/engine/created_at/ended_at/
// duration_sec). Answer/decline/decision actions stay in the old
// overlay. Tenant view pill only (C3; endpoint has no tenant param).
type Call = { call_id?: string; call_key?: string; source?: string;
  subject?: string; status?: string; engine?: string;
  created_at?: string; ended_at?: string | null;
  duration_sec?: number | null };
export function VoiceCalls() {
  const [calls, setCalls] = useState<Call[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => getJson<{ calls?: Call[] }>("/api/v1/voice-calls")
    .then((j) => { setCalls(j.calls || []); setError(null); })
    .catch((e: Error) => setError(e.message));
  useEffect(() => { load(); }, []);
  return <main className="main">
    <h1>Voice Calls</h1>
    <p className="muted">Recent voice calls with Adiba — read-only list. Answering, declining and call decisions stay in the <a href="/?ui=v1">current dashboard</a> call overlay. Owner view (data not tenant-scoped): <span className="pill">owner view · {tenantView()}</span></p>
    <div className="board-toolbar">
      <button className="btn" onClick={load}>Refresh</button>
      {calls ? <span className="small muted">{calls.length} calls</span> : null}
    </div>
    {error && <div className="card" role="alert">Could not load voice calls ({error}). Owner session only.</div>}
    {!calls && !error && <p className="muted">Loading…</p>}
    {calls && (calls.length
      ? <div className="card"><div style={{ overflowX: "auto" }}>
          <table className="history-table">
            <thead><tr><th>Subject</th><th>Status</th><th>Source</th>
              <th>Engine</th><th>Started</th><th>Ended</th><th>Duration</th></tr></thead>
            <tbody>{calls.map((c, i) => <tr key={c.call_id || i}>
              <td><b>{c.subject || c.call_key || "Voice call"}</b>
                <div className="small muted"><code>{c.call_key || ""}</code></div></td>
              <td><span className="pill">{c.status || "—"}</span></td>
              <td>{c.source || "—"}</td><td>{c.engine || "—"}</td>
              <td className="small">{fmtDate(c.created_at)}</td>
              <td className="small">{fmtDate(c.ended_at)}</td>
              <td>{c.duration_sec == null ? "—" : c.duration_sec + "s"}</td>
            </tr>)}</tbody></table></div></div>
      : <div className="card"><h3>No voice calls yet</h3>
          <p className="muted">Calls Adiba places or you start will be listed here with subject, status and duration.</p></div>)}
  </main>;
}
