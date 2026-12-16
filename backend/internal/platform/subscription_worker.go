package platform

import (
	"context"
	"database/sql"
	"fmt"
	"html"
	"log/slog"
	"strings"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/email"
)

// SubscriptionGracePeriod is how long a school keeps access after its
// subscription end date. TenantTxMiddleware refuses non-admin requests once
// ends_at + this period has passed, so the worker must use the same length or
// the recorded status and the gate would disagree.
const SubscriptionGracePeriod = 7 * 24 * time.Hour

// SubscriptionReminderLead is how early the pre-expiry reminder goes out.
const SubscriptionReminderLead = 7 * 24 * time.Hour

// defaultSubscriptionSweepInterval is how often the worker looks for
// subscriptions whose end date has passed. A school loses access within a
// tick of the grace period ending, so a short interval is not needed.
const defaultSubscriptionSweepInterval = time.Hour

// SentBillingReminder names one overdue invoice reminder the billing job sent.
type SentBillingReminder struct {
	TenantID      string
	InvoiceNumber string
}

// BillingReminderResult reports what one reminder run did for overdue
// platform invoices.
type BillingReminderResult struct {
	Sent         int
	Skipped      int
	Failed       int
	SentInvoices []SentBillingReminder
}

// SubscriptionSweepResult reports what one sweep changed. It is logged and
// returned so an operator can see the job did work.
type SubscriptionSweepResult struct {
	EndDatesSet     int
	ActivationDated int
	RenewalsApplied int
	Reactivated     int
	MarkedPastDue   int
	Suspended       int
	RemindersBefore int
	RemindersAfter  int
}

const (
	reminderBefore = "BEFORE_EXPIRY"
	reminderAfter  = "AFTER_EXPIRY"
)

type pendingSubscriptionReminder struct {
	TenantID   string
	SchoolName string
	PlanName   string
	Currency   string
	Amount     float64
	EndsAt     time.Time
	Kind       string
	Emails     []string
}

// SubscriptionWorker keeps subscription status in step with ends_at, and sends
// renewal reminder emails before and after a subscription ends.
//
// Before this job the platform wrote subscriptions but nothing moved them on:
// ends_at could stay empty forever and a lapsed school stayed ACTIVE until an
// operator changed it by hand. The API gate already refuses expired schools; it
// just never received the expired state. Reminders are recorded per ends_at,
// so a renewal starts a new pair of reminders and a repeated sweep is silent.
type SubscriptionWorker struct {
	db     *sql.DB
	logger *slog.Logger

	billingContactEmail string
	billingContactPhone string
	sendEmail           func(to, subject, body string) error
}

func NewSubscriptionWorker(db *sql.DB, logger *slog.Logger) *SubscriptionWorker {
	if logger == nil {
		logger = slog.Default()
	}
	return &SubscriptionWorker{
		db:     db,
		logger: logger,
		sendEmail: func(to, subject, body string) error {
			if email.Default == nil {
				return fmt.Errorf("email sender is not configured")
			}
			return email.Default.Send(to, subject, body)
		},
	}
}

// SetBillingContact sets the renewal contact shown in reminder emails.
func (w *SubscriptionWorker) SetBillingContact(emailAddress, phone string) {
	w.billingContactEmail = emailAddress
	w.billingContactPhone = phone
}

// Run sweeps once at start, then on every interval until ctx is cancelled.
func (w *SubscriptionWorker) Run(ctx context.Context) {
	w.RunEvery(ctx, defaultSubscriptionSweepInterval)
}

