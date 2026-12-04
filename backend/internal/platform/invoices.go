package platform

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
)

// Platform invoices.
//
// `platform_invoices` existed from the baseline migration and GET
// /platform/invoices read it, but nothing ever wrote a row, so the invoices
// screen could only ever be empty (or show rows a test had inserted). This file
// issues them: one per active subscription per calendar month.
//
// Idempotency comes from the invoice number, which is derived from the tenant
// and the period rather than from a sequence. Two instances, a restart, or a
// retry all compute the same number, and the INSERT is guarded on it.

// invoiceDB is the non-context query surface used throughout the handler
// package (see queryer in service.go). Both *sql.DB and *sql.Tx satisfy it, so
// the same generator serves the request path and the worker.
type invoiceDB interface {
	Query(query string, args ...interface{}) (*sql.Rows, error)
	QueryRow(query string, args ...interface{}) *sql.Row
	Exec(query string, args ...interface{}) (sql.Result, error)
}

// invoicePeriodStart is the first instant of the month containing t, in UTC.
// Billing periods are calendar months so a school's invoice date is predictable.
func invoicePeriodStart(t time.Time) time.Time {
	t = t.UTC()
	return time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.UTC)
}

// invoiceNumberFor builds the invoice number for a tenant and period, e.g.
// INV-1f2e3d4c-202612. It is deterministic on purpose: that is what makes
// generation idempotent.
func invoiceNumberFor(tenantID string, period time.Time) string {
	short := strings.ReplaceAll(tenantID, "-", "")
	if len(short) > 8 {
		short = short[:8]
	}
	if short == "" {
		short = "tenant"
	}
	return fmt.Sprintf("INV-%s-%s", short, invoicePeriodStart(period).Format("200601"))
}

// EnsureInvoiceForPeriod issues the invoice for one tenant and period if it is
// missing, and reports whether a row was created. A tenant with no paid
// subscription is skipped: an invoice for KES 0 is noise, not a bill.
func EnsureInvoiceForPeriod(db invoiceDB, tenantID string, period time.Time) (bool, error) {
	var price float64
	err := db.QueryRow(`
		SELECT COALESCE(p.price_monthly, 0)
		FROM subscriptions s
		JOIN plans p ON p.plan_id = s.plan_id
		WHERE s.tenant_id = $1`, tenantID).Scan(&price)
	if errors.Is(err, sql.ErrNoRows) {
		// No subscription yet: nothing to bill.
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if price <= 0 {
		return false, nil
	}

	start := invoicePeriodStart(period)
	number := invoiceNumberFor(tenantID, start)

	result, err := db.Exec(`
		INSERT INTO platform_invoices
			(tenant_id, invoice_number, amount, currency, status, issue_date, due_date)
		SELECT $1, $2, $3, 'KES', 'ISSUED', $4::date, ($4::date + INTERVAL '14 days')::date
		WHERE NOT EXISTS (
			SELECT 1 FROM platform_invoices WHERE tenant_id = $1 AND invoice_number = $2
		)`,
		tenantID, number, price, start)
	if err != nil {
		return false, fmt.Errorf("issue invoice %s: %w", number, err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return false, nil
	}
	return affected > 0, nil
}

// GenerateMonthlyInvoices issues invoices for every active paid subscription in
// the month containing period, and returns how many were created.
//
// It runs in one worker transaction. `subscriptions` and `platform_invoices` are
// RLS-protected, and a worker has no tenant to set: without the app.worker flag
// (migration 0034) the subscription read returns no rows and no invoice is ever
// issued. One transaction also means a failure part-way leaves no half-billed
// month: either the month is invoiced or the whole run is retried.
func GenerateMonthlyInvoices(ctx context.Context, db *sql.DB, period time.Time) (int, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin invoice transaction: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, "SET LOCAL app.worker = 'on'"); err != nil {
		return 0, fmt.Errorf("set worker context: %w", err)
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT s.tenant_id, COALESCE(p.price_monthly, 0)
		FROM subscriptions s
		JOIN plans p ON p.plan_id = s.plan_id
		WHERE UPPER(COALESCE(s.status, '')) = 'ACTIVE'
		  AND COALESCE(p.price_monthly, 0) > 0
		ORDER BY s.tenant_id`)
	if err != nil {
		return 0, fmt.Errorf("list active subscriptions: %w", err)
	}

	type subscription struct {
		tenantID string
		price    float64
	}
	var subscriptions []subscription
	for rows.Next() {
		var s subscription
		if err := rows.Scan(&s.tenantID, &s.price); err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan subscription: %w", err)
		}
		subscriptions = append(subscriptions, s)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	start := invoicePeriodStart(period)
	issued := 0
	for _, s := range subscriptions {
		number := invoiceNumberFor(s.tenantID, start)
		result, err := tx.ExecContext(ctx, `
			INSERT INTO platform_invoices
				(tenant_id, invoice_number, amount, currency, status, issue_date, due_date)
			SELECT $1, $2, $3, 'KES', 'ISSUED', $4::date, ($4::date + INTERVAL '14 days')::date
			WHERE NOT EXISTS (
				SELECT 1 FROM platform_invoices WHERE tenant_id = $1 AND invoice_number = $2
			)`,
			s.tenantID, number, s.price, start)
		if err != nil {
			return issued, fmt.Errorf("issue invoice %s: %w", number, err)
		}
		if affected, err := result.RowsAffected(); err == nil && affected > 0 {
			issued++
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit invoice month: %w", err)
	}
	return issued, nil
}

// InvoiceWorker issues the current month's invoices at start-up and once a day.
// Running daily rather than monthly means a subscription created on the 12th is
// invoiced that night, and the deterministic number makes the repeat harmless.
type InvoiceWorker struct {
	db     *sql.DB
	logger *slog.Logger
}

// NewInvoiceWorker builds the worker. A nil logger uses the default.
func NewInvoiceWorker(db *sql.DB, logger *slog.Logger) *InvoiceWorker {
	if logger == nil {
		logger = slog.Default()
	}
	return &InvoiceWorker{db: db, logger: logger}
}

// Run issues invoices until ctx is cancelled.
func (w *InvoiceWorker) Run(ctx context.Context) {
	for {
		issued, err := GenerateMonthlyInvoices(ctx, w.db, time.Now())
		switch {
		case err != nil && ctx.Err() == nil:
			w.logger.Error("invoice_worker: generation failed", "error", err)
		case issued > 0:
			w.logger.Info("invoice_worker: invoices issued", "count", issued)
		}

		select {
		case <-ctx.Done():
			return
		case <-time.After(24 * time.Hour):
		}
	}
}
