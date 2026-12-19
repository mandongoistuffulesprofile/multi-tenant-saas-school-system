package platform

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// PlanBilling is the plan facts a billing page may show.
type PlanBilling struct {
	PlanCode     string  `json:"plan_code"`
	Name         string  `json:"name"`
	Currency     string  `json:"currency"`
	PriceTermly  money.Decimal `json:"price_termly"`
	PriceMonthly money.Decimal `json:"price_monthly"`
	PriceYearly  money.Decimal `json:"price_yearly"`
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
	AmountDue       money.Decimal    `json:"amount_due"`
	Currency        string           `json:"currency"`
	RenewalContact  RenewalContact   `json:"renewal_contact"`
	Invoices        []BillingInvoice `json:"invoices"`
}

type BillingInvoice struct {
	InvoiceID     string  `json:"invoice_id"`
	InvoiceNumber string        `json:"invoice_number"`
	Amount        money.Decimal `json:"amount"`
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

	out := SchoolBilling{Invoices: []BillingInvoice{}, Currency: "KES", BillingCycle: "TERM"}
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
		        COALESCE(p.currency, 'KES'), COALESCE(p.price_termly, 0), COALESCE(p.price_monthly, 0), COALESCE(p.price_yearly, 0),
		        COALESCE(p.max_learners, 0), COALESCE(p.max_staff, 0),
		        COALESCE(s.status, ''), COALESCE(s.billing_cycle, 'TERM'),
		        COALESCE(s.ends_at::text, ''), COALESCE(s.auto_renew, false)
		   FROM subscriptions s
		   JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.tenant_id = $1`,
		tenantID,
	).Scan(&plan.PlanCode, &plan.Name, &plan.Currency, &plan.PriceTermly, &plan.PriceMonthly, &plan.PriceYearly,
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
		out.AmountDue = plan.PriceTermly
		if out.AmountDue.IsZero() {
			out.AmountDue = plan.PriceMonthly
		}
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
		TenantID string         `json:"tenant_id" binding:"required"`
		Amount   *money.Decimal `json:"amount"`
		Currency string         `json:"currency"`
		DueDate  string         `json:"due_date"`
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

	amount := money.Zero()
	currency := strings.ToUpper(strings.TrimSpace(req.Currency))
	if req.Amount != nil {
		amount = *req.Amount
	}
	if currency == "" {
		currency = "KES"
	}
	if req.Amount == nil {
		// Fall back to the plan price so the operator does not have to look it up.
		var termly, monthly, yearly money.Decimal
		var planCurrency, cycle string
		err := q.QueryRow(
			`SELECT COALESCE(p.price_termly, 0), COALESCE(p.price_monthly, 0), COALESCE(p.price_yearly, 0),
			        COALESCE(p.currency, 'KES'), COALESCE(s.billing_cycle, 'TERM')
			   FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
			  WHERE s.tenant_id = $1`,
			tenantID,
		).Scan(&termly, &monthly, &yearly, &planCurrency, &cycle)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			validation.DBError(c, err)
			return
		}
		if err == nil {
			amount = termly
			if amount.IsZero() {
				amount = monthly
			}
			currency = planCurrency
			if strings.EqualFold(cycle, "YEARLY") {
				amount = yearly
			}
		}
	}
	if amount.IsNegative() {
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
		"amount":     amount.String(),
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
		`SELECT tenant_id, COALESCE(billing_cycle, 'TERM')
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
	var amount money.Decimal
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

	period := "3 months"
	if strings.EqualFold(cycle, "TERM") {
		period = "3 months"
	}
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
		"amount":          amount.String(),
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
// seven days per invoice. The scheduled subscription worker runs the same code.
func (h *Handler) SendBillingReminders(c *gin.Context) {
	worker := NewSubscriptionWorker(h.service.database.DB.DB, nil)
	res, err := worker.SendOverdueBillingReminders(c.Request.Context(), time.Now().UTC())
	if err != nil {
		validation.DBError(c, err)
		return
	}
	for _, sent := range res.SentInvoices {
		h.auditPlatform(c, sent.TenantID, "PLATFORM_BILLING_REMINDER_SENT", map[string]any{
			"invoice": sent.InvoiceNumber,
		})
	}
	c.JSON(http.StatusOK, gin.H{"sent": res.Sent, "skipped": res.Skipped, "failed": res.Failed})
}
