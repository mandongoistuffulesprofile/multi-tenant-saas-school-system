package platform

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/email"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// PlanBilling is the plan facts a billing page may show.
type PlanBilling struct {
	PlanCode     string  `json:"plan_code"`
	Name         string  `json:"name"`
	Currency     string  `json:"currency"`
	PriceMonthly float64 `json:"price_monthly"`
	PriceYearly  float64 `json:"price_yearly"`
	MaxLearners  int     `json:"max_learners"`
	MaxStaff     int     `json:"max_staff"`
}

// RenewalContact is the person or team a school contacts to renew.
type RenewalContact struct {
	Email string `json:"email,omitempty"`
	Phone string `json:"phone,omitempty"`
}

// SchoolBilling is what a school sees. It is read only: the platform sets the
// plan, the due date and the status.
type SchoolBilling struct {
	HasSubscription bool             `json:"has_subscription"`
	Plan            *PlanBilling     `json:"plan"`
	Status          string           `json:"status"`
	BillingCycle    string           `json:"billing_cycle"`
	DueDate         string           `json:"due_date,omitempty"`
	DaysLeft        *int             `json:"days_left"`
	Overdue         bool             `json:"overdue"`
	AutoRenew       bool             `json:"auto_renew"`
	AmountDue       float64          `json:"amount_due"`
	Currency        string           `json:"currency"`
	RenewalContact  RenewalContact   `json:"renewal_contact"`
	Invoices        []BillingInvoice `json:"invoices"`
}

type BillingInvoice struct {
	InvoiceID     string  `json:"invoice_id"`
	InvoiceNumber string  `json:"invoice_number"`
	Amount        float64 `json:"amount"`
	Currency      string  `json:"currency"`
	Status        string  `json:"status"`
	IssueDate     string  `json:"issue_date,omitempty"`
	DueDate       string  `json:"due_date,omitempty"`
	PaidAt        string  `json:"paid_at,omitempty"`
}

// GetSchoolBilling answers GET /school/billing for the signed-in tenant.
func (h *Handler) GetSchoolBilling(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	q := h.q(c)

	out := SchoolBilling{Invoices: []BillingInvoice{}, Currency: "KES", BillingCycle: "MONTHLY"}
	if h.service != nil {
		out.RenewalContact = RenewalContact{
			Email: h.service.billingContactEmail,
			Phone: h.service.billingContactPhone,
		}
	}

	var plan PlanBilling
	var status, cycle, endsAt string
	var autoRenew bool
	err := q.QueryRow(
		`SELECT COALESCE(p.plan_code, ''), COALESCE(p.name, ''),
		        COALESCE(p.currency, 'KES'), COALESCE(p.price_monthly, 0), COALESCE(p.price_yearly, 0),
		        COALESCE(p.max_learners, 0), COALESCE(p.max_staff, 0),
		        COALESCE(s.status, ''), COALESCE(s.billing_cycle, 'MONTHLY'),
		        COALESCE(s.ends_at::text, ''), COALESCE(s.auto_renew, false)
		   FROM subscriptions s
		   JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.tenant_id = $1`,
		tenantID,
	).Scan(&plan.PlanCode, &plan.Name, &plan.Currency, &plan.PriceMonthly, &plan.PriceYearly,
		&plan.MaxLearners, &plan.MaxStaff, &status, &cycle, &endsAt, &autoRenew)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		validation.DBError(c, err)
		return
	}

	if err == nil {
		out.HasSubscription = true
		out.Plan = &plan
		out.Status = status
		out.BillingCycle = cycle
		out.AutoRenew = autoRenew
		out.Currency = plan.Currency
		out.AmountDue = plan.PriceMonthly
		if strings.EqualFold(cycle, "YEARLY") {
			out.AmountDue = plan.PriceYearly
		}
		if endsAt != "" {
			out.DueDate = endsAt
			if parsed, parseErr := time.Parse("2006-01-02 15:04:05-07", endsAt); parseErr == nil {
				days := int(time.Until(parsed).Hours() / 24)
				out.DaysLeft = &days
				out.Overdue = days < 0
			} else if parsed, parseErr := time.Parse(time.RFC3339, endsAt); parseErr == nil {
				days := int(time.Until(parsed).Hours() / 24)
				out.DaysLeft = &days
				out.Overdue = days < 0
			}
		}
	}

	rows, err := q.Query(
		`SELECT invoice_id, invoice_number, amount, COALESCE(currency, 'KES'), status,
		        COALESCE(issue_date::text, ''), COALESCE(due_date::text, ''), COALESCE(paid_at::text, '')
		   FROM platform_invoices
		  WHERE tenant_id = $1
		  ORDER BY COALESCE(due_date, issue_date) DESC NULLS LAST
		  LIMIT 24`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var inv BillingInvoice
		if err := rows.Scan(&inv.InvoiceID, &inv.InvoiceNumber, &inv.Amount, &inv.Currency, &inv.Status,
			&inv.IssueDate, &inv.DueDate, &inv.PaidAt); err != nil {
			validation.DBError(c, err)
			return
		}
		out.Invoices = append(out.Invoices, inv)
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, out)
}

