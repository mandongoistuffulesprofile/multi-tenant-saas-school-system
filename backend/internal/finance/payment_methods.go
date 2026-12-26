package finance

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// PaymentMethod is one accepted way of paying fees at a school. Codes are the
// built-in set that payments.source already stores; schools choose which are
// active and how each one is labelled.
type PaymentMethod struct {
	Code              string `json:"code"`
	Label             string `json:"label"`
	IsActive          bool   `json:"is_active"`
	RequiresReference bool   `json:"requires_reference"`
	Instructions      string `json:"instructions"`
	SortOrder         int    `json:"sort_order"`
}

var defaultPaymentMethods = []PaymentMethod{
	{Code: "CASH", Label: "Cash", IsActive: true, RequiresReference: false, SortOrder: 10},
	{Code: "BANK", Label: "Bank transfer", IsActive: true, RequiresReference: false, SortOrder: 20},
	{Code: "CHEQUE", Label: "Cheque", IsActive: true, RequiresReference: false, SortOrder: 30},
	{Code: "MPESA", Label: "M-Pesa", IsActive: true, RequiresReference: false, SortOrder: 40},
	{Code: "CREDIT", Label: "Credit / bursary", IsActive: true, RequiresReference: false, SortOrder: 50},
}

func validPaymentMethodCode(code string) bool {
	for _, m := range defaultPaymentMethods {
		if m.Code == code {
			return true
		}
	}
	return false
}

// ensurePaymentMethods seeds the built-in defaults the first time a school
// reads its methods. Existing rows are never overwritten.
func ensurePaymentMethods(ctx context.Context, q interface {
	ExecContext(context.Context, string, ...interface{}) (sql.Result, error)
	QueryContext(context.Context, string, ...interface{}) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...interface{}) *sql.Row
}, tenantID string) error {
	var count int
	if err := q.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM school_payment_methods WHERE tenant_id = $1`, tenantID).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	for _, m := range defaultPaymentMethods {
		if _, err := q.ExecContext(ctx,
			`INSERT INTO school_payment_methods
			 (tenant_id, code, label, is_active, requires_reference, instructions, sort_order)
			 VALUES ($1, $2, $3, $4, $5, $6, $7)
			 ON CONFLICT (tenant_id, code) DO NOTHING`,
			tenantID, m.Code, m.Label, m.IsActive, m.RequiresReference, m.Instructions, m.SortOrder); err != nil {
			return err
		}
	}
	return nil
}

// ListPaymentMethods returns the school's payment methods, seeding defaults on
// first use.
func (s *Service) ListPaymentMethods(ctx context.Context, tenantID string) ([]PaymentMethod, error) {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return nil, errors.New("no tenant transaction")
	}
	if err := ensurePaymentMethods(ctx, q, tenantID); err != nil {
		return nil, err
	}
	rows, err := q.Query(
		`SELECT code, label, is_active, requires_reference, instructions, sort_order
		 FROM school_payment_methods WHERE tenant_id = $1
		 ORDER BY sort_order, code`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	methods := make([]PaymentMethod, 0, len(defaultPaymentMethods))
	for rows.Next() {
		var m PaymentMethod
		if err := rows.Scan(&m.Code, &m.Label, &m.IsActive, &m.RequiresReference, &m.Instructions, &m.SortOrder); err != nil {
			return nil, err
		}
		methods = append(methods, m)
	}
	return methods, rows.Err()
}

// UpdatePaymentMethods saves the school's chosen labels, active flags and
// reference rules. Every built-in method is stored so a method switched off
// later keeps its label and can be switched back on.
func (s *Service) UpdatePaymentMethods(ctx context.Context, tenantID string, methods []PaymentMethod) ([]PaymentMethod, error) {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return nil, errors.New("no tenant transaction")
	}
	if len(methods) == 0 {
		return nil, errors.New("at least one payment method is required")
	}
	seen := map[string]bool{}
	active := 0
	clean := make([]PaymentMethod, 0, len(methods))
	for _, m := range methods {
		code := strings.ToUpper(strings.TrimSpace(m.Code))
		if !validPaymentMethodCode(code) {
			return nil, errors.New("unknown payment method: " + code)
		}
		if seen[code] {
			return nil, errors.New("duplicate payment method: " + code)
		}
		seen[code] = true
		m.Code = code
		m.Label = strings.TrimSpace(m.Label)
		if m.Label == "" {
			m.Label = code
		}
		if len(m.Label) > 80 {
			return nil, errors.New("payment method label must be 80 characters or less")
		}
		m.Instructions = strings.TrimSpace(m.Instructions)
		if m.IsActive {
			active++
		}
		clean = append(clean, m)
	}
	if active == 0 {
		return nil, errors.New("keep at least one payment method active")
	}
	sort.Slice(clean, func(i, j int) bool {
		if clean[i].SortOrder == clean[j].SortOrder {
			return clean[i].Code < clean[j].Code
		}
		return clean[i].SortOrder < clean[j].SortOrder
	})
	for _, m := range clean {
		if _, err := q.Exec(
			`INSERT INTO school_payment_methods
			 (tenant_id, code, label, is_active, requires_reference, instructions, sort_order, updated_at)
			 VALUES ($1, $2, $3, $4, $5, $6, $7, now())
			 ON CONFLICT (tenant_id, code) DO UPDATE SET
			   label = EXCLUDED.label,
			   is_active = EXCLUDED.is_active,
			   requires_reference = EXCLUDED.requires_reference,
			   instructions = EXCLUDED.instructions,
			   sort_order = EXCLUDED.sort_order,
			   updated_at = now()`,
			tenantID, m.Code, m.Label, m.IsActive, m.RequiresReference, m.Instructions, m.SortOrder); err != nil {
			return nil, err
		}
	}
	return s.ListPaymentMethods(ctx, tenantID)
}

// ListPaymentMethods handles GET /finance/payment-methods.
func (h *Handler) ListPaymentMethods(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	methods, err := h.service.ListPaymentMethods(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, methods)
}

// UpdatePaymentMethods handles PUT /finance/payment-methods.
func (h *Handler) UpdatePaymentMethods(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var req struct {
		Methods []PaymentMethod `json:"methods" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	methods, err := h.service.UpdatePaymentMethods(c.Request.Context(), tenantID, req.Methods)
	if err != nil {
		validation.BadRequest(c, err.Error(), nil)
		return
	}
	c.JSON(http.StatusOK, methods)
}

// activePaymentMethod checks the school's configuration for one method. When
// the school has no rows yet (fresh tenant or a test that never opened the
// settings screen), the built-in method is allowed.
func activePaymentMethod(tx interface {
	QueryRow(query string, args ...interface{}) *sql.Row
}, tenantID, code string) (configured bool, active bool, requiresReference bool, err error) {
	var rowCode string
	err = tx.QueryRow(
		`SELECT code, is_active, requires_reference
		 FROM school_payment_methods WHERE tenant_id = $1 AND code = $2`,
		tenantID, code).Scan(&rowCode, &active, &requiresReference)
	if errors.Is(err, sql.ErrNoRows) {
		return false, true, false, nil
	}
	if err != nil {
		return false, false, false, err
	}
	return true, active, requiresReference, nil
}
