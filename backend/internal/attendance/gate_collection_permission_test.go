package attendance

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

// A guardian badge tapped at the gate is a collection: the guardian is taking a
// learner home. learner_guardians.can_collect says which guardians may do that,
// but the flag was stored and never read, so every guardian badge opened the
// gate. A refused tap still has to reach the gate log, marked unverified.
//
// Needs TEST_DATABASE_URL and is skipped otherwise, like the other RLS tests.
func TestGateCollectionRequiresCanCollect(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("gate-collect-%d", suffix)
	tagUID := fmt.Sprintf("GC-%d", suffix%1000000)
	var learnerID string

	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Gate Collection School", tenantID,
		); err != nil {
			return err
		}
		if err := tx.QueryRow(
			`INSERT INTO learners (tenant_id, admission_number, first_name, last_name)
			 VALUES ($1, $2, 'Amina', 'Wanjiru') RETURNING learner_id`,
			tenantID, fmt.Sprintf("GC-%d", suffix%1000000),
		).Scan(&learnerID); err != nil {
			return err
		}
		var guardianID string
		if err := tx.QueryRow(
			`INSERT INTO guardians (tenant_id, first_name, last_name, phone_number)
			 VALUES ($1, 'Grace', 'Wanjiru', $2) RETURNING guardian_id`,
			tenantID, fmt.Sprintf("2547%d", (suffix/7)%10000000),
		).Scan(&guardianID); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO learner_guardians (learner_id, guardian_id, relationship, can_collect, can_view_fees)
			 VALUES ($1, $2, 'Mother', false, true)`,
			learnerID, guardianID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO gate_devices (tenant_id, device_name, device_type, pairing_code, is_paired)
			 VALUES ($1, 'Main gate kiosk', 'KIOSK', $2, true)`,
			tenantID, fmt.Sprintf("PG%011d", suffix%100000000000),
		); err != nil {
			return err
		}
		_, err := tx.Exec(
			`INSERT INTO rfid_tags (tenant_id, tag_uid, holder_type, holder_id)
			 VALUES ($1, $2, 'GUARDIAN', $3)`,
			tenantID, tagUID, guardianID)
		return err
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM rfid_tags WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM gate_events WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM gate_devices WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM learner_guardians WHERE learner_id = $1`, learnerID)
			_, _ = tx.Exec(`DELETE FROM guardians WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))

	// scan drives POST /gate/scan the way the middleware does and returns the
	// response with the transaction still open, so the gate log can be read.
	scan := func() (int, map[string]any, *db.Tx) {
		t.Helper()
		tx, err := database.BeginTenantTx(tenantID, "")
		if err != nil {
			t.Fatalf("begin tenant tx: %v", err)
		}
		payload, _ := json.Marshal(map[string]any{"passcode": tagUID})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/gate/scan", bytes.NewReader(payload))
		req.Header.Set("Content-Type", "application/json")
		c.Request = req.WithContext(middleware.WithTx(req.Context(), tx.Tx))
		c.Set("tenant_id", tenantID)
		c.Set("tx", tx.Tx)
		handler.ScanGate(c)

		var body map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode %q: %v", w.Body.String(), err)
		}
		return w.Code, body, tx
	}

	// Denied: the guardian may not collect, so the gate stays shut and the tap is
	// recorded as unverified rather than disappearing.
	status, body, tx := scan()
	if status != http.StatusOK {
		tx.Rollback()
		t.Fatalf("scan status = %d, body = %v", status, body)
	}
	if body["verified"] != false {
		tx.Rollback()
		t.Fatalf("guardian without can_collect was verified: %v", body)
	}
	if body["code"] != "COLLECTION_NOT_PERMITTED" {
		tx.Rollback()
		t.Fatalf("code = %v, want COLLECTION_NOT_PERMITTED", body["code"])
	}
	var deniedEvents int
	if err := tx.QueryRow(
		`SELECT COUNT(*) FROM gate_events
		 WHERE tenant_id = $1 AND holder_type = 'GUARDIAN' AND verified = false`,
		tenantID).Scan(&deniedEvents); err != nil {
		tx.Rollback()
		t.Fatalf("read denied gate events: %v", err)
	}
	tx.Rollback()
	if deniedEvents != 1 {
		t.Fatalf("refused collection wrote %d unverified gate events, want 1", deniedEvents)
	}

	// Allowed: the same badge opens the gate once the school grants collection.
	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(`UPDATE learner_guardians SET can_collect = true WHERE learner_id = $1`, learnerID)
		return err
	}); err != nil {
		t.Fatalf("enable can_collect: %v", err)
	}

	status, body, tx = scan()
	defer tx.Rollback()
	if status != http.StatusOK {
		t.Fatalf("scan status = %d, body = %v", status, body)
	}
	if body["verified"] != true {
		t.Fatalf("guardian with can_collect was refused: %v", body)
	}
	if body["holder_type"] != "GUARDIAN" {
		t.Fatalf("holder_type = %v, want GUARDIAN", body["holder_type"])
	}
}