// RunEvery is Run with an explicit interval, which the tests use.
func (w *SubscriptionWorker) RunEvery(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	runOnce := func() {
		res, err := w.Sweep(ctx, time.Now())
		if err != nil {
			w.logger.Error("Subscription sweep failed", "error", err)
		} else if res.EndDatesSet+res.ActivationDated+res.RenewalsApplied+res.Reactivated+res.MarkedPastDue+res.Suspended+
			res.RemindersBefore+res.RemindersAfter > 0 {
			w.logger.Info("Subscription sweep moved subscriptions",
				"end_dates_set", res.EndDatesSet,
				"activation_dated", res.ActivationDated,
				"renewals_applied", res.RenewalsApplied,
				"reactivated", res.Reactivated,
				"past_due", res.MarkedPastDue,
				"suspended", res.Suspended,
				"reminders_before", res.RemindersBefore,
				"reminders_after", res.RemindersAfter)
		}

		rem, remErr := w.SendOverdueBillingReminders(ctx, time.Now().UTC())
		if remErr != nil {
			w.logger.Error("Billing reminder run failed", "error", remErr)
		} else if rem.Sent+rem.Skipped+rem.Failed > 0 {
			w.logger.Info("Billing reminders checked overdue invoices",
				"sent", rem.Sent, "skipped", rem.Skipped, "failed", rem.Failed)
		}
	}

	// Settle immediately on boot so a restart does not leave a lapsed school
	// open for a whole interval.
	runOnce()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			runOnce()
		}
	}
}

