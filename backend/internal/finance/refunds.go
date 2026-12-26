package finance

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

var (
	// ErrRefundInvalid marks a request problem so the handler answers 400.
	ErrRefundInvalid = errors.New("invalid refund")
	// ErrRefundConflict marks a state problem so the handler answers 409.
	ErrRefundConflict = errors.New("refund conflict")
)

type Refund struct {
	RefundID           string        `json:"refund_id"`
	RefundReference    string        `json:"refund_reference,omitempty"`
	TenantID           string        `json:"tenant_id"`
	PaymentID          string        `json:"payment_id,omitempty"`
	LearnerID          string        `json:"learner_id,omitempty"`
	CreditID           string        `json:"credit_id,omitempty"`
	Amount             money.Decimal `json:"amount"`
	Currency           string        `json:"currency"`
	Reason             string        `json:"reason"`
	Method             string        `json:"method"`
	Destination        string        `json:"destination,omitempty"`
	Notes              string        `json:"notes,omitempty"`
	Status             string        `json:"status"`
	MPESAB2CRequestID  string        `json:"mpesa_b2c_request_id,omitempty"`
	ProcessedReference string        `json:"processed_reference,omitempty"`
	ApprovedBy         string        `json:"approved_by,omitempty"`
	ApprovedAt         string        `json:"approved_at,omitempty"`
	ApprovalNote       string        `json:"approval_note,omitempty"`
	RejectedBy         string        `json:"rejected_by,omitempty"`
	RejectedAt         string        `json:"rejected_at,omitempty"`
	RejectionReason    string        `json:"rejection_reason,omitempty"`
	ProcessedAt        string        `json:"processed_at,omitempty"`
	ProcessedBy        string        `json:"processed_by,omitempty"`
	CreatedBy          string        `json:"created_by,omitempty"`
	CreatedAt          string        `json:"created_at"`
	UpdatedAt          string        `json:"updated_at"`
}

