package exports

import (
	"bytes"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

func TestExportsCSVAndXLSX(t *testing.T) {
	url := os.Getenv("TEST_APP_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_APP_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("exports-%d", suffix)

	// Seed minimal fixtures.
	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1,$2,$3)`,
			tenantID, "Exports School", tenantID); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO learners (tenant_id, admission_number, first_name, last_name) VALUES ($1,$2,'Exp','Learner')`,
			tenantID, fmt.Sprintf("EXP-%d", suffix)); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO school_events (tenant_id, title, event_date) VALUES ($1,$2,CURRENT_DATE)`,
			tenantID, "Export Event"); err != nil {
			return err
		}
		var yearID string
		if err := tx.QueryRow(`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date) VALUES ($1,'2026',CURRENT_DATE,CURRENT_DATE+365) RETURNING year_id`,
			tenantID).Scan(&yearID); err != nil {
			return err
		}
		var learnerID string
		if err := tx.QueryRow(`SELECT learner_id FROM learners WHERE tenant_id=$1 LIMIT 1`, tenantID).Scan(&learnerID); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO invoices (tenant_id, invoice_number, learner_id, academic_year_id, status, total_amount, amount_paid, amount_outstanding) VALUES ($1,$2,$3,$4,'DRAFT',100,0,100)`,
			tenantID, fmt.Sprintf("INV-%d", suffix), learnerID, yearID); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, status) VALUES ($1,$2,$3,'CASH',50,'COMPLETED')`,
			tenantID, fmt.Sprintf("PAY-%d", suffix), learnerID); err != nil {
			return err
		}
		return nil
	}); err != nil {
		t.Fatalf("seed: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			for _, q := range []string{
				`DELETE FROM payments WHERE tenant_id=$1`,
				`DELETE FROM invoices WHERE tenant_id=$1`,
				`DELETE FROM academic_years WHERE tenant_id=$1`,
				`DELETE FROM school_events WHERE tenant_id=$1`,
				`DELETE FROM learners WHERE tenant_id=$1`,
				`DELETE FROM schools WHERE tenant_id=$1`,
			} {
				_, _ = tx.Exec(q, tenantID)
			}
			return nil
		})
	})

	tenantTx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tenantTx.Rollback()

	gin.SetMode(gin.TestMode)
	h := NewHandler()

	cases := []struct {
		name    string
		handler func(*gin.Context)
		csvHead string
	}{
		{"learners", h.ExportLearners, "Admission No"},
		{"events", h.ExportEvents, "Title"},
		{"invoices", h.ExportInvoices, "Invoice No"},
		{"payments", h.ExportPayments, "Payment Ref"},
	}

	for _, tc := range cases {
		for _, format := range []string{"csv", "xlsx"} {
			t.Run(tc.name+"-"+format, func(t *testing.T) {
				recorder := httptest.NewRecorder()
				c, _ := gin.CreateTestContext(recorder)
				c.Request = httptest.NewRequest(http.MethodGet, "/exports/"+tc.name+"?format="+format, nil)
				c.Set("tenant_id", tenantID)
				c.Set("tx", tenantTx.Tx)
				tc.handler(c)
				if recorder.Code != http.StatusOK {
					t.Fatalf("status=%d body=%s", recorder.Code, recorder.Body.String())
				}
				if format == "csv" {
					if !bytes.Contains(recorder.Body.Bytes(), []byte(tc.csvHead)) {
						t.Fatalf("csv missing header %q: %s", tc.csvHead, recorder.Body.String())
					}
				} else {
					if len(recorder.Body.Bytes()) < 4 || string(recorder.Body.Bytes()[:2]) != "PK" {
						t.Fatalf("xlsx not a zip: %x", recorder.Body.Bytes()[:4])
					}
				}
			})
		}
	}
}

func TestCSVEscape(t *testing.T) {
	if got := csvEscape("a,b"); got != `"a,b"` {
		t.Fatalf("got %q", got)
	}
	if got := csvEscape("plain"); got != "plain" {
		t.Fatalf("got %q", got)
	}
}