import { useEffect, useMemo, useState } from "react";
import { fmtDate, fmtMoney, getJson, num, tenantParam } from "./tenant";

// Trading route port. Parity target: old pageTrading — KPI cards,
// Performance analytics, Equity curve, Results by period, Engines,
// Mentor projects, Backtest runs, Risk / Kill-Switch, journal.
// Data: /api/v1/dashboard?tenant= (C3) journal_*/engines/mentors.
// Read-only: no trade control here (Tier C). Demo LOCKED, READY 0
// shown as payload says — never dressed up.
type Agg = Record<string, number | string | null | undefined>;
type Payload = { journal_agg?: Agg[]; journal_periods?: Agg[];
  journal_recent?: Agg[]; journal_by_engine?: Agg[];
  journal_by_mentor?: Agg[]; engines?: Agg[]; mentors?: Agg[];
  counts?: Agg[]; tasks?: Array<{ space_key?: string; status?: string }>;
  tenant_projects?: Agg[]; backtest_runs?: Agg[]; tenant_view?: string };
const s = (v: unknown) => (v == null ? "" : String(v));
const pfOf = (a: Agg) => { const gw = num(a.gross_win),
  gl = Math.abs(num(a.gross_loss));
  return !gl ? (gw > 0 ? "∞" : "—") : (gw / gl).toFixed(2); };
const winRateOf = (a: Agg) => num(a.trades)
  ? Math.round(num(a.wins) / num(a.trades) * 100) + "%" : "—";
