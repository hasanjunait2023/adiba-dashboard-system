import { useEffect, useState } from "react";
import { Home } from "./Home";
import { Kanban } from "./Kanban";
import { Timeline } from "./Timeline";
import { Chats } from "./Chats";
import { Decisions } from "./Decisions";
import { TaskFlow } from "./TaskFlow";
import { Projects } from "./Projects";
import { Agents } from "./Agents";

// App shell: sidebar + main. Feature flag ?ui=v2 selects this stack
// (served by api/app.py); default remains the existing dashboard.js
// until parity rows verify. Hash routing mirrors old routes: #/ home,
// #/kanban kanban; unported routes link back to the old UI (flag off).
const NAV = ["Home", "Kanban", "Timeline", "Chats", "Task Flow", "Projects", "Decisions", "Agents", "Team", "Brain"];
const NAV_KEY: Record<string, string> = { "Task Flow": "task-flow" };
const PORTED = new Set(["home", "kanban", "timeline", "chats", "decisions", "task-flow", "projects", "agents", "team"]);

function routeFromHash(): string {
  const raw = window.location.hash.replace(/^#\/?/, "").split("/")[0];
  return PORTED.has(raw) ? raw : "home";
}

export function App() {
  const [route, setRoute] = useState(routeFromHash);

  useEffect(() => {
    const onHash = () => setRoute(routeFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <div className="shell">
      <aside className="side">
        <h1>Adiba</h1>
        <nav className="nav" aria-label="Primary">
          {NAV.map((item) => {
            const key = NAV_KEY[item] ?? item.toLowerCase();
            const ported = PORTED.has(key);
            return (
              <a
                key={item}
                href={ported ? `#/${key}` : `/?ui=v1#/${key}`}
                aria-current={route === key ? "page" : undefined}
                title={ported ? undefined : "Opens in the current dashboard (not ported yet)"}
              >
                {item}
              </a>
            );
          })}
        </nav>
        <p className="muted small">
          New UI preview (?ui=v2). <a href="/?ui=v1">Back to current dashboard</a>
        </p>
      </aside>
      {route === "kanban" ? <Kanban /> : route === "timeline" ? <Timeline /> : route === "chats" ? <Chats /> : route === "decisions" ? <Decisions /> : route === "task-flow" ? <TaskFlow /> : route === "projects" ? <Projects /> : route === "agents" || route === "team" ? <Agents /> : <Home />}
    </div>
  );
}
