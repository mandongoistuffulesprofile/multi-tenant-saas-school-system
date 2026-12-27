package finance

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"crypto/sha256"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/summary"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// ============ Fee Categories ============
//
// A category is either a global default (tenant_id IS NULL, shared by every
// school and read-only) or a custom category owned by a single school.

type FeeCategory struct {
	CategoryID      string `json:"category_id"`
	Code            string `json:"code"`
	Name            string `json:"name"`
	Description     string `json:"description"`
	IsTuition       bool   `json:"is_tuition"`
	IsOptional      bool   `json:"is_optional"`
	RequiresConsent bool   `json:"requires_consent"`
	TenantID        string `json:"tenant_id,omitempty"`
	IsCustom        bool   `json:"is_custom"`
	IsActive        bool   `json:"is_active"`
	FundAccountID   string `json:"fund_account_id,omitempty"`
	Priority        int    `json:"priority,omitempty"`
	TaxMode         string `json:"tax_mode,omitempty"`
	CreatedAt       string `json:"created_at"`
	UpdatedAt       string `json:"updated_at"`
}

// ListFeeCategories returns the global defaults plus the calling school's own
// categories. Inactive categories are excluded unless includeInactive is set.
func (s *Service) ListFeeCategories(ctx context.Context, tenantID string, includeInactive bool) ([]FeeCategory, error) {
	return s.listFeeCategories(ctx, tenantID, includeInactive)
}