const rOf = (v: unknown) => v == null ? "—" : num(v).toFixed(2) + "R";
function Kpi({ lbl, val, delta }: { lbl: string; val: React.ReactNode; delta?: string }) {
  return <div className="card"><div className="small muted">{lbl}</div>
    <h2>{val}</h2>{delta ? <p className="small muted">{delta}</p> : null}</div>;
}
export function Trading() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    getJson<Payload>("/api/v1/dashboard?" + tenantParam()).then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);
  const curve = useMemo(() => {
    const trades = [...(data?.journal_recent || [])]
      .filter((j) => j.entry_time)
      .sort((a, b) => +new Date(s(a.entry_time)) - +new Date(s(b.entry_time)));
    if (trades.length < 2) return null;
    let cum = 0, peak = 0, maxDD = 0; const pts = [0];
    for (const j of trades) { cum += num(j.net_pnl); pts.push(cum);
      peak = Math.max(peak, cum); maxDD = Math.max(maxDD, peak - cum); }
    const min = Math.min(...pts, 0), max = Math.max(...pts, 0), span = (max - min) || 1;
    const W = 640, H = 180, P = 10;
    const xy = pts.map((v, i) => [(P + i / (pts.length - 1) * (W - 2 * P)).toFixed(1),
      (H - P - (v - min) / span * (H - 2 * P)).toFixed(1)]);
    const zeroY = (H - P - (0 - min) / span * (H - 2 * P)).toFixed(1);
    const line = xy.map((p) => p.join(",")).join(" ");
    return { maxDD, cum, n: trades.length, W, H, P, zeroY, line,
      area: `${P},${zeroY} ${line} ${W - P},${zeroY}` };
  }, [data]);
  const agg = data?.journal_agg?.[0] || {};
  const life = (data?.journal_periods || []).find((p) => p.period === "lifetime") || {};
  const engines = data?.engines || [], counts = data?.counts?.[0] || {};
  const periodLabel: Record<string, string> = { weekly: "Weekly (7d)",
    monthly: "Monthly (30d)", two_month: "Two-Month (60d)", lifetime: "Lifetime" };
  const byEngine: Record<string, Agg> = {};
  for (const e of data?.journal_by_engine || []) byEngine[s(e.engine_id || "—")] = e;
  const runs = data?.backtest_runs || [];
  const journal = (data?.journal_recent || []).slice(0, 15);
  return <main className="main">
    <h1>Trading Home — engines, results, analytics</h1>
    <p className="muted">Every engine and project result on one page, real-time (SSE). Honest state: Engine {engines.length} · Demo trade {num(agg.trades)} · Demo Gate LOCKED — Demo profit is not real income.{data?.tenant_view ? <> Tenant view: <span className="pill">{data.tenant_view}</span></> : null}</p>
    {error && <div className="card" role="alert">Could not load trading data ({error}). <a href="/?ui=v1#/trading">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading…</p>}
    {data && <>
      <div className="grid">
        <Kpi lbl="Engines" val={engines.length}
          delta={`validated ${engines.filter((e) => /valid/i.test(s(e.status))).length} · ready for test ${engines.filter((e) => /ready/i.test(s(e.status))).length}`} />
        <Kpi lbl="Open positions" val={num(counts.open_positions)}
          delta={`signals ${num(counts.signals)} · orders ${num(counts.orders)}`} />
        <Kpi lbl="Journal trades" val={num(agg.trades)}
          delta={`wins ${num(agg.wins)} · losses ${num(agg.losses)}`} />
        <Kpi lbl="Net P&L (journal)" val={fmtMoney(agg.net_pnl)} delta="growth measure — not income" />
      </div>
      <h2 style={{ marginTop: 26 }}>Performance analytics — lifetime</h2>
      <div className="grid">
        <Kpi lbl="Win Rate" val={winRateOf(life)}
          delta={num(life.trades) ? `${num(life.wins)}W / ${num(life.losses)}L` : "no trades yet"} />
        <Kpi lbl="Net R" val={num(life.trades) ? rOf(life.net_r) : "—"} delta="sum of R multiples" />
        <Kpi lbl="Net Expectancy" val={rOf(life.expectancy_r)} delta="average R per trade" />
        <Kpi lbl="Profit Factor" val={pfOf(life)} delta="gross win / gross loss" />
        <Kpi lbl="Max Drawdown" val={curve ? fmtMoney(curve.maxDD) : "—"}
          delta="peak-to-trough, journal cumulative" />
        <Kpi lbl="Account Growth" val={fmtMoney(agg.net_pnl)}
          delta={`costs: spread ${fmtMoney(agg.spread_cost)} · commission ${fmtMoney(agg.commission_cost)} · slippage ${fmtMoney(agg.slippage_cost)}`} />
      </div>
      <div className="grid" style={{ marginTop: 16 }}>
        <div className="card"><h2>Equity curve — cumulative journal net</h2>
          {curve ? <><svg viewBox={`0 0 ${curve.W} ${curve.H}`} style={{ width: "100%", height: "auto" }}
              role="img" aria-label="Cumulative journal net P and L">
              <polygon points={curve.area} fill="var(--accent)" opacity=".25" />
              <line x1={curve.P} x2={curve.W - curve.P} y1={curve.zeroY} y2={curve.zeroY}
                stroke="currentColor" opacity=".3" />
              <polyline points={curve.line} fill="none" stroke="var(--accent)"
                strokeWidth="2.5" strokeLinejoin="round" /></svg>
            <p className="small muted">{curve.n} journal trades · cumulative {fmtMoney(curve.cum)} · max drawdown {fmtMoney(curve.maxDD)}</p></>
            : <div><h3>No equity curve yet</h3><p className="muted">Once journal trades exist, cumulative net P&amp;L draws here in real time.</p></div>}
        </div>
        <div className="card"><h2>Results by period</h2>
          <div style={{ overflowX: "auto" }}><table className="history-table">
            <thead><tr><th>Period</th><th>Trades</th><th>Win rate</th><th>Net R</th>
              <th>Expectancy</th><th>PF</th><th>Net P&amp;L</th></tr></thead>
            <tbody>{(data.journal_periods || []).map((p, i) => <tr key={i}>
              <td><b>{periodLabel[s(p.period)] || s(p.period)}</b></td>
              <td>{num(p.trades)}</td><td>{winRateOf(p)}</td>
              <td>{num(p.trades) ? rOf(p.net_r) : "—"}</td>
              <td>{rOf(p.expectancy_r)}</td><td>{pfOf(p)}</td>
              <td>{fmtMoney(p.net_pnl)}</td></tr>)}</tbody></table></div>
          <p className="small muted">Weekly / Monthly / Two-Month / Lifetime — computed live from the journal; empty periods honestly read zero.</p></div>
      </div>
      <h2 style={{ marginTop: 26 }}>Engines</h2>
      {engines.length ? <div className="grid">{engines.map((e, i) => {
          const a = byEngine[s(e.engine_id)] || {};
          const row = (k: string, v: React.ReactNode) =>
            <div className="rowflex" key={k}><span>{k}</span><b>{v}</b></div>;
          return <div className="card" key={i}><h2>{s(e.engine_id)}</h2>
            <p className="small muted">{s(e.mentor_id || "—")} · strategy {s(e.strategy_version || "—")} · {s(e.execution_mode || "—")}</p>
            <p><span className="pill">{s(e.lifecycle_state || "—")}</span> <span className="pill">{s(e.development_status || "—")}</span></p>
            {row("Trades", num(a.trades))}{row("Win rate", winRateOf(a))}
            {row("Net R", num(a.trades) ? rOf(a.net_r) : "—")}
            {row("Profit factor", pfOf(a))}{row("Net P&L", fmtMoney(a.net_pnl))}</div>; })}</div>
        : <div className="card"><h3>Engines: 0 — honest zero</h3>
          <p className="muted">No validated engine exists yet. Path: mentor evidence → candidate register → deterministic spec → Mama gate → pre-registration → backtest → validation → shadow → Alex Tier C Demo approval. The first engine card appears here automatically.</p></div>}
      <h2 style={{ marginTop: 26 }}>Mentor projects</h2>
      <div className="grid">{(data.mentors || []).length
        ? (data.mentors || []).map((m, i) => {
            const jm = (data.journal_by_mentor || [])
              .find((x) => x.mentor_id === m.mentor_id) || {};
            const row = (k: string, v: React.ReactNode) =>
              <div className="rowflex" key={k}><span>{k}</span><b>{v}</b></div>;
            return <div className="card" key={i}><h2>{s(m.name || m.mentor_id)}</h2>
              {row("Status", s(m.status || "—"))}
              {row("Engines", engines.filter((e) => e.mentor_id === m.mentor_id).length)}
              {row("Journal trades · net", `${num(jm.trades)} · ${fmtMoney(jm.net_pnl)}`)}
              <p className="small"><a href="/?ui=v1#/trading">Open project →</a></p></div>; })
        : <div className="card"><h3>No mentor projects</h3></div>}</div>
      <div className="grid" style={{ marginTop: 16 }}>
        <div className="card"><h2>Backtest runs</h2>
          {runs.length ? <table className="history-table">
              <thead><tr><th>Run</th><th>Mentor</th><th>Status</th><th>Started</th></tr></thead>
              <tbody>{runs.slice(0, 10).map((r, i) => <tr key={i}>
                <td><b>{s(r.run_id)}</b><div className="small muted">{s(r.strategy_version)}</div></td>
                <td>{s(r.mentor_id || "—")}</td>
                <td><span className="pill">{s(r.status || "—")}</span></td>
                <td className="small">{fmtDate(s(r.started_at))}</td></tr>)}</tbody></table>
            : <div><h3>No backtest runs yet</h3><p className="muted">Pre-registration lock comes first — no tuning on test data, ever.</p></div>}</div>
        <div className="card"><h2>Risk / Kill-Switch</h2>
          <div className="rowflex"><span>Per-trade risk</span><b>2% of current equity</b></div>
          <div className="rowflex"><span>Kill-switch</span><b>50% portfolio drawdown</b></div>
          <div className="rowflex"><span>Demo Gate</span><b>LOCKED (Alex Tier C)</b></div>
          <div className="rowflex"><span>Goal</span><b>$500K / 6 months · net {fmtMoney(agg.net_pnl)}</b></div>
          <p className="small"><a href="/?ui=v1#/risk">Risk page →</a> · <a href="#/goal">Goal page →</a> · <a href="/?ui=v1#/finance">Finance page →</a></p></div>
      </div>
      <div className="card" style={{ marginTop: 16 }}><h2>Trading journal — recent</h2>
        {journal.length ? <div style={{ overflowX: "auto" }}><table className="history-table">
            <thead><tr><th>Instrument</th><th>Direction</th><th>Entry → Exit</th>
              <th>Net P&amp;L</th><th>R</th><th>Time</th></tr></thead>
            <tbody>{journal.map((j, i) => <tr key={i}>
              <td><b>{s(j.instrument)}</b><div className="small muted">{s(j.mentor_id || j.strategy_id)}</div></td>
              <td>{s(j.direction)}</td>
              <td>{s(j.entry_price)} → {s(j.exit_price ?? "—")}</td>
              <td><b>{fmtMoney(j.net_pnl)}</b></td>
              <td>{j.r_multiple == null ? "—" : num(j.r_multiple).toFixed(2) + "R"}</td>
              <td className="small">{fmtDate(s(j.entry_time))}</td></tr>)}</tbody></table></div>
          : <div><h3>Journal is empty for now</h3><p className="muted">Once backtests / Demo forward tests begin, every trade will land here. No invented numbers meanwhile.</p></div>}
      </div>
    </>}
  </main>;
}
