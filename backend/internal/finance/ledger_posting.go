package finance

import (
	"context"
	"strings"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/ledger"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

// postPaymentJournal writes the double entry for one receipt: debit the cash,
// bank or M-Pesa account (or the bursary account for a CREDIT receipt), credit
// fee receivable for the part that settled invoices, and credit fees received
// in advance for any prepayment held for the learner.
func postPaymentJournal(ctx context.Context, q ledger.Queryer, tenantID, paymentID, userID, learnerID string,
	amount, allocated, prepayment money.Decimal, source string) error {
	if !amount.IsPositive() {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	// If this payment was recorded before the chart existed, or the source row
	// cannot be read, fall back to CASH rather than lose the posting.
	if strings.TrimSpace(source) == "" {
		_ = q.QueryRowContext(ctx,
			`SELECT source FROM payments WHERE tenant_id = $1 AND payment_id = $2::uuid`,
			tenantID, paymentID).Scan(&source)
	}
	source = strings.ToUpper(strings.TrimSpace(source))
	if source == "" {
		source = "CASH"
	}
	lines := []ledger.Line{{
		AccountCode: ledger.PaymentAssetAccount(source),
		StudentID:   learnerID,
		Debit:       amount,
	}}
	if allocated.IsPositive() {
		lines = append(lines, ledger.Line{
			AccountCode: "FEE_RECEIVABLE",
			StudentID:   learnerID,
			Credit:      allocated,
		})
	}
	if prepayment.IsPositive() {
		lines = append(lines, ledger.Line{
			AccountCode: "2100",
			StudentID:   learnerID,
			Credit:      prepayment,
		})
	}
	if len(lines) < 2 {
		return nil
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "PAYMENT",
		SourceID:   paymentID,
		Memo:       "Fee payment received",
		CreatedBy:  userID,
		Lines:      lines,
	})
	return err
}

// postInvoiceJournal posts an issued invoice: debit fee receivable, credit the
// income account for each fee category billed.
func postInvoiceJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, invoiceID, learnerID string,
	lines []feeLineDraft, categoryCodes map[string]string) error {
	if len(lines) == 0 {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	total := money.Zero()
	credits := map[string]money.Decimal{}
	for _, line := range lines {
		if !line.amount.IsPositive() {
			continue
		}
		code := ledger.IncomeAccountForCategory(categoryCodes[line.categoryID])
		credits[code] = credits[code].Add(line.amount)
		total = total.Add(line.amount)
	}
	if !total.IsPositive() {
		return nil
	}
	journalLines := []ledger.Line{{
		AccountCode: "FEE_RECEIVABLE",
		StudentID:   learnerID,
		Debit:       total,
	}}
	for _, code := range sortedAccountCodes(credits) {
		journalLines = append(journalLines, ledger.Line{
			AccountCode: code,
			StudentID:   learnerID,
			Credit:      credits[code],
		})
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "INVOICE",
		SourceID:   invoiceID,
		Memo:       "Term fee invoice issued",
		CreatedBy:  userID,
		Lines:      journalLines,
	})
	return err
}

func sortedAccountCodes(m map[string]money.Decimal) []string {
	codes := make([]string, 0, len(m))
	for code := range m {
		codes = append(codes, code)
	}
	for i := 1; i < len(codes); i++ {
		for j := i; j > 0 && codes[j] < codes[j-1]; j-- {
			codes[j], codes[j-1] = codes[j-1], codes[j]
		}
	}
	return codes
}

// postCreditApplicationJournal moves money already held as fees in advance onto
// the learner's fee receivable when a new invoice spends that credit.
func postCreditApplicationJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, learnerID string, amount money.Decimal) error {
	if !amount.IsPositive() {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "CREDIT_APPLICATION",
		Memo:       "Prepayment applied to invoice",
		CreatedBy:  userID,
		Lines: []ledger.Line{
			{AccountCode: "2100", StudentID: learnerID, Debit: amount},
			{AccountCode: "FEE_RECEIVABLE", StudentID: learnerID, Credit: amount},
		},
	})
	return err
}

// postManualInvoiceJournal posts a single manually created invoice to other fee
// income when no fee lines were chosen.
func postManualInvoiceJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, invoiceID, learnerID string, amount money.Decimal, currency string) error {
	if !amount.IsPositive() {
		return nil
	}
	_ = currency
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "INVOICE",
		SourceID:   invoiceID,
		Memo:       "Manual fee invoice issued",
		CreatedBy:  userID,
		Lines: []ledger.Line{
			{AccountCode: "FEE_RECEIVABLE", StudentID: learnerID, Debit: amount},
			{AccountCode: "4090", StudentID: learnerID, Credit: amount},
		},
	})
	return err
}