func (s *Service) listFeeCategories(ctx context.Context, tenantID string, includeInactive bool) ([]FeeCategory, error) {
	q := middleware.TxFromContext(ctx)
	query := `SELECT category_id, code, name, description, is_tuition, is_optional,
			requires_consent, tenant_id, is_active, created_at, updated_at,
			fund_account_id, priority, tax_mode
		 FROM fee_categories
		 WHERE (tenant_id IS NULL OR tenant_id = $1)`
	args := []interface{}{tenantID}
	if !includeInactive {
		query += ` AND is_active = true`
	}
	query += ` ORDER BY tenant_id NULLS FIRST, code`

	rows, err := q.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	categories := make([]FeeCategory, 0)
	for rows.Next() {
		var c FeeCategory
		var description, owner sql.NullString
		var fundAccount sql.NullString
		var priority sql.NullInt64
		var taxMode sql.NullString
		if err := rows.Scan(
			&c.CategoryID, &c.Code, &c.Name, &description, &c.IsTuition, &c.IsOptional,
			&c.RequiresConsent, &owner, &c.IsActive, &c.CreatedAt, &c.UpdatedAt,
			&fundAccount, &priority, &taxMode,
		); err != nil {
			return nil, err
		}
		c.Description = description.String
		c.TenantID = owner.String
		c.IsCustom = owner.Valid
		c.FundAccountID = fundAccount.String
		if priority.Valid {
			c.Priority = int(priority.Int64)
		}
		c.TaxMode = taxMode.String
		categories = append(categories, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return categories, nil
}

// CreateFeeCategory creates a custom fee category owned by the calling school.
func (s *Service) CreateFeeCategory(ctx context.Context, tenantID string, req FeeCategoryRequest) (string, error) {
	if req.TaxMode != "" && req.TaxMode != "EXEMPT" && req.TaxMode != "VATABLE" {
		return "", errors.New("tax_mode must be EXEMPT or VATABLE")
	}
	if req.Priority < 1 || req.Priority > 9999 {
		return "", errors.New("priority must be between 1 and 9999")
	}
	return s.createFeeCategory(ctx, tenantID, req)
}

func (s *Service) createFeeCategory(ctx context.Context, tenantID string, req FeeCategoryRequest) (string, error) {
	q := middleware.TxFromContext(ctx)
	var categoryID string
	err := q.QueryRow(
		`INSERT INTO fee_categories
		 (tenant_id, code, name, description, is_tuition, is_optional, requires_consent,
		      fund_account_id, priority, tax_mode)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		 RETURNING category_id`,
		tenantID, req.Code, req.Name, nullIfEmpty(req.Description),
		req.IsTuition, req.IsOptional, req.RequiresConsent,
		req.FundAccountID, req.Priority, req.TaxMode,
	).Scan(&categoryID)
	if err != nil {
		return "", err
	}
	return categoryID, nil
}

// UpdateFeeCategory updates one of the calling school's custom categories.
// Global categories are read-only.
func (s *Service) UpdateFeeCategory(ctx context.Context, tenantID, categoryID string, req FeeCategoryRequest) error {
	if req.TaxMode != "" && req.TaxMode != "EXEMPT" && req.TaxMode != "VATABLE" {
		return errors.New("tax_mode must be EXEMPT or VATABLE")
	}
	if req.Priority < 1 || req.Priority > 9999 {
		return errors.New("priority must be between 1 and 9999")
	}
	if req.FundAccountID != "" {
		if _, err := uuid.Parse(req.FundAccountID); err != nil {
			return errors.New("fund_account_id must be a valid uuid")
		}
	}
	return s.updateFeeCategory(ctx, tenantID, categoryID, req)
}

func (s *Service) updateFeeCategory(ctx context.Context, tenantID, categoryID string, req FeeCategoryRequest) error {
	q := middleware.TxFromContext(ctx)
	result, err := q.Exec(
		`UPDATE fee_categories
		 SET code = $1, name = $2, description = $3, is_tuition = $4,
		     is_optional = $5, requires_consent = $6, is_active = $7,
		     fund_account_id = $8, priority = $9, tax_mode = $10, updated_at = now()
		 WHERE category_id = $11 AND tenant_id = $12`,
		req.Code, req.Name, nullIfEmpty(req.Description),
		req.IsTuition, req.IsOptional, req.RequiresConsent, req.IsActive,
		req.FundAccountID, req.Priority, req.TaxMode,
		categoryID, tenantID,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// DeleteFeeCategory deactivates one of the calling school's custom categories.
// Categories are never hard-deleted: fee structures, invoice lines and learner
// fee options may already reference them.
func (s *Service) DeleteFeeCategory(ctx context.Context, tenantID, categoryID string) error {
	q := middleware.TxFromContext(ctx)
	result, err := q.Exec(
		`UPDATE fee_categories SET is_active = false, updated_at = now()
		 WHERE category_id = $1 AND tenant_id = $2`,
		categoryID, tenantID,
	)
	if err != nil {
		return err
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// nullIfEmpty converts an empty string to nil so optional text columns are
// stored as NULL rather than ”.
func nullIfEmpty(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}

// nullableInvoiceString is nullIfEmpty for optional uuid/date columns
// (term_id, due_date, …): an empty string must never reach the driver.
func nullableInvoiceString(s string) interface{} {
	return nullIfEmpty(s)
}

// ============ Fee Structures (tenant-scoped) ============

type FeeStructure struct {
	StructureID    string `json:"structure_id"`
	TenantID       string `json:"tenant_id"`
	AcademicYearID string `json:"academic_year_id"`
	GradeID        string `json:"grade_id"`
	CategoryID     string `json:"category_id"`
	// ResidenceType narrows a structure to one learner mode. "ALL" (stored as
	// NULL) keeps the legacy school-wide behaviour.
	ResidenceType string `json:"residence_type"`
	CategoryCode  string `json:"category_code,omitempty"`
	CategoryName  string `json:"category_name,omitempty"`
	// Decimals, like every other money field, so the wire value is an exact
	// string and no amount round-trips through a float.
	AmountPerTerm    money.Decimal `json:"amount_per_term"`
	AmountPerYear    money.Decimal `json:"amount_per_year"`
	Currency         string        `json:"currency"`
	IsMandatory      bool          `json:"is_mandatory"`
	PaymentFrequency string        `json:"payment_frequency"`
	DueDay           int           `json:"due_day"`
	CreatedBy        string        `json:"created_by,omitempty"`
	CreatedAt        string        `json:"created_at"`
	UpdatedAt        string        `json:"updated_at"`
}

func (s *Service) ListFeeStructures(ctx context.Context, tenantID string, limit, offset int) ([]FeeStructure, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT fs.structure_id, fs.tenant_id, fs.academic_year_id, fs.grade_id,
			fs.category_id, COALESCE(fs.residence_type, 'ALL'), fc.code, fc.name,
			fs.amount_per_term, fs.amount_per_year,
			fs.currency, fs.is_mandatory, fs.payment_frequency, fs.due_day,
			COALESCE(fs.created_by::text, ''), fs.created_at, fs.updated_at
		 FROM fee_structures fs
		 JOIN fee_categories fc ON fs.category_id = fc.category_id
		 WHERE fs.tenant_id = $1 ORDER BY fs.grade_id, fc.code, fs.residence_type NULLS FIRST
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var structures []FeeStructure
	for rows.Next() {
		var fs FeeStructure
		if err := rows.Scan(
			&fs.StructureID, &fs.TenantID, &fs.AcademicYearID, &fs.GradeID,
			&fs.CategoryID, &fs.ResidenceType, &fs.CategoryCode, &fs.CategoryName,
			&fs.AmountPerTerm, &fs.AmountPerYear, &fs.Currency,
			&fs.IsMandatory, &fs.PaymentFrequency, &fs.DueDay,
			&fs.CreatedBy, &fs.CreatedAt, &fs.UpdatedAt,
		); err != nil {
			return nil, err
		}
		structures = append(structures, fs)
	}
	return structures, nil
}

// validResidenceTypes mirrors the learner residence vocabulary. Empty and
// "ALL" both mean a school-wide structure (stored as NULL).
var validResidenceTypes = map[string]struct{}{
	"ALL": {}, "DAY_SCHOLAR_NO_LUNCH": {}, "DAY_SCHOLAR_WITH_LUNCH": {},
	"BOARDER_FULL": {}, "BOARDER_WEEKLY": {},
}

// CreateFeeStructure upserts the (year, grade, category, residence) cell so a
// school re-saving the fee matrix does not create duplicate charges.
func (s *Service) CreateFeeStructure(ctx context.Context, tenantID string, fs FeeStructure) (*FeeStructure, error) {
	q := middleware.TxFromContext(ctx)
	fs.GradeID = strings.ToUpper(strings.TrimSpace(fs.GradeID))
	if fs.GradeID == "" {
		return nil, errors.New("grade_id is required (use ALL for every grade)")
	}
	if fs.AmountPerTerm.IsNegative() || fs.AmountPerYear.IsNegative() {
		return nil, errors.New("fee amounts must not be negative")
	}
	residence := strings.ToUpper(strings.TrimSpace(fs.ResidenceType))
	if residence == "" {
		residence = "ALL"
	}
	var residenceArg interface{}
	if residence != "ALL" {
		residenceArg = residence
	}
	fs.ResidenceType = residence

	// Update the existing cell when present; otherwise insert.
	var existingID string
	err := q.QueryRow(
		`SELECT structure_id FROM fee_structures
		 WHERE tenant_id = $1 AND academic_year_id = $2 AND grade_id = $3
		   AND category_id = $4 AND residence_type IS NOT DISTINCT FROM $5
		 LIMIT 1`,
		tenantID, fs.AcademicYearID, fs.GradeID, fs.CategoryID, residenceArg,
	).Scan(&existingID)

	if err == nil {
		err = q.QueryRow(
			`UPDATE fee_structures
			 SET amount_per_term = $1, amount_per_year = $2, currency = $3,
			     is_mandatory = $4, payment_frequency = $5, due_day = $6,
			     residence_type = $7, updated_at = now()
			 WHERE structure_id = $8 AND tenant_id = $9
			 RETURNING structure_id, created_at`,
			fs.AmountPerTerm, fs.AmountPerYear, fs.Currency, fs.IsMandatory,
			fs.PaymentFrequency, fs.DueDay, residenceArg, existingID, tenantID,
		).Scan(&fs.StructureID, &fs.CreatedAt)
		if err != nil {
			return nil, err
		}
		fs.TenantID = tenantID
		return &fs, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}

	err = q.QueryRow(
		`INSERT INTO fee_structures (tenant_id, academic_year_id, grade_id, category_id,
			amount_per_term, amount_per_year, currency, is_mandatory,
			payment_frequency, due_day, created_by, residence_type)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		 RETURNING structure_id, created_at`,
		tenantID, fs.AcademicYearID, fs.GradeID, fs.CategoryID,
		fs.AmountPerTerm, fs.AmountPerYear, fs.Currency, fs.IsMandatory,
		fs.PaymentFrequency, fs.DueDay, fs.CreatedBy, residenceArg,
	).Scan(&fs.StructureID, &fs.CreatedAt)
	if err != nil {
		return nil, err
	}
	fs.TenantID = tenantID
	return &fs, nil
}

// ============ Learner Fee Options (tenant-scoped) ============

type LearnerFeeOption struct {
	OptionID    string `json:"option_id"`
	TenantID    string `json:"tenant_id"`
	LearnerID   string `json:"learner_id"`
	CategoryID  string `json:"category_id"`
	StructureID string `json:"structure_id"`
	OptedIn     bool   `json:"opted_in"`
	OptedAt     string `json:"opted_at,omitempty"`
	OptedBy     string `json:"opted_by,omitempty"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
}

func (s *Service) ListLearnerFeeOptions(ctx context.Context, tenantID, learnerID string) ([]LearnerFeeOption, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT option_id, tenant_id, learner_id, category_id, structure_id,
			opted_in, COALESCE(opted_at::text, ''), COALESCE(opted_by::text, ''),
			created_at, updated_at
		 FROM learner_fee_options WHERE tenant_id = $1 AND learner_id = $2`,
		tenantID, learnerID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var options []LearnerFeeOption
	for rows.Next() {
		var o LearnerFeeOption
		if err := rows.Scan(
			&o.OptionID, &o.TenantID, &o.LearnerID, &o.CategoryID, &o.StructureID,
			&o.OptedIn, &o.OptedAt, &o.OptedBy, &o.CreatedAt, &o.UpdatedAt,
		); err != nil {
			return nil, err
		}
		options = append(options, o)
	}
	return options, nil
}

func (s *Service) UpsertLearnerFeeOption(ctx context.Context, tenantID string, o LearnerFeeOption) (*LearnerFeeOption, error) {
	q := middleware.TxFromContext(ctx)
	err := q.QueryRow(
		`INSERT INTO learner_fee_options (tenant_id, learner_id, category_id, structure_id,
			opted_in, opted_at, opted_by)
		 VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP, NULLIF($6, '')::uuid)
		 ON CONFLICT (tenant_id, learner_id, category_id, structure_id) DO UPDATE SET
			opted_in = EXCLUDED.opted_in,
			opted_at = CASE WHEN EXCLUDED.opted_in THEN CURRENT_TIMESTAMP ELSE learner_fee_options.opted_at END,
			opted_by = EXCLUDED.opted_by,
			updated_at = CURRENT_TIMESTAMP
		 RETURNING option_id, created_at`,
		tenantID, o.LearnerID, o.CategoryID, o.StructureID, o.OptedIn, o.OptedBy,
	).Scan(&o.OptionID, &o.CreatedAt)
	if err != nil {
		return nil, err
	}
	o.TenantID = tenantID
	return &o, nil
}

// ============ Invoices (tenant-scoped) ============

type Invoice struct {
	InvoiceID         string        `json:"invoice_id"`
	TenantID          string        `json:"tenant_id"`
	InvoiceNumber     string        `json:"invoice_number"`
	LearnerID         string        `json:"learner_id"`
	AcademicYearID    string        `json:"academic_year_id"`
	TermID            string        `json:"term_id,omitempty"`
	Status            string        `json:"status"`
	Currency          string        `json:"currency"`
	TotalAmount       money.Decimal `json:"total_amount"`
	AmountPaid        money.Decimal `json:"amount_paid"`
	AmountOutstanding money.Decimal `json:"amount_outstanding"`
	IssueDate         string        `json:"issue_date,omitempty"`
	DueDate           string        `json:"due_date,omitempty"`
	PaidAt            string        `json:"paid_at,omitempty"`
	CreatedBy         string        `json:"created_by,omitempty"`
	CreatedAt         string        `json:"created_at"`
	UpdatedAt         string        `json:"updated_at"`
}

func (s *Service) ListInvoices(ctx context.Context, tenantID string, limit, offset int) ([]Invoice, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT invoice_id, tenant_id, invoice_number, learner_id, academic_year_id,
			COALESCE(term_id::text, ''), status, currency, total_amount, amount_paid, amount_outstanding,
			COALESCE(issue_date::text, ''), COALESCE(due_date::text, ''), COALESCE(paid_at::text, ''),
			COALESCE(created_by::text, ''), created_at, updated_at
		 FROM invoices WHERE tenant_id = $1 ORDER BY created_at DESC
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var invoices []Invoice
	for rows.Next() {
		var inv Invoice
		if err := rows.Scan(
			&inv.InvoiceID, &inv.TenantID, &inv.InvoiceNumber, &inv.LearnerID,
			&inv.AcademicYearID, &inv.TermID, &inv.Status, &inv.Currency,
			&inv.TotalAmount, &inv.AmountPaid, &inv.AmountOutstanding,
			&inv.IssueDate, &inv.DueDate, &inv.PaidAt, &inv.CreatedBy,
			&inv.CreatedAt, &inv.UpdatedAt,
		); err != nil {
			return nil, err
		}
		invoices = append(invoices, inv)
	}
	return invoices, nil
}

// canonicalInvoiceStatuses is the set of statuses that may be persisted on an
// invoice. It mirrors the state constants in invoice_fsm.go so the two cannot
// drift apart silently.
var canonicalInvoiceStatuses = map[string]struct{}{
	string(InvoiceDraft):         {},
	string(InvoiceIssued):        {},
	string(InvoicePartiallyPaid): {},
	string(InvoiceFullyPaid):     {},
	string(InvoiceCancelled):     {},
	string(InvoiceWaived):        {},
	string(InvoiceSuspended):     {},
}

// isCanonicalInvoiceStatus reports whether s is a status that may be stored on
// an invoice.
func isCanonicalInvoiceStatus(s string) bool {
	_, ok := canonicalInvoiceStatuses[s]
	return ok
}

func (s *Service) CreateInvoice(ctx context.Context, tenantID string, inv Invoice) (*Invoice, error) {
	q := middleware.TxFromContext(ctx)

	// The invoices table requires invoice_number and academic_year_id. When a
	// client omits either, fill them from server-side values so the finance
	// modal (and any other caller) cannot fail on a NOT NULL constraint.
	if strings.TrimSpace(inv.Currency) == "" {
		inv.Currency = "KES"
	}
	if strings.TrimSpace(inv.InvoiceNumber) == "" {
		inv.InvoiceNumber = fmt.Sprintf("INV-%d-%s", time.Now().Year(), strings.ToUpper(uuid.NewString()[:8]))
	}
	if strings.TrimSpace(inv.AcademicYearID) == "" {
		var yearID string
		err := q.QueryRow(
			`SELECT year_id FROM academic_years WHERE tenant_id = $1 AND is_current = true LIMIT 1`,
			tenantID,
		).Scan(&yearID)
		if errors.Is(err, sql.ErrNoRows) || err != nil {
			err = q.QueryRow(
				`SELECT year_id FROM academic_years WHERE tenant_id = $1 ORDER BY start_date DESC LIMIT 1`,
				tenantID,
			).Scan(&yearID)
		}
		if err != nil {
			return nil, errors.New("no academic year configured — create a year in Calendar first")
		}
		inv.AcademicYearID = yearID
	}
	// A manually created invoice is always issued unpaid. Client-supplied
	// amount_paid and status are never trusted; a non-canonical status is
	// rejected before anything is written.
	if inv.Status != "" && !isCanonicalInvoiceStatus(inv.Status) {
		return nil, fmt.Errorf("invoice status %q is not a valid invoice status", inv.Status)
	}
	inv.Status = string(InvoiceIssued)
	inv.AmountPaid = money.Zero()
	inv.AmountOutstanding = inv.TotalAmount

	err := q.QueryRow(
		`INSERT INTO invoices (tenant_id, invoice_number, learner_id, academic_year_id,
			term_id, status, currency, total_amount, amount_paid, amount_outstanding,
			issue_date, due_date, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE(NULLIF($11, '')::date, CURRENT_DATE), NULLIF($12, '')::date, $13)
		 RETURNING invoice_id, created_at`,
		tenantID, inv.InvoiceNumber, inv.LearnerID, inv.AcademicYearID,
		nullableInvoiceString(inv.TermID), inv.Status, inv.Currency, inv.TotalAmount,
		inv.AmountPaid, inv.AmountOutstanding, inv.IssueDate, nullableInvoiceString(inv.DueDate), nullableInvoiceString(inv.CreatedBy),
	).Scan(&inv.InvoiceID, &inv.CreatedAt)
	if err != nil {
		return nil, err
	}
	inv.TenantID = tenantID
	if err := postManualInvoiceJournal(ctx, q, tenantID, inv.CreatedBy, inv.InvoiceID, inv.LearnerID, inv.TotalAmount, inv.Currency); err != nil {
		return nil, err
	}
	_ = summary.RefreshLearnerFeeBalance(q, tenantID, inv.LearnerID)
	return &inv, nil
}

// ============ Invoice Lines (tenant-scoped) ============

type InvoiceLine struct {
	LineID         string        `json:"line_id"`
	TenantID       string        `json:"tenant_id"`
	InvoiceID      string        `json:"invoice_id"`
	CategoryID     string        `json:"category_id"`
	CategoryCode   string        `json:"category_code,omitempty"`
	Description    string        `json:"description"`
	Quantity       int           `json:"quantity"`
	UnitAmount     money.Decimal `json:"unit_amount"`
	LineAmount     money.Decimal `json:"line_amount"`
	AcademicYearID string        `json:"academic_year_id,omitempty"`
	TermID         string        `json:"term_id,omitempty"`
	CreatedAt      string        `json:"created_at"`
	UpdatedAt      string        `json:"updated_at"`
	// Status is BILLED or CANCELLED; Outstanding is what this line still owes
	// after every receipt and credit posted against it.
	Status      string  `json:"status"`
	Outstanding float64 `json:"outstanding"`
}

func (s *Service) ListInvoiceLines(ctx context.Context, tenantID, invoiceID string) ([]InvoiceLine, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT il.line_id, il.tenant_id, il.invoice_id, il.category_id, fc.code,
			il.description, il.quantity, il.unit_amount, il.line_amount,
			il.academic_year_id, il.term_id, il.created_at, il.updated_at,
			il.status, COALESCE(v.outstanding, il.line_amount)::text
		 FROM invoice_lines il
		 JOIN fee_categories fc ON il.category_id = fc.category_id
		 LEFT JOIN v_line_outstanding v ON v.line_id = il.line_id AND v.tenant_id = il.tenant_id
		 WHERE il.tenant_id = $1 AND il.invoice_id = $2
		 ORDER BY il.created_at, il.line_id`,
		tenantID, invoiceID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var lines []InvoiceLine
	for rows.Next() {
		var l InvoiceLine
		var outstanding string
		if err := rows.Scan(
			&l.LineID, &l.TenantID, &l.InvoiceID, &l.CategoryID, &l.CategoryCode,
			&l.Description, &l.Quantity, &l.UnitAmount, &l.LineAmount,
			&l.AcademicYearID, &l.TermID, &l.CreatedAt, &l.UpdatedAt,
			&l.Status, &outstanding,
		); err != nil {
			return nil, err
		}
		l.Outstanding = money.New(outstanding).InexactFloat64()
		lines = append(lines, l)
	}
	return lines, nil
}

func (s *Service) CreateInvoiceLine(ctx context.Context, tenantID string, l InvoiceLine) (*InvoiceLine, error) {
	q := middleware.TxFromContext(ctx)
	err := q.QueryRow(
		`INSERT INTO invoice_lines (tenant_id, invoice_id, category_id, description,
			quantity, unit_amount, line_amount, academic_year_id, term_id)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		 RETURNING line_id, created_at`,
		tenantID, l.InvoiceID, l.CategoryID, l.Description, l.Quantity,
		l.UnitAmount, l.LineAmount, l.AcademicYearID, l.TermID,
	).Scan(&l.LineID, &l.CreatedAt)
	if err != nil {
		return nil, err
	}
	l.TenantID = tenantID
	return &l, nil
}

// ============ Payments (tenant-scoped) ============

type Payment struct {
	PaymentID        string        `json:"payment_id"`
	TenantID         string        `json:"tenant_id"`
	PaymentReference string        `json:"payment_reference"`
	LearnerID        string        `json:"learner_id"`
	Source           string        `json:"source"`
	ChannelID        string        `json:"channel_id,omitempty"`
	Amount           money.Decimal `json:"amount"`
	Currency         string        `json:"currency"`
	Status           string        `json:"status"`
	MPESATransID     string        `json:"mpesa_trans_id,omitempty"`
	ReceivedAt       string        `json:"received_at"`
	RecordedBy       string        `json:"recorded_by,omitempty"`
	IdempotencyKey   string        `json:"idempotency_key,omitempty"`
	CreatedAt        string        `json:"created_at"`
	UpdatedAt        string        `json:"updated_at"`
}

func (s *Service) ListPayments(ctx context.Context, tenantID string, limit, offset int, search string) ([]Payment, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	search = strings.TrimSpace(search)
	like := "%" + search + "%"
	rows, err := q.Query(
		`SELECT p.payment_id, p.tenant_id, p.payment_reference, p.learner_id, p.source,
			COALESCE(p.channel_id::text, ''), p.amount, p.currency, p.status, COALESCE(p.mpesa_trans_id, ''),
			p.received_at, COALESCE(p.recorded_by::text, ''), COALESCE(p.idempotency_key, ''), p.created_at, p.updated_at
		 FROM payments p
		 LEFT JOIN learners l ON l.learner_id = p.learner_id
		 WHERE p.tenant_id = $1
		   AND ($4 = '' OR p.payment_reference ILIKE $5 OR COALESCE(p.mpesa_trans_id, '') ILIKE $5
		        OR (l.first_name || ' ' || l.last_name) ILIKE $5)
		 ORDER BY p.received_at DESC
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset, search, like,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var payments []Payment
	for rows.Next() {
		var p Payment
		if err := rows.Scan(
			&p.PaymentID, &p.TenantID, &p.PaymentReference, &p.LearnerID,
			&p.Source, &p.ChannelID, &p.Amount, &p.Currency, &p.Status,
			&p.MPESATransID, &p.ReceivedAt, &p.RecordedBy, &p.IdempotencyKey,
			&p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		payments = append(payments, p)
	}
	return payments, nil
}

// CountPayments returns the total number of payments (matching the optional
// search) for the X-Total-Count header on the paginated list.
func (s *Service) CountPayments(ctx context.Context, tenantID, search string) (int, error) {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return 0, errors.New("no tenant transaction")
	}
	search = strings.TrimSpace(search)
	like := "%" + search + "%"
	var total int
	err := q.QueryRow(`
		SELECT COUNT(*) FROM payments p
		LEFT JOIN learners l ON l.learner_id = p.learner_id
		WHERE p.tenant_id = $1
		  AND ($2 = '' OR p.payment_reference ILIKE $3 OR COALESCE(p.mpesa_trans_id, '') ILIKE $3
		       OR (l.first_name || ' ' || l.last_name) ILIKE $3)`,
		tenantID, search, like).Scan(&total)
	return total, err
}

// ErrFeesNotPermitted is returned when a guardian may not see fee information:
// none of their learner_guardians links sets can_view_fees. Both the learner
// wizard and the guardian endpoints have always stored that flag, but nothing
// read it, so a guardian not allowed to see balances could still list invoices
// and receipts.
var ErrFeesNotPermitted = errors.New("fee information is not shared with this guardian")

// guardianCanViewFees reports whether any of the caller's learner links allows
// fee visibility. It runs inside the request's tenant transaction, so it sees
// only this school's links.
func guardianCanViewFees(ctx context.Context, tenantID, userID string) (bool, error) {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return false, errors.New("no tenant transaction")
	}
	var allowed bool
	err := q.QueryRow(
		`SELECT EXISTS (
			SELECT 1 FROM learner_guardians lg
			JOIN guardians gd ON gd.guardian_id = lg.guardian_id
			WHERE gd.user_id = $1 AND gd.tenant_id = $2 AND lg.can_view_fees
		)`, userID, tenantID).Scan(&allowed)
	return allowed, err
}

// ParentInvoices lists the invoices belonging to the learners linked to one
// guardian user. The staff list is tenant-wide; this one is filtered by the
// learner_guardians links, so a parent can never read another family's bill,
// and only links with can_view_fees are included.
func (s *Service) ParentInvoices(ctx context.Context, tenantID, userID string, limit, offset int) ([]Invoice, error) {
	q := middleware.TxFromContext(ctx)
	allowed, err := guardianCanViewFees(ctx, tenantID, userID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrFeesNotPermitted
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT i.invoice_id, i.tenant_id, i.invoice_number, i.learner_id, i.academic_year_id,
			COALESCE(i.term_id::text, ''), i.status, i.currency, i.total_amount, i.amount_paid, i.amount_outstanding,
			COALESCE(i.issue_date::text, ''), COALESCE(i.due_date::text, ''), COALESCE(i.paid_at::text, ''),
			COALESCE(i.created_by::text, ''), i.created_at, i.updated_at
		 FROM invoices i
		 JOIN learner_guardians lg ON lg.learner_id = i.learner_id AND lg.can_view_fees
		 JOIN guardians gd ON gd.guardian_id = lg.guardian_id
		 WHERE i.tenant_id = $1 AND gd.user_id = $2 AND gd.tenant_id = $1
		 ORDER BY i.created_at DESC
		 LIMIT $3 OFFSET $4`,
		tenantID, userID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	invoices := make([]Invoice, 0)
	for rows.Next() {
		var inv Invoice
		if err := rows.Scan(
			&inv.InvoiceID, &inv.TenantID, &inv.InvoiceNumber, &inv.LearnerID,
			&inv.AcademicYearID, &inv.TermID, &inv.Status, &inv.Currency,
			&inv.TotalAmount, &inv.AmountPaid, &inv.AmountOutstanding,
			&inv.IssueDate, &inv.DueDate, &inv.PaidAt, &inv.CreatedBy,
			&inv.CreatedAt, &inv.UpdatedAt,
		); err != nil {
			return nil, err
		}
		invoices = append(invoices, inv)
	}
	return invoices, rows.Err()
}

// ParentPayments lists completed receipts for the learners linked to one
// guardian user whose link allows fee visibility.
func (s *Service) ParentPayments(ctx context.Context, tenantID, userID string, limit, offset int) ([]Payment, error) {
	q := middleware.TxFromContext(ctx)
	allowed, err := guardianCanViewFees(ctx, tenantID, userID)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, ErrFeesNotPermitted
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT p.payment_id, p.tenant_id, p.payment_reference, p.learner_id, p.source,
			COALESCE(p.channel_id::text, ''), p.amount, p.currency, p.status, COALESCE(p.mpesa_trans_id, ''),
			p.received_at, COALESCE(p.recorded_by::text, ''), COALESCE(p.idempotency_key, ''), p.created_at, p.updated_at
		 FROM payments p
		 JOIN learner_guardians lg ON lg.learner_id = p.learner_id AND lg.can_view_fees
		 JOIN guardians gd ON gd.guardian_id = lg.guardian_id
		 WHERE p.tenant_id = $1 AND gd.user_id = $2 AND gd.tenant_id = $1
		 ORDER BY p.received_at DESC
		 LIMIT $3 OFFSET $4`,
		tenantID, userID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	payments := make([]Payment, 0)
	for rows.Next() {
		var p Payment
		if err := rows.Scan(
			&p.PaymentID, &p.TenantID, &p.PaymentReference, &p.LearnerID,
			&p.Source, &p.ChannelID, &p.Amount, &p.Currency, &p.Status,
			&p.MPESATransID, &p.ReceivedAt, &p.RecordedBy, &p.IdempotencyKey,
			&p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		payments = append(payments, p)
	}
	return payments, rows.Err()
}

// ============ Payment Allocations (tenant-scoped) ============

type PaymentAllocation struct {
	AllocationID    string  `json:"allocation_id"`
	TenantID        string  `json:"tenant_id"`
	PaymentID       string  `json:"payment_id"`
	InvoiceID       string  `json:"invoice_id"`
	AllocatedAmount float64 `json:"allocated_amount"`
	AllocatedAt     string  `json:"allocated_at"`
	AllocatedBy     string  `json:"allocated_by,omitempty"`
	CreatedAt       string  `json:"created_at"`
}

func (s *Service) AllocatePayment(ctx context.Context, tenantID string, alloc PaymentAllocation) (*PaymentAllocation, error) {
	tx := middleware.TxFromContext(ctx)
	if tx == nil {
		return nil, errors.New("no tenant transaction")
	}
	if alloc.AllocatedAmount <= 0 {
		return nil, errors.New("allocated amount must be positive")
	}

	// Snap the client-supplied allocation to 2dp cents to recover the intended
	// currency value from the float64 JSON transport without drift.
	allocAmount := money.New(fmt.Sprintf("%.2f", alloc.AllocatedAmount))
	if !allocAmount.IsPositive() {
		return nil, errors.New("allocated amount must be at least 0.01")
	}

	learnerID := learnerIDForInvoice(ctx, tx, tenantID, alloc.InvoiceID)
	if learnerID == "" {
		return nil, sql.ErrNoRows
	}

	// The bursar picked this invoice, so the receipt is restricted to it, but it
	// still settles fee lines oldest first rather than one opaque invoice total.
	// An allocation larger than the debt is rejected here, as before, instead of
	// silently becoming a prepayment credit.
	var outstandingStr string
	if err := tx.QueryRowContext(ctx, `
		SELECT amount_outstanding::text FROM invoices
		 WHERE tenant_id = $1 AND invoice_id = $2::uuid FOR UPDATE`,
		tenantID, alloc.InvoiceID).Scan(&outstandingStr); err != nil {
		return nil, err
	}
	outstanding := money.New(outstandingStr)
	if allocAmount.GreaterThan(outstanding) {
		return nil, fmt.Errorf("allocation rejected: %s exceeds the %s outstanding on this invoice",
			allocAmount.StringFixed(2), outstanding.StringFixed(2))
	}

	if _, err := ApplyReceipt(ctx, tx, ReceiptApplication{
		TenantID:      tenantID,
		UserID:        alloc.AllocatedBy,
		PaymentID:     alloc.PaymentID,
		LearnerID:     learnerID,
		Amount:        allocAmount,
		OnlyInvoiceID: alloc.InvoiceID,
		Rule:          AllocationPriority,
	}); err != nil {
		return nil, fmt.Errorf("allocation rejected: %w", err)
	}

	if err := tx.QueryRowContext(ctx, `
		SELECT allocation_id::text, allocated_at::text
		  FROM payment_allocations
		 WHERE tenant_id = $1 AND payment_id = $2::uuid AND invoice_id = $3::uuid
		   AND source = 'RECEIPT' AND reverses_allocation_id IS NULL
		 ORDER BY allocated_at
		 LIMIT 1`,
		tenantID, alloc.PaymentID, alloc.InvoiceID).Scan(&alloc.AllocationID, &alloc.AllocatedAt); err != nil {
		return nil, err
	}

	alloc.TenantID = tenantID
	alloc.AllocatedAmount = allocAmount.InexactFloat64()
	if learnerID != "" {
		_ = summary.RefreshLearnerFeeBalance(tx, tenantID, learnerID)
	}
	return &alloc, nil
}

// CancelInvoice cancels an invoice via the FSM. Guard: no active payments.
func (s *Service) CancelInvoice(ctx context.Context, tenantID, invoiceID, cancelledBy string) (*Invoice, error) {
	tx := middleware.TxFromContext(ctx)
	if tx == nil {
		return nil, errors.New("no tenant transaction")
	}

	var inv Invoice
	var totalStr, paidStr string
	err := tx.QueryRowContext(ctx, `
		SELECT invoice_id, tenant_id, learner_id, status, total_amount::text, amount_paid::text
		  FROM invoices
		 WHERE invoice_id = $1 AND tenant_id = $2
		 FOR UPDATE`,
		invoiceID, tenantID).Scan(&inv.InvoiceID, &inv.TenantID, &inv.LearnerID, &inv.Status, &totalStr, &paidStr)
	if err == sql.ErrNoRows {
		return nil, sql.ErrNoRows
	}
	if err != nil {
		return nil, err
	}

	totalAmount := money.New(totalStr)
	paidAmount := money.New(paidStr)

	currentState := InvoiceState(inv.Status)
	nextState, err := TransitionInvoice(currentState, EventCancel, InvoiceContext{
		TotalAmount: totalAmount,
		PaidAmount:  paidAmount,
	})
	if err != nil {
		return nil, fmt.Errorf("cancel rejected: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE invoices
		   SET status = $1,
		       amount_outstanding = 0,
		       voided_at = CURRENT_TIMESTAMP,
		       void_reason = $2,
		       updated_at = CURRENT_TIMESTAMP
		 WHERE invoice_id = $3 AND tenant_id = $4`,
		nextState, "cancelled:"+cancelledBy, invoiceID, tenantID)
	if err != nil {
		return nil, err
	}

	if err := reverseInvoiceLedger(ctx, tx, tenantID, cancelledBy, invoiceID, "Invoice cancelled"); err != nil {
		return nil, err
	}
	logInvoiceTransition(tx, tenantID, invoiceID, string(currentState), string(nextState),
		string(EventCancel), cancelledBy, "invoice cancelled")
	if inv.LearnerID != "" {
		_ = summary.RefreshLearnerFeeBalance(tx, tenantID, inv.LearnerID)
	}

	inv.Status = string(nextState)
	inv.TotalAmount = totalAmount
	inv.AmountPaid = paidAmount
	inv.AmountOutstanding = money.Zero()
	return &inv, nil
}

// WaiveInvoice waives an invoice via the FSM. Guard: no active payments.
func (s *Service) WaiveInvoice(ctx context.Context, tenantID, invoiceID, waivedBy string) (*Invoice, error) {
	tx := middleware.TxFromContext(ctx)
	if tx == nil {
		return nil, errors.New("no tenant transaction")
	}

	var inv Invoice
	var totalStr, paidStr string
	err := tx.QueryRowContext(ctx, `
		SELECT invoice_id, tenant_id, learner_id, status, total_amount::text, amount_paid::text
		  FROM invoices
		 WHERE invoice_id = $1 AND tenant_id = $2
		 FOR UPDATE`,
		invoiceID, tenantID).Scan(&inv.InvoiceID, &inv.TenantID, &inv.LearnerID, &inv.Status, &totalStr, &paidStr)
	if err == sql.ErrNoRows {
		return nil, sql.ErrNoRows
	}
	if err != nil {
		return nil, err
	}

	totalAmount := money.New(totalStr)
	paidAmount := money.New(paidStr)

	currentState := InvoiceState(inv.Status)
	nextState, err := TransitionInvoice(currentState, EventWaive, InvoiceContext{
		TotalAmount: totalAmount,
		PaidAmount:  paidAmount,
	})
	if err != nil {
		return nil, fmt.Errorf("waive rejected: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE invoices
		   SET status = $1,
		       amount_outstanding = 0,
		       voided_at = CURRENT_TIMESTAMP,
		       void_reason = $2,
		       updated_at = CURRENT_TIMESTAMP
		 WHERE invoice_id = $3 AND tenant_id = $4`,
		nextState, "waived:"+waivedBy, invoiceID, tenantID)
	if err != nil {
		return nil, err
	}

	if err := reverseInvoiceLedger(ctx, tx, tenantID, waivedBy, invoiceID, "Invoice waived"); err != nil {
		return nil, err
	}
	logInvoiceTransition(tx, tenantID, invoiceID, string(currentState), string(nextState),
		string(EventWaive), waivedBy, "invoice waived")
	if inv.LearnerID != "" {
		_ = summary.RefreshLearnerFeeBalance(tx, tenantID, inv.LearnerID)
	}

	inv.Status = string(nextState)
	inv.TotalAmount = totalAmount
	inv.AmountPaid = paidAmount
	inv.AmountOutstanding = money.Zero()
	return &inv, nil
}

// SuspendInvoice suspends an invoice via the FSM.
func (s *Service) SuspendInvoice(ctx context.Context, tenantID, invoiceID, suspendedBy string) (*Invoice, error) {
	tx := middleware.TxFromContext(ctx)
	if tx == nil {
		return nil, errors.New("no tenant transaction")
	}

	var inv Invoice
	var totalStr, paidStr string
	err := tx.QueryRowContext(ctx, `
		SELECT invoice_id, tenant_id, status, total_amount::text, amount_paid::text
		  FROM invoices
		 WHERE invoice_id = $1 AND tenant_id = $2
		 FOR UPDATE`,
		invoiceID, tenantID).Scan(&inv.InvoiceID, &inv.TenantID, &inv.Status, &totalStr, &paidStr)
	if err == sql.ErrNoRows {
		return nil, sql.ErrNoRows
	}
	if err != nil {
		return nil, err
	}

	totalAmount := money.New(totalStr)
	paidAmount := money.New(paidStr)

	currentState := InvoiceState(inv.Status)
	nextState, err := TransitionInvoice(currentState, EventSuspend, InvoiceContext{
		TotalAmount: totalAmount,
		PaidAmount:  paidAmount,
	})
	if err != nil {
		return nil, fmt.Errorf("suspend rejected: %w", err)
	}

	_, err = tx.ExecContext(ctx, `
		UPDATE invoices
		   SET status = $1,
		       void_reason = $2,
		       updated_at = CURRENT_TIMESTAMP
		 WHERE invoice_id = $3 AND tenant_id = $4`,
		nextState, "suspended:"+suspendedBy, invoiceID, tenantID)
	if err != nil {
		return nil, err
	}

	logInvoiceTransition(tx, tenantID, invoiceID, string(currentState), string(nextState),
		string(EventSuspend), suspendedBy, "invoice suspended")

	inv.Status = string(nextState)
	inv.TotalAmount = totalAmount
	inv.AmountPaid = paidAmount
	return &inv, nil
}

// logTransition writes an immutable audit record for an invoice FSM state
// transition inside the caller's open transaction. It never fails the
// transition itself on a logging error (best-effort audit), but the write is
// part of the same transaction so it commits or rolls back atomically.
func logInvoiceTransition(tx *sqlx.Tx, tenantID, invoiceID, fromState, toState, event, actorID, reason string) {
	ctx := context.Background()
	// Best-effort inside a shared transaction needs a savepoint: without one, a
	// failed insert aborts the caller's transaction and the invoice change it was
	// logging fails with an error that points at the wrong statement.
	if _, err := tx.ExecContext(ctx, `SAVEPOINT invoice_transition_log`); err != nil {
		slog.Error("invoice_transition_savepoint_failed", "error", err)
		return
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO state_transition_logs
			(tenant_id, entity_name, entity_id, from_state, to_state, event, actor_id, reason)
		VALUES ($1, 'invoice', $2, $3, $4, $5, $6, $7)`,
		tenantID, invoiceID, fromState, toState, event, actorID, reason,
	); err != nil {
		slog.Error("invoice_transition_log_failed", "from", fromState, "to", toState, "error", err)
		if _, rbErr := tx.ExecContext(ctx, `ROLLBACK TO SAVEPOINT invoice_transition_log`); rbErr != nil {
			slog.Error("invoice_transition_savepoint_rollback_failed", "error", rbErr)
		}
		return
	}
	if _, err := tx.ExecContext(ctx, `RELEASE SAVEPOINT invoice_transition_log`); err != nil {
		slog.Error("invoice_transition_savepoint_release_failed", "error", err)
	}
}

// ============ Credits (tenant-scoped) ============

type Credit struct {
	CreditID        string        `json:"credit_id"`
	TenantID        string        `json:"tenant_id"`
	LearnerID       string        `json:"learner_id"`
	Amount          money.Decimal `json:"amount"`
	Currency        string        `json:"currency"`
	Reason          string        `json:"reason"`
	SourcePaymentID string        `json:"source_payment_id,omitempty"`
	ExpiresAt       string        `json:"expires_at,omitempty"`
	CreatedBy       string        `json:"created_by,omitempty"`
	CreatedAt       string        `json:"created_at"`
	UpdatedAt       string        `json:"updated_at"`
	// AppliedAmount is how much of this credit has already been spent on fee
	// lines; RefundedAmount has been paid back to the payer. ReservedAmount is
	// held by pending or approved refunds; RefundableAmount is what can still
	// be refunded right now. Status is UNAPPLIED, PARTIALLY_APPLIED, APPLIED,
	// VOID or REFUNDED.
	AppliedAmount    float64 `json:"applied_amount"`
	RefundedAmount   float64 `json:"refunded_amount"`
	ReservedAmount   float64 `json:"reserved_amount"`
	RefundableAmount float64 `json:"refundable_amount"`
	RemainingAmount  float64 `json:"remaining_amount"`
	Status           string  `json:"status"`
}

// ListCredits returns the tenant's credit notes, newest first.
func (s *Service) ListCredits(ctx context.Context, tenantID string, limit, offset int) ([]Credit, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT c.credit_id, c.tenant_id, c.learner_id, c.amount, c.currency, c.reason,
			c.source_payment_id, c.expires_at, c.created_by, c.created_at, c.updated_at,
			c.applied_amount, c.refunded_amount,
			COALESCE((SELECT SUM(r.amount) FROM refunds r
			           WHERE r.tenant_id = c.tenant_id AND r.credit_id = c.credit_id
			             AND r.status IN ('PENDING', 'APPROVED')), 0),
			c.status
		 FROM credits c WHERE c.tenant_id = $1 ORDER BY c.created_at DESC
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var credits []Credit
	for rows.Next() {
		var c Credit
		var sourcePayment, expiresAt, createdBy sql.NullString
		if err := rows.Scan(
			&c.CreditID, &c.TenantID, &c.LearnerID, &c.Amount, &c.Currency,
			&c.Reason, &sourcePayment, &expiresAt, &createdBy, &c.CreatedAt, &c.UpdatedAt,
			&c.AppliedAmount, &c.RefundedAmount, &c.ReservedAmount, &c.Status,
		); err != nil {
			return nil, err
		}
		c.SourcePaymentID = sourcePayment.String
		c.ExpiresAt = expiresAt.String
		c.CreatedBy = createdBy.String
		c.RemainingAmount = money.New(c.Amount).Sub(money.New(c.AppliedAmount)).Sub(money.New(c.RefundedAmount)).InexactFloat64()
		refundable := money.New(c.RemainingAmount).Sub(money.New(c.ReservedAmount))
		if refundable.IsNegative() {
			refundable = money.Zero()
		}
		c.RefundableAmount = refundable.InexactFloat64()
		credits = append(credits, c)
	}
	return credits, nil
}

func (s *Service) CreateCredit(ctx context.Context, tenantID string, c Credit) (*Credit, error) {
	q := middleware.TxFromContext(ctx)
	if strings.TrimSpace(c.LearnerID) == "" {
		return nil, errors.New("learner is required")
	}
	if !c.Amount.IsPositive() {
		return nil, errors.New("credit amount must be positive")
	}
	if strings.TrimSpace(c.Reason) == "" {
		return nil, errors.New("credit reason is required")
	}
	if strings.TrimSpace(c.SourcePaymentID) != "" {
		return nil, errors.New("overpayments are credited automatically; create a standalone credit note instead")
	}
	if strings.TrimSpace(c.Currency) == "" {
		c.Currency = "KES"
	}
	err := q.QueryRow(
		`INSERT INTO credits (tenant_id, learner_id, amount, currency, reason,
			expires_at, created_by)
		 VALUES ($1, $2::uuid, $3::numeric, $4, $5, NULLIF($6, '')::timestamptz, NULLIF($7, '')::uuid)
		 RETURNING credit_id, created_at`,
		tenantID, c.LearnerID, c.Amount, c.Currency, c.Reason,
		c.ExpiresAt, c.CreatedBy,
	).Scan(&c.CreditID, &c.CreatedAt)
	if err != nil {
		return nil, err
	}
	c.TenantID = tenantID
	c.Status = "UNAPPLIED"
	if err := postManualCreditJournal(ctx, q, tenantID, c.CreatedBy, c.CreditID, c.LearnerID, c.Amount); err != nil {
		return nil, err
	}
	// Spend the credit on any open invoices straight away; any remainder stays
	// available for the next term's invoice or a refund.
	if _, err := ApplyOpenCredits(ctx, q, tenantID, c.CreatedBy, c.LearnerID); err != nil {
		return nil, err
	}
	return &c, nil
}

// ============ Adjustments (tenant-scoped) ============

type Adjustment struct {
	AdjustmentID   string        `json:"adjustment_id"`
	TenantID       string        `json:"tenant_id"`
	InvoiceID      string        `json:"invoice_id"`
	AdjustmentType string        `json:"adjustment_type"` // DISCOUNT, SURCHARGE, WAIVER, CORRECTION
	Amount         money.Decimal `json:"amount"`
	Reason         string        `json:"reason"`
	CreatedBy      string        `json:"created_by,omitempty"`
	CreatedAt      string        `json:"created_at"`
	UpdatedAt      string        `json:"updated_at"`
}

// ErrAdjustmentInvalid is returned when an adjustment request fails business
// validation (unknown type, zero amount, or a reduction larger than the
// invoice's outstanding balance).
var ErrAdjustmentInvalid = errors.New("invalid adjustment")

// ErrAdjustmentConflict is returned when an adjustment cannot be applied to
// the invoice in its current state.
var ErrAdjustmentConflict = errors.New("adjustment conflict")

// ListAdjustments returns the tenant's invoice adjustments, newest first.
func (s *Service) ListAdjustments(ctx context.Context, tenantID string, limit, offset int) ([]Adjustment, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT adjustment_id, tenant_id, invoice_id, adjustment_type, amount,
			reason, created_by, created_at, updated_at
		 FROM adjustments WHERE tenant_id = $1 ORDER BY created_at DESC
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var adjustments []Adjustment
	for rows.Next() {
		var a Adjustment
		var createdBy sql.NullString
		if err := rows.Scan(
			&a.AdjustmentID, &a.TenantID, &a.InvoiceID, &a.AdjustmentType,
			&a.Amount, &a.Reason, &createdBy, &a.CreatedAt, &a.UpdatedAt,
		); err != nil {
			return nil, err
		}
		a.CreatedBy = createdBy.String
		adjustments = append(adjustments, a)
	}
	return adjustments, nil
}

func (s *Service) CreateAdjustment(ctx context.Context, tenantID string, a Adjustment) (*Adjustment, error) {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return nil, errors.New("no tenant transaction")
	}

	// Validate the adjustment type and amount before touching the invoice.
	switch strings.ToUpper(strings.TrimSpace(a.AdjustmentType)) {
	case "DISCOUNT", "SURCHARGE", "WAIVER", "CORRECTION":
	default:
		return nil, fmt.Errorf("%w: unsupported adjustment type %q", ErrAdjustmentInvalid, a.AdjustmentType)
	}
	a.AdjustmentType = strings.ToUpper(strings.TrimSpace(a.AdjustmentType))
	if a.Amount.IsZero() {
		return nil, fmt.Errorf("%w: amount must not be zero", ErrAdjustmentInvalid)
	}
	isReductionType := a.AdjustmentType == "DISCOUNT" || a.AdjustmentType == "WAIVER"
	if isReductionType && !a.Amount.IsPositive() {
		return nil, fmt.Errorf("%w: amount must be positive", ErrAdjustmentInvalid)
	}
	if a.AdjustmentType == "SURCHARGE" && !a.Amount.IsPositive() {
		return nil, fmt.Errorf("%w: amount must be positive", ErrAdjustmentInvalid)
	}

	// Lock the invoice so two adjustments cannot race on the same balance.
	var invoiceID, learnerID, status string
	var totalStr, paidStr, outstandingStr string
	err := q.QueryRowContext(ctx, `
		SELECT invoice_id, learner_id, status, total_amount::text, amount_paid::text, amount_outstanding::text
		  FROM invoices
		 WHERE invoice_id = $1 AND tenant_id = $2
		 FOR UPDATE`,
		a.InvoiceID, tenantID).Scan(&invoiceID, &learnerID, &status, &totalStr, &paidStr, &outstandingStr)
	if err == sql.ErrNoRows {
		return nil, sql.ErrNoRows
	}
	if err != nil {
		return nil, err
	}

	total := money.New(totalStr)
	paid := money.New(paidStr)
	outstanding := money.New(outstandingStr)

	state := NormalizeInvoiceState(status)
	if state == InvoiceCancelled || state == InvoiceWaived || state == InvoiceSuspended || state == InvoiceDraft {
		return nil, fmt.Errorf("%w: cannot adjust an invoice in state %s", ErrAdjustmentConflict, status)
	}

	// A positive amount means money is added to the invoice; a negative amount
	// (only meaningful for a correction) reduces it.
	delta := a.Amount
	if isReductionType {
		delta = a.Amount.Neg()
	}

	if delta.IsNegative() {
		reduction := delta.Neg()
		if outstanding.LessThan(reduction) {
			return nil, fmt.Errorf("%w: waived or discounted amount cannot exceed amount owed", ErrAdjustmentInvalid)
		}
		if outstanding.LessThanOrEqual(money.Zero()) {
			return nil, fmt.Errorf("%w: waived or discounted amount cannot exceed amount owed", ErrAdjustmentInvalid)
		}
	}

	newTotal := total.Add(delta)
	newOutstanding := outstanding.Add(delta)
	if newTotal.LessThan(paid) || newOutstanding.IsNegative() || newTotal.IsNegative() {
		return nil, fmt.Errorf("%w: adjustment would drive the invoice balance negative", ErrAdjustmentInvalid)
	}

	// Choose the invoice status that matches the new balance.
	var newStatus string
	if newOutstanding.LessThanOrEqual(money.Zero()) {
		if a.AdjustmentType == "WAIVER" {
			newStatus = string(InvoiceWaived)
		} else {
			newStatus = string(InvoiceFullyPaid)
		}
	} else {
		if paid.GreaterThan(money.Zero()) {
			newStatus = string(InvoicePartiallyPaid)
		} else if state == InvoiceIssued || state == InvoicePartiallyPaid {
			// Keep an overdue invoice marked as overdue in reporting terms.
			if strings.EqualFold(status, "OVERDUE") {
				newStatus = "OVERDUE"
			} else {
				newStatus = string(InvoiceIssued)
			}
		} else {
			newStatus = string(InvoiceIssued)
		}
	}

	setPaidAt := newOutstanding.LessThanOrEqual(money.Zero()) && paid.GreaterThan(money.Zero())

	if _, err := q.ExecContext(ctx, `
		UPDATE invoices
		   SET total_amount = $1::numeric,
		       amount_outstanding = $2::numeric,
		       status = $3,
		       paid_at = CASE WHEN $4::boolean THEN COALESCE(paid_at, CURRENT_TIMESTAMP) ELSE paid_at END,
		       updated_at = CURRENT_TIMESTAMP
		 WHERE invoice_id = $5::uuid AND tenant_id = $6`,
		newTotal.StringFixed(2), newOutstanding.StringFixed(2), newStatus, setPaidAt, a.InvoiceID, tenantID); err != nil {
		return nil, err
	}

	err = q.QueryRowContext(ctx, `
		INSERT INTO adjustments (tenant_id, invoice_id, adjustment_type, amount, reason, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 RETURNING adjustment_id, created_at`,
		tenantID, a.InvoiceID, a.AdjustmentType, a.Amount, a.Reason, a.CreatedBy,
	).Scan(&a.AdjustmentID, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	a.TenantID = tenantID
	a.InvoiceID = invoiceID

	// Post the double entry: a reduction credits fee receivable and debits other
	// fee income; an increase does the reverse.
	if err := postAdjustmentJournal(ctx, q, tenantID, a.CreatedBy, a.AdjustmentID, learnerID, delta); err != nil {
		return nil, err
	}

	return &a, nil
}

// ============ M-Pesa Transactions (tenant-scoped) ============

type MPESATransaction struct {
	TransID         string        `json:"trans_id"`
	TenantID        string        `json:"tenant_id"`
	ChannelID       string        `json:"channel_id"`
	ExternalTransID string        `json:"external_trans_id"`
	Shortcode       string        `json:"shortcode"`
	ChannelType     string        `json:"channel_type"`
	BillRef         string        `json:"bill_ref,omitempty"`
	MSISDNMasked    string        `json:"msisdn_masked,omitempty"`
	Amount          money.Decimal `json:"amount"`
	Currency        string        `json:"currency"`
	Status          string        `json:"status"`
	TransactionDate string        `json:"transaction_date,omitempty"`
	TenantResolved  bool          `json:"tenant_resolved"`
	CreatedAt       string        `json:"created_at"`
	UpdatedAt       string        `json:"updated_at"`
}

func (s *Service) ListMPESATransactions(ctx context.Context, tenantID string, limit, offset int) ([]MPESATransaction, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT trans_id, tenant_id, channel_id, external_trans_id, shortcode,
			channel_type, bill_ref, msisdn_masked, amount, currency, status,
			transaction_date, tenant_resolved, created_at, updated_at
		 FROM mpesa_transactions WHERE tenant_id = $1 ORDER BY created_at DESC
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var txns []MPESATransaction
	for rows.Next() {
		var t MPESATransaction
		if err := rows.Scan(
			&t.TransID, &t.TenantID, &t.ChannelID, &t.ExternalTransID, &t.Shortcode,
			&t.ChannelType, &t.BillRef, &t.MSISDNMasked, &t.Amount, &t.Currency,
			&t.Status, &t.TransactionDate, &t.TenantResolved, &t.CreatedAt, &t.UpdatedAt,
		); err != nil {
			return nil, err
		}
		txns = append(txns, t)
	}
	return txns, nil
}

func (s *Service) CreateMPESATransaction(ctx context.Context, tenantID string, t MPESATransaction) (*MPESATransaction, error) {
	q := middleware.TxFromContext(ctx)
	err := q.QueryRow(
		`INSERT INTO mpesa_transactions (tenant_id, channel_id, external_trans_id, shortcode,
			channel_type, bill_ref, msisdn_masked, amount, currency, status,
			transaction_date, tenant_resolved, raw_payload)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
		 RETURNING trans_id, created_at`,
		tenantID, t.ChannelID, t.ExternalTransID, t.Shortcode, t.ChannelType,
		t.BillRef, t.MSISDNMasked, t.Amount, t.Currency, t.Status,
		t.TransactionDate, t.TenantResolved, "{}",
	).Scan(&t.TransID, &t.CreatedAt)
	if err != nil {
		return nil, err
	}
	t.TenantID = tenantID
	return &t, nil
}

// ============ M-Pesa STK Requests (tenant-scoped) ============

type MPESASTKRequest struct {
	STKID              string        `json:"stk_id"`
	TenantID           string        `json:"tenant_id"`
	ChannelID          string        `json:"channel_id"`
	CheckoutRequestID  string        `json:"checkout_request_id"`
	MerchantRequestID  string        `json:"merchant_request_id"`
	PhoneNumber        string        `json:"phone_number"`
	Amount             money.Decimal `json:"amount"`
	Currency           string        `json:"currency"`
	AccountReference   string        `json:"account_reference,omitempty"`
	TransactionDesc    string        `json:"transaction_desc,omitempty"`
	Status             string        `json:"status"`
	CallbackReceivedAt string        `json:"callback_received_at,omitempty"`
	MPESATransID       string        `json:"mpesa_trans_id,omitempty"`
	ExpiresAt          string        `json:"expires_at,omitempty"`
	CreatedAt          string        `json:"created_at"`
	UpdatedAt          string        `json:"updated_at"`
}

func (s *Service) CreateMPESASTKRequest(ctx context.Context, tenantID string, r MPESASTKRequest) (*MPESASTKRequest, error) {
	q := middleware.TxFromContext(ctx)
	err := q.QueryRow(
		`INSERT INTO mpesa_stk_requests (tenant_id, channel_id, checkout_request_id,
			merchant_request_id, phone_number, amount, currency, account_reference,
			transaction_desc, status, expires_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		 RETURNING stk_id, created_at`,
		tenantID, r.ChannelID, r.CheckoutRequestID, r.MerchantRequestID,
		r.PhoneNumber, r.Amount, r.Currency, r.AccountReference, r.TransactionDesc,
		r.Status, r.ExpiresAt,
	).Scan(&r.STKID, &r.CreatedAt)
	if err != nil {
		return nil, err
	}
	r.TenantID = tenantID
	return &r, nil
}

// ============ Receipt Sequences (tenant-scoped) ============

type ReceiptSequence struct {
	SequenceID     string `json:"sequence_id"`
	TenantID       string `json:"tenant_id"`
	Prefix         string `json:"prefix"`
	LastNumber     int    `json:"last_number"`
	ResetFrequency string `json:"reset_frequency"`
	CurrentPeriod  string `json:"current_period"`
	CreatedAt      string `json:"created_at"`
	UpdatedAt      string `json:"updated_at"`
}

func (s *Service) GetReceiptSequence(ctx context.Context, tenantID, period string) (*ReceiptSequence, error) {
	q := middleware.TxFromContext(ctx)
	var seq ReceiptSequence
	err := q.QueryRow(
		`SELECT sequence_id, tenant_id, prefix, last_number, reset_frequency,
			current_period, created_at::text, updated_at::text
		 FROM receipt_sequences WHERE tenant_id = $1 AND current_period = $2`,
		tenantID, period,
	).Scan(
		&seq.SequenceID, &seq.TenantID, &seq.Prefix, &seq.LastNumber,
		&seq.ResetFrequency, &seq.CurrentPeriod, &seq.CreatedAt, &seq.UpdatedAt,
	)
	if err != nil {
		if err == sql.ErrNoRows {
			// Create the period's default sequence, unless a concurrent request
			// created it between the read and this write. The unique constraint
			// on (tenant_id, current_period) settles that race, and the follow-up
			// read returns whichever row won.
			if _, insErr := q.Exec(
				`INSERT INTO receipt_sequences (tenant_id, prefix, last_number,
					reset_frequency, current_period)
				 VALUES ($1, $2, 0, $3, $4)
				 ON CONFLICT (tenant_id, current_period) DO NOTHING`,
				tenantID, "RCP", "YEARLY", period,
			); insErr != nil {
				return nil, insErr
			}
			err = q.QueryRow(
				`SELECT sequence_id, tenant_id, prefix, last_number, reset_frequency,
					current_period, created_at::text, updated_at::text
				 FROM receipt_sequences WHERE tenant_id = $1 AND current_period = $2`,
				tenantID, period,
			).Scan(
				&seq.SequenceID, &seq.TenantID, &seq.Prefix, &seq.LastNumber,
				&seq.ResetFrequency, &seq.CurrentPeriod, &seq.CreatedAt, &seq.UpdatedAt,
			)
			if err != nil {
				return nil, err
			}
			return &seq, nil
		}
		return nil, err
	}
	return &seq, nil
}

func (s *Service) IncrementReceiptSequence(ctx context.Context, tenantID, sequenceID string) error {
	q := middleware.TxFromContext(ctx)
	_, err := q.Exec(
		`UPDATE receipt_sequences SET last_number = last_number + 1, updated_at = CURRENT_TIMESTAMP
		 WHERE sequence_id = $1 AND tenant_id = $2`,
		sequenceID, tenantID,
	)
	return err
}

// ListReceiptSequences returns every receipt number sequence the school keeps.
func (s *Service) ListReceiptSequences(ctx context.Context, tenantID string) ([]ReceiptSequence, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT sequence_id, tenant_id, prefix, last_number, reset_frequency,
			current_period, created_at::text, updated_at::text
		 FROM receipt_sequences WHERE tenant_id = $1
		 ORDER BY current_period DESC, prefix`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	sequences := make([]ReceiptSequence, 0)
	for rows.Next() {
		var seq ReceiptSequence
		if err := rows.Scan(
			&seq.SequenceID, &seq.TenantID, &seq.Prefix, &seq.LastNumber,
			&seq.ResetFrequency, &seq.CurrentPeriod, &seq.CreatedAt, &seq.UpdatedAt,
		); err != nil {
			return nil, err
		}
		sequences = append(sequences, seq)
	}
	return sequences, rows.Err()
}

// ReceiptSequenceInput is the editable shape of a sequence.
type ReceiptSequenceInput struct {
	Prefix         string `json:"prefix"`
	LastNumber     int    `json:"last_number"`
	ResetFrequency string `json:"reset_frequency"`
	CurrentPeriod  string `json:"current_period"`
}

func (s *Service) CreateReceiptSequence(ctx context.Context, tenantID string, in ReceiptSequenceInput) (*ReceiptSequence, error) {
	q := middleware.TxFromContext(ctx)
	var seq ReceiptSequence
	err := q.QueryRow(
		`INSERT INTO receipt_sequences (tenant_id, prefix, last_number, reset_frequency, current_period)
		 VALUES ($1, $2, $3, $4, $5)
		 RETURNING sequence_id, tenant_id, prefix, last_number, reset_frequency,
			current_period, created_at::text, updated_at::text`,
		tenantID, in.Prefix, in.LastNumber, in.ResetFrequency, in.CurrentPeriod,
	).Scan(
		&seq.SequenceID, &seq.TenantID, &seq.Prefix, &seq.LastNumber,
		&seq.ResetFrequency, &seq.CurrentPeriod, &seq.CreatedAt, &seq.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &seq, nil
}

func (s *Service) UpdateReceiptSequence(ctx context.Context, tenantID, sequenceID string, in ReceiptSequenceInput) (*ReceiptSequence, error) {
	q := middleware.TxFromContext(ctx)
	var seq ReceiptSequence
	err := q.QueryRow(
		`UPDATE receipt_sequences
		 SET prefix = $1, last_number = $2, reset_frequency = $3, current_period = $4, updated_at = CURRENT_TIMESTAMP
		 WHERE sequence_id = $5 AND tenant_id = $6
		 RETURNING sequence_id, tenant_id, prefix, last_number, reset_frequency,
			current_period, created_at::text, updated_at::text`,
		in.Prefix, in.LastNumber, in.ResetFrequency, in.CurrentPeriod, sequenceID, tenantID,
	).Scan(
		&seq.SequenceID, &seq.TenantID, &seq.Prefix, &seq.LastNumber,
		&seq.ResetFrequency, &seq.CurrentPeriod, &seq.CreatedAt, &seq.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	return &seq, nil
}

func (h *Handler) ListReceiptSequences(c *gin.Context) {
	sequences, err := h.service.ListReceiptSequences(c.Request.Context(), c.GetString("tenant_id"))
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(sequences))
}

func normalizeReceiptSequence(in *ReceiptSequenceInput) bool {
	in.Prefix = strings.ToUpper(strings.TrimSpace(in.Prefix))
	in.CurrentPeriod = strings.TrimSpace(in.CurrentPeriod)
	in.ResetFrequency = strings.ToUpper(strings.TrimSpace(in.ResetFrequency))
	if in.ResetFrequency == "" {
		in.ResetFrequency = "YEARLY"
	}
	switch in.ResetFrequency {
	case "YEARLY", "TERMLY", "MONTHLY", "NEVER":
	default:
		return false
	}
	return in.Prefix != "" && in.CurrentPeriod != "" && in.LastNumber >= 0
}

func (h *Handler) CreateReceiptSequence(c *gin.Context) {
	var in ReceiptSequenceInput
	if errs := validation.BindJSON(c, &in); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if !normalizeReceiptSequence(&in) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "current_period", Code: "INVALID_VALUE", Message: "prefix and current_period are required; last_number must not be negative"},
		})
		return
	}
	created, err := h.service.CreateReceiptSequence(c.Request.Context(), c.GetString("tenant_id"), in)
	if err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			validation.Conflict(c, "A sequence already exists for that period")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

func (h *Handler) UpdateReceiptSequence(c *gin.Context) {
	var in ReceiptSequenceInput
	if errs := validation.BindJSON(c, &in); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if !normalizeReceiptSequence(&in) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "current_period", Code: "INVALID_VALUE", Message: "prefix and current_period are required; last_number must not be negative"},
		})
		return
	}
	updated, err := h.service.UpdateReceiptSequence(
		c.Request.Context(), c.GetString("tenant_id"), c.Param("id"), in)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Receipt sequence not found")
		return
	}
	if err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			validation.Conflict(c, "A sequence already exists for that period")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, updated)
}

// ============ M-Pesa STK requests, read side ============

// ListMPESASTKRequests returns the school's recent STK pushes, newest first.
func (s *Service) ListMPESASTKRequests(ctx context.Context, tenantID string, limit int) ([]MPESASTKRequest, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT stk_id, tenant_id, channel_id, checkout_request_id, merchant_request_id,
			phone_number, amount, currency, COALESCE(account_reference, ''),
			COALESCE(transaction_desc, ''), status, COALESCE(mpesa_trans_id, ''),
			COALESCE(expires_at::text, ''), created_at::text, updated_at::text
		 FROM mpesa_stk_requests WHERE tenant_id = $1
		 ORDER BY created_at DESC LIMIT $2`,
		tenantID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	requests := make([]MPESASTKRequest, 0)
	for rows.Next() {
		var r MPESASTKRequest
		if err := rows.Scan(
			&r.STKID, &r.TenantID, &r.ChannelID, &r.CheckoutRequestID, &r.MerchantRequestID,
			&r.PhoneNumber, &r.Amount, &r.Currency, &r.AccountReference,
			&r.TransactionDesc, &r.Status, &r.MPESATransID, &r.ExpiresAt, &r.CreatedAt, &r.UpdatedAt,
		); err != nil {
			return nil, err
		}
		requests = append(requests, r)
	}
	return requests, rows.Err()
}

func (h *Handler) ListMPESASTKRequests(c *gin.Context) {
	requests, err := h.service.ListMPESASTKRequests(c.Request.Context(), c.GetString("tenant_id"), 100)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(requests))
}

// PaymentChannel is one M-Pesa paybill/till the school collects through.
type PaymentChannel struct {
	ChannelID          string `json:"channel_id"`
	ChannelType        string `json:"channel_type"`
	Name               string `json:"name"`
	ShortcodeOrAccount string `json:"shortcode_or_account"`
	Environment        string `json:"environment"`
	IsDefault          bool   `json:"is_default"`
	Status             string `json:"status"`
}

func (s *Service) ListPaymentChannels(ctx context.Context, tenantID string) ([]PaymentChannel, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT channel_id, channel_type, label, shortcode_or_account,
			COALESCE(environment, ''), is_default, status
		 FROM school_payment_channels WHERE tenant_id = $1 AND status <> 'DISABLED'
		 ORDER BY is_default DESC, created_at`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	channels := make([]PaymentChannel, 0)
	for rows.Next() {
		var ch PaymentChannel
		if err := rows.Scan(
			&ch.ChannelID, &ch.ChannelType, &ch.Name, &ch.ShortcodeOrAccount,
			&ch.Environment, &ch.IsDefault, &ch.Status,
		); err != nil {
			return nil, err
		}
		channels = append(channels, ch)
	}
	return channels, rows.Err()
}

func (h *Handler) ListPaymentChannels(c *gin.Context) {
	channels, err := h.service.ListPaymentChannels(c.Request.Context(), c.GetString("tenant_id"))
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(channels))
}

// ============ Capitation Receipts (tenant-scoped) ============

type CapitationReceipt struct {
	ReceiptID        string        `json:"receipt_id"`
	TenantID         string        `json:"tenant_id"`
	ReceiptNumber    string        `json:"receipt_number"`
	CapitationPeriod string        `json:"capitation_period"`
	LearnerCount     int           `json:"learner_count"`
	AmountPerLearner money.Decimal `json:"amount_per_learner"`
	TotalAmount      money.Decimal `json:"total_amount"`
	Currency         string        `json:"currency"`
	ReceivedAt       string        `json:"received_at,omitempty"`
	Reference        string        `json:"reference,omitempty"`
	Status           string        `json:"status"`
	CreatedBy        string        `json:"created_by,omitempty"`
	CreatedAt        string        `json:"created_at"`
	UpdatedAt        string        `json:"updated_at"`
}

func (s *Service) ListCapitationReceipts(ctx context.Context, tenantID string) ([]CapitationReceipt, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT receipt_id, tenant_id, receipt_number, capitation_period, learner_count,
			amount_per_learner, total_amount, COALESCE(currency, 'KES'),
			COALESCE(received_at::text, ''), COALESCE(reference, ''),
			status, COALESCE(created_by::text, ''), created_at, updated_at
		 FROM capitation_receipts WHERE tenant_id = $1 ORDER BY created_at DESC`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	// Non-nil so an empty school serialises as [] rather than null.
	receipts := make([]CapitationReceipt, 0)
	for rows.Next() {
		var r CapitationReceipt
		if err := rows.Scan(
			&r.ReceiptID, &r.TenantID, &r.ReceiptNumber, &r.CapitationPeriod,
			&r.LearnerCount, &r.AmountPerLearner, &r.TotalAmount, &r.Currency,
			&r.ReceivedAt, &r.Reference, &r.Status, &r.CreatedBy, &r.CreatedAt, &r.UpdatedAt,
		); err != nil {
			return nil, err
		}
		receipts = append(receipts, r)
	}
	return receipts, nil
}

// ============ Reconciliation Runs (tenant-scoped) ============

// AllocationFinding is one proven discrepancy, shaped for the finance screen.
type AllocationFinding struct {
	Kind       string  `json:"kind"`
	SubjectID  string  `json:"subject_id,omitempty"`
	LearnerID  string  `json:"learner_id,omitempty"`
	Expected   float64 `json:"expected"`
	Actual     float64 `json:"actual"`
	Delta      float64 `json:"delta"`
	Detail     string  `json:"detail"`
	DetectedAt string  `json:"detected_at"`
}

type AllocationFindingsResponse struct {
	Findings []AllocationFinding `json:"findings"`
	Counts   map[string]int      `json:"counts"`
}

// ListAllocationFindings returns what the nightly invariant check last proved
// wrong. It reads the persisted findings rather than recomputing, so the screen
// shows the same evidence the worker recorded.
func (s *Service) ListAllocationFindings(ctx context.Context, tenantID string, limit int) (*AllocationFindingsResponse, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 500 {
		limit = 200
	}

	response := &AllocationFindingsResponse{Findings: []AllocationFinding{}, Counts: map[string]int{}}

	countRows, err := q.Query(
		`SELECT kind, count(*) FROM allocation_reconciliation_findings
		 WHERE tenant_id = $1 AND kind IS NOT NULL
		 GROUP BY kind`, tenantID)
	if err != nil {
		return nil, err
	}
	for countRows.Next() {
		var kind string
		var count int
		if err := countRows.Scan(&kind, &count); err != nil {
			countRows.Close()
			return nil, err
		}
		response.Counts[kind] = count
	}
	countRows.Close()
	if err := countRows.Err(); err != nil {
		return nil, err
	}

	rows, err := q.Query(
		`SELECT kind, COALESCE(subject_id::text, ''), COALESCE(learner_id::text, ''),
		        COALESCE(expected, 0)::text, COALESCE(actual, 0)::text, COALESCE(delta, 0)::text,
		        COALESCE(detail, ''), detected_at::text
		 FROM allocation_reconciliation_findings
		 WHERE tenant_id = $1
		 ORDER BY detected_at DESC, kind
		 LIMIT $2`, tenantID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var (
			finding                 AllocationFinding
			expected, actual, delta string
		)
		if err := rows.Scan(&finding.Kind, &finding.SubjectID, &finding.LearnerID,
			&expected, &actual, &delta, &finding.Detail, &finding.DetectedAt); err != nil {
			return nil, err
		}
		finding.Expected = money.New(expected).InexactFloat64()
		finding.Actual = money.New(actual).InexactFloat64()
		finding.Delta = money.New(delta).InexactFloat64()
		response.Findings = append(response.Findings, finding)
	}
	return response, rows.Err()
}

func (h *Handler) ListAllocationFindings(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, _ := paginationParams(c)
	findings, err := h.service.ListAllocationFindings(c.Request.Context(), tenantID, limit)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, findings)
}

type ReconciliationRun struct {
	RunID                 string        `json:"run_id"`
	TenantID              string        `json:"tenant_id"`
	RunDate               string        `json:"run_date"`
	PeriodStart           string        `json:"period_start"`
	PeriodEnd             string        `json:"period_end"`
	TotalExpected         money.Decimal `json:"total_expected"`
	TotalReceived         money.Decimal `json:"total_received"`
	TotalOutstanding      money.Decimal `json:"total_outstanding"`
	UnmatchedTransactions int           `json:"unmatched_transactions"`
	Status                string        `json:"status"`
	ExceptionCount        int           `json:"exception_count"`
	CreatedBy             string        `json:"created_by,omitempty"`
	CompletedAt           string        `json:"completed_at,omitempty"`
	CreatedAt             string        `json:"created_at"`
	UpdatedAt             string        `json:"updated_at"`
}

func (s *Service) ListReconciliationRuns(ctx context.Context, tenantID string) ([]ReconciliationRun, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT run_id, tenant_id, run_date, period_start, period_end, total_expected,
			total_received, total_outstanding, unmatched_transactions, status,
			exception_count, created_by, completed_at, created_at, updated_at
		 FROM reconciliation_runs WHERE tenant_id = $1 ORDER BY run_date DESC`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var runs []ReconciliationRun
	for rows.Next() {
		var r ReconciliationRun
		if err := rows.Scan(
			&r.RunID, &r.TenantID, &r.RunDate, &r.PeriodStart, &r.PeriodEnd,
			&r.TotalExpected, &r.TotalReceived, &r.TotalOutstanding,
			&r.UnmatchedTransactions, &r.Status, &r.ExceptionCount, &r.CreatedBy,
			&r.CompletedAt, &r.CreatedAt, &r.UpdatedAt,
		); err != nil {
			return nil, err
		}
		runs = append(runs, r)
	}
	return runs, nil
}

// ============ Service & Handler ============

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service {
	return &Service{database: database}
}

type Handler struct {
	service *Service
	db      *db.DB
}

func NewHandler(service *Service) *Handler {
	return &Handler{service: service, db: service.database}
}

// School Bank Accounts
//
// A school bank account resolves a Paybill/Till number (the vote-head of a
// single-Paybill cashbook) to the ledger account it funds. It is the minimal
// reusable lookup surface for the first slice: the receipt and payment
// write paths record the channel_id and the amount, and the desktop validates
// the account before accepting a cashbook entry.

type SchoolBankAccount struct {
	BankAccountID     string `json:"bank_account_id"`
	TenantID          string `json:"tenant_id"`
	AccountName       string `json:"account_name"`
	ChannelType       string `json:"channel_type"`       // PAYBILL, TILL_NUMBER, BANK_ACCOUNT
	ChannelIdentifier string `json:"channel_identifier"` // Paybill/Till/bank account number
	AccountNumber     string `json:"account_number,omitempty"`
	BranchCode        string `json:"branch_code,omitempty"`
	BankName          string `json:"bank_name,omitempty"`
	Currency          string `json:"currency"`
	IsActive          bool   `json:"is_active"`
	IsDefault         bool   `json:"is_default"`
	LedgerAccountID   string `json:"ledger_account_id,omitempty"`
	CreatedBy         string `json:"created_by,omitempty"`
	CreatedAt         string `json:"created_at"`
	UpdatedAt         string `json:"updated_at"`
}

func (s *Service) ListBankAccounts(ctx context.Context, tenantID string) ([]SchoolBankAccount, error) {
	q := middleware.TxFromContext(ctx)
	rows, err := q.Query(
		`SELECT bank_account_id, tenant_id, account_name, channel_type, channel_identifier,
			COALESCE(account_number, ''), COALESCE(branch_code, ''), COALESCE(bank_name, ''),
			currency, is_active, is_default, COALESCE(ledger_account_id::text, ''),
			COALESCE(created_by::text, ''), created_at, updated_at
		 FROM school_bank_accounts
		 WHERE tenant_id = $1 ORDER BY is_default DESC, channel_type, account_name`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var accounts []SchoolBankAccount
	for rows.Next() {
		var a SchoolBankAccount
		if err := rows.Scan(
			&a.BankAccountID, &a.TenantID, &a.AccountName, &a.ChannelType, &a.ChannelIdentifier,
			&a.AccountNumber, &a.BranchCode, &a.BankName, &a.Currency, &a.IsActive, &a.IsDefault,
			&a.LedgerAccountID, &a.CreatedBy, &a.CreatedAt, &a.UpdatedAt,
		); err != nil {
			return nil, err
		}
		accounts = append(accounts, a)
	}
	return accounts, nil
}

// CreateBankAccount creates one school bank account for the calling school.
func (s *Service) CreateBankAccount(ctx context.Context, tenantID string, a SchoolBankAccount) (*SchoolBankAccount, error) {
	if a.ChannelType == "" || a.ChannelIdentifier == "" {
		return nil, errors.New("channel_type and channel_identifier are required")
	}
	if a.ChannelType != "PAY BILL" && a.ChannelType != "TILL NUMBER" && a.ChannelType != "BANK ACCOUNT" {
		return nil, errors.New("channel_type must be PAY BILL, TILL NUMBER or BANK ACCOUNT")
	}
	if a.Currency == "" {
		a.Currency = "KES"
	}
	if a.LedgerAccountID != "" {
		if _, err := uuid.Parse(a.LedgerAccountID); err != nil {
			return nil, errors.New("ledger_account_id must be a valid uuid")
		}
	}

	q := middleware.TxFromContext(ctx)
	err := q.QueryRow(
		`INSERT INTO school_bank_accounts (tenant_id, account_name, channel_type, channel_identifier,
			account_number, branch_code, bank_name, currency, is_active, is_default, ledger_account_id, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		 RETURNING bank_account_id, created_at`,
		tenantID, a.AccountName, a.ChannelType, a.ChannelIdentifier,
		nullIfEmpty(a.AccountNumber), nullIfEmpty(a.BranchCode), nullIfEmpty(a.BankName),
		a.Currency, a.IsActive, a.IsDefault, nullIfEmpty(a.LedgerAccountID), nullIfEmpty(a.CreatedBy),
	).Scan(&a.BankAccountID, &a.CreatedAt)
	if err != nil {
		return nil, err
	}
	a.TenantID = tenantID
	return &a, nil
}

// School bank account handlers

func (h *Handler) ListBankAccounts(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	accounts, err := h.service.ListBankAccounts(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(accounts))
}

func (h *Handler) CreateBankAccount(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var a SchoolBankAccount
	if errs := validation.BindJSON(c, &a); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if strings.TrimSpace(a.ChannelType) == "" || strings.TrimSpace(a.ChannelIdentifier) == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "channel_type", Code: "REQUIRED", Message: "channel_type and channel_identifier are required"},
		})
		return
	}
	created, err := h.service.CreateBankAccount(c.Request.Context(), tenantID, a)
	if err != nil {
		if isUniqueViolation(err) {
			validation.Conflict(c, "A bank account with this channel identifier already exists for this school")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// RecordReceipt attaches a tamper-evident receipt to a payment the caller
// owns. The first slice reaches for this endpoint to close the cashbook loop:
// a payment is recorded, then a receipt is issued against that same payment_id
// so the desk has both the payment row and the receipt number/hash.
func (h *Handler) RecordReceipt(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")
	paymentID := c.Param("payment_id")

	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}

	if paymentID == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "payment_id", Code: "REQUIRED", Message: "payment_id is required"},
		})
		return
	}
	// payment_id is a uuid column: an id from a stale link or a hand-typed URL
	// would otherwise reach Postgres and surface as a 500 instead of a missing
	// record.
	if _, err := uuid.Parse(paymentID); err != nil {
		validation.NotFound(c, "Payment not found")
		return
	}

	// Confirm the payment exists in this school and the caller may touch it.
	var status, learnerID, amount, currency, receivedAt sql.NullString
	err := tx.QueryRow(
		`SELECT status, learner_id, amount::text, currency, received_at
		 FROM payments
		 WHERE payment_id = $1 AND tenant_id = $2`,
		paymentID, tenantID,
	).Scan(&status, &learnerID, &amount, &currency, &receivedAt)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Payment not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if !receivedAt.Valid {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "received_at", Code: "INVALID_STATE", Message: "the payment does not have a received_at set"},
		})
		return
	}
	// Build the canonical receipt from the authoritative payment identity and
	// the issued-by user, then hash it for storage and verification. The period
	// is the calendar year, matching the RCP-<year>-<6 digits> format the
	// sequence endpoint documents.
	receiptNumber, err := issueReceiptNumber(tx, tenantID, time.Now().Format("2006"))
	if err != nil {
		validation.DBError(c, err)
		return
	}

	storedHash := receiptHash(paymentID, receiptNumber, learnerID.String, amount.String, currency.String, receivedAt.String, userID)

	// Persist the receipt alongside the payment. The receipt table is part of
	// the same RLS-scoped transaction, so the receipt is created under the same
	// tenant context as the payment it references.
	_, err = tx.Exec(
		`INSERT INTO payment_receipts (tenant_id, payment_id, receipt_number, learner_id,
			amount, currency, issued_at, issued_by, receipt_hash)
		 VALUES ($1, $2, $3, $4, $5::numeric, $6, $7, $8, $9)`,
		tenantID, paymentID, receiptNumber, learnerID, amount, currency, receivedAt, userID, storedHash,
	)
	if err != nil {
		if isUniqueViolation(err) {
			validation.Conflict(c, "A receipt is already attached to this payment")
			return
		}
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"receipt_number": receiptNumber,
		"receipt_hash":   storedHash,
		"payment_id":     paymentID,
		"learner_id":     learnerID.String,
		"amount":         amount.String,
		"currency":       currency.String,
		"issued_at":      receivedAt.String,
		"issued_by":      userID,
	})
}