// IssuePlatformInvoice answers POST /platform/invoices. It bills one school for
// its current plan, or for the amount the operator types.
func (h *Handler) IssuePlatformInvoice(c *gin.Context) {
	var req struct {
		TenantID string   `json:"tenant_id" binding:"required"`
		Amount   *float64 `json:"amount"`
		Currency string   `json:"currency"`
		DueDate  string   `json:"due_date"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := strings.TrimSpace(req.TenantID)
	q := h.q(c)

	var exists bool
	if err := q.QueryRow(`SELECT EXISTS (SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "School not found")
		return
	}

	amount := 0.0
	currency := strings.ToUpper(strings.TrimSpace(req.Currency))
	if req.Amount != nil {
		amount = *req.Amount
	}
	if currency == "" {
		currency = "KES"
	}
	if req.Amount == nil {
		// Fall back to the plan price so the operator does not have to look it up.
		var monthly, yearly float64
		var planCurrency, cycle string
		err := q.QueryRow(
			`SELECT COALESCE(p.price_monthly, 0), COALESCE(p.price_yearly, 0),
			        COALESCE(p.currency, 'KES'), COALESCE(s.billing_cycle, 'MONTHLY')
			   FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
			  WHERE s.tenant_id = $1`,
			tenantID,
		).Scan(&monthly, &yearly, &planCurrency, &cycle)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			validation.DBError(c, err)
			return
		}
		if err == nil {
			amount = monthly
			currency = planCurrency
			if strings.EqualFold(cycle, "YEARLY") {
				amount = yearly
			}
		}
	}
	if amount < 0 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount", Code: "OUT_OF_RANGE", Message: "'amount' cannot be negative"},
		})
		return
	}

	dueDate := strings.TrimSpace(req.DueDate)
	if dueDate == "" {
		dueDate = time.Now().AddDate(0, 0, 14).Format("2006-01-02")
	} else if _, err := time.Parse("2006-01-02", dueDate); err != nil {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "due_date", Code: "INVALID_FORMAT", Message: "'due_date' must be YYYY-MM-DD"},
		})
		return
	}

	number := fmt.Sprintf("PLAT-%s-%s", tenantID, time.Now().Format("20060102-150405"))
	var invoiceID string
	err := q.QueryRow(
		`INSERT INTO platform_invoices (tenant_id, invoice_number, amount, currency, status, issue_date, due_date, created_by)
		 VALUES ($1, $2, $3, $4, 'SENT', CURRENT_DATE, $5::date, NULLIF($6, '')::uuid)
		 RETURNING invoice_id`,
		tenantID, number, amount, currency, dueDate, c.GetString("user_id"),
	).Scan(&invoiceID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	h.auditPlatform(c, tenantID, "PLATFORM_INVOICE_ISSUED", map[string]any{
		"invoice_id": invoiceID,
		"number":     number,
		"amount":     amount,
		"due_date":   dueDate,
	})
	c.JSON(http.StatusCreated, gin.H{
		"invoice_id":     invoiceID,
		"invoice_number": number,
		"amount":         amount,
		"currency":       currency,
		"due_date":       dueDate,
		"status":         "SENT",
	})
}

