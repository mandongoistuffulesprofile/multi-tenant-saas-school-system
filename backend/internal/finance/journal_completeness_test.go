package finance

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

type journalFixture struct {
	db         *db.DB
	tenantID   string
	userID     string
	learnerID  string
	invoiceID  string
	categoryID string
	yearID     string
	termID     string
}

// seedJournalFixture creates one tenant with a learner, a TUITION category and
// an open 1,000 invoice with one matching invoice line.
func seedJournalFixture(t *testing.T) *journalFixture {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(func() { database.Close() })

	suffix := strconv.FormatInt(time.Now().UnixNano(), 10)
	f := &journalFixture{
		db:       database,
		tenantID: "journal-" + suffix,
		userID:   "00000000-0000-0000-0000-0000000000" + suffix[len(suffix)-2:],
	}
	ctx := context.Background()
	if err := database.WithTenant(ctx, f.tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, 'Journal School', $1)`, f.tenantID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
			VALUES ($1, '2026', '2026-01-01', '2026-12-31', true) RETURNING year_id`, f.tenantID).Scan(&f.yearID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO terms (tenant_id, year_id, term_number, term_label, start_date, end_date)
			VALUES ($1, $2, 1, 'Term 1', '2026-01-05', '2026-04-10') RETURNING term_id`, f.tenantID, f.yearID).Scan(&f.termID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO fee_categories (tenant_id, code, name) VALUES ($1, 'TUITION', 'Tuition')
			RETURNING category_id`, f.tenantID).Scan(&f.categoryID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO learners (tenant_id, admission_number, first_name, last_name, status)
			VALUES ($1, $2, 'Journal', 'Learner', 'ACTIVE') RETURNING learner_id`,
			f.tenantID, "ADM-"+suffix[:8]).Scan(&f.learnerID); err != nil {
			return err
		}
		if err := tx.QueryRow(`INSERT INTO invoices
			(tenant_id, invoice_number, learner_id, academic_year_id, term_id, status,
			 total_amount, amount_paid, amount_outstanding, issue_date)
			VALUES ($1, $2, $3, $4, $5, 'ISSUED', 1000, 0, 1000, '2026-01-06') RETURNING invoice_id`,
			f.tenantID, "INV-J-"+suffix[:6], f.learnerID, f.yearID, f.termID).Scan(&f.invoiceID); err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT INTO invoice_lines
			(tenant_id, invoice_id, category_id, description, quantity, unit_amount, line_amount, academic_year_id, term_id)
			VALUES ($1, $2, $3, 'Tuition', 1, 1000, 1000, $4, $5)`,
			f.tenantID, f.invoiceID, f.categoryID, f.yearID, f.termID); err != nil {
			return err
		}
		return postInvoiceJournal(ctx, tx, f.tenantID, f.userID, f.invoiceID, f.learnerID,
			[]feeLineDraft{{learnerID: f.learnerID, categoryID: f.categoryID, amount: money.New(1000), description: "Tuition"}},
			map[string]string{f.categoryID: "TUITION"})
	}); err != nil {
		t.Fatalf("seed: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(ctx, f.tenantID, "", func(tx *db.Tx) error {
			for _, stmt := range []string{
				`DELETE FROM refunds WHERE tenant_id = $1`,
				`DELETE FROM adjustments WHERE tenant_id = $1`,
				`DELETE FROM payment_allocations WHERE tenant_id = $1`,
				`DELETE FROM payment_ledger WHERE tenant_id = $1`,
				`DELETE FROM credits WHERE tenant_id = $1`,
				`DELETE FROM journal_lines WHERE tenant_id = $1`,
				`DELETE FROM journal_entries WHERE tenant_id = $1`,
				`DELETE FROM ledger_accounts WHERE tenant_id = $1`,
				`DELETE FROM invoice_lines WHERE tenant_id = $1`,
				`DELETE FROM invoices WHERE tenant_id = $1`,
				`DELETE FROM payments WHERE tenant_id = $1`,
				`DELETE FROM capitation_receipts WHERE tenant_id = $1`,
				`DELETE FROM mpesa_inbox WHERE tenant_id = $1`,
				`DELETE FROM mpesa_transactions WHERE tenant_id = $1`,
				`DELETE FROM school_payment_channels WHERE tenant_id = $1`,
				`DELETE FROM outbound_messages WHERE tenant_id = $1`,
				`DELETE FROM learners WHERE tenant_id = $1`,
				`DELETE FROM terms WHERE tenant_id = $1`,
				`DELETE FROM academic_years WHERE tenant_id = $1`,
				`DELETE FROM fee_categories WHERE tenant_id = $1`,
				`DELETE FROM schools WHERE tenant_id = $1`,
			} {
				_, _ = tx.Exec(stmt, f.tenantID)
			}
			return nil
		})
	})
	return f
}

