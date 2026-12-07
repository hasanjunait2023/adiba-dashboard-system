// Adiba dashboard Go gateway (Phase 3, PERFORMANCE-REARCHITECTURE-PLAN.md).
// Reverse proxy to Python backend, pre-compressed static serve, SSE
// hub with replay, plus /api/v2 read slice (chi + pgx + sqlc, v2.go)
// when GATEWAY_DATABASE_URL set; unset হলে v2-ও proxy fallback.
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type config struct {
	addr        string
	backend     string
	staticDir   string
	publishKey  string
	maxSSE      int
	ratePerMin  int
	databaseURL string
}

func envOr(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func loadConfig() config {
	maxSSE, _ := strconv.Atoi(envOr("GATEWAY_MAX_SSE", "5000"))
	rate, _ := strconv.Atoi(envOr("GATEWAY_RATE_PER_MIN", "600"))
	return config{
		addr:       envOr("GATEWAY_ADDR", "127.0.0.1:8105"),
		backend:    envOr("GATEWAY_BACKEND", "http://127.0.0.1:8094"),
		staticDir:  envOr("GATEWAY_STATIC_DIR", ""),
		publishKey: os.Getenv("GATEWAY_PUBLISH_KEY"),
		databaseURL: os.Getenv("GATEWAY_DATABASE_URL"),
		maxSSE:     maxSSE,
		ratePerMin: rate,
	}
}

// --- SSE hub: coalescing is the publisher's job; hub keeps a replay ring ---

type event struct {
	id     int64
	tenant string // "" = সব client (legacy publish)
	data   string
}

type hub struct {
	mu      sync.Mutex
	clients map[chan event]string // chan -> tenant ("all" = owner)
	ring    []event
	nextID  int64
	max     int
	dropped atomic.Int64
}

func newHub(max int) *hub {
	return &hub{clients: map[chan event]string{}, max: max}
}

func (h *hub) publish(tenant, data string) int64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.nextID++
	ev := event{id: h.nextID, tenant: tenant, data: data}
	h.ring = append(h.ring, ev)
	if len(h.ring) > 1024 {
		h.ring = h.ring[len(h.ring)-1024:]
	}
	for ch, ct := range h.clients {
		if ev.tenant != "" && ct != "all" && ct != ev.tenant {
			continue // অন্য tenant-এর delta ফাঁস নয়
		}
		select {
		case ch <- ev:
		default: // slow client: drop it, it resyncs via Last-Event-ID
			delete(h.clients, ch)
			close(ch)
			h.dropped.Add(1)
		}
	}
	return ev.id
}

func (h *hub) subscribe(lastID int64, tenant string) (chan event, []event, bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if len(h.clients) >= h.max {
		return nil, nil, false
	}
	ch := make(chan event, 64)
	h.clients[ch] = tenant
	var replay []event
	for _, ev := range h.ring {
		if ev.id > lastID &&
			(ev.tenant == "" || tenant == "all" || ev.tenant == tenant) {
			replay = append(replay, ev)
		}
	}
	return ch, replay, true
}

func (h *hub) unsubscribe(ch chan event) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, ok := h.clients[ch]; ok {
		delete(h.clients, ch)
		close(ch)
	}
}

func (h *hub) count() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

// --- rate limit: fixed window per IP ---

type limiter struct {
	mu     sync.Mutex
	counts map[string]int
	window time.Time
	limit  int
}

func (l *limiter) allow(ip string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	if now.Sub(l.window) > time.Minute {
		l.window = now
		l.counts = map[string]int{}
	}
	l.counts[ip]++
	return l.counts[ip] <= l.limit
}

type server struct {
	cfg   config
	hub   *hub
	proxy *httputil.ReverseProxy
	limit *limiter
	pool  *pgxpool.Pool // nil = /api/v2 proxy fallback
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

func (s *server) routes() http.Handler {
	r := chi.NewRouter()
	r.Get("/gateway/health", s.health)
	r.Get("/api/v2/events", s.sse)
	if s.pool != nil {
		r.Get("/api/v2/tasks", s.tasksV2)
	}
	r.Post("/internal/publish", s.publish)
	if s.cfg.staticDir != "" {
		r.Handle("/static/*",
			http.StripPrefix("/static/", s.staticHandler()))
	}
	r.NotFound(s.proxy.ServeHTTP)
	r.MethodNotAllowed(s.proxy.ServeHTTP)
	return securityHeaders(s.rateLimited(r))
}

func (s *server) rateLimited(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			ip = r.RemoteAddr
		}
		if !s.limit.allow(ip) {
			http.Error(w, "rate limited", http.StatusTooManyRequests)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"status": "ok", "gateway": true,
		"sse_clients": s.hub.count(), "sse_dropped": s.hub.dropped.Load(),
		"v2_read": s.pool != nil,
	})
}