// MarkSubscriptionPaid answers POST /platform/subscriptions/:id/mark-paid.
// It settles the oldest unpaid invoice for the school and moves the due date
// forward by one billing cycle.
func (h *Handler) MarkSubscriptionPaid(c *gin.Context) {
	subscriptionID := c.Param("id")
	q := h.q(c)

	var tenantID, cycle string
	err := q.QueryRow(
		`SELECT tenant_id, COALESCE(billing_cycle, 'MONTHLY')
		   FROM subscriptions WHERE subscription_id = $1`,
		subscriptionID,
	).Scan(&tenantID, &cycle)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Subscription not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}

	// Payments already recorded as PAID invoices are credited here first, so
	// the sweep cannot extend the school a second time for the same invoice.
	if _, err := applyPaidPlatformInvoices(q, time.Now().UTC(), 200, "", tenantID); err != nil {
		validation.DBError(c, err)
		return
	}

	// Settlement: the oldest unpaid invoice, if one exists.
	var invoiceID, invoiceNumber string
	var amount float64
	settleErr := q.QueryRow(
		`SELECT invoice_id, invoice_number, amount
		   FROM platform_invoices
		  WHERE tenant_id = $1 AND status <> 'PAID'
		  ORDER BY COALESCE(due_date, issue_date) ASC NULLS LAST
		  LIMIT 1`,
		tenantID,
	).Scan(&invoiceID, &invoiceNumber, &amount)
	if settleErr != nil && !errors.Is(settleErr, sql.ErrNoRows) {
		validation.DBError(c, settleErr)
		return
	}
	settled := settleErr == nil
	if settled {
		// Marking this invoice applied is part of the same action: the
		// subscription is extended below, so the sweep must not extend it again.
		if _, err := q.Exec(
			`UPDATE platform_invoices SET status = 'PAID', paid_at = now(), renewal_applied_at = now(), updated_at = now()
			  WHERE invoice_id = $1 AND status <> 'PAID'`,
			invoiceID,
		); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	period := "1 month"
	if strings.EqualFold(cycle, "YEARLY") {
		period = "12 months"
	}
	var newEnd string
	if err := q.QueryRow(
		`UPDATE subscriptions
		    SET status = 'ACTIVE',
		        ends_at = GREATEST(COALESCE(ends_at, now()), now()) + $2::interval,
		        ends_at_source = 'RENEWAL',
		        updated_at = now()
		  WHERE subscription_id = $1
		  RETURNING COALESCE(ends_at::text, '')`,
		subscriptionID, period,
	).Scan(&newEnd); err != nil {
		validation.DBError(c, err)
		return
	}

	h.auditPlatform(c, tenantID, "PLATFORM_SUBSCRIPTION_PAID", map[string]any{
		"subscription_id": subscriptionID,
		"amount":          amount,
		"invoice":         invoiceNumber,
		"ends_at":         newEnd,
	})
	c.JSON(http.StatusOK, gin.H{
		"subscription_id": subscriptionID,
		"tenant_id":       tenantID,
		"status":          "ACTIVE",
		"ends_at":         newEnd,
		"invoice_settled": invoiceNumber,
		"amount":          amount,
	})
}