// ListRefunds returns the tenant's refunds, newest first.
func (s *Service) ListRefunds(ctx context.Context, tenantID string, limit, offset int) ([]Refund, error) {
	q := middleware.TxFromContext(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	rows, err := q.Query(
		`SELECT refund_id, COALESCE(refund_reference, ''), tenant_id,
		        COALESCE(payment_id::text, ''), COALESCE(learner_id::text, ''),
		        COALESCE(credit_id::text, ''), amount, currency, reason,
		        COALESCE(method, 'CASH'), COALESCE(destination, ''), COALESCE(notes, ''),
		        status, COALESCE(mpesa_b2c_request_id, ''), COALESCE(processed_reference, ''),
		        COALESCE(approved_by::text, ''), COALESCE(approved_at::text, ''),
		        COALESCE(approval_note, ''), COALESCE(rejected_by::text, ''),
		        COALESCE(rejected_at::text, ''), COALESCE(rejection_reason, ''),
		        COALESCE(processed_at::text, ''), COALESCE(processed_by::text, ''),
		        COALESCE(created_by::text, ''), created_at, updated_at
		 FROM refunds WHERE tenant_id = $1 ORDER BY created_at DESC
		 LIMIT $2 OFFSET $3`,
		tenantID, limit, offset,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	refunds := make([]Refund, 0)
	for rows.Next() {
		var r Refund
		if err := rows.Scan(
			&r.RefundID, &r.RefundReference, &r.TenantID,
			&r.PaymentID, &r.LearnerID, &r.CreditID,
			&r.Amount, &r.Currency, &r.Reason,
			&r.Method, &r.Destination, &r.Notes,
			&r.Status, &r.MPESAB2CRequestID, &r.ProcessedReference,
			&r.ApprovedBy, &r.ApprovedAt, &r.ApprovalNote,
			&r.RejectedBy, &r.RejectedAt, &r.RejectionReason,
			&r.ProcessedAt, &r.ProcessedBy, &r.CreatedBy,
			&r.CreatedAt, &r.UpdatedAt,
		); err != nil {
			return nil, err
		}
		refunds = append(refunds, r)
	}
	return refunds, rows.Err()
}

// CreateRefund records a refund request against a learner's unapplied credit.
// The credit is not spent yet: the amount is reserved while the request waits
// for approval, so it cannot be applied to a fee line or refunded twice.
func (s *Service) CreateRefund(ctx context.Context, tenantID, userID string, r Refund) (*Refund, error) {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return nil, errors.New("no tenant transaction")
	}
	if !r.Amount.IsPositive() {
		return nil, fmt.Errorf("%w: refund amount must be greater than zero", ErrRefundInvalid)
	}
	r.Reason = strings.TrimSpace(r.Reason)
	if len(r.Reason) < 3 {
		return nil, fmt.Errorf("%w: state a reason for the refund", ErrRefundInvalid)
	}
	if len(r.Reason) > 255 {
		return nil, fmt.Errorf("%w: refund reason must be 255 characters or less", ErrRefundInvalid)
	}
	method := strings.ToUpper(strings.TrimSpace(r.Method))
	if method == "" {
		method = "CASH"
	}
	switch method {
	case "CASH", "BANK", "CHEQUE", "MPESA":
	default:
		return nil, fmt.Errorf("%w: refund method must be CASH, BANK, CHEQUE or MPESA", ErrRefundInvalid)
	}
	r.Method = method
	r.Destination = strings.TrimSpace(r.Destination)
	r.Notes = strings.TrimSpace(r.Notes)
	if len(r.Destination) > 255 {
		return nil, fmt.Errorf("%w: destination must be 255 characters or less", ErrRefundInvalid)
	}
	if method != "CASH" && r.Destination == "" {
		return nil, fmt.Errorf("%w: add the %s destination or reference", ErrRefundInvalid, strings.ToLower(method))
	}
	if r.Currency == "" {
		r.Currency = "KES"
	}

	// A method switched off for receiving money is also switched off for refunds.
	var rowsCount int
	if err := q.QueryRow(
		`SELECT COUNT(*) FROM school_payment_methods WHERE tenant_id = $1`, tenantID).Scan(&rowsCount); err != nil {
		return nil, err
	}
	if rowsCount > 0 {
		var active bool
		err := q.QueryRow(
			`SELECT is_active FROM school_payment_methods WHERE tenant_id = $1 AND code = $2`,
			tenantID, method).Scan(&active)
		if err == nil && !active {
			return nil, fmt.Errorf("%w: %s is switched off for this school", ErrRefundInvalid, method)
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: %s is not an accepted refund method", ErrRefundInvalid, method)
		}
	}

	// Lock the credit row so two clerks cannot reserve the same money twice.
	creditID := strings.TrimSpace(r.CreditID)
	paymentID := strings.TrimSpace(r.PaymentID)
	var creditAmount, applied, refunded, learnerID, sourcePayment, status string
	var creditRowID string
	queryErr := sql.ErrNoRows
	if creditID != "" {
		queryErr = q.QueryRow(
			`SELECT credit_id::text, amount::text, applied_amount::text, refunded_amount::text,
			        learner_id::text, COALESCE(source_payment_id::text, ''), status
			   FROM credits WHERE tenant_id = $1 AND credit_id = $2::uuid FOR UPDATE`,
			tenantID, creditID,
		).Scan(&creditRowID, &creditAmount, &applied, &refunded, &learnerID, &sourcePayment, &status)
	} else if paymentID != "" {
		queryErr = q.QueryRow(
			`SELECT credit_id::text, amount::text, applied_amount::text, refunded_amount::text,
			        learner_id::text, COALESCE(source_payment_id::text, ''), status
			   FROM credits
			  WHERE tenant_id = $1 AND source_payment_id = $2::uuid
			    AND status IN ('UNAPPLIED', 'PARTIALLY_APPLIED')
			  ORDER BY created_at LIMIT 1 FOR UPDATE`,
			tenantID, paymentID,
		).Scan(&creditRowID, &creditAmount, &applied, &refunded, &learnerID, &sourcePayment, &status)
	}
	if errors.Is(queryErr, sql.ErrNoRows) {
		return nil, fmt.Errorf("%w: select a learner credit with money still available", ErrRefundInvalid)
	}
	if queryErr != nil {
		return nil, queryErr
	}
	if status == "VOID" || status == "REFUNDED" || status == "APPLIED" {
		return nil, fmt.Errorf("%w: this credit is already closed (%s)", ErrRefundConflict, status)
	}
	remaining := money.New(creditAmount).Sub(money.New(applied)).Sub(money.New(refunded))
	var reservedRaw string
	if err := q.QueryRow(
		`SELECT COALESCE(SUM(amount), 0)::text FROM refunds
		  WHERE tenant_id = $1 AND credit_id = $2::uuid AND status IN ('PENDING', 'APPROVED')`,
		tenantID, creditRowID).Scan(&reservedRaw); err != nil {
		return nil, err
	}
	refundable := remaining.Sub(money.New(reservedRaw))
	if refundable.IsNegative() {
		refundable = money.Zero()
	}
	if r.Amount.GreaterThan(refundable) {
		return nil, fmt.Errorf("%w: refund exceeds the available credit of KES %s",
			ErrRefundInvalid, refundable.StringFixed(2))
	}

	r.RefundID = ""
	r.RefundReference = fmt.Sprintf("RF-%s-%s", time.Now().Format("20060102"), strings.ToUpper(uuid.NewString()[:6]))
	r.TenantID = tenantID
	r.LearnerID = learnerID
	r.CreditID = creditRowID
	r.PaymentID = sourcePayment
	if r.PaymentID == "" {
		r.PaymentID = paymentID
	}
	r.Status = "PENDING"
	r.CreatedBy = userID
	err := q.QueryRow(
		`INSERT INTO refunds
		 (tenant_id, refund_reference, payment_id, learner_id, credit_id, amount, currency,
		  reason, method, destination, notes, status, created_by)
		 VALUES ($1, $2, NULLIF($3, '')::uuid, $4::uuid, $5::uuid, $6::numeric, $7,
		         $8, $9, $10, $11, 'PENDING', NULLIF($12, '')::uuid)
		 RETURNING refund_id, created_at`,
		tenantID, r.RefundReference, r.PaymentID, r.LearnerID, r.CreditID,
		r.Amount, r.Currency, r.Reason, r.Method, r.Destination, r.Notes, r.CreatedBy,
	).Scan(&r.RefundID, &r.CreatedAt)
	if err != nil {
		return nil, err
	}
	r.UpdatedAt = r.CreatedAt
	return &r, nil
}

// ApproveRefund moves a pending request to APPROVED. The approver must be a
// different user from the requester so one person cannot approve their own
// refund.
func (s *Service) ApproveRefund(ctx context.Context, tenantID, refundID, approverID, note string) error {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return errors.New("no tenant transaction")
	}
	var status, createdBy string
	if err := q.QueryRow(
		`SELECT status, COALESCE(created_by::text, '') FROM refunds
		  WHERE tenant_id = $1 AND refund_id = $2::uuid FOR UPDATE`,
		tenantID, refundID).Scan(&status, &createdBy); err != nil {
		return err
	}
	if status != "PENDING" {
		return fmt.Errorf("%w: refund is %s, not pending", ErrRefundConflict, status)
	}
	if approverID != "" && createdBy != "" && approverID == createdBy {
		return fmt.Errorf("%w: a different user must approve the refund", ErrRefundConflict)
	}
	note = strings.TrimSpace(note)
	if len(note) > 500 {
		return fmt.Errorf("%w: approval note is too long", ErrRefundInvalid)
	}
	_, err := q.Exec(
		`UPDATE refunds SET status = 'APPROVED', approved_by = NULLIF($1, '')::uuid,
		        approved_at = now(), approval_note = $2, updated_at = now()
		  WHERE tenant_id = $3 AND refund_id = $4::uuid`,
		approverID, note, tenantID, refundID)
	return err
}

