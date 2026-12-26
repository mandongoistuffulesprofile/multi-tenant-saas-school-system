package holdingtank

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/finance"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

type queryer interface {
	Query(string, ...interface{}) (*sql.Rows, error)
	QueryContext(context.Context, string, ...interface{}) (*sql.Rows, error)
	QueryRow(string, ...interface{}) *sql.Row
	QueryRowContext(context.Context, string, ...interface{}) *sql.Row
	Exec(string, ...interface{}) (sql.Result, error)
	ExecContext(context.Context, string, ...interface{}) (sql.Result, error)
}

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service { return &Service{database: database} }

func (s *Service) q(ctx context.Context) queryer {
	if tx := middleware.TxFromContext(ctx); tx != nil {
		return tx
	}
	return s.database
}

type HoldingEntry struct {
	ID          string     `json:"id"`
	TenantID    string     `json:"tenant_id"`
	MSISDN      string     `json:"msisdn"`
	Amount      float64    `json:"amount"`
	Reference   string     `json:"reference"`
	Status      string     `json:"status"`
	AllocatedTo *string    `json:"allocated_to,omitempty"`
	AllocatedAt *time.Time `json:"allocated_at,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`

	// Inbox context used only for candidate scoring; never serialised.
	ReceiverName     string `json:"-"`
	ReceiverPhone    string `json:"-"`
	AccountReference string `json:"-"`
}

func (s *Service) List(ctx context.Context, tenantID, status string, limit, offset int) ([]HoldingEntry, error) {
	q := s.q(ctx)
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	query := `SELECT id, tenant_id, sender_phone, amount, transaction_code, status, resolved_student_id, resolved_at, created_at
			  FROM mpesa_holding_tank WHERE tenant_id=$1`
	args := []interface{}{tenantID}
	if status != "" {
		query += ` AND status=$2 ORDER BY created_at DESC LIMIT $3 OFFSET $4`
		args = append(args, status, limit, offset)
	} else {
		query += ` ORDER BY created_at DESC LIMIT $2 OFFSET $3`
		args = append(args, limit, offset)
	}
	rows, err := q.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	entries := make([]HoldingEntry, 0)
	for rows.Next() {
		var e HoldingEntry
		if err := rows.Scan(&e.ID, &e.TenantID, &e.MSISDN, &e.Amount, &e.Reference, &e.Status, &e.AllocatedTo, &e.AllocatedAt, &e.CreatedAt); err != nil {
			return nil, err
		}
		entries = append(entries, e)
	}
	return entries, rows.Err()
}

func (s *Service) Resolve(ctx context.Context, tenantID, userID, entryID, studentID string) error {
	q := s.q(ctx)

	// The entry must exist and still be unallocated; capture its amount and
	// transaction code for the payment record.
	var amountStr string
	var reference string
	err := q.QueryRow(
		`SELECT amount::text, transaction_code FROM mpesa_holding_tank
		 WHERE tenant_id=$1 AND id=$2 AND status='UNMATCHED'`,
		tenantID, entryID,
	).Scan(&amountStr, &reference)
	if err == sql.ErrNoRows {
		return errors.New("entry not found or already allocated")
	}
	if err != nil {
		return err
	}

	if _, err := q.Exec(
		`UPDATE mpesa_holding_tank
		 SET status='ALLOCATED', resolved_student_id=$1, resolved_by=NULLIF($4, '')::uuid, resolved_at=NOW()
		 WHERE tenant_id=$2 AND id=$3 AND status='UNMATCHED'`,
		studentID, tenantID, entryID, userID,
	); err != nil {
		return err
	}

	// Post the deposit as a COMPLETED M-Pesa payment so the collected money
	// reaches the learner's account instead of stopping at a flag flip.
	paymentRef := strings.TrimSpace(reference)
	if paymentRef == "" {
		paymentRef = "TANK-" + entryID
	}
	amount := money.New(amountStr)
	if !amount.IsPositive() {
		return errors.New("holding-tank deposit amount must be positive")
	}
	var paymentID string
	if err := q.QueryRow(
		`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, currency, status, mpesa_trans_id, received_at, recorded_by)
		 VALUES ($1, $2, $3, 'MPESA', $4::numeric, 'KES', 'COMPLETED', $2, NOW(), NULLIF($5, '')::uuid)
		 RETURNING payment_id`,
		tenantID, "TANK-"+paymentRef, studentID, amount.StringFixed(2), userID,
	).Scan(&paymentID); err != nil {
		return err
	}

	// One planner for every receipt path: settle the oldest term first across
	// as many lines as the deposit covers and park any excess as a credit.
	if _, err := finance.ApplyReceipt(ctx, q, finance.ReceiptApplication{
		TenantID:  tenantID,
		UserID:    userID,
		PaymentID: paymentID,
		LearnerID: studentID,
		Amount:    money.New(fmt.Sprintf("%.2f", amount.InexactFloat64())),
		Rule:      finance.AllocationPriority,
		Reference: paymentRef,
	}); err != nil {
		return err
	}

	return nil
}

