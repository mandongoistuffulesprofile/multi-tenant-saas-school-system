package learner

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
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TestLearnerSingleSchoolIdentity checks migration 0085: the same active learner
// record cannot exist in two schools by UPI, KEMIS UPI, or name plus date of
// birth. A learner who left the first school (status changed) can be admitted
// at a second school.
func TestLearnerSingleSchoolIdentity(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	ctx := context.Background()
	suffix := time.Now().UnixNano()
	tenantA := fmt.Sprintf("xs-learn-a-%d", suffix)
	tenantB := fmt.Sprintf("xs-learn-b-%d", suffix)
	tenantC := fmt.Sprintf("xs-learn-c-%d", suffix)

	mkSchool := func(id string) {
		t.Helper()
		if err := database.WithTenant(ctx, id, "", func(tx *db.Tx) error {
			_, err := tx.Exec(
				`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
				id, "Cross Learner "+id, id,
			)
			return err
		}); err != nil {
			t.Fatalf("create school %s: %v", id, err)
		}
		t.Cleanup(func() {
			_ = database.WithTenant(ctx, id, "", func(tx *db.Tx) error {
				_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id = $1`, id)
				_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, id)
				return nil
			})
		})
	}
	mkSchool(tenantA)
	mkSchool(tenantB)
	mkSchool(tenantC)

	gin.SetMode(gin.TestMode)
	handler := NewHandler(NewService(database))

	call := func(tenantID, method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		tx, err := database.BeginTenantTx(tenantID, "")
		if err != nil {
			t.Fatalf("begin tenant tx: %v", err)
		}
		defer tx.Rollback()
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(method, path, strings.NewReader(body))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set("tenant_id", tenantID)
		c.Set("tx", tx.Tx)
		handler.CreateLearner(c)
		if recorder.Code < 400 {
			if err := tx.Commit(); err != nil {
				t.Fatalf("commit: %v", err)
			}
		}
		return recorder
	}

	upi := fmt.Sprintf("UPI%011d", suffix%100000000000)
	kemis := fmt.Sprintf("KEM%011d", suffix%100000000000)
	admissionA := fmt.Sprintf("XA-%d", suffix%1000000)
	admissionB := fmt.Sprintf("XB-%d", suffix%1000000)
	firstName := fmt.Sprintf("Zawadi%d", suffix%10000)
	secondName := fmt.Sprintf("Amani%d", suffix%10000)

	// School A: the original active record.
	first := call(tenantA, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":%q,"upi_nemis_number":%q,"first_name":%q,"last_name":"Mwangi","date_of_birth":"2013-04-12"}`, admissionA, upi, firstName))
	if first.Code != http.StatusCreated {
		t.Fatalf("create in school A: status = %d body = %s", first.Code, first.Body.String())
	}

	// Same UPI, different name and date of birth, in school B: refused.
	sameUPI := call(tenantB, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":%q,"upi_nemis_number":%q,"first_name":"Baraka","last_name":"Otieno","date_of_birth":"2012-01-02"}`, admissionB, upi))
	if sameUPI.Code != http.StatusConflict || !strings.Contains(sameUPI.Body.String(), "LEARNER_ALREADY_EXISTS") {
		t.Fatalf("same UPI in school B: status = %d body = %s", sameUPI.Code, sameUPI.Body.String())
	}

	// Same name and date of birth, different learner number, in school C: refused.
	sameName := call(tenantC, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":"XC-%d","first_name":%q,"last_name":"Mwangi","date_of_birth":"2013-04-12"}`, suffix%1000000, firstName))
	if sameName.Code != http.StatusConflict || !strings.Contains(sameName.Body.String(), "LEARNER_ALREADY_EXISTS") {
		t.Fatalf("same name and date of birth in school C: status = %d body = %s", sameName.Code, sameName.Body.String())
	}

	// Same KEMIS UPI in another school: refused.
	aKemis := call(tenantA, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":"XK-%d","kemis_upi":%q,"first_name":%q,"last_name":"Njeri","date_of_birth":"2014-07-19"}`, suffix%1000000, kemis, secondName))
	if aKemis.Code != http.StatusCreated {
		t.Fatalf("create KEMIS learner in A: status = %d body = %s", aKemis.Code, aKemis.Body.String())
	}
	sameKemis := call(tenantB, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":"XK-B-%d","kemis_upi":%q,"first_name":"Neema","last_name":"Achieng","date_of_birth":"2014-09-01"}`, suffix%1000000, kemis))
	if sameKemis.Code != http.StatusConflict || !strings.Contains(sameKemis.Body.String(), "LEARNER_ALREADY_EXISTS") {
		t.Fatalf("same KEMIS UPI in school B: status = %d body = %s", sameKemis.Code, sameKemis.Body.String())
	}

	// Transfer path: mark the school A record as TRANSFERRED_OUT, then the same
	// learner can be admitted at school B with the same UPI and identity.
	if err := database.WithTenant(ctx, tenantA, "", func(tx *db.Tx) error {
		_, err := tx.Exec(
			`UPDATE learners SET status = 'TRANSFERRED_OUT' WHERE tenant_id = $1 AND admission_number = $2`,
			tenantA, admissionA,
		)
		return err
	}); err != nil {
		t.Fatalf("mark transferred: %v", err)
	}
	var created struct {
		LearnerID string `json:"learner_id"`
	}
	transfer := call(tenantB, http.MethodPost, "/api/v1/learners",
		fmt.Sprintf(`{"admission_number":%q,"upi_nemis_number":%q,"first_name":%q,"last_name":"Mwangi","date_of_birth":"2013-04-12"}`, admissionB, upi, firstName))
	if transfer.Code != http.StatusCreated {
		t.Fatalf("transfer to school B: status = %d body = %s", transfer.Code, transfer.Body.String())
	}
	if err := json.Unmarshal(transfer.Body.Bytes(), &created); err != nil || created.LearnerID == "" {
		t.Fatalf("decode transfer response: %v body = %s", err, transfer.Body.String())
	}
}