// RejectRefund closes a pending or approved request. The reserved credit is
// released for the learner to use or request again.
func (s *Service) RejectRefund(ctx context.Context, tenantID, refundID, actorID, reason string) error {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return errors.New("no tenant transaction")
	}
	reason = strings.TrimSpace(reason)
	if len(reason) < 3 {
		return fmt.Errorf("%w: state why the refund is rejected", ErrRefundInvalid)
	}
	var status string
	if err := q.QueryRow(
		`SELECT status FROM refunds WHERE tenant_id = $1 AND refund_id = $2::uuid FOR UPDATE`,
		tenantID, refundID).Scan(&status); err != nil {
		return err
	}
	if status != "PENDING" && status != "APPROVED" {
		return fmt.Errorf("%w: refund is %s and cannot be rejected", ErrRefundConflict, status)
	}
	_, err := q.Exec(
		`UPDATE refunds SET status = 'REJECTED', rejected_by = NULLIF($1, '')::uuid,
		        rejected_at = now(), rejection_reason = $2, updated_at = now()
		  WHERE tenant_id = $3 AND refund_id = $4::uuid`,
		actorID, reason, tenantID, refundID)
	return err
}

// ProcessRefund pays an approved refund. It consumes the credit and posts the
// ledger entry: debit fees in advance, credit the cash, bank, cheque or M-Pesa
// account.
func (s *Service) ProcessRefund(ctx context.Context, tenantID, refundID, actorID, reference, notes string) error {
	q := middleware.TxFromContext(ctx)
	if q == nil {
		return errors.New("no tenant transaction")
	}
	reference = strings.TrimSpace(reference)
	if reference == "" {
		reference = fmt.Sprintf("PAYOUT-%s-%s", time.Now().Format("20060102"), strings.ToUpper(uuid.NewString()[:6]))
	}
	if len(reference) > 120 {
		return fmt.Errorf("%w: payout reference must be 120 characters or less", ErrRefundInvalid)
	}
	var r struct {
		status, creditID, learnerID, method, reason, createdBy string
		amount                                                 string
	}
	if err := q.QueryRow(
		`SELECT status, COALESCE(credit_id::text, ''), COALESCE(learner_id::text, ''),
		        COALESCE(method, 'CASH'), reason, amount::text, COALESCE(created_by::text, '')
		   FROM refunds WHERE tenant_id = $1 AND refund_id = $2::uuid FOR UPDATE`,
		tenantID, refundID,
	).Scan(&r.status, &r.creditID, &r.learnerID, &r.method, &r.reason, &r.amount, &r.createdBy); err != nil {
		return err
	}
	if r.status != "APPROVED" {
		return fmt.Errorf("%w: refund must be approved before payout (status %s)", ErrRefundConflict, r.status)
	}
	if r.creditID == "" || r.learnerID == "" {
		return fmt.Errorf("%w: refund is not linked to a learner credit", ErrRefundConflict)
	}
	amount := money.New(r.amount)
	var creditAmount, applied, refunded, creditStatus string
	if err := q.QueryRow(
		`SELECT amount::text, applied_amount::text, refunded_amount::text, status
		   FROM credits WHERE tenant_id = $1 AND credit_id = $2::uuid FOR UPDATE`,
		tenantID, r.creditID,
	).Scan(&creditAmount, &applied, &refunded, &creditStatus); err != nil {
		return err
	}
	if creditStatus == "VOID" || creditStatus == "REFUNDED" {
		return fmt.Errorf("%w: the linked credit is already closed", ErrRefundConflict)
	}
	newRefunded := money.New(refunded).Add(amount)
	if newRefunded.Add(money.New(applied)).GreaterThan(money.New(creditAmount)) {
		return fmt.Errorf("%w: the linked credit no longer has enough available money", ErrRefundConflict)
	}
	usedTotal := newRefunded.Add(money.New(applied))
	newStatus := "PARTIALLY_APPLIED"
	if usedTotal.GreaterThanOrEqual(money.New(creditAmount)) {
		newStatus = "REFUNDED"
	} else if money.New(applied).IsZero() {
		newStatus = "UNAPPLIED"
	}
	if _, err := q.Exec(
		`UPDATE credits SET refunded_amount = $1::numeric, status = $2, updated_at = now()
		  WHERE tenant_id = $3 AND credit_id = $4::uuid`,
		newRefunded.StringFixed(2), newStatus, tenantID, r.creditID); err != nil {
		return err
	}
	if err := postRefundJournal(ctx, q, tenantID, actorID, refundID, r.learnerID, r.method, r.reason, amount); err != nil {
		return err
	}
	_, err := q.Exec(
		`UPDATE refunds SET status = 'COMPLETED', processed_reference = $1,
		        processed_at = now(), processed_by = NULLIF($2, '')::uuid,
		        notes = CASE WHEN $3 = '' THEN notes ELSE TRIM(BOTH ' ' FROM notes || ' ' || $3) END,
		        updated_at = now()
		  WHERE tenant_id = $4 AND refund_id = $5::uuid`,
		reference, actorID, strings.TrimSpace(notes), tenantID, refundID)
	return err
}

