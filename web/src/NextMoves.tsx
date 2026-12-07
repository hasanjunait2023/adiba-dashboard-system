import { useEffect, useState } from "react";
import { fmtDate, getJson, tenantView } from "./tenant";

// Next Moves route port. Parity target: old pageNextMoves/nmCardHtml
// — Founder/Mentor scope toggle, pool line, cards (Why now /
// Expected outcome / gate / score), Completed section.
// Data: GET /api/v1/next-moves?scope=founder|mentor (owner only;
// no tenant param — tenant view pill, C3). Read-only slice:
// dispatch/tick/complete stay on the old UI. No fixture cards:
// API failure is shown honestly, never sample data as live.
type Card = Record<string, string | number | null | undefined>;
type Payload = { active?: Card[]; items?: Card[]; cards?: Card[];
  completed?: Card[]; dispatched?: Card[]; pool?: number | Card;
  pool_count?: number; target?: number; pool_low?: boolean };
const s = (v: unknown) => (v == null ? "" : String(v));
const NM_CATEGORY: Record<string, string> = { mentor: "Mentor",
  strategy: "Strategy", system: "System",
  "ai-capability": "AI capability", founder: "Founder" };
function nmTime(min: unknown) {
  const m = Number(min);
  if (!Number.isFinite(m) || m <= 0) return "time not set";
  if (m < 60) return Math.round(m) + " min";
  const h = Math.floor(m / 60), r = Math.round(m % 60);
  return r ? h + " h " + r + " min" : h + " h";
}
const gateBadge = (gate: unknown) => {
  const g = s(gate || "none").toLowerCase();
  if (g === "mama") return <span className="pill">Mama gate</span>;
  if (["alex_tier_c", "tier_c", "alex"].includes(g))
    return <span className="pill urgent">Alex Tier C</span>;
  return <span className="pill">No gate</span>;
};
function MoveCard({ c, mentor }: { c: Card; mentor: boolean }) {
  const st = s(c.status || "active").toLowerCase();
  const tierC = ["alex_tier_c", "tier_c", "alex"]
    .includes(s(c.gate).toLowerCase());
  const cat = NM_CATEGORY[s(c.category).toLowerCase()] || s(c.category) || "Move";
  return <article className="card">
    <p style={{ margin: "0 0 6px" }}><span className="pill">{cat}</span> {gateBadge(c.gate)}{" "}
      {mentor && c.mentor_project ? <span className="pill">{s(c.mentor_project)}</span> : null}{" "}
      {mentor && c.validation_status === "verified_ready"
        ? <span className="pill live">Verified ready</span> : null}{" "}
      {c.score != null ? <span className="small muted" title="Research score">Score {s(c.score)}</span> : null}</p>
    <h2>{s(c.title || "Untitled move")}</h2>
    <p className="small muted" style={{ margin: "8px 0 2px" }}>Why now</p>
    <p style={{ margin: 0 }}>{s(c.why_now || c.why || "Not recorded yet")}</p>
    <p className="small muted" style={{ margin: "8px 0 2px" }}>Expected outcome</p>
    <p style={{ margin: 0 }}>{s(c.expected_outcome || c.outcome || "Not recorded yet")}</p>
    {mentor && <>
      <p className="small muted" style={{ margin: "8px 0 2px" }}>Roadmap stage · validation basis</p>
      <p style={{ margin: 0 }}><b>{s(c.roadmap_stage || "Roadmap stage not recorded")}</b> — {s(c.validation_basis || "Validation basis not recorded")}</p>
      <p className="small">{s(c.goal_link || "Goal link not recorded")}</p></>}
    <p className="small"><b>{s(c.owner_team || c.team || "team not set")}</b> ·{" "}
      <b>{nmTime(c.expected_minutes ?? c.minutes)}</b>
      {c.difficulty ? " · " + s(c.difficulty) : ""}{" "}
      {st === "dispatched"
        ? <span className="pill live">Dispatched{c.board_task_key ? " · " + s(c.board_task_key) : ""}</span>
        : st === "ticked" ? <span className="pill sla-warn">Ticked</span> : null}</p>
    {c.source_basis ? <p className="small muted">Source: {s(c.source_basis)}</p> : null}
    {tierC && <p className="small">Tier C: dispatch sends this for your approval / preparation only — no trade, Demo, money or account action starts without your explicit approval.</p>}
  </article>;
}
export function NextMoves() {
  const [scope, setScope] = useState("founder");
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const load = (sc: string) => {
    getJson<Payload>("/api/v1/next-moves?scope=" + encodeURIComponent(sc))
      .then((j) => { setData(j); setError(null); setAt(Date.now()); })
      .catch((e: Error) => setError(e.message));
  };
  useEffect(() => { setData(null); load(scope); }, [scope]);
  const mentor = scope === "mentor";
  const all = data?.active || data?.items || data?.cards || [];
  const active = all.filter((c) => !["completed", "archived", "pool"]
    .includes(s(c.status || "active").toLowerCase()));
  const completed = data?.completed || all.filter((c) =>
    s(c.status).toLowerCase() === "completed");
  const dispatched = data?.dispatched || [];
  const target = Number(data?.target) || 15;
  const poolRaw = data?.pool_count ?? (typeof data?.pool === "number" ? data.pool : null);
  const poolLine = !data ? "pool status loading…"
    : poolRaw != null
      ? `research pool: ${poolRaw} card${poolRaw === 1 ? "" : "s"} ready · refill keeps ${target} active`
        + ((data.pool_low || poolRaw < 10) ? " · pool low — research refill needed" : "")
      : `pool status not reported by the API yet · refill target ${target} active`;
  const doneRow = (c: Card, label: string, when: unknown) =>
    <div className="stage" key={s(c.card_key || c.key || c.title)}>
      <span><b>{s(c.title || "Untitled move")}</b>{" "}
        <span className="small muted">{label} · {NM_CATEGORY[s(c.category).toLowerCase()] || s(c.category) || "Move"} · {s(c.owner_team || c.team || "team not set")}{c.board_task_key ? " · " + s(c.board_task_key) : ""}</span></span>
      <span className="small muted">{when ? fmtDate(s(when)) : ""}</span></div>;
  return <main className="main">
    <div className="rowflex"><div>
      <h1>Founder Next Moves</h1>
      <p className="muted">{mentor
        ? "15 verified-ready mentor project plans, always ready — dispatch one or several together. Verified-ready means the plan, gate and roadmap state are checked; it does not claim a validated or profitable strategy."
        : "15 researched next moves, always ready — dispatch one, or tick it on call with Adiba. A completed move is replaced from the research pool."}
        {" "}Owner view (data not tenant-scoped): <span className="pill">owner view · {tenantView()}</span></p>
      <div className="board-toolbar" role="tablist" aria-label="Next moves scope">
        <button role="tab" aria-selected={!mentor}
          className={`btn${mentor ? "" : " on"}`}
          onClick={() => setScope("founder")}>Founder Moves</button>
        <button role="tab" aria-selected={mentor}
          className={`btn${mentor ? " on" : ""}`}
          onClick={() => setScope("mentor")}>Mentor Projects</button>
      </div></div>
      <div><span className="pill" title="Active cards / target">{data ? active.length : "—"} / {target} active</span>{" "}
        {at ? <span className="small muted">updated {new Date(at).toLocaleTimeString()}</span> : null}{" "}
        <button className="btn" onClick={() => load(scope)}>Refresh</button></div></div>
    <p className="small">{poolLine}</p>
    <p className="small muted">Dispatch, tick and complete stay in the <a href="/?ui=v1#/next-moves">current dashboard</a>.</p>
    {error && <div className="card" role="alert">Next-moves API did not answer ({error}) — no filler or fixture cards are shown as live. <a href="/?ui=v1#/next-moves">Open in current dashboard</a></div>}
    {!data && !error && <div className="card"><h3>Reading your next moves…</h3>
      <p className="muted">Loading the 15 active cards from the Founder's Office research pool.</p></div>}
    {data && <>
      {active.length < target && <div className="card" role="status">Only {active.length} of {target} cards are active right now — refill from the research pool is pending. No filler cards are invented to hide the gap.</div>}
      {active.length
        ? <div className="grid" style={{ marginTop: 16 }}>
            {active.map((c, i) => <MoveCard key={s(c.card_key || c.key || i)} c={c} mentor={mentor} />)}</div>
        : <div className="card"><h3>No active next moves yet</h3>
            <p className="muted">The research pool has not seeded cards yet. Once seeded, 15 active cards stay ready here at all times.</p></div>}
      <section style={{ marginTop: 20 }} aria-label="Completed next moves">
        <h2>Completed <span className="muted">({completed.length})</span></h2>
        {dispatched.map((c) => doneRow(c, "Dispatched", c.acted_at))}
        {completed.length ? completed.map((c) => doneRow(c, "Completed", c.completed_at))
          : <p className="small muted">Nothing completed yet — finished moves land here and the pool refills the grid to {target}.</p>}
      </section>
    </>}
  </main>;
}