// SendOverdueBillingReminders emails the school administrators of every
// platform invoice past its due date, at most once every seven days per
// invoice. The scheduled worker calls it on each tick, and the platform admin
// endpoint delegates to the same code.
func (w *SubscriptionWorker) SendOverdueBillingReminders(ctx context.Context, now time.Time) (BillingReminderResult, error) {
	var res BillingReminderResult

	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return res, fmt.Errorf("begin billing reminders: %w", err)
	}
	defer tx.Rollback()

	// platform_invoices and memberships are RLS protected; the reminder run is
	// cross-tenant and uses the platform role, as the sweep does.
	if _, err := tx.ExecContext(ctx, `SET LOCAL app.worker = 'on'`); err != nil {
		return res, fmt.Errorf("set worker flag: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
		return res, fmt.Errorf("set platform role: %w", err)
	}

	rows, err := tx.QueryContext(ctx,
		`SELECT invoice_id::text, tenant_id, invoice_number, amount, COALESCE(currency, 'KES'),
		        COALESCE(due_date::text, '')
		   FROM platform_invoices
		  WHERE status <> 'PAID'
		    AND due_date IS NOT NULL
		    AND due_date <= $1::date
		    AND (reminder_sent_at IS NULL OR reminder_sent_at < $1 - interval '7 days')
		  ORDER BY due_date ASC
		  LIMIT 200`,
		now,
	)
	if err != nil {
		return res, fmt.Errorf("find overdue invoices: %w", err)
	}

	type overdue struct {
		ID, TenantID, Number, Currency, DueDate string
		Amount                                  float64
	}
	var list []overdue
	for rows.Next() {
		var o overdue
		if err := rows.Scan(&o.ID, &o.TenantID, &o.Number, &o.Amount, &o.Currency, &o.DueDate); err != nil {
			rows.Close()
			return res, fmt.Errorf("scan overdue invoice: %w", err)
		}
		list = append(list, o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return res, fmt.Errorf("read overdue invoices: %w", err)
	}
	rows.Close()

	for _, o := range list {
		emailRows, err := tx.QueryContext(ctx,
			`SELECT DISTINCT u.email::text
			   FROM users u
			   JOIN tenant_memberships tm ON tm.user_id = u.user_id
			  WHERE tm.tenant_id = $1 AND tm.status = 'ACTIVE'
			    AND tm.role IN ('SCHOOL_ADMIN', 'ADMIN')
			    AND u.email IS NOT NULL AND u.email::text <> ''`,
			o.TenantID,
		)
		if err != nil {
			res.Skipped++
			continue
		}
		var emails []string
		for emailRows.Next() {
			var address string
			if scanErr := emailRows.Scan(&address); scanErr == nil && address != "" {
				emails = append(emails, address)
			}
		}
		emailErr := emailRows.Err()
		emailRows.Close()
		if emailErr != nil || len(emails) == 0 || w.sendEmail == nil {
			res.Skipped++
			continue
		}
		body := fmt.Sprintf(
			"<p>The Skulapp invoice <strong>%s</strong> for %s %.2f was due on %s and is still unpaid.</p>"+
				"<p>Pay it to keep the school's access. If you have already paid, send the payment reference to support.</p>",
			o.Number, o.Currency, o.Amount, o.DueDate,
		)
		ok := true
		for _, to := range emails {
			if err := w.sendEmail(to, "Skulapp invoice "+o.Number+" is overdue", body); err != nil {
				ok = false
			}
		}
		if !ok {
			res.Failed++
			continue
		}
		if _, err := tx.ExecContext(ctx,
			`UPDATE platform_invoices SET reminder_sent_at = $2, updated_at = $2 WHERE invoice_id::text = $1`,
			o.ID, now,
		); err != nil {
			res.Failed++
			continue
		}
		res.Sent++
		res.SentInvoices = append(res.SentInvoices, SentBillingReminder{TenantID: o.TenantID, InvoiceNumber: o.Number})
	}

	if err := tx.Commit(); err != nil {
		return res, fmt.Errorf("commit billing reminders: %w", err)
	}
	return res, nil
}

// Sweep applies the lifecycle rules for the given clock.
//
//  1. An ACTIVE subscription with no end date gets one: start plus one billing
//     cycle. This covers schools onboarded before ends_at was written.
//  2. A newly activated plan gets its end date from the activation instant plus
//     one billing cycle, so a due date no longer depends on an operator
//     clicking Mark paid. A paid renewal already has a later end date and is
//     left alone.
//     2b. Every PAID platform invoice not yet applied extends the school's
//     subscription by one billing cycle and restores it to ACTIVE. This is
//     what lets payments recorded outside Mark paid keep dates right.
//  3. A PAST_DUE subscription whose end date has moved into the future was
//     paid, so it becomes ACTIVE again.
//  4. An ACTIVE subscription whose end date has passed becomes PAST_DUE.
//  5. A PAST_DUE subscription whose grace period has passed becomes SUSPENDED.
//  6. An ACTIVE subscription ending within the reminder lead gets one reminder
//     email; a PAST_DUE or SUSPENDED subscription gets one after it ends.
//
// Every lifecycle step is one UPDATE in one transaction, so a sweep is all or
// nothing and a second worker cannot double-apply it: the WHERE clauses match
// the state the step is leaving. Emails go out after the transaction commits,
// and the matching reminder column is written only after the send succeeds.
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

	oneCycle := `CASE WHEN billing_cycle = 'YEARLY' THEN interval '12 months' WHEN billing_cycle = 'TERM' THEN interval '3 months' WHEN billing_cycle = 'MONTHLY' THEN interval '1 month' ELSE interval '3 months' END`

	// 1. Give every active subscription an end date.
	updated, err := tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET ends_at = COALESCE(started_at, $1) + `+oneCycle+`,
		        ends_at_source = 'INITIAL',
		        updated_at = $1
		  WHERE status = 'ACTIVE' AND ends_at IS NULL`,
		now)
	if err != nil {
		return res, fmt.Errorf("set end dates: %w", err)
	}
	res.EndDatesSet = affected(updated)

	// 2. A plan that became ACTIVE without a usable end date gets one from the
	// activation instant. Without this a school reactivated in the console kept
	// its old end date and the next sweep sent it straight back to PAST_DUE,
	// unless an operator clicked Mark paid first.
	updated, err = tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET ends_at = activated_at + `+oneCycle+`,
		        ends_at_source = 'ACTIVATION',
		        updated_at = $1
		  WHERE status = 'ACTIVE' AND activated_at IS NOT NULL
		    AND (ends_at IS NULL OR ends_at < activated_at)`,
		now)
	if err != nil {
		return res, fmt.Errorf("date activated plans: %w", err)
	}
	res.ActivationDated = affected(updated)

	// 2b. Paid platform invoices renew their school's subscription. The invoice
	// carries the school and the payment fact; the cycle comes from the
	// subscription. Each invoice is applied once.
	renewals, err := applyPaidPlatformInvoices(tx, now, 200, "", "")
	if err != nil {
		return res, fmt.Errorf("renew from paid invoices: %w", err)
	}
	res.RenewalsApplied = renewals

	// 3. A renewal pushes the end date past now; the subscription is active.
	updated, err = tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET status = 'ACTIVE', updated_at = $1
		  WHERE status = 'PAST_DUE' AND ends_at IS NOT NULL AND ends_at > $1`,
		now)
	if err != nil {
		return res, fmt.Errorf("reactivate renewed: %w", err)
	}
	res.Reactivated = affected(updated)

	// 4. The period has ended: the school is in arrears but still has access.
	updated, err = tx.ExecContext(ctx,
		`UPDATE subscriptions
		    SET status = 'PAST_DUE', updated_at = $1
		  WHERE status = 'ACTIVE' AND ends_at IS NOT NULL AND ends_at <= $1`,
		now)
	if err != nil {
		return res, fmt.Errorf("mark past due: %w", err)
	}
	res.MarkedPastDue = affected(updated)

	// 5. The grace period is over: the subscription is suspended and the API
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

	// 6. Collect the reminders due at this instant, still under the platform
	// role so cross-tenant reads of subscriptions and memberships are allowed.
	reminders, err := w.collectReminders(ctx, tx, now)
	if err != nil {
		return res, err
	}

	if err := tx.Commit(); err != nil {
		return res, fmt.Errorf("commit sweep: %w", err)
	}

	for _, r := range reminders {
		if len(r.Emails) == 0 || w.sendEmail == nil {
			continue
		}
		subject, body := w.reminderEmail(r)
		ok := true
		for _, to := range r.Emails {
			if err := w.sendEmail(to, subject, body); err != nil {
				w.logger.Warn("Subscription reminder email failed",
					"tenant_id", r.TenantID, "kind", r.Kind, "error", err)
				ok = false
			}
		}
		if !ok {
			continue
		}
		if err := w.markReminderSent(ctx, r.TenantID, r.EndsAt, r.Kind); err != nil {
			w.logger.Error("Record subscription reminder failed",
				"tenant_id", r.TenantID, "kind", r.Kind, "error", err)
			continue
		}
		if r.Kind == reminderBefore {
			res.RemindersBefore++
		} else {
			res.RemindersAfter++
		}
	}

	return res, nil
}

func (w *SubscriptionWorker) collectReminders(ctx context.Context, tx *sql.Tx, now time.Time) ([]pendingSubscriptionReminder, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT s.tenant_id, sch.school_name, p.name, COALESCE(p.currency, 'KES'),
		        		CASE WHEN s.billing_cycle = 'YEARLY' THEN COALESCE(p.price_yearly, 0)
		             WHEN s.billing_cycle = 'TERM' THEN COALESCE(p.price_termly, 0)
		             WHEN s.billing_cycle = 'MONTHLY' THEN COALESCE(p.price_monthly, 0)
		             ELSE COALESCE(p.price_termly, 0) END,
		        s.ends_at,
		        CASE WHEN s.status = 'ACTIVE' THEN $3 ELSE $4 END
		   FROM subscriptions s
		   JOIN schools sch ON sch.tenant_id = s.tenant_id
		   JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.ends_at IS NOT NULL
		    AND (
		          (s.status = 'ACTIVE' AND s.ends_at > $1 AND s.ends_at <= $2
		           AND (s.reminder_before_for IS NULL OR s.reminder_before_for <> s.ends_at))
		       OR (s.status IN ('PAST_DUE', 'SUSPENDED') AND s.ends_at <= $1
		           AND (s.reminder_after_for IS NULL OR s.reminder_after_for <> s.ends_at))
		    )
		  ORDER BY s.ends_at ASC
		  LIMIT 200`,
		now, now.Add(SubscriptionReminderLead), reminderBefore, reminderAfter,
	)
	if err != nil {
		return nil, fmt.Errorf("find due reminders: %w", err)
	}

	var candidates []pendingSubscriptionReminder
	for rows.Next() {
		var r pendingSubscriptionReminder
		if err := rows.Scan(&r.TenantID, &r.SchoolName, &r.PlanName, &r.Currency,
			&r.Amount, &r.EndsAt, &r.Kind); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan due reminder: %w", err)
		}
		candidates = append(candidates, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("read due reminders: %w", err)
	}
	rows.Close()

	var out []pendingSubscriptionReminder
	for _, r := range candidates {
		emails, err := adminEmailsTx(ctx, tx, r.TenantID)
		if err != nil {
			return nil, err
		}
		r.Emails = emails
		out = append(out, r)
	}
	return out, nil
}