func writeRefundError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		validation.NotFound(c, "Refund not found")
	case errors.Is(err, ErrRefundInvalid):
		validation.BadRequest(c, strings.TrimPrefix(err.Error(), ErrRefundInvalid.Error()+": "), nil)
	case errors.Is(err, ErrRefundConflict):
		validation.Conflict(c, strings.TrimPrefix(err.Error(), ErrRefundConflict.Error()+": "))
	default:
		validation.DBError(c, err)
	}
}

// ListRefunds handles GET /finance/refunds.
func (h *Handler) ListRefunds(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	limit, offset := paginationParams(c)
	refunds, err := h.service.ListRefunds(c.Request.Context(), tenantID, limit, offset)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(refunds))
}

// CreateRefund handles POST /finance/refunds.
func (h *Handler) CreateRefund(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var r Refund
	if errs := validation.BindJSON(c, &r); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	created, err := h.service.CreateRefund(c.Request.Context(), tenantID, c.GetString("user_id"), r)
	if err != nil {
		writeRefundError(c, err)
		return
	}
	c.JSON(http.StatusCreated, created)
}

// ApproveRefund handles POST /finance/refunds/:refund_id/approve.
func (h *Handler) ApproveRefund(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var req struct {
		Note string `json:"note"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if err := h.service.ApproveRefund(c.Request.Context(), tenantID, c.Param("refund_id"), c.GetString("user_id"), req.Note); err != nil {
		writeRefundError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"refund_id": c.Param("refund_id"), "status": "APPROVED"})
}

// RejectRefund handles POST /finance/refunds/:refund_id/reject.
func (h *Handler) RejectRefund(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var req struct {
		Reason string `json:"reason" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if err := h.service.RejectRefund(c.Request.Context(), tenantID, c.Param("refund_id"), c.GetString("user_id"), req.Reason); err != nil {
		writeRefundError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"refund_id": c.Param("refund_id"), "status": "REJECTED"})
}

// ProcessRefund handles POST /finance/refunds/:refund_id/process. It marks the
// approved refund as paid and records the payout reference.
func (h *Handler) ProcessRefund(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var req struct {
		Reference string `json:"reference"`
		Notes     string `json:"notes"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if err := h.service.ProcessRefund(c.Request.Context(), tenantID, c.Param("refund_id"), c.GetString("user_id"), req.Reference, req.Notes); err != nil {
		writeRefundError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"refund_id": c.Param("refund_id"), "status": "COMPLETED"})
}
