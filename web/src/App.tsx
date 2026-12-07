import { useEffect, useState } from "react";
import { Home } from "./Home";
import { Kanban } from "./Kanban";
import { Timeline } from "./Timeline";
import { Chats } from "./Chats";
import { Decisions } from "./Decisions";
import { TaskFlow } from "./TaskFlow";
import { Projects } from "./Projects";
import { Agents } from "./Agents";
import { Kpi } from "./Kpi";
import { Goal } from "./Goal";
import { Trading } from "./Trading";
import { Org } from "./Org";
import { NextMoves } from "./NextMoves";
import { VoiceCalls } from "./VoiceCalls";
import { Brain } from "./Brain";
import { Devices } from "./Devices";
import { Finance } from "./Finance";
import { Risk } from "./Risk";

// App shell: sidebar + main. Feature flag ?ui=v2 selects this stack
// (served by api/app.py); default remains the existing dashboard.js
// until parity rows verify. Hash routing mirrors old routes: #/ home,
// #/kanban kanban; unported routes link back to the old UI (flag off).
const NAV = ["Home", "Kanban", "Timeline", "Chats", "Task Flow", "Projects", "Decisions", "Agents", "Team", "KPI", "Goal", "Trading", "Org", "Next Moves", "Voice Calls", "Brain", "Devices", "Finance", "Risk"];
const NAV_KEY: Record<string, string> = { "Task Flow": "task-flow", "Next Moves": "next-moves", "Voice Calls": "voice-calls" };
const PORTED = new Set(["home", "kanban", "timeline", "chats", "decisions", "task-flow", "projects", "agents", "team", "kpi", "goal", "trading", "org", "next-moves", "voice-calls", "brain", "devices", "finance", "risk"]);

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
      {route === "kanban" ? <Kanban /> : route === "timeline" ? <Timeline /> : route === "chats" ? <Chats /> : route === "decisions" ? <Decisions /> : route === "task-flow" ? <TaskFlow /> : route === "projects" ? <Projects /> : route === "agents" || route === "team" ? <Agents />
        : route === "kpi" ? <Kpi /> : route === "goal" ? <Goal />
        : route === "trading" ? <Trading /> : route === "org" ? <Org />
        : route === "next-moves" ? <NextMoves />
        : route === "voice-calls" ? <VoiceCalls />
        : route === "brain" ? <Brain /> : route === "devices" ? <Devices />
        : route === "finance" ? <Finance /> : route === "risk" ? <Risk />
        : <Home />}
    </div>
  );
}