func adminEmailsTx(ctx context.Context, tx *sql.Tx, tenantID string) ([]string, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT DISTINCT u.email::text
		   FROM users u
		   JOIN tenant_memberships tm ON tm.user_id = u.user_id
		  WHERE tm.tenant_id = $1 AND tm.status = 'ACTIVE'
		    AND tm.role IN ('SCHOOL_ADMIN', 'ADMIN')
		    AND u.email IS NOT NULL AND u.email::text <> ''`,
		tenantID,
	)
	if err != nil {
		return nil, fmt.Errorf("find school admins for %s: %w", tenantID, err)
	}
	defer rows.Close()
	var emails []string
	for rows.Next() {
		var address string
		if err := rows.Scan(&address); err != nil {
			return nil, fmt.Errorf("scan school admin email: %w", err)
		}
		emails = append(emails, address)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read school admin emails: %w", err)
	}
	return emails, nil
}

func (w *SubscriptionWorker) markReminderSent(ctx context.Context, tenantID string, endsAt time.Time, kind string) error {
	column := "reminder_before_for"
	if kind == reminderAfter {
		column = "reminder_after_for"
	}

	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE subscriptions SET `+column+` = ends_at, updated_at = now()
		  WHERE tenant_id = $1 AND ends_at = $2`,
		tenantID, endsAt); err != nil {
		return err
	}
	return tx.Commit()
}

