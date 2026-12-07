import { useEffect, useState } from "react";

// Home route port (Phase 4.2 first route). Parity target: mentor stage
// cards, Live overview, Today Focus/KPI. Data comes from the existing
// /api/v1/dashboard payload until Phase 2 slice endpoints land; failures
// render an error card instead of crashing the page (FE4 lesson).
type MentorStage = { name: string; stage: string; progress: string };
type HomeData = { mentors: MentorStage[]; live: string; focus: string[] };

const FALLBACK: HomeData = {
  mentors: [
    { name: "Inner Circle Trader (ICT) · Mentor 01", stage: "Research & analysis", progress: "100/100" },
    { name: "Rayner Teo · Mentor 02", stage: "Research & analysis", progress: "100/100" },
    { name: "The Trading Channel · Mentor 03", stage: "Research & analysis", progress: "100/100" },
  ],
  live: "Connecting…",
  focus: ["Mentor pipeline", "Gate clearance", "READY 0 · Demo LOCKED"],
};

export function Home() {
  const [data, setData] = useState<HomeData>(FALLBACK);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((payload: Record<string, unknown>) => {
        if (cancelled) return;
        const mentors = Array.isArray(payload.mentors) ? payload.mentors : [];
        setData((d) => ({
          ...d,
          live: "Live",
          mentors: mentors.length
            ? mentors.slice(0, 8).map((m) => {
                const row = (m ?? {}) as Record<string, unknown>;
                return {
                  name: String(row.name ?? row.id ?? "Mentor"),
                  stage: String(row.stage ?? "—"),
                  progress: String(row.progress ?? "—"),
                };
              })
            : d.mentors,
        }));
      })
      .catch(() => {
        if (!cancelled) setError("Live data unavailable — showing last known structure.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="main">
      <h2>Home</h2>
      <p>
        <span className={data.live === "Live" ? "pill live" : "pill"}>{data.live}</span>
      </p>
      {error ? (
        <section className="card" role="alert">
          <h2>Data unavailable</h2>
          <p className="muted">{error}</p>
        </section>
      ) : null}
      <div className="grid">
        <section className="card" aria-label="Mentor stage pipeline">
          <h2>Mentor stage pipeline</h2>
          {data.mentors.map((m) => (
            <div className="stage" key={m.name}>
              <span>{m.name}</span>
              <span className="muted">
                {m.stage} · {m.progress}
              </span>
            </div>
          ))}
        </section>
        <section className="card" aria-label="Live overview">
          <h2>Live overview</h2>
          <p className="muted">Realtime state appears here once slice endpoints land (Phase 2).</p>
        </section>
        <section className="card" aria-label="Today Focus">
          <h2>Today Focus</h2>
          {data.focus.map((f) => (
            <div className="stage" key={f}>
              <span>{f}</span>
            </div>
          ))}
        </section>
      </div>
    </main>
  );
}
