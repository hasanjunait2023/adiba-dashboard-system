package main

// Perf Phase 3 gateway /api/v2 read slice (chi + pgx + sqlc).
// Contract mirrors api/app.py GET /api/v2/tasks exactly: session
// principal via backend /api/v1/session (auth parity — gateway
// invents no auth), read:own scope, ?tenant= owner-kind gate,
// owner= param guard, keyset cursor, ETag/X-Snapshot-Seq, 304.
// DB না থাকলে (GATEWAY_DATABASE_URL unset) handler বসে না —
// request আগের মতো Python backend-এ proxy হয়, break নয়।

import (
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"adiba/gateway/internal/db"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const apiTenant = "adiba" // app.py API_TENANT (owner tenant)

type principal struct {
	Kind   string   `json:"kind"`
	Tenant string   `json:"tenant"`
	Agent  string   `json:"agent"`
	Scopes []string `json:"scopes"`
}

func (p *principal) hasScope(scope string) bool {
	for _, s := range p.Scopes {
		if s == scope {
			return true
		}
	}
	return false
}

// backendPrincipal forwards Cookie/Authorization to backend session
// endpoint; nil = unauthenticated (backend 401 mirrored by caller).
func (s *server) backendPrincipal(r *http.Request) *principal {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET",
		s.cfg.backend+"/api/v1/session", nil)
	if err != nil {
		return nil
	}
	for _, h := range []string{"Cookie", "Authorization"} {
		if v := r.Header.Get(h); v != "" {
			req.Header.Set(h, v)
		}
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var p principal
	if json.NewDecoder(resp.Body).Decode(&p) != nil || p.Tenant == "" {
		return nil
	}
	return &p
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

var tenantSlugRe = regexp.MustCompile(`^[a-z][a-z0-9-]{1,40}$`)

// tenantView mirrors app.py _tenant_view: returns view or "" after
// writing the error response.
func (s *server) tenantView(w http.ResponseWriter, r *http.Request,
	p *principal) string {
	raw := r.URL.Query().Get("tenant")
	if raw == "" {
		return p.Tenant
	}
	if p.Kind != "owner" {
		if raw != p.Tenant {
			writeJSON(w, 403, map[string]any{
				"error": "scope_denied", "required_scope": "read:all"})
			return ""
		}
		return raw
	}
	if raw == "all" {
		return "all"
	}
	if !tenantSlugRe.MatchString(raw) {
		writeJSON(w, 400, map[string]any{"error": "tenant ঠিক নয়"})
		return ""
	}
	if raw != apiTenant {
		ok, err := s.tenantExists(r.Context(), raw)
		if err != nil {
			writeJSON(w, 503, map[string]any{"error": "db unavailable"})
			return ""
		}
		if !ok {
			writeJSON(w, 404, map[string]any{"error": "tenant পাওয়া যায়নি"})
			return ""
		}
	}
	return raw
}

func (s *server) tenantExists(ctx context.Context, slug string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	if err := setTenantContext(ctx, tx, "all", "Alex", true); err != nil {
		return false, err
	}
	ok, err := db.New(tx).TenantExists(ctx, slug)
	if err != nil {
		return false, err
	}
	return ok, tx.Commit(ctx)
}

// ownerParamGuard mirrors app.py owner_param_error.
func ownerParamGuard(w http.ResponseWriter, r *http.Request,
	p *principal) bool {
	var present []string
	for _, v := range r.URL.Query()["owner"] {
		if v != "" {
			present = append(present, v)
		}
	}
	if p.Kind != "owner" {
		for _, v := range present {
			if v != p.Tenant && v != "own" {
				writeJSON(w, 403, map[string]any{
					"error": "scope_denied", "required_scope": "read:all"})
				return true
			}
		}
	}
	if len(present) > 0 {
		writeJSON(w, 400, map[string]any{
			"error": "owner filter সমর্থিত নয়; ?tenant= view ব্যবহার করুন"})
		return true
	}
	return false
}

func parseLimit(raw string) int {
	if raw == "" {
		return 20
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < 1 {
		return 20
	}
	if v > 100 {
		return 100
	}
	return v
}

type cursor struct {
	U string `json:"u"`
	I string `json:"i"`
}

func cursorEncode(updatedAt time.Time, id string) string {
	raw, _ := json.Marshal(cursor{
		U: updatedAt.Format(time.RFC3339Nano), I: id})
	return base64.RawURLEncoding.EncodeToString(raw)
}

func cursorDecode(raw string) (time.Time, string, error) {
	padded := raw + strings.Repeat("=", (4-len(raw)%4)%4)
	decoded, err := base64.URLEncoding.DecodeString(padded)
	if err != nil {
		return time.Time{}, "", err
	}
	var c cursor
	if json.Unmarshal(decoded, &c) != nil || c.U == "" || c.I == "" {
		return time.Time{}, "", fmt.Errorf("bad cursor")
	}
	ts, err := time.Parse(time.RFC3339Nano, c.U)
	if err != nil {
		// Python isoformat may carry +00:00 offset — RFC3339 covers it.
		return time.Time{}, "", err
	}
	var uuid pgtype.UUID
	if uuid.Scan(c.I) != nil {
		return time.Time{}, "", fmt.Errorf("bad cursor id")
	}
	return ts, c.I, nil
}

func setTenantContext(ctx context.Context, tx pgx.Tx, tenant,
	actor string, ownerView bool) error {
	ov := "off"
	if ownerView {
		ov = "on"
	}
	_, err := tx.Exec(ctx,
		"SELECT set_config('app.tenant_id', $1, true), "+
			"set_config('app.owner_view', $2, true), "+
			"set_config('app.actor', $3, true)", tenant, ov, actor)
	return err
}

// viewContext mirrors app.py _view_context.
func viewContext(p *principal, view string) (string, bool) {
	if p.Kind == "owner" && view != "" && view != apiTenant {
		return view, true
	}
	return p.Tenant, false
}

func (s *server) tasksV2(w http.ResponseWriter, r *http.Request) {
	p := s.backendPrincipal(r)
	if p == nil {
		writeJSON(w, 401, map[string]any{
			"error": "unauthorized", "login": "/api/v1/login"})
		return
	}
	if !p.hasScope("read:own") {
		writeJSON(w, 403, map[string]any{
			"error": "scope_denied", "required_scope": "read:own"})
		return
	}
	view := s.tenantView(w, r, p)
	if view == "" {
		return
	}
	if ownerParamGuard(w, r, p) {
		return
	}
	limit := parseLimit(r.URL.Query().Get("limit"))
	rawCursor := r.URL.Query().Get("cursor")
	var curTS pgtype.Timestamptz
	var curID pgtype.UUID
	if rawCursor != "" {
		ts, id, err := cursorDecode(rawCursor)
		if err != nil {
			writeJSON(w, 400, map[string]any{"error": "cursor ঠিক নয়"})
			return
		}
		curTS = pgtype.Timestamptz{Time: ts, Valid: true}
		_ = curID.Scan(id)
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		log.Printf("v2 tasks begin error: %v", err)
		writeJSON(w, 503, map[string]any{"error": "db unavailable"})
		return
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx,
		"SET LOCAL statement_timeout = '3s'"); err != nil {
		log.Printf("v2 tasks timeout-set error: %v", err)
		writeJSON(w, 503, map[string]any{"error": "db unavailable"})
		return
	}
	tenantCtx, ownerView := viewContext(p, view)
	actor := p.Agent
	if p.Kind == "owner" {
		actor = "Alex"
	}
	if err := setTenantContext(ctx, tx, tenantCtx, actor, ownerView); err != nil {
		log.Printf("v2 tasks context error: %v", err)
		writeJSON(w, 503, map[string]any{"error": "db unavailable"})
		return
	}
	q := db.New(tx)
	var seq int64
	var rows []db.TaskRow
	if view == "all" {
		seq, err = q.MaxChangeSeqAll(ctx)
		if err == nil {
			rows, err = q.ListTasksAllTenants(ctx,
				db.ListTasksAllTenantsParams{
					CursorUpdatedAt: curTS, CursorID: curID,
					RowLimit: int32(limit + 1)})
		}
	} else {
		seq, err = q.MaxChangeSeqByTenant(ctx, view)
		if err == nil {
			rows, err = q.ListTasksByTenant(ctx,
				db.ListTasksByTenantParams{
					TenantID: view, CursorUpdatedAt: curTS,
					CursorID: curID, RowLimit: int32(limit + 1)})
		}
	}
	if err != nil {
		log.Printf("v2 tasks db error view=%s: %v", view, err)
		writeJSON(w, 503, map[string]any{"error": "db unavailable"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		log.Printf("v2 tasks commit error: %v", err)
		writeJSON(w, 503, map[string]any{"error": "db unavailable"})
		return
	}

	items := rows
	if len(items) > limit {
		items = items[:limit]
	}
	if items == nil {
		items = []db.TaskRow{}
	}
	var nextCursor *string
	if len(rows) > limit && len(items) > 0 {
		last := items[len(items)-1]
		enc := cursorEncode(last.UpdatedAt, last.ID)
		nextCursor = &enc
	}
	etag := ""
	if seq > 0 {
		pageKey := sha1.Sum([]byte(
			fmt.Sprintf("%s|%d|%s", view, limit, rawCursor)))
		etag = fmt.Sprintf(`W/"v2tasks-%d-%s"`, seq,
			hex.EncodeToString(pageKey[:])[:12])
		w.Header().Set("ETag", etag)
		w.Header().Set("X-Snapshot-Seq", strconv.FormatInt(seq, 10))
		if match := r.Header.Get("If-None-Match"); match != "" &&
			match == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	writeJSON(w, 200, map[string]any{
		"items": items, "next_cursor": nextCursor, "limit": limit,
		"snapshot_seq": seq, "tenant_view": view,
	})
}

func openPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	// PgBouncer transaction pooling-এ prepared statement cache ভাঙে
	// (SQLSTATE 26000) — simple protocol বাধ্যতামূলক।
	cfg.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeSimpleProtocol
	cfg.MaxConns = 10 // pgbouncer pool_size=10-এর সঙ্গে মিলিয়ে
	cfg.MinConns = 1
	cfg.MaxConnLifetime = 30 * time.Minute
	return pgxpool.NewWithConfig(ctx, cfg)
}
