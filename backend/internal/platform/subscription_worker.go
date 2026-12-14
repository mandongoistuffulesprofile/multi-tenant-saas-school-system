package platform

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"time"
)

// SubscriptionGracePeriod is how long a school keeps access after its
// subscription end date. TenantTxMiddleware refuses non-admin requests once
// ends_at + this period has passed, so the worker must use the same length or
// the recorded status and the gate would disagree.
const SubscriptionGracePeriod = 7 * 24 * time.Hour

// defaultSubscriptionSweepInterval is how often the worker looks for
// subscriptions whose end date has passed. A school loses access within a
// tick of the grace period ending, so a short interval is not needed.
const defaultSubscriptionSweepInterval = time.Hour

// SubscriptionSweepResult reports what one sweep changed. It is logged and
// returned so an operator can see the job did work.
type SubscriptionSweepResult struct {
	EndDatesSet   int
	Reactivated   int
	MarkedPastDue int
	Suspended     int
}

// SubscriptionWorker keeps subscription status in step with ends_at.
//
// Before this job the platform wrote subscriptions but nothing moved them on:
// ends_at could stay empty forever and a lapsed school stayed ACTIVE until an
// operator changed it by hand. The API gate already refuses expired schools; it
// just never received the expired state.
type SubscriptionWorker struct {
	db     *sql.DB
	logger *slog.Logger
}

func NewSubscriptionWorker(db *sql.DB, logger *slog.Logger) *SubscriptionWorker {
	if logger == nil {
		logger = slog.Default()
	}
	return &SubscriptionWorker{db: db, logger: logger}
}

// Run sweeps once at start, then on every interval until ctx is cancelled.
func (w *SubscriptionWorker) Run(ctx context.Context) {
	w.RunEvery(ctx, defaultSubscriptionSweepInterval)
}

// RunEvery is Run with an explicit interval, which the tests use.
func (w *SubscriptionWorker) RunEvery(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	sweep := func() {
		res, err := w.Sweep(ctx, time.Now())
		if err != nil {
			w.logger.Error("Subscription sweep failed", "error", err)
			return
		}
		if res.EndDatesSet+res.Reactivated+res.MarkedPastDue+res.Suspended > 0 {
			w.logger.Info("Subscription sweep moved subscriptions",
				"end_dates_set", res.EndDatesSet,
				"reactivated", res.Reactivated,
				"past_due", res.MarkedPastDue,
				"suspended", res.Suspended)
		}
	}

	// Settle immediately on boot so a restart does not leave a lapsed school
	// open for a whole interval.
	sweep()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			sweep()
		}
	}
}

// Sweep applies the lifecycle rules for the given clock.
//
//  1. An ACTIVE subscription with no end date gets one: start plus one billing
//     cycle. This covers schools onboarded before ends_at was written.
//  2. A PAST_DUE subscription whose end date has moved into the future was
//     paid, so it becomes ACTIVE again.
//  3. An ACTIVE subscription whose end date has passed becomes PAST_DUE.
//  4. A PAST_DUE subscription whose grace period has passed becomes SUSPENDED.
//
// Every step is one UPDATE in one transaction, so a sweep is all or nothing and
// a second worker cannot double-apply it: the WHERE clauses match the state the
// step is leaving.
func (w *SubscriptionWorker) Sweep(ctx context.Context, now time.Time) (SubscriptionSweepResult, error) {
	var res SubscriptionSweepResult

	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return res, fmt.Errorf("begin sweep: %w", err)
	}
	defer tx.Rollback()

	// subscriptions carries FORCE ROW LEVEL SECURITY, so a connection with no
	// tenant context sees no rows at all and every UPDATE below would match
	// nothing. The sweep is cross-tenant by nature: it takes the platform role,
	// which is what the platform_admin_bypass policy keys on. The worker flag is
	// set too, as the other background jobs do.
	if _, err := tx.ExecContext(ctx, `SET LOCAL app.worker = 'on'`); err != nil {
		return res, fmt.Errorf("set worker flag: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
		return res, fmt.Errorf("set platform role: %w", err)
	}

	oneCycle := `CASE WHEN billing_cycle = 'YEARLY' THEN interval '12 months' ELSE interval '1 month' END`

	// 1. Give every active subscription an end date.
	updated, err := tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET ends_at = COALESCE(started_at, $1) + `+oneCycle+`,
		        updated_at = $1
		  WHERE status = 'ACTIVE' AND ends_at IS NULL`,
		now)
	if err != nil {
		return res, fmt.Errorf("set end dates: %w", err)
	}
	res.EndDatesSet = affected(updated)

	// 2. A renewal pushes the end date past now; the subscription is active.
	updated, err = tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET status = 'ACTIVE', updated_at = $1
		  WHERE status = 'PAST_DUE' AND ends_at IS NOT NULL AND ends_at > $1`,
		now)
	if err != nil {
		return res, fmt.Errorf("reactivate renewed: %w", err)
	}
	res.Reactivated = affected(updated)

	// 3. The period has ended: the school is in arrears but still has access.
	updated, err = tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET status = 'PAST_DUE', updated_at = $1
		  WHERE status = 'ACTIVE' AND ends_at IS NOT NULL AND ends_at <= $1`,
		now)
	if err != nil {
		return res, fmt.Errorf("mark past due: %w", err)
	}
	res.MarkedPastDue = affected(updated)

	// 4. The grace period is over: the subscription is suspended and the API
	// gate answers 402 to every non-admin request for this school.
	updated, err = tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET status = 'SUSPENDED', updated_at = $1
		  WHERE status = 'PAST_DUE' AND ends_at IS NOT NULL
		    AND ends_at + ($2::bigint * interval '1 second') <= $1`,
		now, int64(SubscriptionGracePeriod/time.Second))
	if err != nil {
		return res, fmt.Errorf("suspend after grace: %w", err)
	}
	res.Suspended = affected(updated)

	if err := tx.Commit(); err != nil {
		return res, fmt.Errorf("commit sweep: %w", err)
	}
	return res, nil
}

func affected(result sql.Result) int {
	n, err := result.RowsAffected()
	if err != nil {
		return 0
	}
	return int(n)
}
