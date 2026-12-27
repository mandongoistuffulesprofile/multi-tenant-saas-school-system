package finance

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/gin-gonic/gin"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

// mpesaUnmatchedEnabled controls the unfinished unmatched-payments flow.
// It is intentionally OFF by default. When this is true in a deployed
// environment, the bursar resolution endpoint is reachable and the inbox
// may be moved into UNMATCHED for manual review.
var mpesaUnmatchedEnabled = false

// EnableMpesaUnmatched is a one-off opt-in used by integration tests and by
// environments that have finished the unmatched-payments work. It is not a
// feature-flag package; it is an explicit switch in this file so the
// unfinished path is never accidentally live.
func EnableMpesaUnmatched() {
	mpesaUnmatchedEnabled = true
}

// IsMpesaUnmatchedEnabled reports whether the unfinished unmatched-payments
// flow is currently reachable.
func IsMpesaUnmatchedEnabled() bool {
	return mpesaUnmatchedEnabled
}

// DisableMpesaUnmatched restores the default. Tests that opt in must defer it
// so the next test in the package still sees the shipped default.
func DisableMpesaUnmatched() {
	mpesaUnmatchedEnabled = false
}

// unmatchedQueryer is the slice of *sqlx.DB and *sqlx.Tx these paths use. Both
// unmatched functions must run inside the caller's tenant transaction: the
// tables are RLS-forced, so a write on the bare pool has no tenant context and
// is rejected by the policy. It matches allocQueryer so the shared receipt
// allocator can run in the same transaction.
type unmatchedQueryer = allocQueryer

func serviceQuery(ctx context.Context, database unmatchedQueryer) unmatchedQueryer {
	if tx := middleware.TxFromContext(ctx); tx != nil {
		return tx
	}
	return database
}

// MarkMpesaInboxUnmatched moves a PENDING inbox row into UNMATCHED for manual
// bursar review. It is intentionally guarded so the production path is off
// until the unmatched flow is finished.
func (s *Service) MarkMpesaInboxUnmatched(ctx context.Context, tenantID, eventID, userID string) error {
	if !mpesaUnmatchedEnabled {
		return errors.New("mpesa_unmatched: unmatched payments are not enabled")
	}
	if s.database == nil {
		return errors.New("no database available")
	}
	q := serviceQuery(ctx, s.database)

	var currentStatus string
	err := q.QueryRowContext(ctx,
		`SELECT status FROM mpesa_inbox WHERE id = $1 AND tenant_id = $2`,
		eventID, tenantID,
	).Scan(&currentStatus)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return sql.ErrNoRows
		}
		return err
	}

	if currentStatus != "PENDING" && currentStatus != "MANUAL_REVIEW" {
		return fmt.Errorf("mpesa_inbox row is not reconcilable: current status %q", currentStatus)
	}

	if _, err := q.ExecContext(ctx,
		`UPDATE mpesa_inbox
		 SET status = 'UNMATCHED',
		     error_message = COALESCE(error_message, ''),

		     updated_at = now()
		 WHERE id = $1 AND tenant_id = $2`,
		eventID, tenantID,
	); err != nil {
		return err
	}

	return nil
}

// ResolveMpesaUnmatched resolves an UNMATCHED inbox row to a learner and
// posts the payment. This is the bursar hand-assignment path for payments
// that could not be auto-matched by BillRefNumber.
//
// This function is intentionally unfinished from a production standpoint:
// it does not yet implement sibling split, amount ceiling checks, receipt
// sequence selection, or full audit commentary beyond the basic status
// update. Keep it behind the opt-in gate until that work is complete.
func (s *Service) ResolveMpesaUnmatched(ctx context.Context, tenantID, eventID, learnerID, userID string) (gin.H, error) {
	if !mpesaUnmatchedEnabled {
		return nil, errors.New("mpesa_unmatched: unmatched payments are not enabled")
	}
	if s.database == nil {
		return nil, errors.New("no database available")
	}
	q := serviceQuery(ctx, s.database)

	var transID, amountStr, status string
	err := q.QueryRowContext(ctx,
		`SELECT trans_id, trans_amount::text, status
		   FROM mpesa_inbox
		  WHERE id = $1 AND tenant_id = $2
		  FOR UPDATE`,
		eventID, tenantID,
	).Scan(&transID, &amountStr, &status)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, sql.ErrNoRows
		}
		return nil, err
	}
	if status != "UNMATCHED" {
		return nil, fmt.Errorf("mpesa_inbox row is not unmatched: current status %q", status)
	}

	var learnerExists bool
	if err := q.QueryRowContext(ctx,
		`SELECT EXISTS(SELECT 1 FROM learners WHERE learner_id = $1 AND tenant_id = $2 AND status = 'ACTIVE')`,
		learnerID, tenantID,
	).Scan(&learnerExists); err != nil {
		return nil, err
	}
	if !learnerExists {
		return nil, errors.New("learner not found for this school")
	}

	amount := money.New(amountStr)
	if !amount.IsPositive() {
		return nil, errors.New("receipt amount is not positive")
	}

	reference := "MPESA-" + transID
	var paymentID string
	err = q.QueryRowContext(ctx,
		`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount,
		         currency, status, mpesa_trans_id, recorded_by, idempotency_key)
		 VALUES ($1, $2, $3, 'MPESA', $4::numeric, 'KES', 'COMPLETED', $5, $6, $7)
		 ON CONFLICT (tenant_id, mpesa_trans_id) WHERE mpesa_trans_id IS NOT NULL DO NOTHING
		 RETURNING payment_id`,
		tenantID, reference, learnerID, amount.StringFixed(2), transID,
		sql.NullString{String: userID, Valid: userID != ""}, tenantID+":mpesa:"+transID,
	).Scan(&paymentID)
	if errors.Is(err, sql.ErrNoRows) {
		if err := q.QueryRowContext(ctx,
			`SELECT payment_id FROM payments WHERE tenant_id = $1 AND mpesa_trans_id = $2`,
			tenantID, transID,
		).Scan(&paymentID); err != nil {
			return nil, err
		}
		if _, err := q.ExecContext(ctx,
			`UPDATE mpesa_inbox SET status = 'PROCESSED',
			        updated_at = COALESCE(updated_at, now()), error_message = NULL
			 WHERE id = $1 AND tenant_id = $2`,
			eventID, tenantID,
		); err != nil {
			return nil, err
		}
		return gin.H{"payment_id": paymentID, "already_reconciled": true}, nil
	}
	if err != nil {
		return nil, err
	}

	// Settle the receipt through the shared allocator so the invoice balance,
	// prepayment credit and double-entry journal all move together.
	if _, err := ApplyReceipt(ctx, q, ReceiptApplication{
		TenantID:  tenantID,
		UserID:    userID,
		PaymentID: paymentID,
		LearnerID: learnerID,
		Amount:    amount,
		Rule:      AllocationPriority,
		Reference: reference,
	}); err != nil {
		return nil, err
	}

	if _, err := q.ExecContext(ctx,
		`UPDATE mpesa_inbox SET status = 'PROCESSED',
		        updated_at = now(), retry_count = retry_count + 1, error_message = NULL
		 WHERE id = $1 AND tenant_id = $2`,
		eventID, tenantID,
	); err != nil {
		return nil, err
	}

	return gin.H{"payment_id": paymentID, "resolved_as_unmatched": true}, nil
}
