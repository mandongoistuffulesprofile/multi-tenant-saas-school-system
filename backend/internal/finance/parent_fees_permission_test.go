package finance

import (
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

// learner_guardians.can_view_fees decides whether a guardian may see fees. The
// flag was stored by the learner wizard and the guardian endpoints but never
// read, so any linked guardian could list every invoice and receipt for their
// linked learners. These drive the real handlers, in a tenant transaction, the
// way the middleware does.
//
// Needs TEST_DATABASE_URL and is skipped otherwise, like the other RLS tests.
func TestParentFeeViewsRequireCanViewFees(t *testing.T) {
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
	tenantID := fmt.Sprintf("parent-fees-%d", suffix)
	email := fmt.Sprintf("guardian-%d@parent-fees.example", suffix)
	userPhone := fmt.Sprintf("2547%d", suffix%10000000)

	var guardianUserID, learnerID string
	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			tenantID, "Parent Fees School", tenantID,
		); err != nil {
			return err
		}
		var yearID string
		if err := tx.QueryRow(
			`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
			 VALUES ($1, '2026', '2026-01-01', '2026-12-31', true) RETURNING year_id`,
			tenantID,
		).Scan(&yearID); err != nil {
			return err
		}
		if err := tx.QueryRow(
			`INSERT INTO learners (tenant_id, admission_number, first_name, last_name)
			 VALUES ($1, $2, 'Amina', 'Wanjiru') RETURNING learner_id`,
			tenantID, fmt.Sprintf("PFP-%d", suffix%1000000),
		).Scan(&learnerID); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO invoices (tenant_id, invoice_number, learner_id, academic_year_id,
				status, total_amount, amount_paid, amount_outstanding, issue_date, due_date)
			 VALUES ($1, $2, $3, $4, 'SENT', 12000, 0, 12000, '2026-01-05', '2026-02-05')`,
			tenantID, fmt.Sprintf("INV-PFP-%d", suffix%1000000), learnerID, yearID,
		); err != nil {
			return err
		}
		if err := tx.QueryRow(
			`INSERT INTO users (email, email_norm, phone_number, password_hash)
			 VALUES ($1::citext, LOWER($1::text), $2, 'x:x') RETURNING user_id::text`,
			email, userPhone,
		).Scan(&guardianUserID); err != nil {
			return err
		}
		var guardianID string
		if err := tx.QueryRow(
			`INSERT INTO guardians (tenant_id, first_name, last_name, phone_number, user_id)
			 VALUES ($1, 'Grace', 'Wanjiru', $2, $3) RETURNING guardian_id`,
			tenantID, userPhone, guardianUserID,
		).Scan(&guardianID); err != nil {
			return err
		}
		_, err := tx.Exec(
			`INSERT INTO learner_guardians (learner_id, guardian_id, relationship, can_collect, can_view_fees)
			 VALUES ($1, $2, 'Mother', false, false)`,
			learnerID, guardianID)
		return err
	}); err != nil {
		t.Fatalf("create fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM learner_guardians WHERE learner_id = $1`, learnerID)
			_, _ = tx.Exec(`DELETE FROM invoices WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM guardians WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM academic_years WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id = $1`, tenantID)
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
		_, _ = database.Exec(`DELETE FROM users WHERE user_id = $1`, guardianUserID)
	})

	handler := NewHandler(NewService(database))

	// call runs one parent read in its own tenant transaction, exactly as the
	// middleware would, and returns the recorder plus that transaction so the
	// caller can inspect what the request wrote.
	call := func(path string, run func(*gin.Context)) (*httptest.ResponseRecorder, *db.Tx) {
		t.Helper()
		tx, err := database.BeginTenantTx(tenantID, guardianUserID)
		if err != nil {
			t.Fatalf("begin tenant tx: %v", err)
		}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		req := httptest.NewRequest(http.MethodGet, path, nil)
		c.Request = req.WithContext(middleware.WithTx(req.Context(), tx.Tx))
		c.Set("tenant_id", tenantID)
		c.Set("user_id", guardianUserID)
		c.Set("tx", tx.Tx)
		run(c)
		return w, tx
	}

	gin.SetMode(gin.TestMode)

	// The link does not allow fee visibility, so both views refuse.
	invoicesRec, invoicesTx := call("/api/v1/finance/parent/invoices", handler.ListParentInvoices)
	defer invoicesTx.Rollback()
	if invoicesRec.Code != http.StatusForbidden {
		t.Fatalf("invoices with can_view_fees=false: got %d, want 403: %s", invoicesRec.Code, invoicesRec.Body.String())
	}
	var refusal map[string]any
	if err := json.Unmarshal(invoicesRec.Body.Bytes(), &refusal); err != nil {
		t.Fatalf("decode refusal %q: %v", invoicesRec.Body.String(), err)
	}
	if refusal["code"] != "FORBIDDEN" {
		t.Fatalf("refusal code is %v, want FORBIDDEN", refusal["code"])
	}

	paymentsRec, paymentsTx := call("/api/v1/finance/parent/payments", handler.ListParentPayments)
	defer paymentsTx.Rollback()
	if paymentsRec.Code != http.StatusForbidden {
		t.Fatalf("payments with can_view_fees=false: got %d, want 403: %s", paymentsRec.Code, paymentsRec.Body.String())
	}

	// Enabling the flag is the school's decision and must open the views for the
	// learner behind that link.
	if err := database.WithTenant(t.Context(), tenantID, "", func(tx *db.Tx) error {
		_, err := tx.Exec(`UPDATE learner_guardians SET can_view_fees = true WHERE learner_id = $1`, learnerID)
		return err
	}); err != nil {
		t.Fatalf("enable can_view_fees: %v", err)
	}

	invoicesRec, invoicesTx2 := call("/api/v1/finance/parent/invoices", handler.ListParentInvoices)
	defer invoicesTx2.Rollback()
	if invoicesRec.Code != http.StatusOK {
		t.Fatalf("invoices with can_view_fees=true: got %d, want 200: %s", invoicesRec.Code, invoicesRec.Body.String())
	}
	var invoices []Invoice
	if err := json.Unmarshal(invoicesRec.Body.Bytes(), &invoices); err != nil {
		t.Fatalf("decode invoices %q: %v", invoicesRec.Body.String(), err)
	}
	if len(invoices) != 1 || invoices[0].LearnerID != learnerID {
		t.Fatalf("got %d invoices for the linked learner, want exactly theirs", len(invoices))
	}
}
