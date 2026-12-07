import { useEffect, useState } from "react";
import { fmtDate, getJson, num, tenantParam, tenantView } from "./tenant";

// Devices route port. Parity target: old pageDevices — live cards
// (peak pressure, RAM/Processor/Storage bars, running tasks, detail),
// stats row, routing rule. Data: /api/v1/dashboard?slice=devices
// + tenant (C3). Read-only; task detail stays old UI.
type Metric = Record<string, string | number | boolean | null | undefined>;
type Task = { task_key?: string; title?: string; status?: string;
  device?: string; progress_pct?: number; updated_at?: string };
type Payload = { device_metrics?: Metric[]; tasks?: Task[];
  tenant_view?: string };
const OPEN = ["পাওয়া", "planning", "অনুমোদন-অপেক্ষা", "চলছে",
  "verification", "blocked"];
const LABEL: Record<string, string> = { VM: "VM (coordination)",
  new_vps: "New VPS (heavy)", old_vps: "Old VPS (tunnel/light)",
  pc: "Local PC" };
const HINT: Record<string, string> = {
  VM: "Coordination / light only — heavy work re-routes to New VPS.",
  new_vps: "Heavy work lives here (Whisper / OCR / backtest / build).",
  old_vps: "Tunnel / relay + light always-on work.",
  pc: "Backup / vault / Windows-only — never on the critical path." };
const s = (v: unknown) => (v == null ? "" : String(v));
const fmtBytes = (v: unknown) => { const n = num(v); if (!n) return "—";
  const u = ["B", "KB", "MB", "GB", "TB"]; let i = 0, x = n;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return x.toFixed(1) + " " + u[i]; };
const ago = (iso?: unknown) => { if (!iso) return "—";
  const t = new Date(s(iso)).getTime(); if (isNaN(t)) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  return sec < 60 ? sec + "s ago" : sec < 3600
    ? Math.floor(sec / 60) + "m ago" : sec < 86400
    ? Math.floor(sec / 3600) + "h ago" : Math.floor(sec / 86400) + "d ago"; };
