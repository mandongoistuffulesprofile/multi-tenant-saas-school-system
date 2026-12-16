package admin

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

type modulesResponse struct {
	Modules map[string]bool `json:"modules"`
}

func modulesTestDB(t *testing.T) *sqlx.DB {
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

func callModules(t *testing.T, database *sqlx.DB, tenantID, method, body string, fn func(*gin.Context)) *httptest.ResponseRecorder {
	t.Helper()
	tx, err := database.BeginTxx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}
	ctx := middleware.WithTx(context.Background(), tx)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(method, "/admin/modules", strings.NewReader(body)).WithContext(ctx)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Set("tenant_id", tenantID)
	fn(c)
	if w.Code < 400 {
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit: %v", err)
		}
	}
	return w
}

func TestModulesEndpointsListAndUpdateFlags(t *testing.T) {
	database := modulesTestDB(t)
	tenantID := fmt.Sprintf("admin-mod-%d", time.Now().UnixNano()%1e9)
	service := &Service{database: nil}
	handler := NewHandler(service)

	tx, err := database.Beginx()
	if err != nil {
		t.Fatalf("begin cleanup setup: %v", err)
	}
	_, _ = tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID)
	_, _ = tx.Exec(`DELETE FROM feature_flags WHERE tenant_id = $1`, tenantID)
	_ = tx.Commit()
	t.Cleanup(func() {
		cleanup, err := database.Beginx()
		if err != nil {
			return
		}
		defer cleanup.Rollback()
		_, _ = cleanup.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID)
		_, _ = cleanup.Exec(`DELETE FROM feature_flags WHERE tenant_id = $1`, tenantID)
		_ = cleanup.Commit()
	})

	// No rows yet: all six modules are reported with the default (enabled).
	w := callModules(t, database, tenantID, http.MethodGet, "", handler.GetModules)
	if w.Code != http.StatusOK {
		t.Fatalf("get modules: got %d, want 200: %s", w.Code, w.Body.String())
	}
	var got modulesResponse
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	for _, key := range middleware.AllModules {
		enabled, present := got.Modules[key]
		if !present || !enabled {
			t.Fatalf("default modules[%s] = %v (present %v), want true", key, enabled, present)
		}
	}

	// Partial update: only the named modules change.
	w = callModules(t, database, tenantID, http.MethodPut, `{"modules":{"COMMS":false,"BOARDING":false}}`, handler.UpdateModules)
	if w.Code != http.StatusOK {
		t.Fatalf("update modules: got %d, want 200: %s", w.Code, w.Body.String())
	}
	got = modulesResponse{}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode update: %v", err)
	}
	if got.Modules["COMMS"] || got.Modules["BOARDING"] {
		t.Fatalf("updated modules = %+v, want COMMS and BOARDING false", got.Modules)
	}
	if !got.Modules["IN_KIND"] || !got.Modules["TRANSPORT"] || !got.Modules["TIMETABLE"] || !got.Modules["PARENT_PORTAL"] {
		t.Fatalf("update changed a module it was not given: %+v", got.Modules)
	}

	// The change is stored and read back on a fresh GET.
	w = callModules(t, database, tenantID, http.MethodGet, "", handler.GetModules)
	if w.Code != http.StatusOK {
		t.Fatalf("get modules after update: got %d, want 200: %s", w.Code, w.Body.String())
	}
	got = modulesResponse{}
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode after update: %v", err)
	}
	if got.Modules["COMMS"] || got.Modules["BOARDING"] || !got.Modules["TIMETABLE"] {
		t.Fatalf("stored modules = %+v, want COMMS/BOARDING false and TIMETABLE true", got.Modules)
	}

	// Unknown keys and null values are refused without writing anything.
	w = callModules(t, database, tenantID, http.MethodPut, `{"modules":{"NOT_A_MODULE":false}}`, handler.UpdateModules)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("unknown module: got %d, want 400: %s", w.Code, w.Body.String())
	}
	w = callModules(t, database, tenantID, http.MethodPut, `{"modules":{"COMMS":null}}`, handler.UpdateModules)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("null module value: got %d, want 400: %s", w.Code, w.Body.String())
	}
}