// postManualCreditJournal posts a manual credit note: debit other fee income,
// credit fees received in advance until the credit is spent on a fee line.
func postManualCreditJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, creditID, learnerID string, amount money.Decimal) error {
	if !amount.IsPositive() {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "CREDIT",
		SourceID:   creditID,
		Memo:       "Manual fee credit note",
		CreatedBy:  userID,
		Lines: []ledger.Line{
			{AccountCode: "4090", StudentID: learnerID, Debit: amount},
			{AccountCode: "2100", StudentID: learnerID, Credit: amount},
		},
	})
	return err
}

// postAdjustmentJournal records an invoice adjustment. A reduction (discount,
// waiver or negative correction) debits other fee income and credits fee
// receivable; an increase (surcharge or positive correction) does the reverse.
func postAdjustmentJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, adjustmentID, learnerID string, delta money.Decimal) error {
	if delta.IsZero() {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	amount := delta
	lines := []ledger.Line{
		{AccountCode: "4090", StudentID: learnerID, Debit: amount},
		{AccountCode: "FEE_RECEIVABLE", StudentID: learnerID, Credit: amount},
	}
	memo := "Fee adjustment"
	if delta.IsNegative() {
		amount = delta.Neg()
		lines = []ledger.Line{
			{AccountCode: "4090", StudentID: learnerID, Debit: amount},
			{AccountCode: "FEE_RECEIVABLE", StudentID: learnerID, Credit: amount},
		}
		memo = "Fee discount or waiver"
	} else {
		lines = []ledger.Line{
			{AccountCode: "FEE_RECEIVABLE", StudentID: learnerID, Debit: amount},
			{AccountCode: "4090", StudentID: learnerID, Credit: amount},
		}
		memo = "Fee surcharge or correction"
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "ADJUSTMENT",
		SourceID:   adjustmentID,
		Memo:       memo,
		CreatedBy:  userID,
		Lines:      lines,
	})
	return err
}

// postRefundJournal records a completed refund: fees in advance (the credit
// liability) is reduced and the cash, bank or M-Pesa account is credited.
func postRefundJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, refundID, learnerID, method, reason string, amount money.Decimal) error {
	if !amount.IsPositive() {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "REFUND",
		SourceID:   refundID,
		Memo:       "Fee refund: " + reason,
		CreatedBy:  userID,
		Lines: []ledger.Line{
			{AccountCode: "2100", StudentID: learnerID, Debit: amount},
			{AccountCode: ledger.PaymentAssetAccount(method), StudentID: learnerID, Credit: amount},
		},
	})
	return err
}

// reverseInvoiceLedger mirrors the invoice issue entry and every adjustment
// posted against that invoice. Cancelling or waiving an invoice must remove its
// income and receivable from the books, not only change its status.
func reverseInvoiceLedger(ctx context.Context, q ledger.Queryer, tenantID, userID, invoiceID, memo string) error {
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	if _, err := ledger.ReverseEntry(ctx, q, tenantID, userID, "INVOICE", invoiceID, "INVOICE_REVERSAL", memo); err != nil {
		return err
	}
	rows, err := q.QueryContext(ctx,
		`SELECT adjustment_id::text FROM adjustments
		  WHERE tenant_id = $1 AND invoice_id = $2::uuid ORDER BY created_at, adjustment_id`,
		tenantID, invoiceID)
	if err != nil {
		return err
	}
	var adjustmentIDs []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return err
		}
		adjustmentIDs = append(adjustmentIDs, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	for _, adjustmentID := range adjustmentIDs {
		if _, err := ledger.ReverseEntry(ctx, q, tenantID, userID, "ADJUSTMENT", adjustmentID, "ADJUSTMENT_REVERSAL", memo); err != nil {
			return err
		}
	}
	return nil
}

// postCapitationJournal records a government capitation grant received into
// the school bank account: debit bank, credit capitation income.
func postCapitationJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, receiptID, receiptNumber string, amount money.Decimal) error {
	if !amount.IsPositive() {
		return nil
	}
	if err := ledger.EnsureBaseline(ctx, q, tenantID); err != nil {
		return err
	}
	memo := "Capitation receipt"
	if strings.TrimSpace(receiptNumber) != "" {
		memo += " " + strings.TrimSpace(receiptNumber)
	}
	_, err := ledger.Post(ctx, q, tenantID, ledger.Entry{
		Date:       time.Now(),
		SourceType: "CAPITATION",
		SourceID:   receiptID,
		Memo:       memo,
		CreatedBy:  userID,
		Lines: []ledger.Line{
			{AccountCode: "1010", Debit: amount},
			{AccountCode: "4080", Credit: amount},
		},
	})
	return err
}

// reversePaymentJournal posts the mirror of a receipt when the bursar voids it.
func reversePaymentJournal(ctx context.Context, q ledger.Queryer, tenantID, userID, paymentID, memo string) error {
	_, err := ledger.ReverseEntry(ctx, q, tenantID, userID, "PAYMENT", paymentID, "PAYMENT_REVERSAL", memo)
	return err
}