// ============ Receipt service helpers ============

// receiptHash hashes a canonical receipt record for tamper-evident storage and
// offline verification. The canonical form joins the authoritative fields in a
// stable order so the same receipt always produces the same digest.
func receiptHash(paymentID, receiptNumber, learnerID, amount, currency, issuedAt, issuedBy string) string {
	canonical := fmt.Sprintf("%s|%s|%s|%s|%s|%s|%s", paymentID, receiptNumber, learnerID, amount, currency, issuedAt, issuedBy)
	h := sha256.Sum256([]byte(canonical))
	return fmt.Sprintf("%x", h[:])
}

// ============ Service & Handler helpers ============

// Fee Structures handlers
func (h *Handler) ListFeeStructures(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	structures, err := h.service.ListFeeStructures(c.Request.Context(), tenantID, limit, offset)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(structures))
}

func (h *Handler) ListFeeCategories(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	includeInactive := c.Query("include_inactive") == "true"

	categories, err := h.service.ListFeeCategories(c.Request.Context(), tenantID, includeInactive)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(categories))
}

// GetFeeCategoryTemplates returns the standard Kenyan school fee category templates
// that schools can quickly add as custom categories.
func (h *Handler) GetFeeCategoryTemplates(c *gin.Context) {
	templates := []FeeCategoryRequest{
		{Code: "MEALS", Name: "Meals", Description: "School meals / feeding program", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "TRANSPORT", Name: "Transport", Description: "School transport / bus fees", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "UNIFORM", Name: "Uniform", Description: "School uniform", IsTuition: false, IsOptional: true, RequiresConsent: false},
		{Code: "EXAM", Name: "Examination", Description: "Internal examination fees", IsTuition: false, IsOptional: false, RequiresConsent: false},
		{Code: "ACTIVITY", Name: "Activity", Description: "Co-curricular activities", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "BOARDING", Name: "Boarding", Description: "Boarding / accommodation fees", IsTuition: false, IsOptional: true, RequiresConsent: false},
		{Code: "OTHER", Name: "Other", Description: "Miscellaneous fees", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "PTA", Name: "PTA Levy", Description: "Parent-Teacher Association levy", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "DEVELOPMENT", Name: "Development Fund", Description: "School infrastructure development fund", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "ICT", Name: "ICT Levy", Description: "Information & Communication Technology levy", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "MEDICAL", Name: "Medical", Description: "Medical / health services", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "INSURANCE", Name: "Insurance", Description: "Student insurance", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "STATIONERY", Name: "Stationery", Description: "Exercise books, pens, learning materials", IsTuition: false, IsOptional: true, RequiresConsent: false},
		{Code: "TRIP", Name: "School Trips", Description: "Educational trips and excursions", IsTuition: false, IsOptional: true, RequiresConsent: true},
		{Code: "CLUB", Name: "Club Fees", Description: "Club and society membership fees", IsTuition: false, IsOptional: true, RequiresConsent: true},
	}
	c.JSON(http.StatusOK, validation.List(templates))
}

