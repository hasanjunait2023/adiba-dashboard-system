import { useEffect, useState } from "react";
import { fmtDate, fmtMoney, getJson, num, tenantParam, tenantView }
  from "./tenant";

// Finance route port. Parity target: old pageFinance + financeCards
// + journalTable. Data: /api/v1/dashboard?slice=finance + tenant
// (C3). Read-only; Demo profit is not income (Tier C note kept).
type Agg = Record<string, number | string | null | undefined>;
type Payload = { journal_agg?: Agg[]; journal_recent?: Agg[];
  journal_by_mentor?: Agg[]; tenant_view?: string };
const s = (v: unknown) => (v == null ? "" : String(v));
function Cards({ agg, label }: { agg: Agg; label: string }) {
  const trades = num(agg.trades), wins = num(agg.wins);
  const kpi = (lbl: string, val: React.ReactNode, delta?: string) =>
    <div className="card"><div className="small muted">{lbl}</div>
      <h2>{val}</h2>{delta && <p className="small muted">{delta}</p>}</div>;
  return <div className="grid">
    {kpi(label + " trade", trades)}
    {kpi("Net P&L", <span style={{ color: num(agg.net_pnl) >= 0
      ? "var(--ok)" : "#f04e4e" }}>{fmtMoney(agg.net_pnl)}</span>)}
    {kpi("Win rate", trades ? Math.round(wins / trades * 100) + "%" : "—",
      `wins ${wins} · losses ${num(agg.losses)}`)}
    {kpi("Average R", agg.avg_r == null ? "—" : num(agg.avg_r).toFixed(2) + "R",
      `Costs: spread ${fmtMoney(agg.spread_cost)} · commission ${fmtMoney(agg.commission_cost)} · slippage ${fmtMoney(agg.slippage_cost)}`)}
  </div>;
}
export function Finance() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { getJson<Payload>(
    "/api/v1/dashboard?slice=finance&" + tenantParam()).then(setData)
    .catch((e: Error) => setError(e.message)); }, []);
  const agg = data?.journal_agg?.[0] || {};
  const rows = data?.journal_recent || [];
  const byMentor = data?.journal_by_mentor || [];
  return <main className="main">
    <h1>Finance — Trading Chapter (global)</h1>
    <p className="muted">Computed from the journal. Demo profit is not real
      income; real money is a separate Tier C decision. Tenant view:{" "}
      <span className="pill">{data?.tenant_view || tenantView()}</span></p>
    {error && <div className="card" role="alert">
      Could not load finance data ({error}).{" "}
      <a href="/?ui=v1#/finance">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading…</p>}
    {data && <>
      <Cards agg={agg} label="Total" />
      <div className="grid" style={{ marginTop: 16 }}>
        <div className="card"><h2>Recent journal trades</h2>
          {rows.length ? <div className="table-scroll">
            <table className="history-table"><thead><tr>
              <th>Instrument</th><th>Direction</th><th>Entry → Exit</th>
              <th>Net P&amp;L</th><th>R</th><th>Time</th></tr></thead>
              <tbody>{rows.map((j, i) => <tr key={i}>
                <td><b>{s(j.instrument)}</b>
                  <div className="small muted">{s(j.mentor_id || j.strategy_id)}</div></td>
                <td>{s(j.direction)}</td>
                <td>{s(j.entry_price)} → {s(j.exit_price ?? "—")}</td>
                <td style={{ color: num(j.net_pnl) >= 0 ? "var(--ok)" : "#f04e4e",
                  fontWeight: 800 }}>{fmtMoney(j.net_pnl)}</td>
                <td>{j.r_multiple == null ? "—"
                  : num(j.r_multiple).toFixed(2) + "R"}</td>
                <td className="small">{fmtDate(s(j.entry_time))}</td>
              </tr>)}</tbody></table></div>
            : <div><h3>Journal is empty for now</h3>
              <p className="muted">Once backtests / Demo forward tests begin,
                every trade will land here. No invented numbers meanwhile.</p></div>}
        </div>
        <div className="card"><h2>By mentor</h2>
          {byMentor.length ? <div className="table-scroll">
            <table className="history-table"><thead><tr>
              <th>Mentor</th><th>Trades</th><th>Net</th><th>Wins</th></tr></thead>
              <tbody>{byMentor.map((m, i) => <tr key={i}>
                <td>{s(m.mentor_id || "—")}</td><td>{num(m.trades)}</td>
                <td>{fmtMoney(m.net_pnl)}</td><td>{num(m.wins)}</td>
              </tr>)}</tbody></table></div>
            : <div><h3>No mentor finance data</h3>
              <p className="muted">Once engines/journal are live, the
                per-mentor split will show here.</p></div>}
          <p className="small muted">Each project also has its own Finance
            tab (open a project from the left menu).</p></div>
      </div>
    </>}
  </main>;
}
