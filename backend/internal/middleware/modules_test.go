package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
)

func setModuleFlag(t *testing.T, database *sqlx.DB, tenantID, module string, enabled bool) {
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
		`INSERT INTO feature_flags (tenant_id, flag_key, enabled, updated_at)
		 VALUES ($1, $2, $3, now())
		 ON CONFLICT (tenant_id, flag_key) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
		tenantID, module, enabled); err != nil {
		t.Fatalf("set flag: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit flag: %v", err)
	}
}

func cleanupModuleFlags(t *testing.T, database *sqlx.DB, tenantIDs ...string) {
	t.Helper()
	t.Cleanup(func() {
		for _, tenantID := range tenantIDs {
			tx, err := database.Beginx()
			if err != nil {
				return
			}
			_, _ = tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID)
			_, _ = tx.Exec(`DELETE FROM feature_flags WHERE tenant_id = $1`, tenantID)
			_ = tx.Commit()
		}
	})
}

func moduleRoute(database *sqlx.DB, tenantID, module string) (*gin.Engine, *bool) {
	reached := false
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(ContextTenantID, tenantID)
		c.Next()
	})
	r.Use(TenantTxMiddleware(database, nil))
	r.GET("/probe", RequireModule(module), func(c *gin.Context) {
		reached = true
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})
	return r, &reached
}

func TestRequireModuleBlocksADisabledModule(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-mod-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "ACTIVE")
	cleanupModuleFlags(t, database, tenantID)

	router, reached := moduleRoute(database, tenantID, ModuleComms)
	setModuleFlag(t, database, tenantID, ModuleComms, false)

	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if w.Code != http.StatusForbidden {
		t.Fatalf("got %d, want 403: %s", w.Code, w.Body.String())
	}
	if body := decodeResponse(t, w); body["code"] != "MODULE_DISABLED" {
		t.Fatalf("code is %v, want MODULE_DISABLED", body["code"])
	}
	if *reached {
		t.Fatal("a disabled module reached the handler")
	}

	setModuleFlag(t, database, tenantID, ModuleComms, true)
	w = httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if w.Code != http.StatusOK || !*reached {
		t.Fatalf("enabled module: got %d reached=%v, want 200 true", w.Code, *reached)
	}
}

func TestRequireModuleAllowsAModuleWithNoFlagRow(t *testing.T) {
	database := middlewareTestDB(t)
	tenantID := fmt.Sprintf("mw-mod-default-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, tenantID, "ACTIVE")
	cleanupModuleFlags(t, database, tenantID)

	router, reached := moduleRoute(database, tenantID, ModuleTransport)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if w.Code != http.StatusOK || !*reached {
		t.Fatalf("missing flag row: got %d reached=%v, want 200 true", w.Code, *reached)
	}
}

func TestRequireModuleFlagIsTenantScoped(t *testing.T) {
	database := middlewareTestDB(t)
	disabledTenant := fmt.Sprintf("mw-mod-a-%d", time.Now().UnixNano()%1e9)
	otherTenant := fmt.Sprintf("mw-mod-b-%d", time.Now().UnixNano()%1e9)
	createSchool(t, database, disabledTenant, "ACTIVE")
	createSchool(t, database, otherTenant, "ACTIVE")
	cleanupModuleFlags(t, database, disabledTenant, otherTenant)

	setModuleFlag(t, database, disabledTenant, ModuleInKind, false)

	router, reached := moduleRoute(database, otherTenant, ModuleInKind)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/probe", nil))
	if w.Code != http.StatusOK || !*reached {
		t.Fatalf("other tenant: got %d reached=%v, want 200 true", w.Code, *reached)
	}
}
