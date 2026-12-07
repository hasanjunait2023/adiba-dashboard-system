/* Adiba Dashboard service worker (2026-12-05).
   App-shell only: static files cached for instant/offline launch.
   API + auth responses are NEVER cached — live data truth stays on
   the server, exactly like the no-store policy. */
const CACHE = "adiba-shell-v9";
/* Perf (2026-12-06 superfast): font + voice asset-ও precache —
   offline/cold launch-এ shell সম্পূর্ণ। Versioned (?v=hash)
   dashboard.js/css runtime cache-first-এ আলাদা করে জমে;
   precache-এর unversioned copy offline fallback (ignoreSearch)। */
const SHELL = ["/", "/dashboard-critical.css", "/dashboard.css", "/dashboard.js",
  "/voice-call.css", "/voice-call.js", "/loading-polish.js",
  "/Geist-Variable.woff2", "/GeistMono-Variable.woff2",
  "/manifest.webmanifest", "/icon-192.png", "/icon-512.png",
  "/adiba-avatar.webp"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting())
    .catch(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(
      keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin)
    return;
  if (url.pathname.startsWith("/api/")) return; // live data: network only
  if (e.request.mode === "navigate") {
    // Network-first so deploys land immediately; cached shell offline.
    e.respondWith(fetch(e.request)
      .then((r) => {
        const copy = r.clone();
        caches.open(CACHE).then((c) => c.put("/", copy));
        return r;
      })
      .catch(() => caches.match("/")));
    return;
  }
  // Code + avatar/icon assets: network-first — deploy সঙ্গে সঙ্গে
  // পৌঁছাবে (Alex 2026-12-05: avatar menu পুরনো JS-এ আসেনি;
  // 22:36 proof-এ পুরনো avatar SW cache থেকে Alignment hero-তে
  // রয়ে গিয়েছিল — stale-while-revalidate + ignoreSearch
  // version query হারাত)। Offline হলেই cached shell।
  /* Perf (2026-12-06 superfast): versioned URL (?v=<hash>) immutable
     — hash বদলালেই নতুন URL, তাই cache-first নিরাপদ ও warm load-এ
     network শূন্য। Unversioned আগের network-first-ই (stale JS-এর
     2026-12-05 শিক্ষা অটুট)। */
  if (/\.(js|css|webp|png|woff2)$/.test(url.pathname)
      && url.searchParams.has("v")) {
    e.respondWith(caches.match(e.request).then((hit) => hit
      || fetch(e.request).then((r) => {
        if (r.ok) { const copy = r.clone();
          caches.open(CACHE).then(async (c) => {
            await c.put(e.request, copy);
            /* Loading bug fix 2026-12-06: প্রতি deploy-এ নতুন
               ?v=hash entry জমত, পুরনো কখনো মুছত না — দিনে
               ডজন deploy-এ cache MB-এর পর MB, quota চাপ।
               একই pathname-এর পুরনো version এখন prune;
               offline fallback ignoreSearch-এ নতুনটাই পায়। */
            const keys = await c.keys();
            await Promise.all(keys
              .filter((k) => {
                const ku = new URL(k.url);
                return ku.pathname === url.pathname
                  && ku.search !== url.search;
              })
              .map((k) => c.delete(k)));
          }); }
        return r;
      }).catch(() => caches.match(e.request,
        { ignoreSearch: true }))));
    return;
  }
  if (/\.(js|css|webp|png)$/.test(url.pathname)) {
    e.respondWith(fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true })));
    return;
  }
  // Other static assets: stale-while-revalidate.
  e.respondWith(caches.match(e.request, { ignoreSearch: true })
    .then((hit) => {
      const net = fetch(e.request).then((r) => {
        if (r.ok) {
          const copy = r.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return r;
      }).catch(() => hit);
      return hit || net;
    }));
});

/* Web Push (Alex 2026-12-05 ~16:53): server VAPID + aes128gcm
   (backend/api/webpush.py), subscription Settings থেকে Enable।
   Payload JSON {title, body, url, tag}; url শুধু নিজের origin-এর
   path — বাইরের URL notification দিয়ে খোলা যাবে না। */
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (_) { /* plain */ }
  const title = String(data.title || "Adiba Dashboard").slice(0, 200);
  let url = String(data.url || "/#/alerts");
  /* Bug hunt 2026-12-06: startsWith("/") যথেষ্ট নয় — "/\evil.com"
     বা "/\t/evil.com" URL parser-এ external origin হয়ে যায়
     (backslash/tab normalise হয়)। নিজের origin-এর বিপরীতে parse
     করে foreign হলে fallback; শুধু path+query+hash রাখা হয়। */
  try {
    const parsed = new URL(url, self.location.origin);
    url = parsed.origin !== self.location.origin
      ? "/#/alerts"
      : parsed.pathname + parsed.search + parsed.hash;
  } catch (_) { url = "/#/alerts"; }
  /* Call push (Alex 2026-12-06): PWA/browser থেকে custom বা looping
     ringtone বাজানো যায় না — service worker audio চালাতে পারে না,
     sound OS/browser-এর notification setting-এর হাতে। Best possible:
     requireInteraction (নিজে না সরালে থাকে), লম্বা call-ধাঁচের
     vibration, renotify, Answer action। আসল ringtone native
     Android app-এর call channel-এ। */
  const isCall = data.kind === "voice_call" || data.tag === "voice-call";
  e.waitUntil(self.registration.showNotification(title, {
    body: String(data.body || "বস, আপনার attention দরকার।").slice(0, 1000),
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: String(data.tag || "adiba").slice(0, 64),
    renotify: true,
    silent: false,
    requireInteraction: isCall,
    vibrate: isCall
      ? [500, 200, 500, 200, 500, 200, 500, 200, 500]
      : [120, 60, 120],
    actions: isCall ? [{ action: "answer", title: "📞 Answer" }] : [],
    data: { url },
  }));
});

/* Browser subscription বদলে/মেয়াদ শেষ হলে নিজে আবার subscribe করে
   server-এ পাঠাও — Alex-কে আবার Enable করতে হবে না। Session cookie
   মেয়াদ শেষ থাকলে POST ব্যর্থ হবে; পরের login-এ dashboard নিজে
   re-sync করে (pushResyncQuiet)। */
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    try {
      const keyRes = await fetch("/api/v1/push/vapid-public-key");
      if (!keyRes.ok) return;
      const { public_key } = await keyRes.json();
      if (!public_key) return;
      const pad = "=".repeat((4 - public_key.length % 4) % 4);
      const raw = atob((public_key + pad).replace(/-/g, "+")
        .replace(/_/g, "/"));
      const appServerKey = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: appServerKey });
      await fetch("/api/v1/push/subscribe", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sub.toJSON()) });
      if (e.oldSubscription) {
        await fetch("/api/v1/push/unsubscribe", {
          method: "POST", credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            { endpoint: e.oldSubscription.endpoint }) });
      }
    } catch (_) { /* পরের app খোলায় re-sync হবে */ }
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true })
    .then((list) => {
      for (const c of list) {
        if ("focus" in c) { c.navigate(target); return c.focus(); }
      }
      return clients.openWindow(target);
    }));
});