func (w *SubscriptionWorker) contactLine() string {
	var parts []string
	if w.billingContactEmail != "" {
		parts = append(parts, w.billingContactEmail)
	}
	if w.billingContactPhone != "" {
		parts = append(parts, w.billingContactPhone)
	}
	if len(parts) == 0 {
		return "your Skulapp account manager"
	}
	return strings.Join(parts, " or ")
}

func (w *SubscriptionWorker) reminderEmail(r pendingSubscriptionReminder) (string, string) {
	school := html.EscapeString(r.SchoolName)
	plan := html.EscapeString(r.PlanName)
	contact := html.EscapeString(w.contactLine())
	due := r.EndsAt.Format("2006-01-02")

	if r.Kind == reminderBefore {
		subject := fmt.Sprintf("Skulapp subscription for %s ends on %s", r.SchoolName, due)
		body := fmt.Sprintf(
			"<p>Hello,</p>"+
				"<p>The Skulapp subscription for <strong>%s</strong> (%s plan) ends on <strong>%s</strong>. "+
				"The next payment is %s %.2f.</p>"+
				"<p>Renew before the due date to keep access without interruption. "+
				"Contact us to arrange payment: %s.</p>",
			school, plan, due, html.EscapeString(r.Currency), r.Amount, contact,
		)
		return subject, body
	}

	subject := fmt.Sprintf("Skulapp subscription for %s has expired", r.SchoolName)
	body := fmt.Sprintf(
		"<p>Hello,</p>"+
			"<p>The Skulapp subscription for <strong>%s</strong> (%s plan) ended on <strong>%s</strong> "+
			"and is now past due.</p>"+
			"<p>Access continues during the 7-day grace period and is paused after that. "+
			"Contact us to renew: %s.</p>",
		school, plan, due, contact,
	)
	return subject, body
}

func affected(result sql.Result) int {
	n, err := result.RowsAffected()
	if err != nil {
		return 0
	}
	return int(n)
}

