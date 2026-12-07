import { useEffect, useState } from "react";
import { fmtMoney, getJson, num, tenantView } from "./tenant";

// Goal route port. Parity target: old pageGoal — hero target,
// monthly cards, Operating plan tabs, Needed work, Roadmap,
// Founder's Office, Recommendations. Data: GET /api/v1/goal
// (owner/read:own; no tenant param on this endpoint — tenant view
// shown as pill, C3). Read-only slice: dispatch/discuss stay old UI.
const GOAL = { total: 500000, monthly: [83333, 83333, 83333, 83333, 83333, 83335],
  months: ["Dec 2026", "Jan 2027", "Feb 2027", "Mar 2027", "Apr 2027", "May–Jun 2027"] };
type Item = Record<string, string | number | null | undefined>;
type Payload = { goal?: Item; plan?: { today?: Item[]; weeks?: Item[]; months?: Item[] };
  tasks?: Item[]; roadmap?: Item[]; founder_office?: Item[];
  recommendations?: Item[] };
const s = (v: unknown) => (v == null ? "" : String(v));
const pill = (v: unknown) => s(v)
  ? <span className="pill">{s(v).replace(/[_-]+/g, " ")}</span> : null;
function Row({ it }: { it: Item }) {
  return <article className="card" style={{ marginBottom: 10 }}>
    <p style={{ margin: "0 0 4px" }}><b>{s(it.title || it.key || "Untitled")}</b>{" "}
      {it.priority ? <span className="pill">{s(it.priority)} priority</span> : null}{" "}
      {pill(it.status || "Planned")}</p>
    {(it.detail || it.why) ? <p className="small">{s(it.detail || it.why)}</p> : null}
    <p className="small muted">
      {it.owner_team ? <span className="pill">{s(it.owner_team)}</span> : null}{" "}
      {it.due_label ? <span className="pill">{s(it.due_label)}</span> : null}{" "}
      {it.board_task_key ? <code>{s(it.board_task_key)}</code> : null}</p>
  </article>;
}
export function Goal() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState("today");
  useEffect(() => {
    getJson<Payload>("/api/v1/goal").then(setData)
      .catch((e: Error) => setError(e.message));
  }, []);
  const G = data?.goal || {};
  const total = num(G.target_usd ?? G.total) || GOAL.total;
  const monthly = num(G.monthly_equivalent_usd ?? G.monthly) || Math.round(total / 6);
  const dream = num(G.dream_monthly_usd ?? G.dream) || 100000;
  const revenue = num(G.revenue_usd ?? G.revenue);
  const engines = num(G.engines_validated ?? G.engines);
  const gate = s(G.demo_gate || G.gate || "LOCKED");
  const periodLabel = s(G.period_label || "Dec 2026 – Jun 2027 (6 months)");
  const pct = total ? Math.max(0, Math.min(100, revenue / total * 100)) : 0;
  const plan = data?.plan || {};
  const tabs = [
    { key: "today", label: "Today", items: plan.today || [],
      empty: "No daily plan items yet",
      note: "Today's development work appears here from the morning plan. Nothing is invented meanwhile." },
    { key: "week", label: "This Week", items: plan.weeks || [],
      empty: "No weekly plan items yet",
      note: "The one-week view is generated from the monthly plan at the start of the week." },
    { key: "month", label: "This Month", items: plan.months || [],
      empty: "No monthly plan items yet",
      note: "Monthly work is generated from the total goal plan at the start of the month." }];
  const active = tabs.find((t) => t.key === tab) || tabs[0];
  const tasks = data?.tasks || [];
  const dispatchedN = tasks.filter((t) => t.board_task_key ||
    s(t.status).toLowerCase() === "dispatched").length;
  const cats: Array<[string, string]> = [["needed", "Needed work"],
    ["setup", "Setup remaining"], ["decision-prep", "Decision preparation"]];
  const now = new Date(), cur = (now.getFullYear() - 2026) * 12 + now.getMonth() - 11;
  return <main className="main">
    <h1>Goal — $500K / 6 months</h1>
    <p className="muted">{periodLabel} · operate from here: plan, dispatch, and watch the Founder's Office work toward the target. This is a measure, not a promise — real progress comes from the journal. Owner view (data not tenant-scoped): <span className="pill">owner view · {tenantView()}</span></p>
    {error && !data && <div className="card" role="alert">The goal plan could not be loaded ({error}). Showing the honest target only — no plan data is invented. <a href="/?ui=v1#/goal">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading the goal plan…</p>}
    <section className="card" aria-label="Goal target">
      <div className="small muted">Master goal · 6 months</div>
      <h2 style={{ fontSize: 32 }}>{fmtMoney(total)}</h2>
      <p className="muted">{fmtMoney(monthly)} / month · dream register {fmtMoney(dream)}/month revenue</p>
      <div className="rowflex"><span>Journal net so far (demo — not income)</span>
        <b>{fmtMoney(revenue)} <span className="muted">of {fmtMoney(total)}</span></b></div>
      <div className="bar"><span style={{ width: `${pct}%` }} /></div>
      <div className="grid" style={{ marginTop: 12 }}>
        <div className="card"><h2>{engines}</h2><p className="small muted">{G.engines_validated == null ? "Engines (total)" : "Engines validated"}</p></div>
        {G.ready_for_test != null && <div className="card"><h2>{num(G.ready_for_test)}</h2><p className="small muted">Ready for test</p></div>}
        <div className="card"><h2>{num(G.demo_trades)}</h2><p className="small muted">Demo trades</p></div>
        <div className="card"><h2>{gate}</h2><p className="small muted">Demo Gate</p></div>
      </div>
      <p className="small muted">Validated strategy → Demo → then the real-money decision. Dispatching work here never starts a trade, Demo or money movement — Tier C stays with Alex. Dispatch stays in the <a href="/?ui=v1#/goal">current dashboard</a>.</p>
    </section>
    <div className="grid" style={{ marginTop: 16 }}>{GOAL.months.map((m, i) => {
      const st = i < cur ? "Past — no journal net recorded"
        : i === cur ? "Current month · journal net " + fmtMoney(revenue) + " (demo)" : "Upcoming";
      return <div className="card" key={m}><div className="small muted">{m}{i === cur ? <> <span className="pill live">current</span></> : null}</div>
        <h2>{fmtMoney(GOAL.monthly[i])}</h2>
        <p className="small muted">Monthly target · {st}</p></div>; })}</div>
    {data && <>
      <section className="card" style={{ marginTop: 16 }} aria-label="Operating plan">
        <div className="rowflex"><h2>Operating plan</h2><span className="small muted">Monthly → Weekly → Daily</span></div>
        <div className="board-toolbar" role="tablist" aria-label="Plan period">
          {tabs.map((t) => <button key={t.key} role="tab" aria-selected={t.key === active.key}
            className={`btn${t.key === active.key ? " on" : ""}`}
            onClick={() => setTab(t.key)}>{t.label} <span className="pill">{t.items.length}</span></button>)}
        </div>
        {active.items.length ? active.items.map((it, i) => <Row key={i} it={it} />)
          : <div><h3>{active.empty}</h3><p className="muted">{active.note}</p></div>}
      </section>
      <section className="card" style={{ marginTop: 16 }} aria-label="Needed work">
        <div className="rowflex"><h2>Needed work — ready to dispatch</h2>
          <span className="small muted">{tasks.length - dispatchedN} ready · {dispatchedN} dispatched</span></div>
        <p className="small muted">One click sends the work to Adiba; she routes it through the workflow to the owner team. Dispatch is idempotent — a second click never duplicates it.</p>
        {tasks.length ? cats.map(([cat, label]) => {
          const rows = tasks.filter((t) => s(t.category || "needed") === cat);
          return rows.length ? <div key={cat}><h3>{label} <span className="pill">{rows.length}</span></h3>
            {rows.map((t, i) => <Row key={i} it={t} />)}</div> : null; })
          : <div><h3>No pre-created tasks loaded</h3>
            <p className="muted">Needed work, remaining setup and decision preparation will be listed here, each ready to dispatch.</p></div>}
      </section>
      <section className="card" style={{ marginTop: 16 }} aria-label="Roadmap">
        <div className="rowflex"><h2>Roadmap</h2><span className="small muted">Next steps to the target</span></div>
        {(data.roadmap || []).length ? (data.roadmap || []).map((r, i) =>
          <div key={i} className="stage"><span>{r.phase ? <span className="pill">{s(r.phase)}</span> : null} <b>{s(r.title || r.key || "Step")}</b> {pill(r.status)}
            {(r.description || r.detail) ? <span className="small muted"> — {s(r.description || r.detail)}</span> : null}
            {r.gate_note ? <> <span className="pill">{s(r.gate_note)}</span></> : null}</span>
            <span className="small muted">{s(r.owner_team)}</span></div>)
          : <div><h3>Roadmap not loaded yet</h3><p className="muted">The path from mentor evidence to a validated engine will step through here, phase by phase.</p></div>}
      </section>
      <section style={{ marginTop: 16 }} aria-label="Founder's Office">
        <div className="rowflex"><h2>Founder's Office</h2><span className="small muted">Who is doing what, against the target</span></div>
        {(data.founder_office || []).length
          ? <div className="grid">{(data.founder_office || []).map((f, i) =>
              <article className="card" key={i}><b>{s(f.role_name || f.role || "Founder's Office")}</b>
                {f.layer ? <div className="small muted">{s(f.layer)}</div> : null}
                <div>{pill(f.status)}</div>
                {(f.doing_now || f.work) ? <p>{s(f.doing_now || f.work)}</p> : null}
                {f.detail ? <p className="small">{s(f.detail)}</p> : null}
                <p className="small muted">{f.cadence ? <span className="pill">{s(f.cadence)}</span> : null}{" "}
                  {f.next_output ? <>Next: {s(f.next_output)}</> : null}</p></article>)}</div>
          : <div className="card"><h3>Founder's Office not loaded yet</h3><p className="muted">Who is doing what toward the target will show here, role by role.</p></div>}
      </section>
      <section className="card" style={{ marginTop: 16 }} aria-label="Recommendations">
        <div className="rowflex"><h2>Recommendations</h2><span className="small muted">Labelled by source team</span></div>
        {(data.recommendations || []).length
          ? (data.recommendations || []).map((r, i) => <article key={i} style={{ marginBottom: 10 }}>
              <b>{s(r.title || "Recommendation")}</b> {r.priority ? <span className="pill">{s(r.priority)} priority</span> : null}
              {(r.detail || r.why) ? <p className="small">{s(r.detail || r.why)}</p> : null}
              <span className="pill">{s(r.source_team || r.source || r.team || "Recommendation")}</span>
              {r.evidence ? <span className="small muted"> {s(r.evidence)}</span> : null}</article>)
          : <div><h3>No recommendations yet</h3><p className="muted">Research and Founder's Office recommendations will arrive here, labelled by source team.</p></div>}
      </section>
    </>}
  </main>;
}
