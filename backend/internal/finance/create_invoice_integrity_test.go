package finance

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

// financeIntegrityFixture creates a tenant, school, current academic year and
// learner, returning the year and learner ids. The caller owns cleanup.
func financeIntegrityFixture(t *testing.T, database *db.DB, tenantID string) (yearID, learnerID string) {
	t.Helper()
	ctx := context.Background()
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1,$2,$3)`,
			tenantID, "Integrity School", tenantID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
			VALUES ($1,'2026','2026-01-01','2026-12-31',true) RETURNING year_id`, tenantID).Scan(&yearID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO learners (tenant_id, admission_number, first_name, last_name)
			VALUES ($1,$2,'A','B') RETURNING learner_id`, tenantID, fmt.Sprintf("INT-%d", time.Now().UnixNano())).Scan(&learnerID); err != nil {
			return err
		}
		return nil
	}); err != nil {
		t.Fatalf("fixture: %v", err)
	}
	return
}

func financeIntegrityCleanup(t *testing.T, database *db.DB, tenantID string) {
	t.Helper()
	ctx := context.Background()
	_ = database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		_, _ = tx.Exec(`DELETE FROM invoices WHERE tenant_id=$1`, tenantID)
		_, _ = tx.Exec(`DELETE FROM learners WHERE tenant_id=$1`, tenantID)
		_, _ = tx.Exec(`DELETE FROM academic_years WHERE tenant_id=$1`, tenantID)
		_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id=$1`, tenantID)
		return nil
	})
}

func TestCreateInvoiceIgnoresClientAmountPaidAndStatus(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := fmt.Sprintf("inv-integrity-%d", time.Now().UnixNano())
	yearID, learnerID := financeIntegrityFixture(t, database, tenantID)
	t.Cleanup(func() { financeIntegrityCleanup(t, database, tenantID) })

	svc := NewService(database)
	ctx := context.Background()
	var invoiceID string
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		svcCtx := middleware.WithTx(context.Background(), tx.Tx)
		created, err := svc.CreateInvoice(svcCtx, tenantID, Invoice{
			LearnerID:      learnerID,
			AcademicYearID: yearID,
			TotalAmount:    money.New(10000),
			// Client lies: claims already paid in full.
			AmountPaid: money.New(5000),
			Status:     "FULLY_PAID",
		})
		if err != nil {
			return err
		}
		invoiceID = created.InvoiceID
		return nil
	}); err != nil {
		t.Fatalf("CreateInvoice: %v", err)
	}

	var status string
	var amountPaid, amountOutstanding money.Decimal
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		return tx.QueryRow(
			`SELECT status, amount_paid, amount_outstanding FROM invoices WHERE invoice_id=$1`,
			invoiceID).Scan(&status, &amountPaid, &amountOutstanding)
	}); err != nil {
		t.Fatalf("read invoice: %v", err)
	}
	if status != "ISSUED" {
		t.Fatalf("expected stored status ISSUED, got %q", status)
	}
	if !amountPaid.Equal(money.Zero()) {
		t.Fatalf("expected stored amount_paid 0, got %s", amountPaid)
	}
	if !amountOutstanding.Equal(money.New(10000)) {
		t.Fatalf("expected stored amount_outstanding 10000, got %s", amountOutstanding)
	}
}

func TestCreateInvoiceRejectsNonCanonicalStatus(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := fmt.Sprintf("inv-integrity-%d", time.Now().UnixNano()+1)
	yearID, learnerID := financeIntegrityFixture(t, database, tenantID)
	t.Cleanup(func() { financeIntegrityCleanup(t, database, tenantID) })

	svc := NewService(database)
	ctx := context.Background()
	var persistedID string
	if err := database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		svcCtx := middleware.WithTx(context.Background(), tx.Tx)
		_, err := svc.CreateInvoice(svcCtx, tenantID, Invoice{
			LearnerID:      learnerID,
			AcademicYearID: yearID,
			TotalAmount:    money.New(10000),
			Status:         "VOIDED",
		})
		if err == nil {
			_ = tx.QueryRow(`SELECT invoice_id FROM invoices WHERE learner_id=$1`, learnerID).Scan(&persistedID)
		}
		return err
	}); err == nil {
		t.Fatal("expected CreateInvoice to reject non-canonical status VOIDED")
	}
	if persistedID != "" {
		t.Fatalf("non-canonical status invoice was persisted: %s", persistedID)
	}
}

func TestIsCanonicalInvoiceStatus(t *testing.T) {
	valid := []string{"DRAFT", "ISSUED", "PARTIALLY_PAID", "FULLY_PAID", "CANCELLED", "WAIVED", "SUSPENDED"}
	for _, s := range valid {
		if !isCanonicalInvoiceStatus(s) {
			t.Errorf("expected %q to be canonical", s)
		}
	}
	invalid := []string{"VOIDED", "OUTSTANDING", "PAID", "SENT", "", "issued", "fully_paid"}
	for _, s := range invalid {
		if isCanonicalInvoiceStatus(s) {
			t.Errorf("expected %q to be non-canonical", s)
		}
	}
}