func (f *journalFixture) tenantContext(t *testing.T, fn func(ctx context.Context, tx *db.Tx) error) {
	t.Helper()
	if err := f.db.WithTenant(context.Background(), f.tenantID, f.userID, func(tx *db.Tx) error {
		return fn(middleware.WithTx(context.Background(), tx.Tx), tx)
	}); err != nil {
		t.Fatalf("tenant tx: %v", err)
	}
}

func (f *journalFixture) entries(t *testing.T, sourceType string) []map[string]string {
	t.Helper()
	var rows []map[string]string
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		r, err := tx.Query(`SELECT je.id::text, COALESCE(je.source_id::text, ''), COALESCE(je.memo, ''),
				COALESCE(SUM(jl.debit), 0)::text, COALESCE(SUM(jl.credit), 0)::text
			FROM journal_entries je
			LEFT JOIN journal_lines jl ON jl.entry_id = je.id AND jl.tenant_id = je.tenant_id
			WHERE je.tenant_id = $1 AND je.source_type = $2
			GROUP BY je.id
			ORDER BY je.created_at`, f.tenantID, sourceType)
		if err != nil {
			return err
		}
		defer r.Close()
		for r.Next() {
			var id, sourceID, memo, debit, credit string
			if err := r.Scan(&id, &sourceID, &memo, &debit, &credit); err != nil {
				return err
			}
			rows = append(rows, map[string]string{
				"id": id, "source_id": sourceID, "memo": memo,
				"debit": money.New(debit).StringFixed(2), "credit": money.New(credit).StringFixed(2),
			})
		}
		return r.Err()
	})
	return rows
}

func (f *journalFixture) accountBalance(t *testing.T, code string) string {
	t.Helper()
	var balance string
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		return tx.QueryRow(`SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text
			FROM journal_lines jl
			JOIN ledger_accounts la ON la.id = jl.account_id AND la.tenant_id = jl.tenant_id
			WHERE jl.tenant_id = $1 AND la.code = $2`, f.tenantID, code).Scan(&balance)
	})
	return money.New(balance).StringFixed(2)
}

func (f *journalFixture) ledgerValid(t *testing.T) {
	t.Helper()
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		var unbalanced int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM (
			SELECT je.id FROM journal_entries je
			LEFT JOIN journal_lines jl ON jl.entry_id = je.id AND jl.tenant_id = je.tenant_id
			WHERE je.tenant_id = $1 GROUP BY je.id
			HAVING COALESCE(SUM(jl.debit),0) <> COALESCE(SUM(jl.credit),0) OR COUNT(jl.id) < 2) bad`, f.tenantID).Scan(&unbalanced); err != nil {
			return err
		}
		if unbalanced != 0 {
			t.Fatalf("journal has %d unbalanced entries", unbalanced)
		}
		return nil
	})
}

func TestCapitationReceiptPostsJournalAndLists(t *testing.T) {
	f := seedJournalFixture(t)

	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set("tenant_id", f.tenantID)
		c.Set("user_id", f.userID)
		c.Next()
	})
	router.Use(middleware.TenantTxMiddleware(f.db.DB, nil))
	router.POST("/capitation", NewHandler(NewService(f.db)).CreateCapitationReceipt)

	body := `{"receipt_number":"CAP-001","capitation_period":"2026-T1","learner_count":10,"amount_per_learner":1000}`
	req := httptest.NewRequest(http.MethodPost, "/capitation", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create capitation returned %d: %s", rec.Code, rec.Body.String())
	}
	var created struct {
		ReceiptID string `json:"receipt_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil || created.ReceiptID == "" {
		t.Fatalf("decode capitation: %v body %s", err, rec.Body.String())
	}

	entries := f.entries(t, "CAPITATION")
	if len(entries) != 1 || entries[0]["debit"] != "10000.00" || entries[0]["credit"] != "10000.00" {
		t.Fatalf("capitation journal entries = %+v, want one balanced 10000 entry", entries)
	}
	if got := f.accountBalance(t, "1010"); got != "10000.00" {
		t.Fatalf("bank balance = %s, want 10000.00", got)
	}
	if got := f.accountBalance(t, "4080"); got != "-10000.00" {
		t.Fatalf("capitation income balance = %s, want -10000.00", got)
	}
	f.ledgerValid(t)

	// Listing must work with the receipt's optional date/reference left NULL.
	var listed []CapitationReceipt
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		var err error
		listed, err = NewService(f.db).ListCapitationReceipts(ctx, f.tenantID)
		return err
	})
	if len(listed) != 1 || listed[0].ReceiptID != created.ReceiptID || listed[0].ReceivedAt != "" {
		t.Fatalf("listed capitation = %+v", listed)
	}
}

