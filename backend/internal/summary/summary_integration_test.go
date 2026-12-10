package summary

import (
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

func TestRefreshLearnerFeeBalanceSummary(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := "summary-fee-" + strconv.FormatInt(time.Now().UnixNano(), 10)
	tx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tx.Rollback()

	mustExec := func(q string, args ...interface{}) {
		t.Helper()
		if _, err := tx.Exec(q, args...); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}

	var yearID string
	if err := tx.QueryRow(`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date) VALUES ($1, '2026', '2026-01-01', '2026-12-31') RETURNING year_id::text`, tenantID).Scan(&yearID); err != nil {
		t.Fatalf("academic year: %v", err)
	}

	learnerID := uuid.NewString()
	mustExec(`INSERT INTO invoices (tenant_id, invoice_number, learner_id, academic_year_id, status, total_amount, amount_paid, amount_outstanding) VALUES ($1, 'INV-1', $2, $3, 'ISSUED', 1000, 250, 750)`, tenantID, learnerID, yearID)
	mustExec(`INSERT INTO invoices (tenant_id, invoice_number, learner_id, academic_year_id, status, total_amount, amount_paid, amount_outstanding) VALUES ($1, 'INV-2', $2, $3, 'ISSUED', 500, 500, 0)`, tenantID, learnerID, yearID)

	if err := RefreshLearnerFeeBalance(tx.Tx, tenantID, learnerID); err != nil {
		t.Fatalf("refresh: %v", err)
	}

	var totalInvoiced, totalPaid, outstanding string
	var count int
	if err := tx.QueryRow(`SELECT total_invoiced::text, total_paid::text, outstanding::text, invoice_count FROM learner_fee_balance_summary WHERE tenant_id = $1 AND learner_id = $2`, tenantID, learnerID).Scan(&totalInvoiced, &totalPaid, &outstanding, &count); err != nil {
		t.Fatalf("read summary: %v", err)
	}
	if totalInvoiced != "1500.00" || totalPaid != "750.00" || outstanding != "750.00" || count != 2 {
		t.Fatalf("summary = %s/%s/%s/%d, want 1500.00/750.00/750.00/2", totalInvoiced, totalPaid, outstanding, count)
	}
}

func TestRefreshClassRankingSummary(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	tenantID := "summary-rank-" + strconv.FormatInt(time.Now().UnixNano(), 10)
	tx, err := database.BeginTenantTx(tenantID, "")
	if err != nil {
		t.Fatalf("begin tenant tx: %v", err)
	}
	defer tx.Rollback()

	mustExec := func(q string, args ...interface{}) {
		t.Helper()
		if _, err := tx.Exec(q, args...); err != nil {
			t.Fatalf("exec %q: %v", q, err)
		}
	}

	var yearID string
	if err := tx.QueryRow(`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date) VALUES ($1, '2026', '2026-01-01', '2026-12-31') RETURNING year_id::text`, tenantID).Scan(&yearID); err != nil {
		t.Fatalf("academic year: %v", err)
	}
	var templateID string
	if err := tx.QueryRow(`INSERT INTO report_templates (tenant_id, template_name, template_type, grade_band, template_config) VALUES ($1, 'Termly', 'CBC', 'UPPER_PRIMARY', '{}') RETURNING template_id::text`, tenantID).Scan(&templateID); err != nil {
		t.Fatalf("template: %v", err)
	}
	var runID string
	if err := tx.QueryRow(`INSERT INTO report_runs (tenant_id, template_id, academic_year_id, grade_id, status) VALUES ($1, $2, $3, 'G5', 'PUBLISHED') RETURNING run_id::text`, tenantID, templateID, yearID).Scan(&runID); err != nil {
		t.Fatalf("run: %v", err)
	}

	cardID1 := uuid.NewString()
	cardID2 := uuid.NewString()
	learner1 := uuid.NewString()
	learner2 := uuid.NewString()
	mustExec(`INSERT INTO report_cards (card_id, tenant_id, run_id, learner_id, card_number, academic_year_id, grade_id, position, total_score, max_score, percentage, status, published_at) VALUES ($1, $2, $3, $4, 'C1', $5, 'G5', 1, 8, 10, 80, 'PUBLISHED', now())`, cardID1, tenantID, runID, learner1, yearID)
	mustExec(`INSERT INTO report_cards (card_id, tenant_id, run_id, learner_id, card_number, academic_year_id, grade_id, position, total_score, max_score, percentage, status, published_at) VALUES ($1, $2, $3, $4, 'C2', $5, 'G5', 2, 6, 10, 60, 'PUBLISHED', now())`, cardID2, tenantID, runID, learner2, yearID)

	if err := RefreshClassRankings(tx.Tx, tenantID, runID); err != nil {
		t.Fatalf("refresh: %v", err)
	}

	var count int
	if err := tx.QueryRow(`SELECT count(*) FROM class_ranking_summary WHERE tenant_id = $1 AND run_id = $2`, tenantID, runID).Scan(&count); err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 2 {
		t.Fatalf("count = %d, want 2", count)
	}
	var pos int
	var total string
	if err := tx.QueryRow(`SELECT position, total_score::text FROM class_ranking_summary WHERE tenant_id = $1 AND card_id = $2`, tenantID, cardID1).Scan(&pos, &total); err != nil {
		t.Fatalf("read: %v", err)
	}
	if pos != 1 || total != "8.00" {
		t.Fatalf("row = %d/%s, want 1/8.00", pos, total)
	}
}