// applyPaidPlatformInvoices credits every PAID platform invoice that has not
// yet renewed its school's subscription. One invoice pays for one billing
// cycle: a monthly school gains one month, a yearly school gains twelve.
//
// The invoice is locked and marked with renewal_applied_at in the same
// transaction that moves ends_at, so a second sweep or a concurrent handler
// cannot apply the same payment twice. A subscription that has lapsed starts
// its new period from now; a live one is extended from its current end date.
// onlyInvoiceID and onlyTenantID, when set, limit the work to one invoice or
// one school.
func applyPaidPlatformInvoices(q queryer, now time.Time, limit int, onlyInvoiceID, onlyTenantID string) (int, error) {
	if limit <= 0 {
		limit = 200
	}
	query := `SELECT pi.invoice_id::text, pi.tenant_id
		  FROM platform_invoices pi
		  JOIN subscriptions s ON s.tenant_id = pi.tenant_id
		 WHERE pi.status = 'PAID'
		   AND pi.renewal_applied_at IS NULL`
	args := []any{}
	if onlyInvoiceID != "" {
		args = append(args, onlyInvoiceID)
		query += fmt.Sprintf(" AND pi.invoice_id::text = $%d", len(args))
	}
	if onlyTenantID != "" {
		args = append(args, onlyTenantID)
		query += fmt.Sprintf(" AND pi.tenant_id = $%d", len(args))
	}
	args = append(args, limit)
	query += fmt.Sprintf(` ORDER BY COALESCE(pi.paid_at, pi.updated_at, pi.created_at), pi.invoice_id
		 LIMIT $%d
		 FOR UPDATE OF pi SKIP LOCKED`, len(args))

	rows, err := q.Query(query, args...)
	if err != nil {
		return 0, fmt.Errorf("find paid platform invoices: %w", err)
	}
	perTenant := map[string]int{}
	order := []string{}
	invoiceIDs := []string{}
	for rows.Next() {
		var invoiceID, tenantID string
		if err := rows.Scan(&invoiceID, &tenantID); err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan paid platform invoice: %w", err)
		}
		invoiceIDs = append(invoiceIDs, invoiceID)
		if _, seen := perTenant[tenantID]; !seen {
			order = append(order, tenantID)
		}
		perTenant[tenantID]++
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, fmt.Errorf("read paid platform invoices: %w", err)
	}
	rows.Close()
	if len(invoiceIDs) == 0 {
		return 0, nil
	}

	for _, tenantID := range order {
		cycles := perTenant[tenantID]
		res, err := q.Exec(
			`UPDATE subscriptions
			    SET status = 'ACTIVE',
			        ends_at = GREATEST(COALESCE(ends_at, $1), $1)
			                  + (CASE WHEN billing_cycle = 'YEARLY' THEN interval '12 months' WHEN billing_cycle = 'TERM' THEN interval '3 months' WHEN billing_cycle = 'MONTHLY' THEN interval '1 month' ELSE interval '3 months' END) * $3,
			        ends_at_source = 'RENEWAL',
			        updated_at = $1
			  WHERE tenant_id = $2`,
			now, tenantID, cycles)
		if err != nil {
			return 0, fmt.Errorf("renew subscription for %s: %w", tenantID, err)
		}
		if affected(res) != 1 {
			return 0, fmt.Errorf("renew subscription for %s: subscription not found", tenantID)
		}
	}
	for _, invoiceID := range invoiceIDs {
		res, err := q.Exec(
			`UPDATE platform_invoices
			    SET renewal_applied_at = $1,
			        paid_at = COALESCE(paid_at, $1),
			        updated_at = $1
			  WHERE invoice_id::text = $2
			    AND status = 'PAID'
			    AND renewal_applied_at IS NULL`,
			now, invoiceID)
		if err != nil {
			return 0, fmt.Errorf("mark platform invoice applied: %w", err)
		}
		if affected(res) != 1 {
			return 0, fmt.Errorf("mark platform invoice applied: invoice %s changed under the sweep", invoiceID)
		}
	}
	return len(invoiceIDs), nil
}