// FeeCategoryRequest is the payload for creating or updating a custom fee
// category.
type FeeCategoryRequest struct {
	Code            string `json:"code" binding:"required,max=30"`
	Name            string `json:"name" binding:"required,max=100"`
	Description     string `json:"description"`
	IsTuition       bool   `json:"is_tuition"`
	IsOptional      bool   `json:"is_optional"`
	RequiresConsent bool   `json:"requires_consent"`
	IsActive        *bool  `json:"is_active"`
	FundAccountID   string `json:"fund_account_id,omitempty"`
	Priority        int    `json:"priority,omitempty"`
	TaxMode         string `json:"tax_mode,omitempty"`
}

// normalise validates and canonicalises a custom category payload.
func (r *FeeCategoryRequest) normalise() []validation.FieldError {
	var errs []validation.FieldError

	code := strings.ToUpper(strings.TrimSpace(r.Code))
	if code == "" {
		errs = append(errs, validation.FieldError{
			Field: "code", Code: "REQUIRED", Message: "'code' is required",
		})
	} else if !regexp.MustCompile(`^[A-Z0-9_]{2,30}$`).MatchString(code) {
		errs = append(errs, validation.FieldError{
			Field: "code", Code: "INVALID_VALUE",
			Message: "'code' must be 2-30 characters using letters, digits or underscores",
		})
	}
	r.Code = code

	r.Name = strings.TrimSpace(r.Name)
	if r.Name == "" {
		errs = append(errs, validation.FieldError{
			Field: "name", Code: "REQUIRED", Message: "'name' is required",
		})
	}

	if r.TaxMode != "" && r.TaxMode != "EXEMPT" && r.TaxMode != "VATABLE" {
		errs = append(errs, validation.FieldError{
			Field: "tax_mode", Code: "INVALID_VALUE", Message: "'tax_mode' must be EXEMPT or VATABLE",
		})
	}
	if r.Priority != 0 && (r.Priority < 1 || r.Priority > 9999) {
		errs = append(errs, validation.FieldError{
			Field: "priority", Code: "INVALID_VALUE", Message: "'priority' must be between 1 and 9999",
		})
	}
	if r.FundAccountID != "" {
		if _, parseErr := uuid.Parse(r.FundAccountID); parseErr != nil {
			errs = append(errs, validation.FieldError{
				Field: "fund_account_id", Code: "INVALID_VALUE",
				Message: "'fund_account_id' must be a valid uuid",
			})
		}
	}

	return errs
}

