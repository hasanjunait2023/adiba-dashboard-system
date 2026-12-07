import { useEffect, useMemo, useState } from "react";
import { fmtDate, getJson, num, tenantParam, tenantView } from "./tenant";

// Brain route port. Parity target: old pageBrain — Obsidian graph,
// search, section chips, node detail, counts footer. Data:
// GET /api/v1/brain?tenant= (C3 tenant param; personal/decision
// folders excluded server-side). Read-only slice: pan/pinch/node
// drag stay in the current dashboard; zoom buttons + click detail
// ported. Layout is deterministic (section ring + seeded offset)
// so refresh never jumps.
type Node = { id: string; title?: string; section?: string;
  tags?: string[]; excerpt?: string; words?: number; updated?: string;
  author?: string; degree?: number; moc?: boolean; ghost?: boolean;
  status?: string };
type Edge = { source: string; target: string; kind?: string };
type Payload = { nodes?: Node[]; edges?: Edge[]; sections?: string[];
  commit?: string; commit_short?: string; commit_time?: string;
  counts?: { notes?: number; wikilinks?: number; structural?: number;
    ghosts?: number; excluded?: { folder?: number; secret?: number;
      links?: number } } };
const COLORS = ["#3d9bdc", "#7c5cff", "#2fbf71", "#f06292", "#ff9f43",
  "#22b8a6", "#f5b301", "#5b8cff", "#b18cff", "#8fd0a8", "#f0a37c"];
