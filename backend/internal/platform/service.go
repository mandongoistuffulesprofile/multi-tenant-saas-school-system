package platform

import (
	"context"
	"database/sql"
	"fmt"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

// queryer is a minimal interface for database queries, allowing us to swap in
// a request-scoped transaction when available.
type queryer interface {
	Query(query string, args ...interface{}) (*sql.Rows, error)
	QueryRow(query string, args ...interface{}) *sql.Row
	Exec(query string, args ...interface{}) (sql.Result, error)
}

type Service struct {
	database *db.DB
	jwt      *auth.JWTManager

	billingContactEmail string
	billingContactPhone string
	statusInvalidator   func(tenantID string)
}

// SetStatusInvalidator lets the platform service clear the tenant status cache
// after a status change, so a pause takes effect on the next request.
func (s *Service) SetStatusInvalidator(fn func(tenantID string)) {
	s.statusInvalidator = fn
}

func (s *Service) invalidateTenantStatus(tenantID string) {
	if s.statusInvalidator != nil {
		s.statusInvalidator(tenantID)
	}
}

// SetBillingContact records the renewal contact shown to schools and included
// in subscription reminder emails.
func (s *Service) SetBillingContact(email, phone string) {
	s.billingContactEmail = email
	s.billingContactPhone = phone
}

func NewService(database *db.DB, jwt *auth.JWTManager) *Service {
	return &Service{database: database, jwt: jwt}
}

type Handler struct {
	service    *Service
	cloneJobs  map[string]*cloneJob
	cloneMu    sync.Mutex
	exportJobs map[string]*exportJob
	exportMu   sync.Mutex
}

func NewHandler(service *Service) *Handler {
	return &Handler{
		service:    service,
		cloneJobs:  make(map[string]*cloneJob),
		exportJobs: make(map[string]*exportJob),
	}
}

// q returns the request-scoped transaction if one is available (set by
// TenantTxMiddleware via middleware.TxFromGin), otherwise falls back to the
// handler's database connection. This keeps auth-time flows (which run before
// tenant context is established) working while letting tenant-scoped routes
// participate in the request transaction.
func (h *Handler) q(c *gin.Context) queryer {
	if tx := middleware.TxFromGin(c); tx != nil {
		return tx
	}
	return h.service.database
}

// qctx is q for helpers that only receive a context. Onboarding helpers are
// called from platform routes where TenantTxMiddleware has already put the
// request transaction (and the SAAS_ADMIN bypass) in the context.
func (h *Handler) qctx(ctx context.Context) queryer {
	if tx := middleware.TxFromContext(ctx); tx != nil {
		return tx
	}
	return h.service.database
}

// Plan
type Plan struct {
	PlanID       string        `json:"plan_id"`
	PlanCode     string        `json:"plan_code"`
	Name         string        `json:"name"`
	Description  string        `json:"description,omitempty"`
	PriceTermly  money.Decimal `json:"price_termly"`
	PriceMonthly money.Decimal `json:"price_monthly"`
	PriceYearly  money.Decimal `json:"price_yearly"`
	Currency     string        `json:"currency"`
	MaxLearners  int           `json:"max_learners"`
	MaxStaff     int           `json:"max_staff"`
	Features     string        `json:"features"`
	IsActive     bool          `json:"is_active"`
	CreatedAt    string        `json:"created_at"`
	UpdatedAt    string        `json:"updated_at"`
}

func (h *Handler) ListPlans(c *gin.Context) {
	where := "WHERE is_active = TRUE"
	if c.Query("include_inactive") == "true" {
		where = ""
	}
	rows, err := h.q(c).Query(
		`SELECT plan_id, plan_code, name, description, price_termly, price_monthly, price_yearly,
			currency, max_learners, max_staff, features, is_active, created_at, updated_at
		 FROM plans ` + where + ` ORDER BY price_termly`,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	var plans []Plan
	for rows.Next() {
		var p Plan
		var features []byte
		if err := rows.Scan(&p.PlanID, &p.PlanCode, &p.Name, &p.Description, &p.PriceTermly, &p.PriceMonthly,
			&p.PriceYearly, &p.Currency, &p.MaxLearners, &p.MaxStaff, &features, &p.IsActive,
			&p.CreatedAt, &p.UpdatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		p.Features = string(features)
		plans = append(plans, p)
	}
	c.JSON(http.StatusOK, validation.List(plans))
}

// Subscription
type Subscription struct {
	SubscriptionID string `json:"subscription_id"`
	TenantID       string `json:"tenant_id"`
	PlanID         string `json:"plan_id"`
	Status         string `json:"status"`
	StartedAt      string `json:"started_at"`
	EndsAt         string `json:"ends_at,omitempty"`
	EndsAtSource   string `json:"ends_at_source,omitempty"`
	AutoRenew      bool   `json:"auto_renew"`
	CreatedBy      string `json:"created_by,omitempty"`
	CreatedAt      string `json:"created_at"`
	UpdatedAt      string `json:"updated_at"`
}

// ListSubscriptions is a platform route: it answers the whole estate, not the
// platform tenant the caller happens to be signed in as.
func (h *Handler) ListSubscriptions(c *gin.Context) {
	rows, err := h.q(c).Query(
		`SELECT subscription_id, tenant_id, plan_id, status, started_at,
			COALESCE(ends_at::text, ''), COALESCE(ends_at_source, ''), auto_renew,
			COALESCE(created_by::text, ''), created_at, updated_at
		 FROM subscriptions ORDER BY created_at DESC`,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	subs := make([]Subscription, 0)
	for rows.Next() {
		var s Subscription
		if err := rows.Scan(&s.SubscriptionID, &s.TenantID, &s.PlanID, &s.Status,
			&s.StartedAt, &s.EndsAt, &s.EndsAtSource, &s.AutoRenew, &s.CreatedBy, &s.CreatedAt, &s.UpdatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		subs = append(subs, s)
	}
	c.JSON(http.StatusOK, validation.List(subs))
}

// PlatformInvoice
type PlatformInvoice struct {
	InvoiceID     string        `json:"invoice_id"`
	TenantID      string        `json:"tenant_id"`
	InvoiceNumber string        `json:"invoice_number"`
	Amount        money.Decimal `json:"amount"`
	Currency      string        `json:"currency"`
	Status        string        `json:"status"`
	IssueDate     string        `json:"issue_date,omitempty"`
	DueDate       string        `json:"due_date,omitempty"`
	PaidAt        string        `json:"paid_at,omitempty"`
	CreatedBy     string        `json:"created_by,omitempty"`
	CreatedAt     string        `json:"created_at"`
	UpdatedAt     string        `json:"updated_at"`
}

// Platform invoices belong to every tenant; the platform desk lists them all.
func (h *Handler) ListPlatformInvoices(c *gin.Context) {
	rows, err := h.q(c).Query(
		`SELECT invoice_id, tenant_id, invoice_number, amount, currency, status,
			COALESCE(issue_date::text, ''), COALESCE(due_date::text, ''),
			COALESCE(paid_at::text, ''), COALESCE(created_by::text, ''),
			created_at, updated_at
		 FROM platform_invoices ORDER BY issue_date DESC`,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	var invoices []PlatformInvoice
	for rows.Next() {
		var inv PlatformInvoice
		if err := rows.Scan(&inv.InvoiceID, &inv.TenantID, &inv.InvoiceNumber, &inv.Amount,
			&inv.Currency, &inv.Status, &inv.IssueDate, &inv.DueDate, &inv.PaidAt,
			&inv.CreatedBy, &inv.CreatedAt, &inv.UpdatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		invoices = append(invoices, inv)
	}
	c.JSON(http.StatusOK, validation.List(invoices))
}

// TenantUsage
type TenantUsage struct {
	UsageID             string `json:"usage_id"`
	TenantID            string `json:"tenant_id"`
	PeriodMonth         string `json:"period_month"`
	ActiveLearners      int    `json:"active_learners"`
	ActiveStaff         int    `json:"active_staff"`
	SMSSent             int    `json:"sms_sent"`
	ReportsGenerated    int    `json:"reports_generated"`
	AssessmentsRecorded int    `json:"assessments_recorded"`
	PaymentsProcessed   int    `json:"payments_processed"`
	GateTaps            int    `json:"gate_taps"`
	StorageMB           int    `json:"storage_mb"`
	CreatedAt           string `json:"created_at"`
	UpdatedAt           string `json:"updated_at"`
}

func (h *Handler) ListTenantUsage(c *gin.Context) {
	rows, err := h.q(c).Query(
		`SELECT usage_id, tenant_id, period_month, active_learners, active_staff,
			sms_sent, reports_generated, assessments_recorded, payments_processed,
			gate_taps, storage_mb, created_at, updated_at
		 FROM tenant_usage ORDER BY period_month DESC`,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	usage := make([]TenantUsage, 0)
	for rows.Next() {
		var u TenantUsage
		if err := rows.Scan(&u.UsageID, &u.TenantID, &u.PeriodMonth, &u.ActiveLearners,
			&u.ActiveStaff, &u.SMSSent, &u.ReportsGenerated, &u.AssessmentsRecorded,
			&u.PaymentsProcessed, &u.GateTaps, &u.StorageMB, &u.CreatedAt, &u.UpdatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		usage = append(usage, u)
	}
	c.JSON(http.StatusOK, validation.List(usage))
}

// Export
type Export struct {
	ExportID     string `json:"export_id"`
	TenantID     string `json:"tenant_id"`
	ExportType   string `json:"export_type"`
	Status       string `json:"status"`
	FileRef      string `json:"file_ref,omitempty"`
	FileName     string `json:"file_name,omitempty"`
	FileSize     int    `json:"file_size,omitempty"`
	RecordCount  int    `json:"record_count"`
	Parameters   string `json:"parameters,omitempty"`
	ErrorMessage string `json:"error_message,omitempty"`
	CreatedBy    string `json:"created_by,omitempty"`
	CreatedAt    string `json:"created_at"`
	CompletedAt  string `json:"completed_at,omitempty"`
}

func (h *Handler) ListExports(c *gin.Context) {
	rows, err := h.q(c).Query(
		`SELECT export_id, tenant_id, export_type, status,
			COALESCE(file_ref, ''), COALESCE(file_name, ''), COALESCE(file_size, 0),
			record_count, COALESCE(parameters::text, ''), COALESCE(error_message, ''),
			COALESCE(created_by::text, ''), created_at, COALESCE(completed_at::text, '')
		 FROM exports ORDER BY created_at DESC`,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	var exports []Export
	for rows.Next() {
		var e Export
		var params []byte
		if err := rows.Scan(&e.ExportID, &e.TenantID, &e.ExportType, &e.Status,
			&e.FileRef, &e.FileName, &e.FileSize, &e.RecordCount, &params,
			&e.ErrorMessage, &e.CreatedBy, &e.CreatedAt, &e.CompletedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		e.Parameters = string(params)
		exports = append(exports, e)
	}
	c.JSON(http.StatusOK, validation.List(exports))
}

// ListIntegrationHealth reports what the platform can verify from its own
// data: configured payment channels, gateway credentials in the environment,
// and the SMS outbox. It never marks a provider healthy because the API does
// not call provider health endpoints.
func (h *Handler) ListIntegrationHealth(c *gin.Context) {
	type item struct {
		Name        string      `json:"name"`
		Channel     string      `json:"channel"`
		Status      string      `json:"status"`
		Detail      string      `json:"detail"`
		SuccessRate interface{} `json:"success_rate"`
		CallbackLag interface{} `json:"callback_lag"`
		QueueDepth  interface{} `json:"queue_depth"`
	}

	var activeChannels, c2bRegistered int
	if err := h.q(c).QueryRow(
		`SELECT count(*) FILTER (WHERE status = 'ACTIVE'),
		        count(*) FILTER (WHERE status = 'ACTIVE' AND c2b_registered)
		   FROM school_payment_channels`,
	).Scan(&activeChannels, &c2bRegistered); err != nil {
		validation.DBError(c, err)
		return
	}

	var queuedSMS int
	_ = h.q(c).QueryRow(
		`SELECT count(*) FROM outbound_messages WHERE channel = 'SMS' AND status = 'QUEUED'`,
	).Scan(&queuedSMS)

	mpesaStatus := "unconfigured"
	mpesaDetail := "No active school payment channel is configured."
	if activeChannels > 0 {
		mpesaStatus = "configured"
		mpesaDetail = fmt.Sprintf("%d active school payment channel(s) configured.", activeChannels)
	}

	c2bDetail := "C2B has no active school payment channel to receive."
	if activeChannels > 0 {
		c2bDetail = fmt.Sprintf("%d of %d active channel(s) marked C2B registered.", c2bRegistered, activeChannels)
	}

	smsStatus := "unconfigured"
	smsDetail := "Set AT_USERNAME and AT_API_KEY to enable sending."
	if strings.TrimSpace(os.Getenv("AT_USERNAME")) != "" && strings.TrimSpace(os.Getenv("AT_API_KEY")) != "" {
		smsStatus = "configured"
		smsDetail = "Africa's Talking credentials are set. Delivery is not polled here."
	}

	emailStatus := "unconfigured"
	emailDetail := "Set SMTP_USER and SMTP_PASS to enable sending."
	if strings.TrimSpace(os.Getenv("SMTP_USER")) != "" && strings.TrimSpace(os.Getenv("SMTP_PASS")) != "" {
		emailStatus = "configured"
		emailDetail = "SMTP credentials are set. Delivery is not polled here."
	}

	rows := []item{
		{Name: "M-Pesa STK Push", Channel: "Daraja STK", Status: mpesaStatus, Detail: mpesaDetail, SuccessRate: nil, CallbackLag: "—", QueueDepth: nil},
		{Name: "M-Pesa C2B Callback", Channel: "Daraja C2B", Status: mpesaStatus, Detail: c2bDetail, SuccessRate: nil, CallbackLag: "—", QueueDepth: nil},
		{Name: "SMS", Channel: "Africa's Talking", Status: smsStatus, Detail: smsDetail, SuccessRate: nil, CallbackLag: "—", QueueDepth: queuedSMS},
		{Name: "Email", Channel: "SMTP", Status: emailStatus, Detail: emailDetail, SuccessRate: nil, CallbackLag: "—", QueueDepth: nil},
		{Name: "NEMIS / KEMIS export", Channel: "File export", Status: "manual", Detail: "Schools export files for upload. No direct sync worker runs.", SuccessRate: nil, CallbackLag: "—", QueueDepth: nil},
	}
	c.JSON(http.StatusOK, validation.List(rows))
}

// ListPlatformAudit returns recent audit events across all tenants for the
// platform console. Reads go through the request transaction so the platform
// admin bypass RLS policy applies.
func (h *Handler) ListPlatformAudit(c *gin.Context) {
	limit := 200
	if raw := c.Query("limit"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 {
			if n > 1000 {
				n = 1000
			}
			limit = n
		}
	}
	offset := 0
	if raw := c.Query("offset"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n >= 0 {
			offset = n
		}
	}
	tenantFilter := c.Query("tenant_id")

	var rows *sql.Rows
	var err error
	if tenantFilter != "" {
		rows, err = h.q(c).Query(
			`SELECT e.audit_id, e.tenant_id, COALESCE(s.subdomain, e.tenant_id, ''),
			        COALESCE(e.user_id::text, ''), e.action, e.table_name,
			        COALESCE(e.record_id::text, ''), COALESCE(host(e.ip_address), ''),
			        e.created_at
			   FROM audit_events e
			   LEFT JOIN schools s ON s.tenant_id = e.tenant_id
			  WHERE e.tenant_id = $1
			  ORDER BY e.created_at DESC
			  LIMIT $2 OFFSET $3`, tenantFilter, limit, offset)
	} else {
		rows, err = h.q(c).Query(
			`SELECT e.audit_id, e.tenant_id, COALESCE(s.subdomain, e.tenant_id, ''),
			        COALESCE(e.user_id::text, ''), e.action, e.table_name,
			        COALESCE(e.record_id::text, ''), COALESCE(host(e.ip_address), ''),
			        e.created_at
			   FROM audit_events e
			   LEFT JOIN schools s ON s.tenant_id = e.tenant_id
			  ORDER BY e.created_at DESC
			  LIMIT $1 OFFSET $2`, limit, offset)
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type log struct {
		LogID        string `json:"log_id"`
		TenantID     string `json:"tenant_id"`
		TenantCode   string `json:"tenant_code"`
		SchoolCode   string `json:"school_code"`
		UserID       string `json:"user_id"`
		Action       string `json:"action"`
		ResourceType string `json:"resource_type"`
		ResourceID   string `json:"resource_id"`
		IPAddress    string `json:"ip_address"`
		AccessedAt   string `json:"accessed_at"`
	}
	out := make([]log, 0)
	for rows.Next() {
		var l log
		if err := rows.Scan(&l.LogID, &l.TenantID, &l.TenantCode, &l.UserID, &l.Action,
			&l.ResourceType, &l.ResourceID, &l.IPAddress, &l.AccessedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		l.SchoolCode = l.TenantCode
		out = append(out, l)
	}
	c.JSON(http.StatusOK, validation.List(out))
}

var _ = http.StatusOK
var _ = sql.ErrNoRows
