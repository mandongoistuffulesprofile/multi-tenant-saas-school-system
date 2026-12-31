package middleware

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	_ "github.com/lib/pq"
)

// The suspension gate must never answer "active" when it does not know. These
// tests cover the two ways it could not know — no cache at all, and a status it
// cannot read — and prove both refuse the request instead of letting it through.

func gateTestRouter(database *sqlx.DB, tenantID string) (*gin.Engine, *bool) {
	reached := false
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(ContextTenantID, tenantID)
		c.Next()
	})
	r.Use(TenantTxMiddleware(database, nil))
	probe := func(c *gin.Context) {
		reached = true
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
	r.GET("/probe", probe)
	r.POST("/probe", probe)
	r.POST("/api/v1/auth/logout", probe)
	r.POST("/api/v1/exports", probe)
	return r, &reached
}

func decodeResponse(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode %q: %v", w.Body.String(), err)
	}
	return body
}

func middlewareTestDB(t *testing.T) *sqlx.DB {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := sqlx.Open("postgres", url)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if err := database.Ping(); err != nil {
		database.Close()
		t.Fatalf("ping: %v", err)
	}
	t.Cleanup(func() { database.Close() })
	return database
}

// createSchool writes the fixture inside the tenant's own RLS context, which is
// the only way the policy lets a row for that tenant in.
func createSchool(t *testing.T, database *sqlx.DB, tenantID, status string) {
	t.Helper()
	tx, err := database.Beginx()
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain, status) VALUES ($1, $2, $3, $4)`,
		tenantID, "Middleware Gate School", tenantID, status); err != nil {
		t.Fatalf("create school: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}
	t.Cleanup(func() {
		cleanup, err := database.Beginx()
		if err != nil {
			return
		}
		defer cleanup.Rollback()
		_, _ = cleanup.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID)
		_, _ = cleanup.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
		_ = cleanup.Commit()
	})
}

func TestTenantTxMiddlewarePausedTenantCanReadButNotWrite(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-sus-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "SUSPENDED")

	// nil redis: the gate has to consult the database, not skip the check.
	router, reached := gateTestRouter(database, tenantID)

	read := httptest.NewRecorder()
	router.ServeHTTP(read, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if read.Code != http.StatusOK {
		t.Fatalf("read: got %d, want 200: %s", read.Code, read.Body.String())
	}
	if !*reached {
		t.Fatal("a paused tenant could not read")
	}

	*reached = false
	write := httptest.NewRecorder()
	router.ServeHTTP(write, httptest.NewRequest(http.MethodPost, "/probe", nil))
	if write.Code != http.StatusForbidden {
		t.Fatalf("write: got %d, want 403: %s", write.Code, write.Body.String())
	}
	if body := decodeResponse(t, write); body["code"] != "TENANT_PAUSED" {
		t.Fatalf("code is %v, want TENANT_PAUSED", body["code"])
	}
	if *reached {
		t.Fatal("a write reached the handler for a paused tenant")
	}
}

func TestTenantTxMiddlewarePAUSEDStatusIsReadOnly(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-paused-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "PAUSED")
	router, reached := gateTestRouter(database, tenantID)

	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{http.MethodGet, "/probe", http.StatusOK},
		{http.MethodPost, "/probe", http.StatusForbidden},
		{http.MethodPost, "/api/v1/auth/logout", http.StatusOK},
		{http.MethodPost, "/api/v1/exports", http.StatusOK},
	} {
		*reached = false
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(tc.method, tc.path, nil))
		if w.Code != tc.want {
			t.Fatalf("%s %s: got %d, want %d: %s", tc.method, tc.path, w.Code, tc.want, w.Body.String())
		}
	}
	if !*reached {
		t.Fatal("allowed paused request did not reach its handler")
	}
}

func TestTenantTxMiddlewareLetsAnActiveTenantThrough(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-act-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "ACTIVE")

	router, reached := gateTestRouter(database, tenantID)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if w.Code != http.StatusOK {
		t.Fatalf("got %d, want 200: %s", w.Code, w.Body.String())
	}
	if !*reached {
		t.Fatal("an active tenant did not reach the handler")
	}
}

func TestTenantTxMiddlewareRefusesWhenTheStatusIsUnknown(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-miss-%d", time.Now().UnixNano()%1e9)
	// No schools row: the gate cannot establish the status.

	router, reached := gateTestRouter(database, tenantID)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("got %d, want 503: %s", w.Code, w.Body.String())
	}
	if body := decodeResponse(t, w); body["code"] != "TENANT_STATUS_UNAVAILABLE" {
		t.Fatalf("code is %v, want TENANT_STATUS_UNAVAILABLE", body["code"])
	}
	if *reached {
		t.Fatal("a request with an unknown tenant status reached the handler")
	}
}

func TestTenantTxMiddlewareRefusesWhenTheDatabaseCannotBeRead(t *testing.T) {
	// A pool pointed at a port nothing listens on: every read fails. Both Redis
	// and the database are therefore unusable, which is the case that used to be
	// answered as "active".
	unreachable, err := sqlx.Open("postgres", "postgres://nobody:nothing@127.0.0.1:1/none?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer unreachable.Close()

	router, reached := gateTestRouter(unreachable, "mw-unreachable")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if w.Code != http.StatusServiceUnavailable {
		t.Fatalf("got %d, want 503: %s", w.Code, w.Body.String())
	}
	if body := decodeResponse(t, w); body["code"] != "TENANT_STATUS_UNAVAILABLE" {
		t.Fatalf("code is %v, want TENANT_STATUS_UNAVAILABLE", body["code"])
	}
	if *reached {
		t.Fatal("a request with no reachable database reached the handler")
	}
}

func TestTenantTxMiddlewareAnswersFromItsOwnCacheWhenTheDatabaseIsGone(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-cache-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "SUSPENDED")

	router, reached := gateTestRouter(database, tenantID)
	first := httptest.NewRecorder()
	router.ServeHTTP(first, httptest.NewRequest(http.MethodPost, "/probe", nil))
	if first.Code != http.StatusForbidden {
		t.Fatalf("first request: got %d, want 403: %s", first.Code, first.Body.String())
	}

	// The database is now unusable. The status was read a moment ago, so the gate
	// answers from memory instead of turning every request into a 503 (or worse,
	// letting it through).
	database.Close()

	second := httptest.NewRecorder()
	router.ServeHTTP(second, httptest.NewRequest(http.MethodPost, "/probe", nil))
	if second.Code != http.StatusForbidden {
		t.Fatalf("second request: got %d, want 403: %s", second.Code, second.Body.String())
	}
	if body := decodeResponse(t, second); body["code"] != "TENANT_PAUSED" {
		t.Fatalf("code is %v, want TENANT_PAUSED", body["code"])
	}
	if *reached {
		t.Fatal("a paused tenant write reached the handler")
	}
}

func TestLocalStatusCacheExpires(t *testing.T) {
	cache := newLocalStatusCache(10 * time.Millisecond)
	cache.set("tenant-a", "SUSPENDED")

	if status, ok := cache.get("tenant-a"); !ok || status != "SUSPENDED" {
		t.Fatalf("fresh entry: got %q/%v, want SUSPENDED/true", status, ok)
	}
	time.Sleep(20 * time.Millisecond)
	if status, ok := cache.get("tenant-a"); ok {
		t.Fatalf("entry served after its TTL: %q", status)
	}
	// Another tenant is unaffected.
	if _, ok := cache.get("tenant-b"); ok {
		t.Fatal("cache answered for a tenant it never saw")
	}
}

func TestTenantTxMiddlewareDoesNotCacheAFailedRead(t *testing.T) {
	// An unreachable database must stay a refusal on every request: nothing may be
	// remembered as a status, least of all "active".
	unreachable, err := sqlx.Open("postgres", "postgres://nobody:nothing@127.0.0.1:1/none?sslmode=disable&connect_timeout=1")
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer unreachable.Close()

	router, reached := gateTestRouter(unreachable, "mw-nocache")
	for attempt := 0; attempt < 2; attempt++ {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))
		if w.Code != http.StatusServiceUnavailable {
			t.Fatalf("attempt %d: got %d, want 503: %s", attempt+1, w.Code, w.Body.String())
		}
	}
	if *reached {
		t.Fatal("a request with no reachable database reached the handler")
	}
}

// platformAdminRouter is like gateTestRouter but marks the request as a SaaS
// platform administrator, so the subscription gate is bypassed.
func platformAdminRouter(database *sqlx.DB, tenantID string) (*gin.Engine, *bool) {
	reached := false
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(ContextTenantID, tenantID)
		c.Set(ContextRoles, []string{RoleSaasAdmin})
		c.Next()
	})
	r.Use(TenantTxMiddleware(database, nil))
	r.GET("/probe", func(c *gin.Context) {
		reached = true
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})
	return r, &reached
}

// createExpiredSubscription makes the tenant's subscription expired. The school
// stays ACTIVE, so only the subscription gate can block the request.
func createExpiredSubscription(t *testing.T, database *sqlx.DB, tenantID string) {
	t.Helper()
	tx, err := database.Beginx()
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()
	// subscriptions has no RLS policy, but set the tenant context anyway so
	// the insert is never rejected by a future policy.
	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}
	// A plan is required by the FK. Reuse any existing plan row, or create one.
	var planID string
	if err := tx.QueryRow(`SELECT plan_id FROM plans LIMIT 1`).Scan(&planID); err != nil {
		if err := tx.QueryRow(`INSERT INTO plans (plan_code, name) VALUES ('TEST', 'Test Plan') RETURNING plan_id`).Scan(&planID); err != nil {
			t.Fatalf("create plan: %v", err)
		}
	}
	if _, err := tx.Exec(
		`INSERT INTO subscriptions (tenant_id, plan_id, status, ends_at, auto_renew)
		 VALUES ($1, $2, 'ACTIVE', now() - interval '30 days', false)
		 ON CONFLICT (tenant_id) DO UPDATE SET status='ACTIVE', ends_at=now() - interval '30 days', auto_renew=false`,
		tenantID, planID); err != nil {
		t.Fatalf("create subscription: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}
}

func TestTenantTxMiddlewareBlocksExpiredSubscriptionForNonAdmin(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-exp-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "ACTIVE")
	createExpiredSubscription(t, database, tenantID)

	router, reached := gateTestRouter(database, tenantID)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if w.Code != http.StatusPaymentRequired {
		t.Fatalf("got %d, want 402: %s", w.Code, w.Body.String())
	}
	if body := decodeResponse(t, w); body["code"] != "SUBSCRIPTION_EXPIRED" {
		t.Fatalf("code is %v, want SUBSCRIPTION_EXPIRED", body["code"])
	}
	if *reached {
		t.Fatal("an expired tenant reached the handler")
	}
}

func TestTenantTxMiddlewareLetsPlatformAdminThroughExpiredSubscription(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-expa-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "ACTIVE")
	createExpiredSubscription(t, database, tenantID)

	router, reached := platformAdminRouter(database, tenantID)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))

	if w.Code != http.StatusOK {
		t.Fatalf("got %d, want 200: %s", w.Code, w.Body.String())
	}
	if !*reached {
		t.Fatal("a platform admin did not reach the handler")
	}
}