const hash = (s: string) => { let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
export function Brain() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const load = () => { setError(null);
    getJson<Payload>("/api/v1/brain?" + tenantParam())
      .then((j) => { // FE4 guard: broken shape must not crash page
        if (!Array.isArray(j.nodes)) j.nodes = [];
        if (!Array.isArray(j.edges)) j.edges = [];
        if (!Array.isArray(j.sections)) j.sections = [];
        if (!j.counts || typeof j.counts !== "object") j.counts = {};
        if (!j.counts.excluded) j.counts.excluded = {};
        setData(j); })
      .catch((e: Error) => setError(e.message)); };
  useEffect(load, []);
  const sections = data?.sections || [];
  const color = (sec?: string) =>
    COLORS[Math.max(0, sections.indexOf(sec || "")) % COLORS.length];
  const nodes = useMemo(() => (data?.nodes || [])
    .filter((n) => n && !hidden.has(n.section || "")), [data, hidden]);
  const pos = useMemo(() => {
    const secs = sections.filter((s) => s !== "Unresolved");
    const centre: Record<string, { x: number; y: number }> = {};
    secs.forEach((s, i) => { const a = i / Math.max(1, secs.length)
      * Math.PI * 2 - Math.PI / 2;
      centre[s] = { x: Math.cos(a) * 340, y: Math.sin(a) * 260 }; });
    centre.Root = { x: 0, y: 0 }; centre.Unresolved = { x: 430, y: 300 };
    const out: Record<string, { x: number; y: number }> = {};
    for (const n of data?.nodes || []) { const c = centre[n.section || ""]
      || { x: 0, y: 0 }; const a = hash(n.id) * Math.PI * 2;
      const r = 30 + hash(n.id + "#r") * 110;
      out[n.id] = { x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }; }
    return out; }, [data, sections]);
  const q = search.trim().toLowerCase();
  const matches = q ? new Set(nodes.filter((n) =>
    ((n.title || "") + " " + n.id + " " + (n.section || "") + " "
      + (n.tags || []).join(" ") + " " + (n.excerpt || ""))
      .toLowerCase().includes(q)).map((n) => n.id)) : null;
  const visible = new Set(nodes.map((n) => n.id));
  const edges = (data?.edges || []).filter(
    (e) => visible.has(e.source) && visible.has(e.target));
  const sel = (data?.nodes || []).find((n) => n.id === selected);
  const c = data?.counts || {}; const ex = c.excluded || {};
  const radius = (n: Node) => n.moc ? 13 : Math.min(11, 6 + num(n.degree) * 0.7);
  return <main className="main">
    <h1>Brain — Second Brain</h1>
    <p className="muted">Obsidian second brain, synced live — every note a
      node, every wikilink an edge. Personal (<b>01-Alex</b>) and decision
      (<b>06-Decisions</b>) folders are never shown here. Tenant view:{" "}
      <span className="pill">{tenantView()}</span></p>
    {error && !data && <div className="card" role="alert">
      <h2>Sync mirror not ready</h2>
      <p className="muted">Brain vault mirror is not reachable yet ({error})
        — the graph will appear once the sync mirror is live.</p>
      <button className="btn" onClick={load}>Try again</button>{" "}
      <a href="/?ui=v1#/brain">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading the vault…</p>}
    {data && <>
      <div className="board-toolbar">
        <input className="search-input" style={{ maxWidth: 360, marginBottom: 0 }}
          type="search" placeholder="Search notes, tags, text…"
          aria-label="Search brain notes" value={search}
          onChange={(e) => setSearch(e.target.value)} />
        <span className="pill live" title={"Vault commit " + (data.commit || "")}>
          Synced · {data.commit_short || "—"} · {fmtDate(data.commit_time)}</span>
        <button className="btn" onClick={load}>Refresh</button>
        <button className="btn" aria-label="Zoom out"
          onClick={() => setZoom((z) => Math.max(0.16, z / 1.3))}>−</button>
        <span className="small muted">{Math.round(zoom * 100)}%</span>
        <button className="btn" aria-label="Zoom in"
          onClick={() => setZoom((z) => Math.min(2.6, z * 1.3))}>+</button>
        <button className="btn" onClick={() => setZoom(1)}>Fit</button>
      </div>
      {matches && <p className="small">{matches.size} match
        {matches.size === 1 ? "" : "es"}: {nodes
          .filter((n) => matches.has(n.id)).slice(0, 8).map((n) =>
          <button key={n.id} className="btn" style={{ marginRight: 6 }}
            onClick={() => setSelected(n.id)}>{n.title || n.id}</button>)}
        {matches.size > 8
          ? <span className="muted">+{matches.size - 8} more — zoom the graph</span>
          : null}</p>}
      <p>{sections.map((s) => { const off = hidden.has(s);
        const count = (data.nodes || []).filter((n) => n.section === s).length;
        return <button key={s} className={"btn" + (off ? "" : " on")}
          style={{ margin: "0 6px 8px 0" }} aria-pressed={!off}
          onClick={() => setHidden((h) => { const next = new Set(h);
            if (off) next.delete(s); else next.add(s); return next; })}>
          <span aria-hidden="true" style={{ color: color(s) }}>● </span>
          {s} · {count}</button>; })}</p>
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <svg viewBox="-560 -420 1120 840" style={{ width: "100%", height: 560,
          display: "block" }} role="img"
          aria-label="Brain graph. Click a note for details.">
          <g transform={`scale(${zoom})`}>
            {edges.map((e, i) => { const a = pos[e.source], b = pos[e.target];
              if (!a || !b) return null;
              const dim = matches && !matches.has(e.source)
                && !matches.has(e.target);
              const hot = selected
                && (e.source === selected || e.target === selected);
              return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                stroke={hot ? "var(--accent)" : "currentColor"}
                opacity={dim ? 0.08 : hot ? 0.9 : 0.25}
                strokeDasharray={e.kind === "structural" ? "4 4" : undefined} />; })}
            {nodes.map((n) => { const p = pos[n.id]; if (!p) return null;
              const dim = matches && !matches.has(n.id);
              const show = n.moc || selected === n.id
                || (matches && matches.has(n.id)) || zoom >= 0.62;
              return <g key={n.id} transform={`translate(${p.x} ${p.y})`}
                opacity={dim ? 0.25 : 1} tabIndex={0} role="button"
                aria-label={n.title || n.id} style={{ cursor: "pointer" }}
                onClick={() => setSelected(n.id)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ")
                  setSelected(n.id); }}>
                <circle r={radius(n)} fill={color(n.section)} />
                {show && <text y={radius(n) + 15} textAnchor="middle"
                  fill="currentColor" fontSize="12">{n.title || n.id}</text>}
              </g>; })}
          </g>
        </svg>
      </div>
      <p className="small muted">Click a note for details · drag pan / pinch
        zoom stays in the <a href="/?ui=v1#/brain">current dashboard</a>.</p>
      {sel && <aside className="card" aria-label="Note details"
        style={{ marginTop: 16 }}>
        <div className="rowflex"><span className="small muted">
          <span aria-hidden="true" style={{ color: color(sel.section) }}>● </span>
          {sel.section}{sel.ghost ? " · unresolved" : ""}</span>
          <button className="btn" aria-label="Close details"
            onClick={() => setSelected(null)}>×</button></div>
        <h2>{sel.title || sel.id}</h2>
        <p className="small muted">{sel.ghost ? "(no file yet)" : sel.id}</p>
        {sel.status && <p><span className="pill">{sel.status}</span></p>}
        {(sel.tags || []).length > 0 && <p>{(sel.tags || []).map((t) =>
          <span key={t} className="pill" style={{ marginRight: 6 }}>#{t}</span>)}</p>}
        <p>{sel.excerpt || ""}</p>
        <p className="small muted">{num(sel.words)} words
          {sel.updated ? " · updated " + sel.updated : ""}
          {sel.author ? " · " + sel.author : ""} · {num(sel.degree)} connections</p>
        {[["Links to", edges.filter((e) => e.source === sel.id)
            .map((e) => e.target)],
          ["Linked from", edges.filter((e) => e.target === sel.id)
            .map((e) => e.source)]].map(([label, ids]) =>
          (ids as string[]).length ? <div key={label as string}>
            <h3>{label}</h3><p>{(ids as string[]).map((id) => {
              const other = (data.nodes || []).find((n) => n.id === id);
              return other ? <button key={id} className="btn"
                style={{ margin: "0 6px 6px 0" }}
                onClick={() => setSelected(id)}>{other.title || id}</button>
                : null; })}</p></div> : null)}
      </aside>}
      <p className="small muted">{num(c.notes)} notes · {num(c.wikilinks)} wikilinks
        · {num(c.structural)} structural links (section map → note, dashed) ·
        {" "}{num(c.ghosts)} unresolved · excluded: {num(ex.folder)} folder
        notes, {num(ex.secret)} secret-like, {num(ex.links)} links into
        excluded folders. PC sync runs every 10 minutes, so a note written
        on the PC can take up to ~10 minutes to appear.</p>
    </>}
  </main>;
}