// MarkPlatformInvoicePaid answers POST /platform/invoices/:id/mark-paid.
// Recording that a platform invoice has been paid makes the school's
// subscription ACTIVE again and extends its end date by one billing cycle, the
// same credit the hourly sweep would apply. Calling it twice on the same
// invoice is safe: the invoice is marked with renewal_applied_at once.
func (h *Handler) MarkPlatformInvoicePaid(c *gin.Context) {
	invoiceID := strings.TrimSpace(c.Param("id"))
	q := h.q(c)

	var tenantID, number, status string
	err := q.QueryRow(
		`SELECT tenant_id, invoice_number, status
		   FROM platform_invoices
		  WHERE invoice_id::text = $1
		  FOR UPDATE`,
		invoiceID,
	).Scan(&tenantID, &number, &status)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Invoice not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}

	now := time.Now().UTC()
	if status != "PAID" {
		if _, err := q.Exec(
			`UPDATE platform_invoices
			    SET status = 'PAID', paid_at = $2, updated_at = $2
			  WHERE invoice_id::text = $1`,
			invoiceID, now,
		); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	applied, err := applyPaidPlatformInvoices(q, now, 1, invoiceID, "")
	if err != nil {
		validation.DBError(c, err)
		return
	}

	var subStatus, endsAt string
	err = q.QueryRow(
		`SELECT status, COALESCE(ends_at::text, '')
		   FROM subscriptions WHERE tenant_id = $1`,
		tenantID,
	).Scan(&subStatus, &endsAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		validation.DBError(c, err)
		return
	}

	h.auditPlatform(c, tenantID, "PLATFORM_INVOICE_PAID", map[string]any{
		"invoice_id":          invoiceID,
		"invoice_number":      number,
		"renewal_applied":     applied > 0,
		"subscription_status": subStatus,
		"ends_at":             endsAt,
	})
	c.JSON(http.StatusOK, gin.H{
		"invoice_id":          invoiceID,
		"invoice_number":      number,
		"tenant_id":           tenantID,
		"status":              "PAID",
		"renewal_applied":     applied > 0,
		"subscription_status": subStatus,
		"ends_at":             endsAt,
	})
}

// SendBillingReminders answers POST /platform/billing/reminders. It emails the
// school administrators of every invoice past its due date, at most once every
// seven days per invoice.
func (h *Handler) SendBillingReminders(c *gin.Context) {
	q := h.q(c)
	rows, err := q.Query(
		`SELECT invoice_id, tenant_id, invoice_number, amount, COALESCE(currency, 'KES'),
		        COALESCE(due_date::text, '')
		   FROM platform_invoices
		  WHERE status <> 'PAID'
		    AND due_date IS NOT NULL
		    AND due_date <= CURRENT_DATE
		    AND (reminder_sent_at IS NULL OR reminder_sent_at < now() - interval '7 days')
		  ORDER BY due_date ASC
		  LIMIT 200`,
	)
	if err != nil {
		validation.DBError(c, err)
		return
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
			validation.DBError(c, err)
			return
		}
		list = append(list, o)
	}
	rows.Close()

	sent, skipped, failed := 0, 0, 0
	for _, o := range list {
		var emails []string
		emailRows, err := q.Query(
			`SELECT DISTINCT u.email
			   FROM users u
			   JOIN tenant_memberships tm ON tm.user_id = u.user_id
			  WHERE tm.tenant_id = $1 AND tm.status = 'ACTIVE'
			    AND tm.role IN ('SCHOOL_ADMIN', 'ADMIN')
			    AND u.email IS NOT NULL AND u.email <> ''`,
			o.TenantID,
		)
		if err != nil {
			skipped++
			continue
		}
		for emailRows.Next() {
			var address string
			if scanErr := emailRows.Scan(&address); scanErr == nil && address != "" {
				emails = append(emails, address)
			}
		}
		emailRows.Close()
		if len(emails) == 0 {
			skipped++
			continue
		}
		if email.Default == nil {
			skipped++
			continue
		}
		body := fmt.Sprintf(
			"<p>The Skulapp invoice <strong>%s</strong> for %s %.2f was due on %s and is still unpaid.</p>"+
				"<p>Pay it to keep the school's access. If you have already paid, send the payment reference to support.</p>",
			o.Number, o.Currency, o.Amount, o.DueDate,
		)
		ok := true
		for _, to := range emails {
			if err := email.Default.Send(to, "Skulapp invoice "+o.Number+" is overdue", body); err != nil {
				ok = false
			}
		}
		if !ok {
			failed++
			continue
		}
		if _, err := q.Exec(
			`UPDATE platform_invoices SET reminder_sent_at = now(), updated_at = now() WHERE invoice_id = $1`,
			o.ID,
		); err != nil {
			failed++
			continue
		}
		h.auditPlatform(c, o.TenantID, "PLATFORM_BILLING_REMINDER_SENT", map[string]any{
			"invoice": o.Number,
		})
		sent++
	}

	c.JSON(http.StatusOK, gin.H{"sent": sent, "skipped": skipped, "failed": failed})
}