func TestReverseReceiptPostsMirrorJournal(t *testing.T) {
	f := seedJournalFixture(t)

	var paymentID string
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		if err := tx.QueryRow(`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, status)
			VALUES ($1, 'PAY-REV', $2, 'CASH', 1000, 'COMPLETED') RETURNING payment_id`,
			f.tenantID, f.learnerID).Scan(&paymentID); err != nil {
			return err
		}
		if _, err := ApplyReceipt(ctx, tx, ReceiptApplication{
			TenantID:  f.tenantID,
			UserID:    f.userID,
			PaymentID: paymentID,
			LearnerID: f.learnerID,
			Amount:    money.New(1000),
			Rule:      AllocationPriority,
			Reference: "PAY-REV",
		}); err != nil {
			return err
		}
		return ReverseReceipt(ctx, tx, f.tenantID, f.userID, paymentID, "cash returned")
	})

	if got := f.accountBalance(t, "1000"); got != "0.00" {
		t.Fatalf("cash balance after reversal = %s, want 0.00", got)
	}
	if got := f.accountBalance(t, "FEE_RECEIVABLE"); got != "1000.00" {
		t.Fatalf("fee receivable after reversal = %s, want 1000.00", got)
	}
	if entries := f.entries(t, "PAYMENT_REVERSAL"); len(entries) != 1 {
		t.Fatalf("payment reversal entries = %+v, want 1", entries)
	}
	f.ledgerValid(t)
}

func TestCancelInvoiceClearsBalanceAndReversesJournal(t *testing.T) {
	f := seedJournalFixture(t)
	service := NewService(f.db)
	var cancelled *Invoice
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		var err error
		cancelled, err = service.CancelInvoice(ctx, f.tenantID, f.invoiceID, f.userID)
		return err
	})
	if cancelled.Status != string(InvoiceCancelled) || money.ToCents(cancelled.AmountOutstanding) != 0 {
		t.Fatalf("cancelled invoice = %+v, want CANCELLED with zero outstanding", cancelled)
	}
	var storedStatus, outstanding string
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		return tx.QueryRow(`SELECT status, amount_outstanding::text FROM invoices WHERE invoice_id = $1::uuid`,
			f.invoiceID).Scan(&storedStatus, &outstanding)
	})
	if storedStatus != "CANCELLED" || money.New(outstanding).IsPositive() {
		t.Fatalf("stored invoice status=%s outstanding=%s, want CANCELLED/0", storedStatus, outstanding)
	}
	if entries := f.entries(t, "INVOICE_REVERSAL"); len(entries) != 1 {
		t.Fatalf("invoice reversal entries = %+v, want 1", entries)
	}
	if got := f.accountBalance(t, "FEE_RECEIVABLE"); got != "0.00" {
		t.Fatalf("fee receivable after cancel = %s, want 0.00", got)
	}
	if got := f.accountBalance(t, "4000"); got != "0.00" {
		t.Fatalf("tuition income after cancel = %s, want 0.00", got)
	}
	f.ledgerValid(t)
}