// CreateFeeCategory creates a custom fee category for the calling school.
func (h *Handler) CreateFeeCategory(c *gin.Context) {
	tenantID := c.GetString("tenant_id")

	var req FeeCategoryRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if errs := req.normalise(); len(errs) > 0 {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	categoryID, err := h.service.CreateFeeCategory(c.Request.Context(), tenantID, req)
	if err != nil {
		if isUniqueViolation(err) {
			validation.Conflict(c, "A fee category with this code already exists")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"category_id": categoryID})
}

// UpdateFeeCategory updates a custom fee category owned by the calling school.
func (h *Handler) UpdateFeeCategory(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	categoryID := c.Param("id")

	var req FeeCategoryRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if errs := req.normalise(); len(errs) > 0 {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	// is_active defaults to true when the client omits it.
	if req.IsActive == nil {
		active := true
		req.IsActive = &active
	}

	req.FundAccountID = strings.TrimSpace(req.FundAccountID)

	if err := h.service.UpdateFeeCategory(c.Request.Context(), tenantID, categoryID, req); err != nil {
		if err == sql.ErrNoRows {
			validation.NotFound(c, "Fee category not found")
			return
		}
		if isUniqueViolation(err) {
			validation.Conflict(c, "A fee category with this code already exists")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"category_id": categoryID})
}

// DeleteFeeCategory deactivates a custom fee category owned by the calling school.
func (h *Handler) DeleteFeeCategory(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	categoryID := c.Param("id")

	if err := h.service.DeleteFeeCategory(c.Request.Context(), tenantID, categoryID); err != nil {
		if err == sql.ErrNoRows {
			validation.NotFound(c, "Fee category not found")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"category_id": categoryID, "message": "Fee category deactivated"})
}

// isUniqueViolation reports whether err is a PostgreSQL unique-constraint
// violation.
func isUniqueViolation(err error) bool {
	var pgErr *pq.Error
	if errors.As(err, &pgErr) {
		return pgErr.Code == "23505"
	}
	return false
}

func (h *Handler) CreateFeeStructure(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var fs FeeStructure
	if errs := validation.BindJSON(c, &fs); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	residence := strings.ToUpper(strings.TrimSpace(fs.ResidenceType))
	if residence == "" {
		residence = "ALL"
	}
	if _, ok := validResidenceTypes[residence]; !ok {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "residence_type", Code: "INVALID_VALUE", Message: "'residence_type' must be ALL, DAY_SCHOLAR_NO_LUNCH, DAY_SCHOLAR_WITH_LUNCH, BOARDER_FULL or BOARDER_WEEKLY"},
		})
		return
	}
	fs.ResidenceType = residence
	created, err := h.service.CreateFeeStructure(c.Request.Context(), tenantID, fs)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// Learner Fee Options handlers
