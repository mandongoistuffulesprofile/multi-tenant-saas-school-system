package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"database/sql"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

func patchSetupStaff(t *testing.T, h *Handler, tenantID, userID string, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	payload, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPatch, "/platform/tenants/"+tenantID+"/setup/staff/"+userID, bytes.NewReader(payload))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Params = gin.Params{{Key: "id", Value: tenantID}, {Key: "user_id", Value: userID}}
	c.Set("user_id", "platform-admin")

	tx := platformTx(t, h)
	c.Set("tx", tx)
	c.Request = c.Request.WithContext(middleware.WithTx(c.Request.Context(), tx))

	h.SetupStaffUpdate(c)

	// The handler runs its own transaction for writes; this request-scoped
	// transaction is only used for reads and the audit log. Roll it back either
	// way so the test does not leave platform-side rows behind.
	tx.Rollback()
	return w
}

func TestSetupStaffUpdateDuplicateConflicts(t *testing.T) {
	h, tenantID := setupTestHandler(t)

	var userA, userB string
	inSetupTenant(t, h, tenantID, func(tx *sql.Tx) error {
		if err := tx.QueryRowContext(context.Background(),
			`INSERT INTO users (email, email_norm, phone_number, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING user_id`,
			"a-"+tenantID+"@example.test", "a-"+tenantID+"@example.test", "0711111111").Scan(&userA); err != nil {
			return err
		}
		if _, err := tx.ExecContext(context.Background(),
			`INSERT INTO tenant_memberships (user_id, tenant_id, role, status) VALUES ($1,$2,'TEACHER','ACTIVE')`,
			userA, tenantID); err != nil {
			return err
		}
		if err := tx.QueryRowContext(context.Background(),
			`INSERT INTO users (email, email_norm, phone_number, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING user_id`,
			"b-"+tenantID+"@example.test", "b-"+tenantID+"@example.test", "0722222222").Scan(&userB); err != nil {
			return err
		}
		if _, err := tx.ExecContext(context.Background(),
			`INSERT INTO tenant_memberships (user_id, tenant_id, role, status) VALUES ($1,$2,'TEACHER','ACTIVE')`,
			userB, tenantID); err != nil {
			return err
		}
		return nil
	})

	t.Run("valid edit", func(t *testing.T) {
		w := patchSetupStaff(t, h, tenantID, userA, map[string]any{
			"first_name":   "Pat",
			"last_name":    "Kamau",
			"phone_number": "0733333333",
			"email":        "pat-"+tenantID+"@example.test",
		})
		if w.Code != http.StatusOK {
			t.Fatalf("valid edit: got %d, want 200: %s", w.Code, w.Body.String())
		}
	})

	t.Run("duplicate email", func(t *testing.T) {
		w := patchSetupStaff(t, h, tenantID, userA, map[string]any{
			"first_name":   "Pat",
			"last_name":    "Kamau",
			"phone_number": "0733333333",
			"email":        "b-" + tenantID + "@example.test",
		})
		if w.Code != http.StatusConflict {
			t.Fatalf("duplicate email: got %d, want 409: %s", w.Code, w.Body.String())
		}
	})

	t.Run("duplicate phone", func(t *testing.T) {
		w := patchSetupStaff(t, h, tenantID, userA, map[string]any{
			"first_name":   "Pat",
			"last_name":    "Kamau",
			"phone_number": "0722222222",
			"email":        "pat-" + tenantID + "@example.test",
		})
		if w.Code != http.StatusConflict {
			t.Fatalf("duplicate phone: got %d, want 409: %s", w.Code, w.Body.String())
		}
	})
}
