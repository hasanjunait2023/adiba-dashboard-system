import { useEffect, useState } from "react";
import { getJson, tenantParam, tenantView } from "./tenant";

// KPI route port. Parity target: old pageKpi/kpiTableHtml — period
// buttons, totals cards, Highlights, Teams/Agents tables, Recent
// scores, How to read this. Data: GET /api/v1/kpi?period=&tenant=
// (C3 tenant from URL/saved view). Read-only; refresh only.
const KPI_PERIODS = [["today", "Today"], ["week", "This week"],
  ["month", "This month"], ["all", "All time"]] as const;
type Score = { weighted_avg?: number | null; simple_avg?: number | null;
  n?: number; low_sample?: boolean; red_line_count?: number;
  dimensions?: Record<string, number | null> };
type Row = { name?: string; completed?: number; running?: number;
  stale?: number; evidence_rate?: number | null; evidence_count?: number;
  duration?: { median_seconds?: number | null; p90_seconds?: number | null };
  rework_rate?: number | null; rework_basis_n?: number; score?: Score };
type Top = { names?: string[]; completed?: number; value?: number;
  low_sample?: boolean; tie?: boolean } | null;
type Payload = { totals?: Record<string, number> & { score?: Score };
  top?: { most_work?: Top; best_score?: Top; best_quality?: Top };
  teams?: Row[]; agents?: Row[]; truncated?: boolean;
  recent_scores?: Array<Record<string, string | number | boolean | null>>;
  definitions?: Record<string, string>;
  data_quality?: Record<string, number> };
const kpiNum = (v?: number | null, d?: number) =>
  v == null || !Number.isFinite(Number(v)) ? "—"
    : d === undefined ? String(Math.round(Number(v)))
    : Number(v).toFixed(d).replace(/\.?0+$/, "");
const kpiPct = (v?: number | null) =>
  v == null ? "—" : Math.round(Number(v) * 100) + "%";
function kpiDur(sec?: number | null) {
  if (sec == null || !Number.isFinite(Number(sec))) return "—";
  const s = Number(sec);
  if (s < 90) return Math.round(s) + "s";
  if (s < 3600) return Math.round(s / 60) + "m";
  if (s < 172800) return Math.round(s / 360) / 10 + "h";
  return Math.round(s / 8640) / 10 + "d";
}
const lowBadge = (sc?: Score) => !sc?.n
  ? <span className="pill">no score yet</span>
  : sc.low_sample
    ? <span className="pill sla-warn" title="Fewer than 5 scored tasks — not a ranking">low sample · n={sc.n}</span>
    : <span className="pill live">n={sc.n}</span>;
