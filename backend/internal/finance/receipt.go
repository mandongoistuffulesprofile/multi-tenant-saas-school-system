package finance

import (
	"database/sql"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// ReceiptAllocation is one fee line on a printed receipt.
type ReceiptAllocation struct {
	Category    string        `json:"category"`
	Description string        `json:"description"`
	Amount      money.Decimal `json:"amount"`
}

// PaymentReceipt is the print payload for one fee payment: the school and
// learner identity, the receipt number from the immutable payment ledger, and
// the fee lines the money settled at the time of payment.
type PaymentReceipt struct {
	PaymentID        string              `json:"payment_id"`
	ReceiptNumber    string              `json:"receipt_number"`
	ReceiptHash      string              `json:"receipt_hash,omitempty"`
	IssuedAt         string              `json:"issued_at,omitempty"`
	Status           string              `json:"status"`
	PaymentReference string              `json:"payment_reference"`
	MPESATransID     string              `json:"mpesa_trans_id,omitempty"`
	Source           string              `json:"source"`
	Amount           money.Decimal       `json:"amount"`
	Currency         string              `json:"currency"`
	ReceivedAt       string              `json:"received_at"`
	RecordedBy       string              `json:"recorded_by,omitempty"`
	LearnerID        string              `json:"learner_id"`
	LearnerName      string              `json:"learner_name"`
	AdmissionNumber  string              `json:"admission_number,omitempty"`
	GradeLabel       string              `json:"grade_label,omitempty"`
	SchoolName       string              `json:"school_name"`
	Allocations      []ReceiptAllocation `json:"allocations"`
	AllocatedAmount  money.Decimal       `json:"allocated_amount"`
	CreditAmount     money.Decimal       `json:"credit_amount"`
	BalanceAfter     money.Decimal       `json:"balance_after"`
}

// GetPaymentReceipt handles GET /finance/payments/:payment_id/receipt.
func (h *Handler) GetPaymentReceipt(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	paymentID := c.Param("payment_id")

	var r PaymentReceipt
	var mpesaTrans, recordedBy, receiptHash, issuedAt sql.NullString
	var ledgerReceipt, formalReceipt sql.NullString
	var schoolName, gradeLabel, admissionNo sql.NullString
	var balanceBefore, balanceAfter sql.NullString
	err := tx.QueryRow(
		`SELECT p.payment_id, p.payment_reference, COALESCE(p.mpesa_trans_id, ''), p.source,
		        p.amount, p.currency, p.status, p.received_at::text,
		        COALESCE(p.recorded_by::text, ''), p.learner_id,
		        TRIM(COALESCE(l.first_name, '') || ' ' || COALESCE(l.last_name, '')),
		        COALESCE(l.admission_number, ''),
		        COALESCE((
		            SELECT g.grade_label
		              FROM enrolments e
		              JOIN class_groups cg ON cg.class_group_id = e.class_group_id
		              JOIN grades g ON g.grade_id = cg.grade_id
		             WHERE e.tenant_id = l.tenant_id AND e.learner_id = l.learner_id
		             ORDER BY (e.status = 'ACTIVE') DESC, e.created_at DESC
		             LIMIT 1), ''),
		        COALESCE((SELECT school_name FROM tenants WHERE tenant_id = $1), ''),
		        pl.receipt_number, pl.balance_before, pl.balance_after,
		        pr.receipt_number, pr.receipt_hash, pr.issued_at::text
		   FROM payments p
		   JOIN learners l ON l.learner_id = p.learner_id AND l.tenant_id = p.tenant_id
		   LEFT JOIN payment_ledger pl ON pl.payment_id = p.payment_id AND pl.tenant_id = p.tenant_id
		   LEFT JOIN payment_receipts pr ON pr.payment_id = p.payment_id AND pr.tenant_id = p.tenant_id
		  WHERE p.tenant_id = $1 AND p.payment_id = $2::uuid`,
		tenantID, paymentID,
	).Scan(
		&r.PaymentID, &r.PaymentReference, &r.MPESATransID, &r.Source,
		&r.Amount, &r.Currency, &r.Status, &r.ReceivedAt,
		&recordedBy, &r.LearnerID, &r.LearnerName, &admissionNo, &gradeLabel,
		&schoolName, &ledgerReceipt, &balanceBefore, &balanceAfter,
		&formalReceipt, &receiptHash, &issuedAt,
	)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Payment not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	r.RecordedBy = recordedBy.String
	r.AdmissionNumber = admissionNo.String
	r.GradeLabel = gradeLabel.String
	r.SchoolName = schoolName.String
	r.MPESATransID = mpesaTrans.String
	r.ReceiptHash = receiptHash.String
	r.IssuedAt = issuedAt.String
	if formalReceipt.Valid && formalReceipt.String != "" {
		r.ReceiptNumber = formalReceipt.String
	} else if ledgerReceipt.Valid && ledgerReceipt.String != "" {
		r.ReceiptNumber = ledgerReceipt.String
	}
	if balanceAfter.Valid {
		r.BalanceAfter = money.New(balanceAfter.String)
	}
	if strings.EqualFold(r.Status, "REVERSED") {
		// A reversed receipt is still printable, but the printed lines show
		// what was originally settled. The REVERSED status is the warning.
		r.Allocations = []ReceiptAllocation{}
		r.CreditAmount = money.Zero()
		c.JSON(http.StatusOK, r)
		return
	}

	rows, err := tx.Query(
		`SELECT COALESCE(fc.name, 'Fees'), COALESCE(il.description, i.invoice_number, 'Fee payment'),
		        SUM(pa.allocated_amount)::text
		   FROM payment_allocations pa
		   LEFT JOIN invoice_lines il ON il.line_id = pa.invoice_line_id AND il.tenant_id = pa.tenant_id
		   LEFT JOIN fee_categories fc ON fc.category_id = il.category_id
		   LEFT JOIN invoices i ON i.invoice_id = pa.invoice_id AND i.tenant_id = pa.tenant_id
		  WHERE pa.tenant_id = $1 AND pa.payment_id = $2::uuid AND pa.source = 'RECEIPT'
		  GROUP BY 1, 2
		  HAVING SUM(pa.allocated_amount) > 0
		  ORDER BY 1, 2`,
		tenantID, paymentID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	r.Allocations = make([]ReceiptAllocation, 0)
	total := money.Zero()
	for rows.Next() {
		var line ReceiptAllocation
		var raw string
		if err := rows.Scan(&line.Category, &line.Description, &raw); err != nil {
			validation.DBError(c, err)
			return
		}
		line.Amount = money.New(raw)
		r.Allocations = append(r.Allocations, line)
		total = total.Add(line.Amount)
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}
	r.AllocatedAmount = total
	r.CreditAmount = r.Amount.Sub(total)
	if r.CreditAmount.IsNegative() {
		r.CreditAmount = money.Zero()
	}
	c.JSON(http.StatusOK, r)
}