func (h *Handler) ListLearnerFeeOptions(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	learnerID := c.Param("learner_id")
	options, err := h.service.ListLearnerFeeOptions(c.Request.Context(), tenantID, learnerID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(options))
}

func (h *Handler) UpsertLearnerFeeOption(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	learnerID := c.Param("learner_id")
	var o LearnerFeeOption
	if errs := validation.BindJSON(c, &o); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	o.LearnerID = learnerID
	if strings.TrimSpace(o.CategoryID) == "" || strings.TrimSpace(o.StructureID) == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "category_id", Code: "REQUIRED", Message: "category_id and structure_id are required"},
		})
		return
	}
	o.OptedBy = c.GetString("user_id")
	created, err := h.service.UpsertLearnerFeeOption(c.Request.Context(), tenantID, o)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, created)
}

// Invoices handlers
func (h *Handler) ListInvoices(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	invoices, err := h.service.ListInvoices(c.Request.Context(), tenantID, limit, offset)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(invoices))
}

func (h *Handler) CreateInvoice(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var inv Invoice
	if errs := validation.BindJSON(c, &inv); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	created, err := h.service.CreateInvoice(c.Request.Context(), tenantID, inv)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// Invoice Lines handlers
func (h *Handler) ListInvoiceLines(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	invoiceID := c.Param("invoice_id")
	lines, err := h.service.ListInvoiceLines(c.Request.Context(), tenantID, invoiceID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(lines))
}

func (h *Handler) CreateInvoiceLine(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	invoiceID := c.Param("invoice_id")
	var l InvoiceLine
	if errs := validation.BindJSON(c, &l); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	l.InvoiceID = invoiceID
	created, err := h.service.CreateInvoiceLine(c.Request.Context(), tenantID, l)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// Payments handlers
func (h *Handler) ListPayments(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	search := strings.TrimSpace(c.Query("q"))
	payments, err := h.service.ListPayments(c.Request.Context(), tenantID, limit, offset, search)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if total, cerr := h.service.CountPayments(c.Request.Context(), tenantID, search); cerr == nil {
		c.Header("X-Total-Count", strconv.Itoa(total))
	}
	c.JSON(http.StatusOK, validation.List(payments))
}

// Parent-scoped reads: the same rows as the staff lists, filtered to the
// learners linked to the signed-in guardian.
func (h *Handler) ListParentInvoices(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")
	limit, offset := paginationParams(c)
	invoices, err := h.service.ParentInvoices(c.Request.Context(), tenantID, userID, limit, offset)
	if errors.Is(err, ErrFeesNotPermitted) {
		validation.Forbidden(c, "Fee information is not shared with you for any linked learner. Ask the school to enable it on your guardian record.")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(invoices))
}

func (h *Handler) ListParentPayments(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")
	limit, offset := paginationParams(c)
	payments, err := h.service.ParentPayments(c.Request.Context(), tenantID, userID, limit, offset)
	if errors.Is(err, ErrFeesNotPermitted) {
		validation.Forbidden(c, "Fee information is not shared with you for any linked learner. Ask the school to enable it on your guardian record.")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(payments))
}

// Payment Allocation handler
func (h *Handler) AllocatePayment(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var alloc PaymentAllocation
	if errs := validation.BindJSON(c, &alloc); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	created, err := h.service.AllocatePayment(c.Request.Context(), tenantID, alloc)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, created)
}

// Credits handler
func (h *Handler) ListCredits(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	credits, err := h.service.ListCredits(c.Request.Context(), tenantID, limit, offset)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(credits))
}

