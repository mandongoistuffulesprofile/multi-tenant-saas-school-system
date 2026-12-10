package finance

import (
	"context"
	"net/http"
	"os"
	"testing"
)

func TestRecordPaymentUpdatesFeeBalanceSummary(t *testing.T) {
	if os.Getenv("TEST_DATABASE_URL") == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	f := newPaymentFixture(t)

	w := recordPayment(t, f, nil)
	if w.Code != http.StatusCreated {
		t.Fatalf("got %d, want 201: %s", w.Code, w.Body.String())
	}

	read, err := f.database.BeginTxx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin read: %v", err)
	}
	defer read.Rollback()
	if _, err := read.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, f.tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}

	var totalInvoiced, totalPaid, outstanding string
	if err := read.QueryRow(
		`SELECT total_invoiced::text, total_paid::text, outstanding::text
		 FROM learner_fee_balance_summary
		 WHERE tenant_id = $1 AND learner_id = $2`,
		f.tenantID, f.learnerID).Scan(&totalInvoiced, &totalPaid, &outstanding); err != nil {
		t.Fatalf("summary not updated by RecordPayment: %v", err)
	}
	if totalInvoiced != "10000.00" || totalPaid != "2500.00" || outstanding != "7500.00" {
		t.Fatalf("summary = %s/%s/%s, want 10000.00/2500.00/7500.00",
			totalInvoiced, totalPaid, outstanding)
	}
}