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
// /platform/invoices read it, but an operator had to press Issue invoice by
// hand. This file issues the invoice for each active paid subscription's
// current billing cycle without an operator.
//
// Schools are billed per term or year (migration 0083), so the cycle is the
// subscription period that ends at ends_at. Idempotency comes from the invoice
// number, which is derived from the tenant and the cycle end date rather than
// from a sequence. Two instances, a restart, or a retry all compute the same
// number, and the INSERT is guarded on it.

// invoiceNumberFor builds the invoice number for a tenant and cycle end, e.g.
// INV-1f2e3d4c-20260331. It is deterministic on purpose: that is what makes
// generation idempotent, and a new cycle (later ends_at) gets a new number.
func invoiceNumberFor(tenantID string, periodEnd time.Time) string {
	short := strings.ReplaceAll(tenantID, "-", "")
	if len(short) > 8 {
		short = short[:8]
	}
	if short == "" {
		short = "tenant"
	}
	return fmt.Sprintf("INV-%s-%s", short, periodEnd.UTC().Format("20060102"))
}

// planCyclePrice returns what one billing cycle costs: the yearly price for a
// YEARLY subscription, otherwise the termly price, falling back to the monthly
// price for older plans that have no term price yet.
func planCyclePrice(cycle string, termly, monthly, yearly float64) float64 {
	if strings.EqualFold(strings.TrimSpace(cycle), "YEARLY") {
		if yearly > 0 {
			return yearly
		}
		return termly
	}
	if termly > 0 {
		return termly
	}
	return monthly
}

// EnsureInvoiceForSubscription issues the invoice for one tenant's current
// billing cycle if it is missing, and reports whether a row was created. A
// tenant with no active paid subscription is skipped: an invoice for KES 0 is
// noise, not a bill.
func EnsureInvoiceForSubscription(db queryer, tenantID string, now time.Time) (bool, error) {
	var cycle, currency string
	var termly, monthly, yearly float64
	var periodEnd time.Time
	err := db.QueryRow(`
		SELECT COALESCE(s.billing_cycle, 'TERM'),
		       COALESCE(p.price_termly, 0), COALESCE(p.price_monthly, 0), COALESCE(p.price_yearly, 0),
		       COALESCE(p.currency, 'KES'),
		       COALESCE(s.ends_at, $2::timestamptz)
		FROM subscriptions s
		JOIN plans p ON p.plan_id = s.plan_id
		WHERE s.tenant_id = $1 AND UPPER(COALESCE(s.status, '')) = 'ACTIVE'`,
		tenantID, now).Scan(&cycle, &termly, &monthly, &yearly, &currency, &periodEnd)
	if errors.Is(err, sql.ErrNoRows) {
		// No active subscription: nothing to bill.
		return false, nil
	}
	if err != nil {
		return false, err
	}

	price := planCyclePrice(cycle, termly, monthly, yearly)
	if price <= 0 {
		return false, nil
	}

	number := invoiceNumberFor(tenantID, periodEnd)
	result, err := db.Exec(`
		INSERT INTO platform_invoices
			(tenant_id, invoice_number, amount, currency, status, issue_date, due_date)
		SELECT $1::varchar, $2::varchar, $3::numeric, $4::varchar, 'SENT', $5::date, $6::date
		WHERE NOT EXISTS (
			SELECT 1 FROM platform_invoices WHERE tenant_id = $1::varchar AND invoice_number = $2::varchar
		)`,
		tenantID, number, price, currency, now, periodEnd)
	if err != nil {
		return false, fmt.Errorf("issue invoice %s: %w", number, err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return false, nil
	}
	return affected > 0, nil
}

// GenerateCycleInvoices issues the current cycle's invoice for every active
// paid subscription and returns how many were created.
//
// It runs in one worker transaction. `subscriptions` and `platform_invoices`
// are RLS-protected, and a worker has no tenant to set: without the app.worker
// flag (migration 0086) the subscription read returns no rows and no invoice is
// ever issued. One transaction also means a failure part-way leaves no
// half-billed run: either the run is complete or the whole run is retried.
func GenerateCycleInvoices(ctx context.Context, db *sql.DB, now time.Time) (int, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, fmt.Errorf("begin invoice transaction: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, "SET LOCAL app.worker = 'on'"); err != nil {
		return 0, fmt.Errorf("set worker context: %w", err)
	}

	rows, err := tx.QueryContext(ctx, `
		SELECT s.tenant_id,
		       COALESCE(s.billing_cycle, 'TERM'),
		       COALESCE(p.price_termly, 0), COALESCE(p.price_monthly, 0), COALESCE(p.price_yearly, 0),
		       COALESCE(p.currency, 'KES'),
		       COALESCE(s.ends_at, $1::timestamptz)
		FROM subscriptions s
		JOIN plans p ON p.plan_id = s.plan_id
		WHERE UPPER(COALESCE(s.status, '')) = 'ACTIVE'
		ORDER BY s.tenant_id`, now)
	if err != nil {
		return 0, fmt.Errorf("list active subscriptions: %w", err)
	}

	type subscription struct {
		tenantID  string
		price     float64
		currency  string
		periodEnd time.Time
	}
	var subscriptions []subscription
	for rows.Next() {
		var s subscription
		var cycle string
		var termly, monthly, yearly float64
		if err := rows.Scan(&s.tenantID, &cycle, &termly, &monthly, &yearly, &s.currency, &s.periodEnd); err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan subscription: %w", err)
		}
		s.price = planCyclePrice(cycle, termly, monthly, yearly)
		if s.price > 0 {
			subscriptions = append(subscriptions, s)
		}
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	issued := 0
	for _, s := range subscriptions {
		number := invoiceNumberFor(s.tenantID, s.periodEnd)
		result, err := tx.ExecContext(ctx, `
			INSERT INTO platform_invoices
				(tenant_id, invoice_number, amount, currency, status, issue_date, due_date)
			SELECT $1::varchar, $2::varchar, $3::numeric, $4::varchar, 'SENT', $5::date, $6::date
			WHERE NOT EXISTS (
				SELECT 1 FROM platform_invoices WHERE tenant_id = $1::varchar AND invoice_number = $2::varchar
			)`,
			s.tenantID, number, s.price, s.currency, now, s.periodEnd)
		if err != nil {
			return issued, fmt.Errorf("issue invoice %s: %w", number, err)
		}
		if affected, err := result.RowsAffected(); err == nil && affected > 0 {
			issued++
		}
	}

	if err := tx.Commit(); err != nil {
		return 0, fmt.Errorf("commit invoice run: %w", err)
	}
	return issued, nil
}

// InvoiceWorker issues the current cycle's invoices at start-up and then once
// a day. Running daily rather than at cycle boundaries means a subscription
// created today is invoiced that night, and the deterministic number keeps a
// repeated run from duplicating a school's bill.
type InvoiceWorker struct {
	db     *sql.DB
	logger *slog.Logger
}

func NewInvoiceWorker(db *sql.DB, logger *slog.Logger) *InvoiceWorker {
	if logger == nil {
		logger = slog.Default()
	}
	return &InvoiceWorker{db: db, logger: logger}
}

// Run issues invoices until ctx is cancelled.
func (w *InvoiceWorker) Run(ctx context.Context) {
	for {
		issued, err := GenerateCycleInvoices(ctx, w.db, time.Now())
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
