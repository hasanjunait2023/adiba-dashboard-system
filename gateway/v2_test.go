package main

// Auth parity pen-test (unit): gateway /api/v2/tasks must mirror
// Python app.py exactly — 401 unauth, 403 scope/cross-tenant/owner,
// 400 bad cursor/tenant/owner-filter. DB ছোঁয়ার আগেই এসব gate।

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func v2TestServer(t *testing.T) *server {
	t.Helper()
	backend := httptest.NewServer(http.HandlerFunc(
		func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path != "/api/v1/session" {
				w.Write([]byte("proxied:" + r.URL.Path))
				return
			}
			switch r.Header.Get("Cookie") {
			case "owner":
				w.Write([]byte(`{"kind":"owner","tenant":"adiba",` +
					`"agent":"alex-owner","scopes":["read:own","read:all"]}`))
			case "agent-sara":
				w.Write([]byte(`{"kind":"agent","tenant":"sara",` +
					`"agent":"sara","scopes":["read:own"]}`))
			case "noscope":
				w.Write([]byte(`{"kind":"agent","tenant":"sara",` +
					`"agent":"sara","scopes":[]}`))
			default:
				w.WriteHeader(http.StatusUnauthorized)
			}
		}))
	t.Cleanup(backend.Close)
	cfg := config{backend: backend.URL, publishKey: "k",
		maxSSE: 10, ratePerMin: 1000}
	s := &server{cfg: cfg, hub: newHub(10),
		limit: &limiter{counts: map[string]int{},
			window: time.Now(), limit: 1000}}
	s.proxy = newProxy(t, backend.URL)
	pool, err := openPool(context.Background(),
		"postgres://adiba_api@/adiba_system?host=/nonexistent&port=6432")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	s.pool = pool
	return s
}

func TestTasksV2AuthParity(t *testing.T) {
	s := v2TestServer(t)
	cases := []struct {
		name, path, cookie string
		want               int
	}{
		{"unauth", "/api/v2/tasks", "", 401},
		{"bad cookie", "/api/v2/tasks", "forged", 401},
		{"no scope", "/api/v2/tasks", "noscope", 403},
		{"cross tenant", "/api/v2/tasks?tenant=adiba", "agent-sara", 403},
		{"all view agent", "/api/v2/tasks?tenant=all", "agent-sara", 403},
		{"owner param other", "/api/v2/tasks?owner=adiba", "agent-sara", 403},
		{"owner param dup", "/api/v2/tasks?owner=sara&owner=adiba", "agent-sara", 403},
		{"owner filter own", "/api/v2/tasks?owner=sara", "agent-sara", 400},
		{"owner filter owner-kind", "/api/v2/tasks?owner=adiba", "owner", 400},
		{"bad cursor", "/api/v2/tasks?cursor=garbage!!", "agent-sara", 400},
		{"bad tenant slug", "/api/v2/tasks?tenant=Bad_Slug", "owner", 400},
		{"sql tenant", "/api/v2/tasks?tenant='OR'1'='1", "agent-sara", 403},
	}
	for _, c := range cases {
		req := httptest.NewRequest("GET", c.path, nil)
		if c.cookie != "" {
			req.Header.Set("Cookie", c.cookie)
		}
		rec := httptest.NewRecorder()
		s.routes().ServeHTTP(rec, req)
		if rec.Code != c.want {
			t.Errorf("%s: got %d want %d body %s",
				c.name, rec.Code, c.want, rec.Body)
		}
		if strings.Contains(rec.Body.String(), "task_key") {
			t.Errorf("%s: data leaked in error body", c.name)
		}
	}
}

func TestTasksV2ProxyFallbackWithoutPool(t *testing.T) {
	s := v2TestServer(t)
	s.pool = nil
	rec := httptest.NewRecorder()
	s.routes().ServeHTTP(rec,
		httptest.NewRequest("GET", "/api/v2/tasks", nil))
	if rec.Code != 200 ||
		!strings.Contains(rec.Body.String(), "proxied:/api/v2/tasks") {
		t.Fatalf("fallback proxy: %d %s", rec.Code, rec.Body)
	}
}

func TestCursorRoundTrip(t *testing.T) {
	ts := time.Date(2026, 12, 7, 10, 0, 0, 123456000, time.UTC)
	enc := cursorEncode(ts, "123e4567-e89b-12d3-a456-426614174000")
	gotTS, gotID, err := cursorDecode(enc)
	if err != nil || !gotTS.Equal(ts) ||
		gotID != "123e4567-e89b-12d3-a456-426614174000" {
		t.Fatalf("round trip: %v %v %s", err, gotTS, gotID)
	}
	if _, _, err := cursorDecode("garbage!!"); err == nil {
		t.Fatal("garbage cursor accepted")
	}
}