function Table({ title, rows, empty }: { title: string; rows?: Row[]; empty: string }) {
  return <div className="card" style={{ marginTop: 16 }}><h2>{title}</h2>
    {!rows?.length ? <p className="muted">{empty}</p> : <>
      <div style={{ overflowX: "auto" }}><table className="history-table">
        <thead><tr><th>Name</th><th>Completed</th><th>Running</th>
          <th>Evidence rate</th><th>Duration median</th><th>Rework</th>
          <th>Score /100</th><th>Q / A / S / R / I</th><th>Sample</th></tr></thead>
        <tbody>{rows.map((r, i) => { const sc = r.score || {};
          const dims = ["quality", "accuracy", "speed", "rework", "improvement"]
            .map((k) => sc.dimensions?.[k] == null ? "—"
              : Number(sc.dimensions[k]).toFixed(1)).join(" / ");
          return <tr key={i}><td><b>{r.name}</b>{sc.red_line_count
              ? <> <span className="pill urgent">red line {sc.red_line_count}</span></> : null}</td>
            <td>{kpiNum(r.completed)}</td>
            <td>{kpiNum(r.running)}{r.stale ? <> <span className="pill urgent">{r.stale} stale</span></> : null}</td>
            <td>{kpiPct(r.evidence_rate)} <span className="small muted">({kpiNum(r.evidence_count)}/{kpiNum(r.completed)})</span></td>
            <td>{kpiDur(r.duration?.median_seconds)} <span className="small muted">p90 {kpiDur(r.duration?.p90_seconds)}</span></td>
            <td>{r.rework_rate == null ? "—" : <>{kpiPct(r.rework_rate)}<span className="small muted"> (n={kpiNum(r.rework_basis_n)})</span></>}</td>
            <td><b>{kpiNum(sc.weighted_avg, 1)}</b> <span className="small muted">avg {kpiNum(sc.simple_avg, 1)}</span></td>
            <td>{dims}</td><td>{lowBadge(sc)}</td></tr>; })}</tbody></table></div>
      <p className="small muted">Score = difficulty-weighted average · Q Quality 30 · A Accuracy 25 · S Speed 15 · R Rework 15 · I Improvement 15 (anchors 0–5). n&lt;5 is a low sample — shown for visibility, never a ranking.</p></>}
  </div>;
}
export function Kpi() {
  const [period, setPeriod] = useState("week");
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const load = (p: string) => {
    getJson<Payload>(`/api/v1/kpi?period=${encodeURIComponent(p)}&${tenantParam()}`)
      .then((j) => { setData(j); setError(null); setAt(Date.now()); })
      .catch((e: Error) => setError(e.message));
  };
  useEffect(() => load(period), [period]);
  const t = data?.totals || {}, sc = t.score || {}, top = data?.top || {};
  const topLine = (label: string, item: Top | undefined, fmt: (i: NonNullable<Top>) => string) =>
    item ? <p><span className="muted">{label}:</span> <b>{(item.names || []).join(", ")}</b> {fmt(item)}
      {item.low_sample ? <> <span className="pill sla-warn">low sample</span></> : null}
      {item.tie ? <> <span className="pill">tie</span></> : null}</p>
      : <p><span className="muted">{label}:</span> —</p>;
  return <main className="main">
    <h1>KPI — Team &amp; Agent Performance</h1>
    <p className="muted">Completed work, evidence, speed and Monitoring scores (rubric v1, maker–checker) — live from the board database. Unscored work is shown honestly, never counted as zero. Tenant view: <span className="pill">{tenantView()}</span></p>
    <div className="board-toolbar" role="group" aria-label="KPI period">
      {KPI_PERIODS.map(([key, label]) =>
        <button key={key} className={`btn${period === key ? " on" : ""}`}
          aria-pressed={period === key} onClick={() => setPeriod(key)}>{label}</button>)}
      <button className="btn" onClick={() => load(period)}>Refresh</button>
      {at ? <span className="small muted">updated {new Date(at).toLocaleTimeString()} · Asia/Dhaka period</span> : null}
    </div>
    {error && !data && <div className="card" role="alert">KPI data unavailable: {error}. <a href="/?ui=v1#/kpi">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Reading KPI from the board database…</p>}
    {data && <>
      {error && <div className="card"><p className="small">Refresh failed ({error}) — showing the last good data, not invented numbers.</p></div>}
      {data.truncated && <div className="card"><p className="small">Data truncated at the server limit — totals may undercount.</p></div>}
      <div className="grid">
        <div className="card"><div className="small muted">Completed (period)</div><h2>{kpiNum(t.completed)}</h2>
          <p className="small muted">scored {kpiNum(t.scored_completed)} · unscored {kpiNum(t.unscored_completed)}</p></div>
        <div className="card"><div className="small muted">Active now (running + verification)</div><h2>{kpiNum(t.running)}</h2>
          <p className="small muted">running {kpiNum(t.running_only)} · verification {kpiNum(t.verification)} · open {kpiNum(t.open)} · stale {kpiNum(t.stale)} (30m+)</p></div>
        <div className="card"><div className="small muted">Weighted score /100</div><h2>{kpiNum(sc.weighted_avg, 1)}</h2>
          <p className="small muted">{lowBadge(sc)} scored in period {kpiNum(t.scored_in_period)}</p></div>
        <div className="card"><div className="small muted">Unscored completed</div><h2>{kpiNum(t.unscored_completed)}</h2>
          <p className="small muted">Monitoring scoring queue — evidence-based, never invented</p></div>
      </div>
      <div className="card" style={{ marginTop: 16 }}><h2>Highlights</h2>
        {topLine("Most completed", top.most_work, (i) => "· " + kpiNum(i.completed) + " tasks")}
        {topLine("Best score", top.best_score, (i) => "· " + kpiNum(i.value, 1) + "/100")}
        {topLine("Best quality anchor", top.best_quality, (i) => "· " + kpiNum(i.value, 1) + "/5")}
        <p className="small muted">Highlights carry the low-sample flag while scored n is small — visibility, not a ranking or a punishment list.</p></div>
      <Table title="Teams" rows={data.teams} empty="No team activity in this period yet." />
      <Table title="Agents" rows={data.agents} empty="No named-agent activity yet — dispatch records the agent on newer tasks, so this table fills in over time." />
      <div className="card" style={{ marginTop: 16 }}><h2>Recent scores</h2>
        {(data.recent_scores || []).slice(0, 15).length
          ? (data.recent_scores || []).slice(0, 15).map((s, i) => <div key={i}>
              <p><b>{kpiNum(Number(s.total_score), 1)}/100</b> <span className="pill">{String(s.team || "—")}</span>
              {s.red_line ? <> <span className="pill urgent">red line · cap 40</span></> : null}{" "}
              <code>{String(s.task_key || "")}</code>{" "}
              <span className="small muted">Q{String(s.quality)} A{String(s.accuracy)} S{String(s.speed)} R{String(s.rework)} I{String(s.improvement)} · {String(s.difficulty || "")} · scorer {String(s.scorer || "—")}</span></p>
              {s.reason ? <p className="small">{String(s.reason)}</p> : null}
              {s.evidence ? <p className="small muted"><code>{String(s.evidence)}</code></p> : null}</div>)
          : <p className="muted">No scores recorded in this view yet.</p>}</div>
      <div className="card" style={{ marginTop: 16 }}><h2>How to read this</h2>
        {Object.entries(data.definitions || {}).map(([k, v]) =>
          <p className="small" key={k}><b>{k}:</b> {v}</p>)}
        <p className="small muted">Data quality: unknown team {kpiNum(data.data_quality?.unknown_team_tasks)} · unknown agent {kpiNum(data.data_quality?.unknown_agent_tasks)} · completed without timestamp {kpiNum(data.data_quality?.completed_without_completed_at)}. Missing data stays missing — it is never filled in.</p></div>
    </>}
  </main>;
}
