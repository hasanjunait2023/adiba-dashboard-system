import { useEffect, useMemo, useState } from "react";

// Projects route port (Phase 4). Parity target: old pageProjects —
// goal/mentor/READY/Demo stat cards, roadmap overview per mentor
// project (stage, gate verdict, task %, remaining), automated
// monitoring counts, honest empty state. Data: /api/v1/dashboard
// spaces[] + tasks[] + mentor_gates[] + engines[].
// Read-only slice: quick-dispatch, next-steps dispatch and project
// detail pages stay on the old UI. Default UI unchanged.
type Space = { space_key: string; name?: string };
type Task = { space_key?: string; status?: string; gate?: string; receipts?: number; title?: string };
type Gate = { mentor_id?: string; stage?: string; gate?: string; verdict?: string; ready_for_test?: number; updated_at?: string };
type Payload = {
  spaces?: Space[]; tasks?: Task[]; mentor_gates?: Gate[];
  engines?: unknown[]; tenant_view?: string;
  decision_requests?: Array<{ status?: string }>;
};
const STAGES = ["Intake & resource map","Transcript & evidence","Rule extraction & candidate register","Strategy spec","Pre-registration","Backtest","Shadow","Demo forward test (Tier C · Alex)","Portfolio / live (future)"];
const MATCH = [/intake|resource/,/transcript|batch|caption/,/extraction|register|pilot|rule/,/spec/,/pre-?reg|registration/,/backtest/,/shadow/,/demo|forward/,/portfolio|live/];
function mentorId(key: string): string | null {
  const m = /^mentor-0*(\d+)$/.exec(key);
  if (m) return "MENTOR-00" + m[1];
  const c = /^mentor-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(key);
  return c ? "MENTOR-" + c[1].toUpperCase().replace(/-/g, "_") : null;
}
function stageIdx(gate?: Gate): number {
  if (!gate) return -1;
  const s = String(gate.stage || gate.gate || "").toLowerCase();
  for (const i of [8,7,6,5,4,3,2,1,0]) if (MATCH[i].test(s)) return i;
  return -1;
}
export function Projects() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard?slice=projects", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: Payload) => { if (!cancelled) setData(j); })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);
  const sums = useMemo(() => {
    if (!data) return [];
    return (data.spaces ?? []).filter((s) => mentorId(s.space_key)).map((space) => {
      const mid = mentorId(space.space_key);
      const gate = (data.mentor_gates ?? []).filter((g) => g.mentor_id === mid)
        .sort((a, b) => String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")))[0];
      const tasks = (data.tasks ?? []).filter((t) => t.space_key === space.space_key);
      const done = tasks.filter((t) => t.status === "সম্পন্ন").length;
      const remaining = tasks.filter((t) => t.status !== "সম্পন্ন");
      const idx = stageIdx(gate);
      return { space, gate, idx, total: tasks.length, done,
        remaining: remaining.length,
        blocked: remaining.filter((t) => t.status === "blocked").length,
        receiptLess: remaining.filter((t) => t.gate && t.gate !== "none" &&
          ["অনুমোদন-অপেক্ষা","verification"].includes(t.status ?? "") && !(t.receipts ?? 0)).length,
        running: remaining.filter((t) => t.status === "চলছে").length,
        taskPct: tasks.length ? Math.round(done / tasks.length * 100) : null,
        roadmapPct: idx < 0 ? null : Math.round(idx / STAGES.length * 100) };
    });
  }, [data]);
  const readyTotal = sums.reduce((a, s) => a + (s.gate?.ready_for_test ?? 0), 0);
  const decisions = (data?.decision_requests ?? []).filter((r) => r.status === "pending" || r.status === "deferred").length;
  return (
    <main className="main">
      <h1>Project Development / Management</h1>
      <p className="muted">Goals, roadmaps, task lists and remaining work for every Mentor clone Engine — live from board and gate data. No invented numbers; every % shows its basis.{data?.tenant_view ? <> Tenant view: <span className="pill">{data.tenant_view}</span></> : null}</p>
      {error && <div className="card" role="alert">Could not load projects ({error}). <a href="/?ui=v1#/projects">Open in current dashboard</a></div>}
      {!data && !error && <p className="muted">Loading…</p>}
      {data && (<>
        <div className="grid">
          <div className="card"><div className="small muted">Goal</div><h2>$500K / 6 months</h2><p className="small muted">Dream: $100K/month profitable portfolio</p></div>
          <div className="card"><div className="small muted">Mentor projects</div><h2>{sums.length}</h2><p className="small muted">{sums.map((s) => s.space.name || s.space.space_key).join(" · ")} — given/cloned by Alex</p></div>
          <div className="card"><div className="small muted">READY_FOR_TEST</div><h2>{readyTotal}</h2><p className="small muted">No Demo without a validated spec</p></div>
          <div className="card"><div className="small muted">Demo Gate</div><h2>LOCKED</h2><p className="small muted">{(data.engines ?? []).length} engines · Tier C is Alex only</p></div>
        </div>
        {sums.length === 0 && <div className="card"><h2>No mentor projects in this view</h2><p className="muted">No Mentor projects in this tenant view — other tenants' data never appears here.</p></div>}
        {sums.length > 0 && (<>
          <div className="card" style={{ marginTop: 16 }}><h2>Roadmap overview</h2>
            <div className="grid">{sums.map((s) => (
              <div className="card" key={s.space.space_key}>
                <h3>{s.space.name || s.space.space_key}</h3>
                <p className="small muted">step {s.idx >= 0 ? `${s.idx + 1}/${STAGES.length}` : "?"}: <b>{s.idx >= 0 ? STAGES[s.idx] : "UNKNOWN"}</b></p>
                <span className="pill">{s.gate?.verdict ? String(s.gate.verdict).replace(/_/g, " ") : "UNKNOWN"}</span>
                <p className="small">Roadmap {s.roadmapPct == null ? "UNKNOWN" : `${s.roadmapPct}% complete`}</p>
                <div className="bar"><span style={{ width: `${s.roadmapPct ?? 0}%` }} /></div>
                <p className="small">Task {s.taskPct == null ? "—" : `${s.taskPct}% complete`} ({s.done}/{s.total}) · Running {s.running}</p>
                <div className="bar"><span style={{ width: `${s.taskPct ?? 0}%` }} /></div>
                <p className="small"><b>Remaining:</b> {s.remaining} tasks · READY_FOR_TEST: {s.gate?.ready_for_test ?? "UNKNOWN"}</p>
                <p className="small"><a href={`/?ui=v1#/project/${s.space.space_key}/overview`}>Open project page →</a></p>
              </div>))}</div>
          </div>
          <div className="card" style={{ marginTop: 16 }}><h2>Automated monitoring</h2>
            <div className="grid">
              <div className="card"><div className="small muted">Blocked tasks</div><h2>{sums.reduce((a, s) => a + s.blocked, 0)}</h2></div>
              <div className="card"><div className="small muted">Gate packs without receipt</div><h2>{sums.reduce((a, s) => a + s.receiptLess, 0)}</h2></div>
              <div className="card"><div className="small muted">Decisions waiting for Alex</div><h2>{decisions}</h2></div>
            </div>
            <p className="small muted">Final decisions stay with Adiba and Alex; Tier C is unchanged. Quick dispatch and next-steps stay in the <a href="/?ui=v1#/projects">current dashboard</a>.</p>
          </div>
        </>)}
      </>)}
    </main>
  );
}