function pcts(m: Metric) {
  const memEff = m.mem_total
    ? Math.max(1, num(m.mem_total) - num(m.mem_balloon)) : 0;
  const memPct = memEff && m.mem_available != null
    ? Math.max(0, Math.min(100,
      Math.round((1 - num(m.mem_available) / memEff) * 100))) : null;
  const diskPct = m.disk_total && m.disk_free != null
    ? Math.max(0, Math.min(100,
      Math.round((1 - num(m.disk_free) / num(m.disk_total)) * 100))) : null;
  const cpuPct = m.cpu_pct != null
    ? Math.max(0, Math.min(100, Math.round(num(m.cpu_pct))))
    : (m.load1 != null && m.cpu_count
      ? Math.min(100, Math.round(num(m.load1) / num(m.cpu_count) * 100))
      : null);
  return { memEff, memPct, diskPct, cpuPct };
}
function Bar({ name, pct, detail }: { name: string; pct: number | null;
  detail: string }) {
  return <div style={{ marginBottom: 10 }}>
    <div className="rowflex"><b>{name}</b>
      <span>{pct == null ? "—" : pct + "%"}</span></div>
    <div className="bar"><span style={{ width: (pct || 0) + "%",
      background: pct == null ? undefined : pct >= 85 ? "#f04e4e"
        : pct >= 70 ? "#ff9f43" : "#2fbf71" }} /></div>
    <span className="small muted" title={detail}>{detail}</span></div>;
}
export function Devices() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  useEffect(() => { getJson<Payload>(
    "/api/v1/dashboard?slice=devices&" + tenantParam()).then(setData)
    .catch((e: Error) => setError(e.message)); }, []);
  const order = ["VM", "new_vps", "old_vps", "pc"];
  const metrics: Record<string, Metric> = {};
  for (const m of data?.device_metrics || []) metrics[s(m.device_key)] = m;
  const byDevice: Record<string, Task[]> = {};
  for (const t of data?.tasks || [])
    (byDevice[t.device || "unknown"] ||= []).push(t);
  const online = order.filter((k) => metrics[k] && metrics[k].online);
  let busiest: { label: string; peak: number } | null = null;
  let totalAvail = 0, totalRunning = 0;
  for (const k of order) {
    totalRunning += (byDevice[k] || [])
      .filter((t) => t.status === "চলছে").length;
    const m = metrics[k]; if (!m || !m.online) continue;
    const p = pcts(m);
    const peak = p.memPct == null && p.cpuPct == null ? null
      : Math.max(p.memPct || 0, p.cpuPct || 0);
    if (peak != null && (!busiest || peak > busiest.peak))
      busiest = { label: s(m.label), peak };
    totalAvail += num(m.mem_available);
  }
  const taskList = (rows: Task[]) => <ul className="done-list">
    {rows.map((t, i) => <li key={t.task_key || i}>
      <a href={"/?ui=v1#/kanban"} title={t.title}>{t.title}</a>{" "}
      <span className="small muted">
        {t.progress_pct == null ? "" : t.progress_pct + "%"}</span></li>)}
    </ul>;
  const card = (key: string) => {
    const m = metrics[key]; const tasks = byDevice[key] || [];
    const running = tasks.filter((t) => t.status === "চলছে");
    const open = tasks.filter((t) => OPEN.includes(t.status || ""));
    const expanded = detail === key;
    const more = <button className="btn" aria-expanded={expanded}
      aria-label={(s(m?.label) || LABEL[key]) + " — "
        + (expanded ? "hide" : "show") + " detail"}
      onClick={() => setDetail(expanded ? null : key)}>
      {expanded ? "Less" : "Detail"}</button>;
    const foot = <div className="rowflex">
      <span className="small muted">Board running <b>{running.length}</b>
        {" "}· open <b>{open.length}</b></span>{more}</div>;
    if (!m) return <article className="card" key={key}>
      <div className="rowflex"><h2>{LABEL[key] || key}</h2>
        <span className="pill">UNKNOWN</span></div>
      <p className="small muted">No metrics yet</p>
      <p className="small muted">Collector has not reported this device
        yet — no invented numbers. It appears here automatically.</p>
      {foot}{expanded && <p className="small muted">{HINT[key]}</p>}
      </article>;
    const stale = !!m.checked_at
      && Date.now() - new Date(s(m.checked_at)).getTime() > 180000;
    const status = m.online ? (stale ? "STALE" : "LIVE") : "OFFLINE";
    const head = <div className="rowflex"><div>
      <h2 title={s(m.label)}>{s(m.label)}</h2>
      <span className="small muted">{s(m.role)}
        {m.hostname ? " · " + s(m.hostname) : ""}</span></div>
      <span className={"pill" + (m.online && !stale ? " live" : "")}>
        {status}</span></div>;
    if (!m.online) return <article className="card" key={key}>{head}
      <p className="small">Device unreachable at last check
        ({ago(m.checked_at)}). {s(m.note)} — no invented numbers;
        it will reappear here automatically when it is back.</p>
      {foot}{expanded && <div><p className="small muted">{HINT[key]}</p>
        {running.length ? taskList(running)
          : <p className="small muted">Nothing running on this device.</p>}
        </div>}</article>;
    const p = pcts(m);
    const peak = p.memPct == null && p.cpuPct == null ? null
      : Math.max(p.memPct || 0, p.cpuPct || 0);
    const [pLabel] = peak == null ? ["Unknown"] : peak >= 85
      ? ["High pressure"] : peak >= 70 ? ["Busy"] : ["Comfortable"];
    const peakSub = [p.memPct == null ? null : "RAM " + p.memPct + "%",
      p.cpuPct == null ? null : "CPU " + p.cpuPct + "%",
      p.diskPct == null ? null : "Storage " + p.diskPct + "%"]
      .filter(Boolean).join(" · ") || "metrics not reported yet";
    const uptime = m.uptime_s
      ? Math.floor(num(m.uptime_s) / 3600) + "h "
        + Math.floor(num(m.uptime_s) % 3600 / 60) + "m" : "—";
    return <article className="card" key={key}>{head}
      <div className="rowflex" style={{ margin: "10px 0" }}>
        <span style={{ fontSize: 30, fontWeight: 700 }}>
          {peak == null ? "—" : peak + "%"}</span>
        <span><span className="small muted">peak pressure now</span><br />
          <span className="small" title={peakSub}>{peakSub}</span></span>
        <span className="pill">{pLabel}</span></div>
      <Bar name="RAM" pct={p.memPct}
        detail={`available ${fmtBytes(m.mem_available)} / ${fmtBytes(p.memEff)} effective${m.mem_balloon ? " · balloon " + fmtBytes(m.mem_balloon) : ""}`} />
      <Bar name="Processor" pct={p.cpuPct} detail={m.cpu_pct != null
        ? `${m.cpu_count || "—"} cores · CPU load now`
        : m.load1 != null
          ? `${m.cpu_count || "—"} cores · load ${m.load1} / ${m.load5} / ${m.load15}`
          : `${m.cpu_count || "—"} cores · processor load not reported`} />
      <Bar name="Storage" pct={p.diskPct}
        detail={`free ${fmtBytes(m.disk_free)} / ${fmtBytes(m.disk_total)}`} />
      {running.length > 0 && taskList(running.slice(0, 3))}
      {running.length > 3 && <p className="small muted">
        +{running.length - 3} more running — open Detail</p>}
      {expanded && <div>
        <div className="rowflex"><span>RAM available</span>
          <b>{fmtBytes(m.mem_available)} / {fmtBytes(p.memEff)} effective</b></div>
        {!!m.mem_balloon && <div className="rowflex">
          <span>Host-reclaimed (balloon)</span>
          <b>{fmtBytes(m.mem_balloon)} of {fmtBytes(m.mem_total)} — not our processes</b></div>}
        <div className="rowflex"><span>Processor</span>
          <b>{m.cpu_count || "—"} cores{m.cpu_pct != null
            ? " · CPU " + Math.round(num(m.cpu_pct)) + "% now" : ""}</b></div>
        {m.load1 != null && <div className="rowflex"><span>Load average</span>
          <b>1m {s(m.load1)} · 5m {s(m.load5)} · 15m {s(m.load15)}</b></div>}
        <div className="rowflex"><span>Storage free</span>
          <b>{fmtBytes(m.disk_free)} / {fmtBytes(m.disk_total)}</b></div>
        <div className="rowflex"><span>Uptime</span><b>{uptime}</b></div>
        <div className="rowflex"><span>Last check</span>
          <b>{ago(m.checked_at)}{m.checked_at
            ? " · " + fmtDate(s(m.checked_at)) : ""}</b></div>
        <p className="small muted">{HINT[key]}</p>
        {running.length
          ? <><p className="small">Running now ({running.length})</p>
              {taskList(running)}</>
          : <p className="small muted">Nothing running on this device right now.</p>}
      </div>}
      <div className="rowflex"><span className="small muted">
        Uptime {uptime} · checked {ago(m.checked_at)} · running{" "}
        <b>{running.length}</b> / open <b>{open.length}</b></span>{more}</div>
    </article>;
  };
  const stat = (label: string, value: string, sub: string) =>
    <div className="card"><span className="small muted">{label}</span>
      <h2 title={value}>{value}</h2>
      <span className="small muted" title={sub}>{sub}</span></div>;
  return <main className="main">
    <h1>Devices — Live Compute</h1>
    <p className="muted">{online.length}/4 devices live · calm real-time RAM,
      processor, storage and pressure · collector checks every ~2 minutes ·
      click a card for detail. Tenant view:{" "}
      <span className="pill">{data?.tenant_view || tenantView()}</span></p>
    {error && <div className="card" role="alert">
      Could not load device data ({error}).{" "}
      <a href="/?ui=v1#/devices">Open in current dashboard</a></div>}
    {!data && !error && <p className="muted">Loading…</p>}
    {data && <>
      <div className="grid">
        {stat("Live devices", online.length + " / 4",
          online.length === 4 ? "all reporting"
            : "offline stays honest, never invented")}
        {stat("Busiest now", busiest ? busiest.label : "—",
          busiest ? busiest.peak + "% peak pressure" : "no live metrics yet")}
        {stat("RAM available", totalAvail ? fmtBytes(totalAvail) : "—",
          "across live devices")}
        {stat("Running on devices", String(totalRunning),
          "running board tasks")}
      </div>
      <div className="grid" style={{ marginTop: 16 }}>{order.map(card)}</div>
      <div className="card" style={{ marginTop: 16 }}><h2>Routing rule</h2>
        <p className="small">Heavy work (Whisper / OCR / backtest / build) →{" "}
          <b>New VPS</b>. VM is coordination/light only — its RAM guard never
          stops the whole system, work re-routes. Local PC =
          backup/vault/Windows-only, never on the critical path. Old VPS =
          tunnel/relay + light always-on.</p></div>
    </>}
  </main>;
}
