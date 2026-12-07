import { Home } from "./Home";

// App shell: sidebar + main. Feature flag ?ui=v2 selects this stack;
// default remains the existing dashboard.js until parity rows verify.
const NAV = ["Home", "Kanban", "Timeline", "Mentors", "Decisions", "Agents", "Brain"];

export function App() {
  return (
    <div className="shell">
      <aside className="side">
        <h1>Adiba</h1>
        <nav className="nav" aria-label="Primary">
          {NAV.map((item) => (
            <a key={item} href={item === "Home" ? "#/" : `#/${item.toLowerCase()}`} aria-current={item === "Home" ? "page" : undefined}>
              {item}
            </a>
          ))}
        </nav>
      </aside>
      <Home />
    </div>
  );
}
