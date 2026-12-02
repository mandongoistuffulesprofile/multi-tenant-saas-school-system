package learner

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestGuardianLinkLifecycle drives the guardian endpoints against a migrated
// database: create a card, link it, refuse to remove the only link, add a
// second guardian, then unlink the first.
//
// The refusal is the point. Removing a learner's last guardian would leave the
// school with nobody to call for fees, gate collection or an emergency, and the
// damage is silent: the register still renders, just without a contact.
//
// It needs TEST_DATABASE_URL (a migrated, disposable database) and is skipped
// otherwise, like the other RLS tests in this repo.
func TestGuardianLinkLifecycle(t *testing.T) {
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
	tenantID := fmt.Sprintf("guardian-link-%d", suffix)
	admission := fmt.Sprintf("GL-%d", suffix%1000000)
	var learnerID string

	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Guardian Link School", tenantID,
		); err != nil {
			return err
		}
		return tx.QueryRow(
			`INSERT INTO learners (tenant_id, admission_number, first_name, last_name)
			 VALUES ($1, $2, 'Guardian', 'Learner') RETURNING learner_id::text`,
			tenantID, admission,
		).Scan(&learnerID)
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM learner_guardians WHERE learner_id = $1`, learnerID)
			_, _ = tx.Exec(`DELETE FROM guardians WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))

	// All steps share one request-scoped tenant transaction: that is the scoped
	// handle the identity middleware supplies in production, and the fixtures
	// created by one step (a guardian card, a link) must be visible to the next.
	// A fresh transaction per step would roll each fixture back before it could
	// be used.
	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	call := func(
		handle func(*gin.Context), method, path, body string, params map[string]string,
	) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		if body != "" {
			c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
			c.Request.Header.Set("Content-Type", "application/json")
		} else {
			c.Request = httptest.NewRequest(method, path, nil)
		}
		c.Set("tenant_id", tenantID)
		c.Set("tx", tenantTx.Tx)
		for key, value := range params {
			c.Params = append(c.Params, gin.Param{Key: key, Value: value})
		}
		handle(c)
		return recorder
	}

	decodeGuardianID := func(recorder *httptest.ResponseRecorder) string {
		t.Helper()
		var created struct {
			GuardianID string `json:"guardian_id"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &created); err != nil {
			t.Fatalf("decode guardian %q: %v", recorder.Body.String(), err)
		}
		return created.GuardianID
	}

	firstRec := call(handler.CreateGuardian, http.MethodPost, "/api/v1/guardians",
		`{"first_name":"Grace","last_name":"Wanjiku","phone_number":"254711000111"}`, nil)
	if firstRec.Code != http.StatusCreated {
		t.Fatalf("create guardian: status = %d, body = %s", firstRec.Code, firstRec.Body.String())
	}
	firstID := decodeGuardianID(firstRec)

	linkFirst := call(handler.LinkGuardian, http.MethodPost, "/api/v1/learners/"+learnerID+"/guardians",
		fmt.Sprintf(`{"guardian_id":%q,"relationship":"MOTHER"}`, firstID),
		map[string]string{"id": learnerID})
	if linkFirst.Code != http.StatusCreated {
		t.Fatalf("link guardian: status = %d, body = %s", linkFirst.Code, linkFirst.Body.String())
	}

	unlinkLast := call(handler.UnlinkGuardian, http.MethodDelete,
		"/api/v1/learners/"+learnerID+"/guardians/"+firstID, "",
		map[string]string{"id": learnerID, "guardian_id": firstID})
	if unlinkLast.Code != http.StatusConflict {
		t.Fatalf("unlink last guardian: status = %d, want 409, body = %s",
			unlinkLast.Code, unlinkLast.Body.String())
	}

	secondRec := call(handler.CreateGuardian, http.MethodPost, "/api/v1/guardians",
		`{"first_name":"Peter","last_name":"Otieno","phone_number":"254711000222"}`, nil)
	if secondRec.Code != http.StatusCreated {
		t.Fatalf("create second guardian: status = %d, body = %s", secondRec.Code, secondRec.Body.String())
	}
	secondID := decodeGuardianID(secondRec)

	linkSecond := call(handler.LinkGuardian, http.MethodPost, "/api/v1/learners/"+learnerID+"/guardians",
		fmt.Sprintf(`{"guardian_id":%q,"relationship":"FATHER"}`, secondID),
		map[string]string{"id": learnerID})
	if linkSecond.Code != http.StatusCreated {
		t.Fatalf("link second guardian: status = %d, body = %s", linkSecond.Code, linkSecond.Body.String())
	}

	unlinkAgain := call(handler.UnlinkGuardian, http.MethodDelete,
		"/api/v1/learners/"+learnerID+"/guardians/"+firstID, "",
		map[string]string{"id": learnerID, "guardian_id": firstID})
	if unlinkAgain.Code != http.StatusOK {
		t.Fatalf("unlink with two links: status = %d, body = %s", unlinkAgain.Code, unlinkAgain.Body.String())
	}
}