func (h *Handler) CreateCredit(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var credit Credit
	if errs := validation.BindJSON(c, &credit); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	credit.CreatedBy = c.GetString("user_id")
	created, err := h.service.CreateCredit(c.Request.Context(), tenantID, credit)
	if err != nil {
		if strings.Contains(err.Error(), "required") || strings.Contains(err.Error(), "must be positive") || strings.Contains(err.Error(), "standalone") {
			validation.BadRequest(c, err.Error(), nil)
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// Adjustments handler
func (h *Handler) ListAdjustments(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	adjustments, err := h.service.ListAdjustments(c.Request.Context(), tenantID, limit, offset)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(adjustments))
}

func (h *Handler) CreateAdjustment(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var a Adjustment
	if errs := validation.BindJSON(c, &a); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	a.CreatedBy = c.GetString("user_id")
	created, err := h.service.CreateAdjustment(c.Request.Context(), tenantID, a)
	if err != nil {
		writeAdjustmentError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

func writeAdjustmentError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		validation.NotFound(c, "Invoice not found")
	case errors.Is(err, ErrAdjustmentInvalid):
		validation.BadRequest(c, strings.TrimPrefix(err.Error(), ErrAdjustmentInvalid.Error()+": "), nil)
	case errors.Is(err, ErrAdjustmentConflict):
		validation.Conflict(c, strings.TrimPrefix(err.Error(), ErrAdjustmentConflict.Error()+": "))
	default:
		validation.DBError(c, err)
	}
}

// M-Pesa Transactions handler
func (h *Handler) ListMPESATransactions(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	txns, err := h.service.ListMPESATransactions(c.Request.Context(), tenantID, limit, offset)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(txns))
}

func (h *Handler) CreateMPESATransaction(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var t MPESATransaction
	if errs := validation.BindJSON(c, &t); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	created, err := h.service.CreateMPESATransaction(c.Request.Context(), tenantID, t)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// M-Pesa STK Request handler
func (h *Handler) CreateMPESASTKRequest(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var r MPESASTKRequest
	if errs := validation.BindJSON(c, &r); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	created, err := h.service.CreateMPESASTKRequest(c.Request.Context(), tenantID, r)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// CreateParentMPESASTKRequest lets a parent/guardian principal initiate an
// M-Pesa STK push for one of THEIR OWN invoices only. The invoice must belong
// to a learner linked to the caller via learner_guardians; the amount may not
// exceed the outstanding balance. The channel is resolved server-side from
// the school's default ACTIVE M-PESA channel, so the request body only needs
// invoice_id, phone_number and amount.
func (h *Handler) CreateParentMPESASTKRequest(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	var req struct {
		InvoiceID   string        `json:"invoice_id" binding:"required"`
		PhoneNumber string        `json:"phone_number" binding:"required"`
		Amount      money.Decimal `json:"amount"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	// Normalise the Safaricom number to 2547XXXXXXXX / 2541XXXXXXXX.
	phone := strings.TrimSpace(req.PhoneNumber)
	phone = regexp.MustCompile(`[+\s\-]`).ReplaceAllString(phone, "")
	switch {
	case strings.HasPrefix(phone, "+254"):
		phone = "254" + phone[4:]
	case strings.HasPrefix(phone, "0"):
		phone = "254" + phone[1:]
	case strings.HasPrefix(phone, "7") || strings.HasPrefix(phone, "1"):
		phone = "254" + phone
	}
	if !regexp.MustCompile(`^254[17]\d{8}$`).MatchString(phone) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "phone_number", Code: "INVALID_VALUE", Message: "phone must be a Safaricom number like 07XXXXXXXX or 2547XXXXXXXX"},
		})
		return
	}

	// The invoice must belong to a learner linked to this guardian user, and the
	// link has to allow fee visibility: a guardian who may not see balances must
	// not be able to pay against an invoice they cannot see.
	var outstanding money.Decimal
	var admissionNo string
	err := tx.QueryRow(
		`SELECT i.amount_outstanding, l.admission_number
		 FROM invoices i
		 JOIN learners l ON l.learner_id = i.learner_id
		 JOIN learner_guardians lg ON lg.learner_id = l.learner_id AND lg.can_view_fees
		 JOIN guardians gd ON gd.guardian_id = lg.guardian_id
		 WHERE i.invoice_id = $1 AND i.tenant_id = $2 AND gd.user_id = $3
		 LIMIT 1`,
		req.InvoiceID, tenantID, userID,
	).Scan(&outstanding, &admissionNo)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Invoice not found among your linked learners' invoices")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}

	amount := req.Amount
	if !amount.IsPositive() {
		amount = outstanding
	}
	if !amount.IsPositive() {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount", Code: "INVALID_VALUE", Message: "amount must be greater than zero"},
		})
		return
	}
	if amount.GreaterThan(outstanding) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount", Code: "INVALID_VALUE", Message: "amount exceeds the outstanding balance"},
		})
		return
	}
	// Safaricom STK only charges whole shillings. Reject cents here rather than
	// rounding or truncating them in the background pusher.
	if !amount.IsInteger() {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount", Code: "INVALID_VALUE", Message: "amount must be a whole number of shillings"},
		})
		return
	}

	// Resolve the school's default ACTIVE M-PESA channel.
	var channelID string
	err = tx.QueryRow(
		`SELECT channel_id FROM school_payment_channels
		 WHERE tenant_id = $1 AND UPPER(channel_type) = 'MPESA' AND status = 'ACTIVE'
		 ORDER BY is_default DESC, created_at ASC LIMIT 1`,
		tenantID,
	).Scan(&channelID)
	if errors.Is(err, sql.ErrNoRows) || err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"code":    "MPESA_NOT_CONFIGURED",
			"message": "M-Pesa STK is not enabled for this school yet",
		})
		return
	}

	created, err := h.service.CreateMPESASTKRequest(c.Request.Context(), tenantID, MPESASTKRequest{
		ChannelID:         channelID,
		CheckoutRequestID: "PARENT-" + strings.ToUpper(uuid.NewString()[:10]),
		MerchantRequestID: "PARENT-" + strings.ToUpper(uuid.NewString()[:10]),
		PhoneNumber:       phone,
		Amount:            amount,
		Currency:          "KES",
		AccountReference:  admissionNo,
		TransactionDesc:   "School fees invoice " + req.InvoiceID,
		Status:            "PENDING",
	})
	if err != nil {
		validation.DBError(c, err)
		return
	}

	// Record the STK request as PENDING. The actual Daraja STK push is
	// dispatched asynchronously by the background stkPusher worker (see
	// cmd/api/server.go) so no HTTP call is made while this transaction is
	// open (no HTTP-in-tx). The client polls ParentMPESASTKStatus for the
	// checkout_request_id once the push completes.
	c.JSON(http.StatusCreated, gin.H{
		"stk_id":              created.STKID,
		"status":              "PENDING",
		"amount":              amount,
		"account_reference":   admissionNo,
		"daraja_pushed":       false,
		"checkout_request_id": "",
	})
}

// ParentMPESASTKStatus returns the polling-safe status of an STK request
// created from the parent portal. Access is restricted to requests whose
// phone number matches one of the caller's linked guardians, or the caller's
// own portal phone.
func (h *Handler) ParentMPESASTKStatus(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")
	stkID := c.Param("id")

	var status, phone string
	err := tx.QueryRow(
		`SELECT r.status, r.phone_number
		 FROM mpesa_stk_requests r
		 WHERE r.stk_id = $1 AND r.tenant_id = $2
		 AND EXISTS (
			SELECT 1 FROM guardians gd
			WHERE gd.tenant_id = $2 AND (gd.user_id = $3 OR gd.phone_number = r.phone_number)
		 )`,
		stkID, tenantID, userID,
	).Scan(&status, &phone)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "STK request not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"stk_id": stkID, "status": status})
}

// Receipt Sequence handler
func (h *Handler) GetReceiptSequence(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	period := c.Param("period")
	seq, err := h.service.GetReceiptSequence(c.Request.Context(), tenantID, period)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, seq)
}

func (h *Handler) IncrementReceiptSequence(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	sequenceID := c.Param("sequence_id")
	if err := h.service.IncrementReceiptSequence(c.Request.Context(), tenantID, sequenceID); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": "INCREMENTED", "message": "Receipt sequence incremented"})
}

// Capitation Receipts handler
func (h *Handler) ListCapitationReceipts(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	receipts, err := h.service.ListCapitationReceipts(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(receipts))
}

// Reconciliation Runs handler
func (h *Handler) ListReconciliationRuns(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	runs, err := h.service.ListReconciliationRuns(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(runs))
}

// ============ Pagination helper ============

func paginationParams(c *gin.Context) (limit, offset int) {
	limit = 50
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	offset = 0
	if v := c.Query("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			offset = n
		}
	}
	return limit, offset
}

var _ = http.StatusOK