func (s *server) sse(w http.ResponseWriter, r *http.Request) {
	// Auth parity: delegate to backend session check before streaming.
	// Backend returns 401 for unauthenticated /api/v1/session; mirror it.
	tenant, authed := s.backendTenant(r)
	if !authed {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	lastID, _ := strconv.ParseInt(r.Header.Get("Last-Event-ID"), 10, 64)
	ch, replay, ok := s.hub.subscribe(lastID, tenant)
	if !ok {
		http.Error(w, "too many clients", http.StatusServiceUnavailable)
		return
	}
	defer s.hub.unsubscribe(ch)
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	for _, ev := range replay {
		fmt.Fprintf(w, "id: %d\ndata: %s\n\n", ev.id, ev.data)
	}
	fl.Flush()
	tick := time.NewTicker(25 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case ev, open := <-ch:
			if !open {
				fmt.Fprintf(w, "event: resync\ndata: {}\n\n")
				fl.Flush()
				return
			}
			fmt.Fprintf(w, "id: %d\ndata: %s\n\n", ev.id, ev.data)
			fl.Flush()
		case <-tick.C:
			fmt.Fprintf(w, ": heartbeat\n\n")
			fl.Flush()
		}
	}
}

func (s *server) backendTenant(r *http.Request) (string, bool) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET",
		s.cfg.backend+"/api/v1/session", nil)
	if err != nil {
		return "", false
	}
	for _, h := range []string{"Cookie", "Authorization"} {
		if v := r.Header.Get(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", false
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", false
	}
	var sess struct {
		Kind   string `json:"kind"`
		Tenant string `json:"tenant"`
	}
	json.NewDecoder(resp.Body).Decode(&sess)
	if sess.Kind == "owner" {
		return "all", true
	}
	if sess.Tenant == "" {
		return "", false
	}
	return sess.Tenant, true
}

func (s *server) publish(w http.ResponseWriter, r *http.Request) {
	if s.cfg.publishKey == "" ||
		subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Publish-Key")),
			[]byte(s.cfg.publishKey)) != 1 {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	var body struct {
		Tenant string `json:"tenant"`
		Data   string `json:"data"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil || body.Data == "" {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	id := s.hub.publish(body.Tenant, strings.ReplaceAll(body.Data, "\n", " "))
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"id": id, "clients": s.hub.count()})
}

// staticHandler serves pre-compressed .br/.gz siblings when present.
func (s *server) staticHandler() http.Handler {
	fs := http.FileServer(http.Dir(s.cfg.staticDir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		accept := r.Header.Get("Accept-Encoding")
		clean := filepath.Clean("/" + r.URL.Path)
		for _, enc := range []struct{ name, ext string }{
			{"br", ".br"}, {"gzip", ".gz"},
		} {
			if !strings.Contains(accept, enc.name) {
				continue
			}
			f, err := os.Open(filepath.Join(s.cfg.staticDir, clean+enc.ext))
			if err != nil {
				continue
			}
			defer f.Close()
			st, err := f.Stat()
			if err != nil || st.IsDir() {
				continue
			}
			w.Header().Set("Content-Encoding", enc.name)
			w.Header().Set("Vary", "Accept-Encoding")
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			http.ServeContent(w, r, clean, st.ModTime(), f)
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		fs.ServeHTTP(w, r)
	})
}

func newProxy(t interface{ Helper() }, backend string) *httputil.ReverseProxy {
	target, _ := url.Parse(backend)
	p := httputil.NewSingleHostReverseProxy(target)
	p.FlushInterval = -1
	return p
}

func main() {
	cfg := loadConfig()
	target, err := url.Parse(cfg.backend)
	if err != nil {
		log.Fatalf("bad backend: %v", err)
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.FlushInterval = -1 // SSE through proxy must flush immediately
	s := &server{cfg: cfg, hub: newHub(cfg.maxSSE), proxy: proxy,
		limit: &limiter{counts: map[string]int{}, window: time.Now(), limit: cfg.ratePerMin}}
	if cfg.databaseURL != "" {
		pool, err := openPool(context.Background(), cfg.databaseURL)
		if err != nil {
			log.Fatalf("bad GATEWAY_DATABASE_URL: %v", err)
		}
		s.pool = pool
		defer pool.Close()
		log.Printf("gateway /api/v2 read slice enabled (pgx pool)")
	}
	srv := &http.Server{
		Addr: cfg.addr, Handler: s.routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("gateway listening %s backend=%s static=%q", cfg.addr, cfg.backend, cfg.staticDir)
	log.Fatal(srv.ListenAndServe())
}
