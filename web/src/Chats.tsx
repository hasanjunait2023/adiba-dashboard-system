import { useEffect, useMemo, useState } from "react";

// Chats route port (Phase 4, after Timeline). Parity target: old
// pageChats — thread list with unread badge, selected thread
// messages (oldest→newest, me/them by direction, sender · date ·
// status meta), empty states. Data: existing /api/v1/dashboard
// payload chat_threads[] + chat_messages[] (tenant-matched filter,
// same as old chatMsgs). Read-only slice: sending, voice and
// mark-read stay on the old UI until their parity rows verify;
// default UI unchanged.
type Thread = {
  thread_key?: string;
  tenant_id?: string;
  agent_name?: string;
  name?: string;
  unread_count?: number;
  pending_count?: number;
};
type Message = {
  id?: string | number;
  thread_key?: string;
  tenant_id?: string;
  direction?: string;
  body?: string;
  status?: string;
  created_at?: string;
};

const agentName = (t: Thread) => t.agent_name || t.thread_key || "Agent";
const threadName = (t: Thread) => t.name || agentName(t);

export function Chats() {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/v1/dashboard?slice=chats", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((payload: Record<string, unknown>) => {
        if (cancelled) return;
        const ts = Array.isArray(payload.chat_threads) ? (payload.chat_threads as Thread[]) : [];
        setThreads(ts);
        setMessages(Array.isArray(payload.chat_messages) ? (payload.chat_messages as Message[]) : []);
        if (ts[0]?.thread_key) setSelected(ts[0].thread_key);
      })
      .catch((e: Error) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);

  const current = threads?.find((t) => t.thread_key === selected) ?? threads?.[0];
  const msgs = useMemo(() => {
    if (!current) return [];
    // Same tenant-matched filter + reverse as old chatMsgs.
    return messages
      .filter((m) => m.thread_key === current.thread_key &&
        (!current.tenant_id || !m.tenant_id || m.tenant_id === current.tenant_id))
      .slice()
      .reverse();
  }, [messages, current]);

  return (
    <main className="main main-wide">
      <h1>Chats</h1>
      <p className="muted">Pick an agent here — that agent replies. Messages travel dashboard → bridge → agent → back here in real time.</p>
      {error && <div className="card" role="alert">Could not load chats ({error}). <a href="/?ui=v1#/chats">Open in current dashboard</a></div>}
      {!threads && !error && <p className="muted">Loading…</p>}
      {threads && threads.length === 0 && (
        <div className="card"><h2>No chat threads in this view</h2></div>
      )}
      {threads && threads.length > 0 && current && (
        <div className="chat-layout">
          <div className="card chat-list">
            {threads.map((t) => (
              <button
                type="button"
                key={`${t.tenant_id ?? ""}:${t.thread_key ?? ""}`}
                className={`chat-list-item${t.thread_key === current.thread_key ? " on" : ""}`}
                aria-pressed={t.thread_key === current.thread_key}
                onClick={() => setSelected(t.thread_key ?? "")}
              >
                <span><b>{agentName(t)}</b><br /><small className="muted">{threadName(t)}</small></span>
                {!!t.unread_count && <span className="pill">{t.unread_count}</span>}
              </button>
            ))}
          </div>
          <div className="card">
            <h2>{threadName(current)}</h2>
            <p className="small muted">{agentName(current)} will reply · bridge status shown per message</p>
            <div className="chat-msgs" aria-live="polite">
              {msgs.length === 0 && (
                <p className="muted small">No messages yet. Write in the current dashboard — {agentName(current)} will get it through the bridge and reply here.</p>
              )}
              {msgs.map((m) => (
                <div key={String(m.id ?? `${m.created_at}-${m.body?.slice(0, 24)}`)}
                  className={`chat-msg ${m.direction === "from_alex" ? "me" : "them"}`}>
                  <div className="chat-bubble">{m.body ?? ""}</div>
                  <div className="chat-meta">
                    {m.direction === "from_alex" ? "Boss" : agentName(current)}
                    {m.created_at ? ` · ${new Date(m.created_at).toLocaleString()}` : ""}
                    {m.status ? ` · ${m.status}` : ""}
                  </div>
                </div>
              ))}
            </div>
            <p className="small muted">
              Sending and voice stay in the <a href="/?ui=v1#/chats">current dashboard</a> in this
              preview. Trade/Demo decisions still go through the Tier C gate.
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