func TestWaiveInvoiceReversesInvoiceAndAdjustmentJournal(t *testing.T) {
	f := seedJournalFixture(t)
	service := NewService(f.db)
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		_, err := service.CreateAdjustment(ctx, f.tenantID, Adjustment{
			InvoiceID:      f.invoiceID,
			AdjustmentType: "DISCOUNT",
			Amount:         money.New(200),
			Reason:         "staff discount",
			CreatedBy:      f.userID,
		})
		return err
	})
	var waived *Invoice
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		var err error
		waived, err = service.WaiveInvoice(ctx, f.tenantID, f.invoiceID, f.userID)
		return err
	})
	if waived.Status != string(InvoiceWaived) || money.ToCents(waived.AmountOutstanding) != 0 {
		t.Fatalf("waived invoice = %+v, want WAIVED with zero outstanding", waived)
	}
	if entries := f.entries(t, "INVOICE_REVERSAL"); len(entries) != 1 {
		t.Fatalf("invoice reversal entries = %+v, want 1", entries)
	}
	if entries := f.entries(t, "ADJUSTMENT_REVERSAL"); len(entries) != 1 {
		t.Fatalf("adjustment reversal entries = %+v, want 1", entries)
	}
	for _, code := range []string{"FEE_RECEIVABLE", "4000", "4090"} {
		if got := f.accountBalance(t, code); got != "0.00" {
			t.Fatalf("account %s balance after waive = %s, want 0.00", code, got)
		}
	}
	f.ledgerValid(t)
}

func TestFlagRefundCreatesCreditRefundAndPostsPayoutJournal(t *testing.T) {
	f := seedJournalFixture(t)
	service := NewService(f.db)
	handler := NewHandler(service)

	var recorder *httptest.ResponseRecorder
	var transactionID string
	var admission string
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		if err := tx.QueryRow(`SELECT admission_number FROM learners WHERE learner_id = $1::uuid`,
			f.learnerID).Scan(&admission); err != nil {
			return err
		}
		var channelID string
		if err := tx.QueryRow(`INSERT INTO school_payment_channels
			(tenant_id, channel_type, shortcode_or_account, label, channel_token)
			VALUES ($1, 'PAYBILL', '555555', 'M-Pesa', $2) RETURNING channel_id::text`,
			f.tenantID, "TOKEN-"+f.tenantID).Scan(&channelID); err != nil {
			return err
		}
		externalID := "QX" + strconv.FormatInt(time.Now().UnixNano(), 10)
		if err := tx.QueryRow(`INSERT INTO mpesa_transactions
			(tenant_id, channel_id, external_trans_id, shortcode, channel_type, bill_ref, msisdn_masked, amount, currency, status, raw_payload)
			VALUES ($1, $2::uuid, $3, '555555', 'PAYBILL', $4, '2547***000', 1000, 'KES', 'RECEIVED', '{}'::jsonb)
			RETURNING trans_id::text`, f.tenantID, channelID, externalID, admission).Scan(&transactionID); err != nil {
			return err
		}
		req := httptest.NewRequest(http.MethodPost, "/finance/reconciliation/transactions/"+transactionID+"/flag-refund",
			strings.NewReader(`{"reason":"parent asked for a refund"}`))
		req.Header.Set("Content-Type", "application/json")
		req = req.WithContext(ctx)
		recorder = httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = req
		c.Params = gin.Params{{Key: "txn_id", Value: transactionID}}
		c.Set("tenant_id", f.tenantID)
		c.Set("user_id", f.userID)
		c.Set("tx", tx.Tx)
		handler.FlagRefundForReconciliation(c)
		return nil
	})
	if recorder.Code != http.StatusCreated {
		t.Fatalf("flag refund status = %d body = %s", recorder.Code, recorder.Body.String())
	}
	var flagged struct {
		RefundID string `json:"refund_id"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &flagged); err != nil || flagged.RefundID == "" {
		t.Fatalf("flag refund response = %s err = %v", recorder.Body.String(), err)
	}

	// The flagged transaction becomes an unapplied credit, not a paid invoice.
	// Account 2100 is a liability, so a credit balance is negative in debit-credit.
	if got := f.accountBalance(t, "2100"); got != "-1000.00" {
		t.Fatalf("fees in advance after flag = %s, want -1000.00", got)
	}
	if got := f.accountBalance(t, "FEE_RECEIVABLE"); got != "1000.00" {
		t.Fatalf("fee receivable after flag = %s, want 1000.00", got)
	}

	// Approve with a different user, then pay out through the refund workflow.
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		if err := service.ApproveRefund(ctx, f.tenantID, flagged.RefundID, "00000000-0000-0000-0000-000000000099", "ok"); err != nil {
			return err
		}
		if err := service.ProcessRefund(ctx, f.tenantID, flagged.RefundID, "00000000-0000-0000-0000-000000000099", "PAYOUT-1", "paid at desk"); err != nil {
			return err
		}
		var refundStatus, creditStatus, txnStatus string
		if err := tx.QueryRow(`SELECT r.status, c.status, t.status
			FROM refunds r JOIN credits c ON c.credit_id = r.credit_id
			JOIN mpesa_transactions t ON t.trans_id = $2::uuid
			WHERE r.refund_id = $1::uuid`, flagged.RefundID, transactionID).Scan(&refundStatus, &creditStatus, &txnStatus); err != nil {
			return err
		}
		if refundStatus != "COMPLETED" || creditStatus != "REFUNDED" || txnStatus != "REFUND_FLAGGED" {
			t.Fatalf("refund=%s credit=%s txn=%s, want COMPLETED/REFUNDED/REFUND_FLAGGED", refundStatus, creditStatus, txnStatus)
		}
		return nil
	})
	if entries := f.entries(t, "REFUND"); len(entries) != 1 {
		t.Fatalf("refund journal entries = %+v, want 1", entries)
	}
	if got := f.accountBalance(t, "2100"); got != "0.00" {
		t.Fatalf("fees in advance after refund = %s, want 0.00", got)
	}
	if got := f.accountBalance(t, "1020"); got != "0.00" {
		t.Fatalf("M-Pesa clearing balance after refund = %s, want 0.00", got)
	}
	if got := f.accountBalance(t, "1000"); got != "0.00" {
		t.Fatalf("cash balance after M-Pesa refund = %s, want 0.00", got)
	}
	f.ledgerValid(t)
}

func TestVerifyLedgerReportsClearedJournal(t *testing.T) {
	f := seedJournalFixture(t)
	handler := NewHandler(NewService(f.db))
	var recorder *httptest.ResponseRecorder
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		req := httptest.NewRequest(http.MethodGet, "/finance/ledger/verify", nil).WithContext(ctx)
		recorder = httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = req
		c.Set("tenant_id", f.tenantID)
		c.Set("user_id", f.userID)
		c.Set("tx", tx.Tx)
		handler.VerifyLedger(c)
		return nil
	})
	if recorder.Code != http.StatusOK {
		t.Fatalf("verify ledger status = %d body = %s", recorder.Code, recorder.Body.String())
	}
	var result struct {
		Valid             bool `json:"valid"`
		Entries           int  `json:"entries"`
		UnbalancedEntries int  `json:"unbalanced_entries"`
		OrphanLines       int  `json:"orphan_lines"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatalf("decode verify response: %v", err)
	}
	if !result.Valid || result.Entries == 0 || result.UnbalancedEntries != 0 || result.OrphanLines != 0 {
		t.Fatalf("verify result = %+v, want valid with entries and no problems", result)
	}
}

