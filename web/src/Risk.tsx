import { useEffect, useState } from "react";
import { getJson, num, tenantParam, tenantView } from "./tenant";

// Risk route port. Parity target: old pageRisk — status only, no
// control buttons (Tier C). Data: /api/v1/dashboard?slice=risk
// + tenant (C3). Demo Gate LOCKED shown as payload/board says.
type Row = Record<string, number | string | null | undefined>;
type Payload = { risk_configs?: Row[]; approvals?: Row[];
  engines?: Row[]; counts?: Row[];
  tasks?: Array<{ task_key?: string; title?: string; status?: string }>;
  tenant_view?: string };
const s = (v: unknown) => (v == null ? "" : String(v));
// risk_pct is a DB fraction (0.02 = 2%); never round 1.5% to 2%.
const fmtPctFraction = (v: unknown) =>
  parseFloat((num(v) * 100).toFixed(2)) + "%";
// kill-switch/max-DD unit is schema-undefined: interpreted % plus
// raw DB value, raw never hidden (old fmtRiskLimit parity).
const fmtRiskLimit = (v: unknown) => {
  if (v == null || v === "") return "—";
  const n = num(v);
  const pct = n > 0 && n <= 1 ? fmtPctFraction(n)
    : parseFloat(n.toFixed(2)) + "%";
  return <>{pct} <span className="small muted">(raw {s(v)})</span></>;
};
const statusPill = (status: unknown) => {
  const v = s(status || "UNKNOWN").toUpperCase();
  const cls = v === "APPROVED" ? " live"
    : /^(UNAPPROVED|DECLINED|REJECTED|BLOCKED|FAIL)/.test(v) ? " urgent"
    : /^(DRAFT|PENDING|WAIT)/.test(v) ? " sla-warn" : "";
  return <span className={"pill" + cls}>{s(status || "UNKNOWN")}</span>;
};
export function Risk() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getJson<Payload>(
    "/api/v1/dashboard?slice=risk&" + tenantParam()).then(setData)
    .catch((e: Error) => setError(e.message)); }, []);
  const risk = data?.risk_configs?.[0] || null;
  const demoGate = (data?.tasks || [])
    .find((t) => t.task_key === "demo-gate");
  const counts = data?.counts?.[0] || {};
  const kpi = (lbl: string, val: React.ReactNode, delta: string) =>
    <div className="card"><div className="small muted">{lbl}</div>
      <h2>{val}</h2><p className="small muted">{delta}</p></div>;
  return <main className="main">
    <h1>Risk &amp; Kill-Switch</h1>
    <p className="muted">Status only — no control buttons here (Tier C;
      never without Alex's explicit approval). Tenant view:{" "}
      <span className="pill">{data?.tenant_view || tenantView()}</span></p>
    {error && <div className="card" role="alert">
      Could not load risk data ({error}).{" "}
      <a href="/?ui=v1#/risk">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading…</p>}
    {data && <>
      <div className="grid">
        {kpi("Per-trade risk",
          risk ? fmtPctFraction(risk.risk_pct) : "—",
          risk ? `config ${s(risk.status)} · approved by ${s(risk.approved_by || "—")}`
            : "no risk config in DB")}
        {kpi("Kill-switch threshold",
          risk ? fmtRiskLimit(risk.kill_switch_threshold) : "—",
          risk && risk.kill_switch_threshold != null
            ? "triggers on portfolio drawdown"
            : "threshold not set in DB config yet (decided: 50% drawdown — config entry pending)")}
        {kpi("Demo Gate",
          <span style={{ color: "#f04e4e" }}>LOCKED</span>,
          demoGate ? s(demoGate.title) + " · " + s(demoGate.status)
            : "no demo-gate task on the board")}
      </div>
      <div className="grid" style={{ marginTop: 16 }}>
        <div className="card"><h2>Risk config (DB)</h2>
          {(data.risk_configs || []).length ? <div className="table-scroll">
            <table className="history-table"><thead><tr>
              <th>Risk%</th><th>Kill-switch</th><th>Max DD</th>
              <th>Status</th></tr></thead>
              <tbody>{(data.risk_configs || []).map((r, i) => <tr key={i}>
                <td>{fmtPctFraction(r.risk_pct)}</td>
                <td>{fmtRiskLimit(r.kill_switch_threshold)}</td>
                <td>{fmtRiskLimit(r.max_drawdown_pct)}</td>
                <td>{statusPill(r.status)}</td></tr>)}</tbody></table></div>
            : <div><h3>No risk config</h3>
              <p className="muted">Risk limits appear here once a config
                is approved.</p></div>}
        </div>
        <div className="card"><h2>Approvals</h2>
          {(data.approvals || []).length ? <div className="table-scroll">
            <table className="history-table"><thead><tr>
              <th>Item</th><th>Scope</th><th>Status</th></tr></thead>
              <tbody>{(data.approvals || []).map((a, i) => <tr key={i}>
                <td><b>{s(a.approval_id)}</b> {s(a.item)}</td>
                <td>{s(a.scope || "—")}</td>
                <td>{statusPill(a.status)}</td></tr>)}</tbody></table></div>
            : <div><h3>No approval records</h3>
              <p className="muted">Approvals will be recorded here as
                they happen.</p></div>}
        </div>
      </div>
      <p className="small muted" style={{ marginTop: 14 }}>
        Engines {(data.engines || []).length} · open positions{" "}
        {num(counts.open_positions)} · signals {num(counts.signals)} —
        without a validated engine, the Demo/real-money path stays closed.</p>
    </>}
  </main>;
}