type Token struct {
	ID           string     `json:"id"`
	Token        string     `json:"token"`
	TenantID     string     `json:"tenant_id"`
	ClassID      string     `json:"class_id"`
	SubjectScope []string   `json:"subject_scope"`
	ExpiresAt    time.Time  `json:"expires_at"`
	RevokedAt    *time.Time `json:"revoked_at,omitempty"`
	CreatedBy    string     `json:"created_by"`
	CreatedAt    time.Time  `json:"created_at"`
}

func (s *Service) CreateToken(ctx context.Context, tenantID, userID, classID string, subjects []string, expiresAt time.Time, pin string) (*Token, error) {
	q := s.q(ctx)
	var t Token
	err := q.QueryRow(`INSERT INTO delegated_entry_tokens (tenant_id, class_id, subject_scope, expires_at, created_by, delegate_pin)
					   VALUES ($1,$2,$3,$4,$5,$6)
					   RETURNING id, token, tenant_id, class_id, subject_scope, expires_at, revoked_at, created_by, created_at`,
		tenantID, classID, subjects, expiresAt, nullIfEmpty(userID), pin).Scan(&t.ID, &t.Token, &t.TenantID, &t.ClassID, &t.SubjectScope, &t.ExpiresAt, &t.RevokedAt, &t.CreatedBy, &t.CreatedAt)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Service) ValidateToken(ctx context.Context, tenantID, pin, classID string) (*Token, error) {
	q := s.q(ctx)
	var t Token
	err := q.QueryRow(`SELECT id, token, tenant_id, class_id, subject_scope, expires_at, revoked_at, created_by, created_at
					   FROM delegated_entry_tokens WHERE tenant_id=$1 AND delegate_pin=$2 AND class_id=$3 AND revoked_at IS NULL AND expires_at > NOW()`,
		tenantID, pin, classID).Scan(&t.ID, &t.Token, &t.TenantID, &t.ClassID, &t.SubjectScope, &t.ExpiresAt, &t.RevokedAt, &t.CreatedBy, &t.CreatedAt)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Service) RevokeToken(ctx context.Context, tenantID, tokenID string) error {
	q := s.q(ctx)
	_, err := q.Exec(`UPDATE delegated_entry_tokens SET revoked_at=NOW() WHERE tenant_id=$1 AND id=$2`, tenantID, tokenID)
	return err
}

func (s *Service) ListTokens(ctx context.Context, tenantID string) ([]Token, error) {
	q := s.q(ctx)
	rows, err := q.Query(`SELECT id, token, tenant_id, class_id, subject_scope, expires_at, revoked_at, created_by, created_at
						  FROM delegated_entry_tokens WHERE tenant_id=$1 ORDER BY created_at DESC`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var toks []Token
	for rows.Next() {
		var t Token
		if err := rows.Scan(&t.ID, &t.Token, &t.TenantID, &t.ClassID, &t.SubjectScope, &t.ExpiresAt, &t.RevokedAt, &t.CreatedBy, &t.CreatedAt); err != nil {
			return nil, err
		}
		toks = append(toks, t)
	}
	return toks, rows.Err()
}

func nullIfEmpty(s string) interface{} {
	if s == "" {
		return nil
	}
	return s
}
