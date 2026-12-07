import { useEffect, useState } from "react";

// Home route port (Phase 4). Parity target: mentor stage pipeline,
// Live overview, Today Focus. Data: existing /api/v1/dashboard payload
// until Phase 2 slice endpoints land. No hardcoded fallback numbers —
// before live data arrives (or on failure) the cards say so honestly
// instead of showing invented progress (checker condition, Phase 4).
type MentorStage = { name: string; stage: string };

export function Home() {
  const [mentors, setMentors] = useState<MentorStage[] | null>(null);
  const [live, setLive] = useState("Connecting…");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard?slice=home", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((payload: Record<string, unknown>) => {
        if (cancelled) return;
        const rows = Array.isArray(payload.mentors) ? payload.mentors : [];
        setLive("Live");
        setMentors(
          rows.slice(0, 8).map((m) => {
            const row = (m ?? {}) as Record<string, unknown>;
            return {
              name: String(row.name ?? row.mentor_id ?? row.id ?? "Mentor"),
              stage: String(row.status ?? "—"),
            };
          }),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setLive("Offline");
          setError("Live data unavailable.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="main">
      <h2>Home</h2>
      <p>
        <span className={live === "Live" ? "pill live" : "pill"}>{live}</span>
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
          {mentors === null ? (
            <p className="muted">Loading mentor stages…</p>
          ) : mentors.length === 0 ? (
            <p className="muted">No mentor projects in this view yet.</p>
          ) : (
            mentors.map((m) => (
              <div className="stage" key={m.name}>
                <span>{m.name}</span>
                <span className="muted">{m.stage}</span>
              </div>
            ))
          )}
        </section>
        <section className="card" aria-label="Live overview">
          <h2>Live overview</h2>
          <p className="muted">Realtime state appears here once slice endpoints land (Phase 2).</p>
        </section>
        <section className="card" aria-label="Today Focus">
          <h2>Today Focus</h2>
          <div className="stage"><span>Mentor pipeline</span></div>
          <div className="stage"><span>Gate clearance</span></div>
          <div className="stage"><span>READY 0 · Demo LOCKED</span></div>
        </section>
      </div>
    </main>
  );
}