func TestMpesaUnmatchedResolutionAllocatesAndPostsJournal(t *testing.T) {
	f := seedJournalFixture(t)
	EnableMpesaUnmatched()
	defer DisableMpesaUnmatched()

	var eventID string
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		var transID = "UNMATCHED-" + fmt.Sprint(time.Now().UnixNano())
		if err := tx.QueryRow(`INSERT INTO mpesa_inbox
			(tenant_id, trans_id, trans_time, trans_amount, business_short_code, bill_ref_number, msisdn, first_name, raw_payload, status)
			VALUES ($1, $2, '2026-01-06 10:00:00', 1000, '555555', 'UNMATCHED-REF', '254700000000', 'Payer', '{}'::jsonb, 'PENDING')
			RETURNING id::text`, f.tenantID, transID).Scan(&eventID); err != nil {
			return err
		}
		return NewService(f.db).MarkMpesaInboxUnmatched(ctx, f.tenantID, eventID, f.userID)
	})

	service := NewService(f.db)
	f.tenantContext(t, func(ctx context.Context, tx *db.Tx) error {
		_, err := service.ResolveMpesaUnmatched(ctx, f.tenantID, eventID, f.learnerID, f.userID)
		return err
	})

	if got := f.accountBalance(t, "FEE_RECEIVABLE"); got != "0.00" {
		t.Fatalf("fee receivable after M-Pesa resolution = %s, want 0.00", got)
	}
	if got := f.accountBalance(t, "1020"); got != "1000.00" {
		t.Fatalf("M-Pesa clearing balance = %s, want 1000.00", got)
	}
	if entries := f.entries(t, "PAYMENT"); len(entries) != 1 {
		t.Fatalf("payment journal entries = %+v, want 1", entries)
	}
	f.ledgerValid(t)
}
