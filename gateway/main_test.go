package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func testServer(t *testing.T) *server {
	t.Helper()
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/v1/session" {
			if r.Header.Get("Cookie") == "" {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			w.Write([]byte(`{"kind":"agent","tenant":"adiba"}`))
			return
		}
		w.Header().Set("X-Backend", "python")
		w.Write([]byte("proxied:" + r.URL.Path))
	}))
	t.Cleanup(backend.Close)
	cfg := config{backend: backend.URL, publishKey: "test-key", maxSSE: 10, ratePerMin: 1000}
	s := &server{cfg: cfg, hub: newHub(cfg.maxSSE),
		limit: &limiter{counts: map[string]int{}, window: time.Now(), limit: cfg.ratePerMin}}
	s.proxy = newProxy(t, backend.URL)
	return s
}

func TestProxyAndHealth(t *testing.T) {
	s := testServer(t)
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, httptest.NewRequest("GET", "/api/v1/dashboard", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), "proxied:/api/v1/dashboard") {
		t.Fatalf("proxy: %d %s", rec.Code, rec.Body)
	}
	rec = httptest.NewRecorder()
	s.routes().ServeHTTP(rec, httptest.NewRequest("GET", "/gateway/health", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"gateway":true`) {
		t.Fatalf("health: %d %s", rec.Code, rec.Body)
	}
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("security header missing")
	}
}

func TestPublishAuthAndReplay(t *testing.T) {
	s := testServer(t)
	// no key -> 403
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, httptest.NewRequest("POST", "/internal/publish",
		strings.NewReader(`{"data":"x"}`)))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("publish no key: %d", rec.Code)
	}
	// with key -> id 1
	req := httptest.NewRequest("POST", "/internal/publish", strings.NewReader(`{"data":"hello"}`))
	req.Header.Set("X-Publish-Key", "test-key")
	rec = httptest.NewRecorder()
	s.routes().ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("publish: %d %s", rec.Code, rec.Body)
	}
	// replay from Last-Event-ID 0
	ch, replay, ok := s.hub.subscribe(0, "all")
	if !ok || len(replay) != 1 || replay[0].data != "hello" {
		t.Fatalf("replay: ok=%v n=%d", ok, len(replay))
	}
	s.hub.unsubscribe(ch)
}

func TestSSEUnauthenticated(t *testing.T) {
	s := testServer(t)
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec, httptest.NewRequest("GET", "/api/v2/events", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("sse unauth: %d", rec.Code)
	}
}

func TestSlowClientDropped(t *testing.T) {
	h := newHub(10)
	ch, _, ok := h.subscribe(0, "all")
	if !ok {
		t.Fatal("subscribe")
	}
	for i := 0; i < 200; i++ {
		h.publish("", "x")
	}
	if h.dropped.Load() != 1 {
		t.Fatalf("dropped=%d", h.dropped.Load())
	}
	_ = ch
}

func TestHubTenantIsolation(t *testing.T) {
	h := newHub(10)
	chA, _, _ := h.subscribe(0, "adiba")
	chB, _, _ := h.subscribe(0, "sara")
	chAll, _, _ := h.subscribe(0, "all")
	h.publish("adiba", "delta-a")
	h.publish("sara", "delta-s")
	if got := (<-chA).data; got != "delta-a" {
		t.Fatalf("adiba client: %s", got)
	}
	if got := (<-chB).data; got != "delta-s" {
		t.Fatalf("sara client: %s", got)
	}
	if (<-chAll).data != "delta-a" || (<-chAll).data != "delta-s" {
		t.Fatal("owner all client must get both")
	}
	// replay-ও tenant-filtered
	_, replay, _ := h.subscribe(0, "sara")
	if len(replay) != 1 || replay[0].data != "delta-s" {
		t.Fatalf("sara replay: %d", len(replay))
	}
}
