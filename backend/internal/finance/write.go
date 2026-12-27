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
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/summary"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// feeLineDraft is one fee-structure line that will become an invoice line.
type feeLineDraft struct {
	learnerID   string
	admissionNo string
	categoryID  string
	amount      money.Decimal
	description string
}

// InKindCreditResult records that an in-kind produce intake credited an invoice.
type InKindCreditResult struct {
	PaymentID           string  `json:"payment_id"`
	InvoiceID           string  `json:"invoice_id"`
	InvoiceNumber       string  `json:"invoice_number"`
	PreviousOutstanding float64 `json:"previous_outstanding"`
	NewOutstanding      float64 `json:"new_outstanding"`
	VoteheadCode        string  `json:"votehead_code"`
}

// CreditStudentInvoiceForInKind records the cash equivalent of in-kind produce
// as a receipt funded by food inventory. It posts one journal through the
// shared receipt allocator: debit food inventory, credit fee receivable for the
// boarding/lunch fees it clears, and credit fees in advance for any excess.
// The receipt never spills onto other voteheads. When the learner has no open
// invoice, the whole value is held as a learner credit.
func (h *Handler) CreditStudentInvoiceForInKind(
	ctx context.Context,
	tenantID string,
	userID string,
	studentID string,
	voteheadCode string,
	amount money.Decimal,
	sourceRef string,
) (*InKindCreditResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if !amount.IsPositive() {
		return nil, errors.New("in-kind value must be greater than zero")
	}
	var result *InKindCreditResult

	run := func(tx *sqlx.Tx) error {
		// Resolve the votehead so the credit lands on the produce the school
		// actually received, not just the largest bill on the account.
		var voteheadID string
		_ = tx.QueryRowContext(ctx,
			`SELECT id::text FROM voteheads WHERE tenant_id = $1 AND UPPER(code) = UPPER($2)`,
			tenantID, voteheadCode).Scan(&voteheadID)

		query := `
			SELECT i.invoice_id::text, i.invoice_number, i.amount_outstanding::text
			  FROM invoices i
			 WHERE i.tenant_id = $1 AND i.learner_id = $2
			   AND i.amount_outstanding > 0
			   AND i.status IN ('ISSUED', 'PARTIALLY_PAID', 'OVERDUE', 'SENT')`
		args := []interface{}{tenantID, studentID}
		if voteheadID != "" {
			query += `
			   AND EXISTS (
			       SELECT 1 FROM invoice_lines l
			         JOIN fee_categories fc ON fc.category_id = l.category_id
			        WHERE l.invoice_id = i.invoice_id AND l.tenant_id = i.tenant_id
			          AND fc.votehead_id = $3::uuid)`
			args = append(args, voteheadID)
		}
		query += ` ORDER BY i.amount_outstanding DESC, i.issue_date LIMIT 1`

		var invoiceID, invoiceNumber, outstandingStr string
		if err := tx.QueryRowContext(ctx, query, args...).Scan(&invoiceID, &invoiceNumber, &outstandingStr); err != nil {
			if !errors.Is(err, sql.ErrNoRows) {
				return err
			}
			// No open invoice to settle: the receipt becomes an unapplied
			// learner credit, still backed by food inventory in the ledger.
			invoiceID, invoiceNumber, outstandingStr = "", "", "0"
		}

		var paymentID string
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, status, recorded_by)
			VALUES ($1, $2, $3, 'IN_KIND_PRODUCE', $4::numeric, 'COMPLETED', NULLIF($5, '')::uuid)
			RETURNING payment_id`,
			tenantID, shortPaymentRef(sourceRef), studentID, amount.StringFixed(2), userID).Scan(&paymentID); err != nil {
			return fmt.Errorf("create payment row: %w", err)
		}

		outcome, err := ApplyReceipt(ctx, tx, ReceiptApplication{
			TenantID:      tenantID,
			UserID:        userID,
			PaymentID:     paymentID,
			LearnerID:     studentID,
			Amount:        amount,
			HintVotehead:  voteheadID,
			StrictHint:    true,
			OnlyInvoiceID: invoiceID,
			Rule:          AllocationPriority,
			Reference:     shortPaymentRef(sourceRef),
		})
		if err != nil {
			return err
		}

		previous := money.New(outstandingStr)
		newOutstanding := previous.Sub(outcome.Allocated)
		if newOutstanding.IsNegative() {
			newOutstanding = money.Zero()
		}
		result = &InKindCreditResult{
			PaymentID:           paymentID,
			InvoiceID:           invoiceID,
			InvoiceNumber:       invoiceNumber,
			PreviousOutstanding: previous.InexactFloat64(),
			NewOutstanding:      newOutstanding.InexactFloat64(),
			VoteheadCode:        voteheadCode,
		}
		return nil
	}

	var err error
	if tx := middleware.TxFromContext(ctx); tx != nil {
		err = run(tx)
	} else {
		err = h.db.WithTenant(ctx, tenantID, userID, func(tx *db.Tx) error {
			return run(tx.Tx)
		})
	}
	if err != nil {
		return nil, err
	}
	return result, nil
}

// InKindPaymentReference is the payment reference an in-kind intake uses. Void
// uses it to find and reverse the receipt that the intake created.
func InKindPaymentReference(sourceRef string) string {
	return shortPaymentRef(sourceRef)
}

func shortPaymentRef(sourceRef string) string {
	if sourceRef == "" {
		return ""
	}
	if len(sourceRef) > 24 {
		sourceRef = sourceRef[:24]
	}
	return "INKIND-" + strings.ToUpper(strings.TrimSpace(sourceRef))
}

// invoiceDraft groups the fee lines belonging to a single learner.
type invoiceDraft struct {
	learnerID   string
	admissionNo string
	lines       []feeLineDraft
	total       money.Decimal
}

// Write-side finance operations that the bursar's screens need: invoice
// runs, arrears reporting, reconciliation decisions, learner statements and
// the finance dashboard.

// CreateInvoiceRun generates invoices for a set of learners from the fee
// structures in force. A dry run reports the totals without writing.
func (h *Handler) CreateInvoiceRun(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	var req struct {
		AcademicYearID string   `json:"academic_year_id" binding:"required"`
		TermID         string   `json:"term_id" binding:"required"`
		GradeIDs       []string `json:"grade_ids"`
		LearnerIDs     []string `json:"learner_ids"`
		DueDate        string   `json:"due_date"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	// Collect the learners in scope with the fee structures that apply.
	// A structure applies when its grade is the learner's grade or ALL, its
	// residence is ALL (NULL) or the learner's mode, its category is active,
	// and an optional/consent category has an explicit opt-in. When both a
	// grade-specific and an ALL structure match, the more specific one wins so
	// the learner is never billed twice for the same category.
	query := `
		SELECT l.learner_id, l.admission_number, fs.category_id, fs.amount_per_term, fc.name, fc.code,
			COALESCE(l.transport_trip_type, 'NONE'), COALESCE(tz.zone_name, ''),
			COALESCE(tz.one_way_fee, 0), COALESCE(tz.two_way_fee, 0)
		FROM learners l
		JOIN enrolments e ON e.learner_id = l.learner_id AND e.status = 'ACTIVE'
		JOIN class_groups cg ON cg.class_group_id = e.class_group_id
		JOIN fee_structures fs ON fs.tenant_id = l.tenant_id AND fs.academic_year_id = $2
			AND (fs.grade_id = cg.grade_id OR fs.grade_id = 'ALL')
			AND (fs.residence_type IS NULL OR fs.residence_type = 'ALL' OR fs.residence_type = l.residence_type)
			AND fs.amount_per_term > 0
		JOIN fee_categories fc ON fc.category_id = fs.category_id AND fc.is_active = true
		LEFT JOIN transport_zones tz ON tz.tenant_id = l.tenant_id AND tz.id = l.transport_zone_id
		WHERE l.tenant_id = $1 AND l.status = 'ACTIVE'
		  AND (fc.is_optional = false AND fc.requires_consent = false AND fs.is_mandatory = true
		       OR EXISTS (
		           SELECT 1 FROM learner_fee_options lfo
		            WHERE lfo.tenant_id = l.tenant_id AND lfo.learner_id = l.learner_id
		              AND lfo.category_id = fs.category_id AND lfo.structure_id = fs.structure_id
		              AND lfo.opted_in = true))
		  AND NOT EXISTS (
		      SELECT 1 FROM fee_structures better
		       WHERE better.tenant_id = fs.tenant_id AND better.academic_year_id = fs.academic_year_id
		         AND better.category_id = fs.category_id AND better.structure_id <> fs.structure_id
		         AND (better.grade_id = cg.grade_id OR better.grade_id = 'ALL')
		         AND (better.residence_type IS NULL OR better.residence_type = 'ALL' OR better.residence_type = l.residence_type)
		         AND better.amount_per_term > 0
		         AND ((better.grade_id = cg.grade_id)::int + (better.residence_type = l.residence_type)::int)
		           > ((fs.grade_id = cg.grade_id)::int + (fs.residence_type = l.residence_type)::int))`
	args := []interface{}{tenantID, req.AcademicYearID}
	if len(req.GradeIDs) > 0 {
		query += " AND cg.grade_id = ANY($3)"
		args = append(args, req.GradeIDs)
	}
	if len(req.LearnerIDs) > 0 {
		query += fmt.Sprintf(" AND l.learner_id = ANY($%d)", len(args)+1)
		args = append(args, req.LearnerIDs)
	}
	query += " ORDER BY l.admission_number"

	rows, err := tx.Query(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	type feeLine struct {
		learnerID     string
		admissionNo   string
		categoryID    string
		categoryCode  string
		amount        money.Decimal
		description   string
		transportTrip string
		zoneName      string
		oneWayFee     money.Decimal
		twoWayFee     money.Decimal
	}
	lines := make([]feeLine, 0)
	for rows.Next() {
		var f feeLine
		if err := rows.Scan(&f.learnerID, &f.admissionNo, &f.categoryID, &f.amount, &f.description, &f.categoryCode,
			&f.transportTrip, &f.zoneName, &f.oneWayFee, &f.twoWayFee); err != nil {
			rows.Close()
			validation.DBError(c, err)
			return
		}
		lines = append(lines, f)
	}
	rows.Close()

	// A transport charge still needs a fee category because invoice lines are
	// categorised. TRANSPORT may be a global default or a school's own row.
	var transportCategoryID string
	_ = tx.QueryRow(
		`SELECT category_id FROM fee_categories
		 WHERE code = 'TRANSPORT' AND (tenant_id = $1 OR tenant_id IS NULL)
		 ORDER BY tenant_id NULLS LAST LIMIT 1`, tenantID,
	).Scan(&transportCategoryID)

	// Category codes map each invoice line to its income account in the ledger.
	categoryCodes := map[string]string{}
	if catRows, catErr := tx.Query(
		`SELECT category_id::text, code FROM fee_categories WHERE tenant_id IS NULL OR tenant_id = $1`, tenantID); catErr == nil {
		for catRows.Next() {
			var id, code string
			if scanErr := catRows.Scan(&id, &code); scanErr == nil {
				categoryCodes[id] = code
			}
		}
		catRows.Close()
	}

	// Group the lines per learner and add the transport charge once per learner.
	drafts := make([]invoiceDraft, 0)
	index := map[string]int{}
	for _, l := range lines {
		i, ok := index[l.learnerID]
		if !ok {
			drafts = append(drafts, invoiceDraft{learnerID: l.learnerID, admissionNo: l.admissionNo})
			i = len(drafts) - 1
			index[l.learnerID] = i

			// Day-scholar transport is zoned and priced per trip pattern.
			if l.transportTrip != "" && l.transportTrip != "NONE" {
				transportCost := l.twoWayFee
				if l.transportTrip == "ONE_WAY_AM" || l.transportTrip == "ONE_WAY_PM" {
					transportCost = l.oneWayFee
				}
				if transportCost.GreaterThan(money.Zero()) {
					if transportCategoryID == "" {
						c.JSON(http.StatusBadRequest, gin.H{
							"code":    "TRANSPORT_CATEGORY_MISSING",
							"message": "Create a fee category with code TRANSPORT before billing learner transport",
						})
						return
					}
					drafts[i].lines = append(drafts[i].lines, feeLineDraft{
						learnerID:   l.learnerID,
						admissionNo: l.admissionNo,
						categoryID:  transportCategoryID,
						amount:      transportCost,
						description: fmt.Sprintf("Transport (%s - %s)", l.zoneName, l.transportTrip),
					})
					drafts[i].total = drafts[i].total.Add(transportCost)
				}
			}
		}
		// A zoned transport charge replaces the flat TRANSPORT structure for
		// this learner, so both are never billed in the same invoice.
		if l.categoryCode == "TRANSPORT" && l.transportTrip != "" && l.transportTrip != "NONE" {
			continue
		}
		drafts[i].lines = append(drafts[i].lines, feeLineDraft{
			learnerID:   l.learnerID,
			admissionNo: l.admissionNo,
			categoryID:  l.categoryID,
			amount:      l.amount,
			description: l.description,
		})
		drafts[i].total = drafts[i].total.Add(l.amount)
	}

	lineCount := 0
	for _, d := range drafts {
		lineCount += len(d.lines)
	}

	if c.Query("dry_run") == "true" {
		c.JSON(http.StatusOK, gin.H{
			"dry_run":       true,
			"invoice_count": len(drafts),
			"line_count":    lineCount,
			"total_amount":  sumAmounts(drafts),
		})
		return
	}

	created := 0
	skipped := 0
	for _, d := range drafts {
		// Skip learners who already have an invoice for this year and term.
		var existing int
		if err := tx.QueryRow(
			`SELECT COUNT(*) FROM invoices WHERE tenant_id = $1 AND learner_id = $2 AND academic_year_id = $3 AND term_id = $4`,
			tenantID, d.learnerID, req.AcademicYearID, req.TermID).Scan(&existing); err == nil && existing > 0 {
			skipped++
			continue
		}

		invoiceNumber := "INV-" + req.AcademicYearID + "-" + req.TermID + "-" + d.admissionNo
		var invoiceID string
		err := tx.QueryRow(
			`INSERT INTO invoices (tenant_id, invoice_number, learner_id, academic_year_id, term_id, status, total_amount, amount_paid, amount_outstanding, issue_date, due_date, created_by)
			 VALUES ($1, $2, $3, $4, $5, 'ISSUED', $6::numeric, 0, $6::numeric, CURRENT_DATE, $7, $8)
			 ON CONFLICT (tenant_id, invoice_number) DO NOTHING
			 RETURNING invoice_id`,
			tenantID, invoiceNumber, d.learnerID, req.AcademicYearID, req.TermID,
			d.total.StringFixed(2), nullableString(req.DueDate), nullableString(userID)).Scan(&invoiceID)
		if err != nil {
			if err == sql.ErrNoRows {
				skipped++
				continue
			}
			validation.DBError(c, err)
			return
		}

		for _, l := range d.lines {
			// A discarded error here used to leave an invoice whose total_amount
			// was larger than the sum of its lines, with nothing itemised for the
			// allocator to settle against.
			if _, err := tx.Exec(
				`INSERT INTO invoice_lines (tenant_id, invoice_id, category_id, description, quantity, unit_amount, line_amount, academic_year_id, term_id)
				 VALUES ($1, $2, $3, $4, 1, $5::numeric, $5::numeric, $6, $7)`,
				tenantID, invoiceID, l.categoryID, l.description, l.amount.StringFixed(2), req.AcademicYearID, req.TermID); err != nil {
				validation.DBError(c, err)
				return
			}
		}

		// Post the invoice to the ledger: debit fee receivable, credit each
		// fee category's income account.
		if err := postInvoiceJournal(c.Request.Context(), tx, tenantID, userID, invoiceID, d.learnerID, d.lines, categoryCodes); err != nil {
			validation.DBError(c, err)
			return
		}

		// Any unapplied prepayment this learner already holds is spent on the
		// lines just billed, using the same planner as a receipt.
		if _, err := ApplyOpenCredits(c.Request.Context(), tx, tenantID, userID, d.learnerID); err != nil {
			validation.DBError(c, err)
			return
		}
		created++
	}

	// Refresh precomputed fee balances for learners that got new invoices.
	for _, d := range drafts {
		if err := summary.RefreshLearnerFeeBalance(tx, tenantID, d.learnerID); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	c.JSON(http.StatusCreated, gin.H{
		"invoice_count": created,
		"skipped":       skipped,
		"total_amount":  sumAmounts(drafts),
	})
}

func sumAmounts(drafts []invoiceDraft) money.Decimal {
	total := money.Zero()
	for _, d := range drafts {
		total = total.Add(d.total)
	}
	return total
}

// ArrearsReport returns learners with outstanding balances, bucketed by age.
func (h *Handler) ArrearsReport(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	var minAmount money.Decimal
	if v := c.Query("min_amount"); v != "" {
		minAmount = money.New(v)
	}

	rows, err := tx.Query(
		`SELECT l.learner_id, l.admission_number, l.first_name, l.last_name,
			COALESCE(g.grade_label, ''), COALESCE(s.stream_name, ''),
			COALESCE(SUM(i.amount_outstanding), 0),
			COUNT(i.invoice_id),
			MAX(i.due_date)
		 FROM learners l
		 LEFT JOIN enrolments e ON e.learner_id = l.learner_id AND e.status = 'ACTIVE'
		 LEFT JOIN class_groups cg ON cg.class_group_id = e.class_group_id
		 LEFT JOIN grades g ON g.grade_id = cg.grade_id
		 LEFT JOIN streams s ON s.stream_id = cg.stream_id
		 JOIN invoices i ON i.learner_id = l.learner_id AND i.tenant_id = l.tenant_id
		 WHERE l.tenant_id = $1 AND i.amount_outstanding > $2::numeric
		 GROUP BY l.learner_id, l.admission_number, l.first_name, l.last_name, g.grade_label, s.stream_name
		 ORDER BY 7 DESC`,
		tenantID, minAmount.StringFixed(2))
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type arrears struct {
		LearnerID     string         `json:"learner_id"`
		AdmissionNo   string         `json:"admission_number"`
		LearnerName   string         `json:"learner_name"`
		GradeLabel    string         `json:"grade_label"`
		StreamName    string         `json:"stream_name"`
		Outstanding   money.Decimal  `json:"outstanding"`
		InvoiceCount  int            `json:"invoice_count"`
		OldestDueDate string         `json:"oldest_due_date"`
		Bucket        string         `json:"bucket"`
	}
	items := make([]arrears, 0)
	total := money.Zero()
	for rows.Next() {
		var a arrears
		var firstName, lastName, dueDate, outstandingStr sql.NullString
		if err := rows.Scan(&a.LearnerID, &a.AdmissionNo, &firstName, &lastName, &a.GradeLabel,
			&a.StreamName, &outstandingStr, &a.InvoiceCount, &dueDate); err != nil {
			validation.DBError(c, err)
			return
		}
		a.LearnerName = strings.TrimSpace(firstName.String + " " + lastName.String)
		a.OldestDueDate = dueDate.String
		if outstandingStr.Valid {
			a.Outstanding = money.New(outstandingStr.String)
		}
		a.Bucket = arrearsBucket(a.Outstanding)
		total = total.Add(a.Outstanding)
		items = append(items, a)
	}
	c.JSON(http.StatusOK, gin.H{"learners": items, "count": len(items), "total_outstanding": total.StringFixed(2)})
}

func arrearsBucket(amount money.Decimal) string {
	switch {
	case amount.GreaterThanOrEqual(money.New(50000)):
		return "90_PLUS"
	case amount.GreaterThanOrEqual(money.New(20000)):
		return "60_90"
	case amount.GreaterThanOrEqual(money.New(5000)):
		return "30_60"
	default:
		return "0_30"
	}
}

// SendArrearsReminders queues reminder messages for selected learners.
func (h *Handler) SendArrearsReminders(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	var req struct {
		LearnerIDs []string `json:"learner_ids" binding:"required"`
		TemplateID string   `json:"template_id"`
		BodyText   string   `json:"body_text"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	templateID := interface{}(nil)
	if strings.TrimSpace(req.TemplateID) != "" {
		templateID = req.TemplateID
	}
	body := req.BodyText
	if body == "" {
		body = "Your child has an outstanding balance. Please pay at the earliest convenience."
	}

	queued := 0
	excluded := 0
	for _, learnerID := range req.LearnerIDs {
		rows, err := tx.Query(
			`SELECT gd.guardian_id, gd.phone_number
			 FROM learner_guardians lg
			 JOIN guardians gd ON gd.guardian_id = lg.guardian_id
			 WHERE lg.learner_id = $1 AND lg.is_primary_payer AND gd.tenant_id = $2`,
			learnerID, tenantID)
		if err != nil {
			continue
		}
		for rows.Next() {
			var guardianID, address string
			if err := rows.Scan(&guardianID, &address); err != nil {
				continue
			}
			_, err := tx.Exec(
				`INSERT INTO outbound_messages (tenant_id, template_id, recipient_type, recipient_id, channel, recipient_address, body_text, status, created_by)
				 VALUES ($1, $2, 'GUARDIAN', $3, 'SMS', $4, $5, 'QUEUED', $6)`,
				tenantID, templateID, guardianID, address, body, nullableString(userID))
			if err != nil {
				continue
			}
			queued++
		}
		rows.Close()
		excluded++
	}

	c.JSON(http.StatusCreated, gin.H{"queued": queued, "learners": excluded})
}

// MatchReconciliation links an unmatched M-Pesa transaction to an invoice.
func (h *Handler) MatchReconciliation(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	transactionID := c.Param("txn_id")
	var req struct {
		InvoiceID string         `json:"invoice_id" binding:"required"`
		LearnerID string         `json:"learner_id"`
		Amount    money.Decimal  `json:"amount"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	var transactionAmountStr, billRef, status string
	// Lock the transaction row so two concurrent match requests cannot both
	// pass the status check and create duplicate payments for the same money.
	err := tx.QueryRow(
		`SELECT amount::text, COALESCE(bill_ref, ''), status FROM mpesa_transactions
		 WHERE trans_id = $1 AND tenant_id = $2 FOR UPDATE`,
		transactionID, tenantID).Scan(&transactionAmountStr, &billRef, &status)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Transaction not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if status == "MATCHED" {
		validation.Conflict(c, "Transaction is already matched")
		return
	}

	// The learner is resolved from the bill reference (admission number),
	// never from the phone number. A bill reference may carry a votehead, e.g.
	// "1024/TUITION"; the account part finds the learner and the code tells the
	// planner where to land it.
	accountRef, voteheadHint := ResolveReferenceHint(c.Request.Context(), tx, tenantID, billRef)
	learnerID := req.LearnerID
	if learnerID == "" && accountRef != "" {
		_ = tx.QueryRow(
			`SELECT learner_id FROM learners WHERE tenant_id = $1 AND admission_number = $2`,
			tenantID, accountRef).Scan(&learnerID)
	}
	if learnerID == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "learner_id", Code: "REQUIRED", Message: "'learner_id' is required when the transaction has no bill reference"},
		})
		return
	}

	amount := req.Amount
	if amount.IsZero() {
		amount = money.New(transactionAmountStr)
	}
	if !amount.IsPositive() {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount", Code: "INVALID_VALUE", Message: "amount must be greater than zero"},
		})
		return
	}

	// Lock invoice and validate tenant/learner ownership before allocating.
	var invLearnerID string
	var outstandingStr string
	err = tx.QueryRow(
		`SELECT learner_id, amount_outstanding::text FROM invoices WHERE invoice_id = $1 AND tenant_id = $2 FOR UPDATE`,
		req.InvoiceID, tenantID).Scan(&invLearnerID, &outstandingStr)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Invoice not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if learnerID != "" && invLearnerID != learnerID {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "learner_id", Code: "INVALID_VALUE", Message: "invoice does not belong to learner"},
		})
		return
	}
	if learnerID == "" {
		learnerID = invLearnerID
	}
	outstanding := money.New(outstandingStr)
	if amount.GreaterThan(outstanding) {
		amount = outstanding
	}
	if !amount.IsPositive() {
		validation.Conflict(c, "Invoice has no outstanding balance")
		return
	}

	// Record the payment and allocate it to the invoice.
	var paymentID string
	err = tx.QueryRow(
		`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, status, mpesa_trans_id, recorded_by)
		 VALUES ($1, $2, $3, 'MPESA', $4::numeric, 'COMPLETED', $5, $6) RETURNING payment_id`,
		tenantID, "MPESA-"+shortID(transactionID), learnerID, amount.StringFixed(2), transactionID, nullableString(userID)).Scan(&paymentID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	// Settle the invoice's lines rather than its opaque total, and park any
	// excess the clamp could not place as a credit.
	receiptAmount := money.New(fmt.Sprintf("%.2f", amount))
	if _, err := ApplyReceipt(c.Request.Context(), tx, ReceiptApplication{
		TenantID:      tenantID,
		UserID:        userID,
		PaymentID:     paymentID,
		LearnerID:     learnerID,
		Amount:        receiptAmount,
		HintVotehead:  voteheadHint,
		OnlyInvoiceID: req.InvoiceID,
		Rule:          AllocationPriority,
		Reference:     "MPESA-" + shortID(transactionID),
	}); err != nil {
		validation.DBError(c, err)
		return
	}

	res, err := tx.Exec(
		`UPDATE mpesa_transactions SET status = 'MATCHED', updated_at = now() WHERE trans_id = $1 AND tenant_id = $2`,
		transactionID, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := res.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Transaction not found")
		return
	}

	if err := summary.RefreshLearnerFeeBalance(tx, tenantID, learnerID); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{"payment_id": paymentID, "transaction_id": transactionID, "status": "MATCHED"})
}

// FlagRefundForReconciliation marks a transaction for a refund.
func (h *Handler) FlagRefundForReconciliation(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	transactionID := c.Param("txn_id")
	var req struct {
		Reason string `json:"reason" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	var billRef, msisdn, amountStr, status string
	// Lock the transaction so two clerks cannot flag the same money twice.
	err := tx.QueryRow(
		`SELECT COALESCE(bill_ref, ''), COALESCE(msisdn_masked, ''), amount::text, status
		   FROM mpesa_transactions
		  WHERE trans_id = $1 AND tenant_id = $2 FOR UPDATE`,
		transactionID, tenantID).Scan(&billRef, &msisdn, &amountStr, &status)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Transaction not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if status == "REFUND_FLAGGED" {
		validation.Conflict(c, "Transaction is already flagged for a refund")
		return
	}

	amount := money.New(amountStr)

	// Find or create the receipt for this transaction. If no receipt exists yet,
	// record the whole amount as a fee-in-advance credit (with its journal)
	// instead of settling invoices, so the credit can back the refund.
	var paymentID string
	err = tx.QueryRow(
		`SELECT payment_id FROM payments WHERE tenant_id = $1 AND mpesa_trans_id = $2 LIMIT 1`,
		tenantID, transactionID).Scan(&paymentID)
	if err == sql.ErrNoRows {
		accountRef, _ := ResolveReferenceHint(c.Request.Context(), tx, tenantID, billRef)
		resolvedLearner := ""
		if accountRef != "" {
			_ = tx.QueryRow(
				`SELECT learner_id FROM learners WHERE tenant_id = $1 AND admission_number = $2`,
				tenantID, accountRef).Scan(&resolvedLearner)
		}
		if resolvedLearner == "" {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "learner_id", Code: "REQUIRED", Message: "the transaction has no bill reference; provide 'learner_id'"},
			})
			return
		}
		err = tx.QueryRow(
			`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, status, mpesa_trans_id, recorded_by)
			 VALUES ($1, $2, $3, 'MPESA', $4::numeric, 'COMPLETED', $5, $6) RETURNING payment_id`,
			tenantID, "MPESA-"+shortID(transactionID), resolvedLearner, amount.StringFixed(2), transactionID,
			nullableString(userID)).Scan(&paymentID)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		if _, err := ApplyReceipt(c.Request.Context(), tx, ReceiptApplication{
			TenantID:     tenantID,
			UserID:       userID,
			PaymentID:    paymentID,
			LearnerID:    resolvedLearner,
			Amount:       amount,
			HoldAsCredit: true,
			Rule:         AllocationPriority,
			Reference:    "MPESA-" + shortID(transactionID),
		}); err != nil {
			validation.DBError(c, err)
			return
		}
	} else if err != nil {
		validation.DBError(c, err)
		return
	}

	// The refund workflow reserves and pays out a learner credit, so locate the
	// unapplied credit that this receipt created. Fully allocated receipts must
	// be reversed or adjusted instead of refunded.
	var creditID, creditAmount, applied, refunded, reserved string
	err = tx.QueryRow(
		`SELECT c.credit_id::text, c.amount::text, c.applied_amount::text, c.refunded_amount::text,
		        COALESCE((SELECT SUM(r.amount) FROM refunds r
		                   WHERE r.tenant_id = c.tenant_id AND r.credit_id = c.credit_id
		                     AND r.status IN ('PENDING', 'APPROVED')), 0)::text
		   FROM credits c
		  WHERE c.tenant_id = $1 AND c.source_payment_id = $2::uuid
		    AND c.status IN ('UNAPPLIED', 'PARTIALLY_APPLIED')
		  ORDER BY c.created_at LIMIT 1 FOR UPDATE`,
		tenantID, paymentID).Scan(&creditID, &creditAmount, &applied, &refunded, &reserved)
	if err == sql.ErrNoRows {
		validation.Conflict(c, "This transaction has no unapplied credit to refund; reverse the receipt or raise an adjustment instead")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	available := money.New(creditAmount).Sub(money.New(applied)).Sub(money.New(refunded)).Sub(money.New(reserved))
	if available.IsNegative() {
		available = money.Zero()
	}
	if amount.GreaterThan(available) {
		validation.Conflict(c, fmt.Sprintf("Only KES %s of this transaction is unapplied credit; refund that amount from the refunds page or reverse the receipt", available.StringFixed(2)))
		return
	}

	destination := strings.TrimSpace(msisdn)
	if destination == "" {
		destination = "M-Pesa " + transactionID
	}
	refund, err := h.service.CreateRefund(c.Request.Context(), tenantID, userID, Refund{
		CreditID:    creditID,
		Amount:      amount,
		Reason:      req.Reason,
		Method:      "MPESA",
		Destination: destination,
	})
	if err != nil {
		writeRefundError(c, err)
		return
	}

	if _, err := tx.Exec(
		`UPDATE mpesa_transactions SET status = 'REFUND_FLAGGED', updated_at = now() WHERE trans_id = $1 AND tenant_id = $2`,
		transactionID, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusCreated, gin.H{"refund_id": refund.RefundID, "transaction_id": transactionID, "status": "PENDING"})
}

// LearnerStatement returns everything owed and paid for one learner.
func (h *Handler) LearnerStatement(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	learnerID := c.Param("learner_id")
	tenantID := c.GetString("tenant_id")

	var learnerName, admissionNo string
	err := tx.QueryRow(
		`SELECT first_name || ' ' || last_name, admission_number FROM learners WHERE learner_id = $1 AND tenant_id = $2`,
		learnerID, tenantID).Scan(&learnerName, &admissionNo)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "Learner not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}

	invoices := make([]gin.H, 0)
	rows, err := tx.Query(
		`SELECT invoice_id, invoice_number, status, total_amount, amount_paid, amount_outstanding, due_date
		 FROM invoices WHERE tenant_id = $1 AND learner_id = $2 ORDER BY issue_date DESC`, tenantID, learnerID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	totalOutstanding := money.Zero()
	for rows.Next() {
		var id, number, status string
		var totalStr, paidStr, outstandingStr string
		var dueDate sql.NullString
		if err := rows.Scan(&id, &number, &status, &totalStr, &paidStr, &outstandingStr, &dueDate); err != nil {
			rows.Close()
			validation.DBError(c, err)
			return
		}
		total := money.New(totalStr)
		paid := money.New(paidStr)
		outstanding := money.New(outstandingStr)
		totalOutstanding = totalOutstanding.Add(outstanding)
		invoices = append(invoices, gin.H{
			"invoice_id": id, "invoice_number": number, "status": status,
			"total_amount": total.StringFixed(2), "amount_paid": paid.StringFixed(2), "amount_outstanding": outstanding.StringFixed(2),
			"due_date": dueDate.String,
		})
	}
	rows.Close()

	payments := make([]gin.H, 0)
	rows, err = tx.Query(
		`SELECT payment_id, payment_reference, source, amount, status, received_at
		 FROM payments WHERE tenant_id = $1 AND learner_id = $2 ORDER BY received_at DESC LIMIT 50`, tenantID, learnerID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	for rows.Next() {
		var id, reference, source, status, receivedAt string
		var amountStr string
		if err := rows.Scan(&id, &reference, &source, &amountStr, &status, &receivedAt); err != nil {
			rows.Close()
			validation.DBError(c, err)
			return
		}
		amount := money.New(amountStr)
		payments = append(payments, gin.H{
			"payment_id": id, "payment_reference": reference, "source": source,
			"amount": amount.StringFixed(2), "status": status, "received_at": receivedAt,
		})
	}
	rows.Close()

	adjustments := make([]gin.H, 0)
	rows, err = tx.Query(
		`SELECT a.adjustment_id, a.adjustment_type, a.amount, a.reason, a.created_at
		 FROM adjustments a JOIN invoices i ON i.invoice_id = a.invoice_id
		 WHERE a.tenant_id = $1 AND i.learner_id = $2 ORDER BY a.created_at DESC`, tenantID, learnerID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	for rows.Next() {
		var id, adjType, reason, createdAt string
		var amountStr string
		if err := rows.Scan(&id, &adjType, &amountStr, &reason, &createdAt); err != nil {
			rows.Close()
			validation.DBError(c, err)
			return
		}
		amount := money.New(amountStr)
		adjustments = append(adjustments, gin.H{
			"adjustment_id": id, "adjustment_type": adjType, "amount": amount.StringFixed(2),
			"reason": reason, "created_at": createdAt,
		})
	}
	rows.Close()

	c.JSON(http.StatusOK, gin.H{
		"learner_id":        learnerID,
		"learner_name":      learnerName,
		"admission_number":  admissionNo,
		"invoices":          invoices,
		"payments":          payments,
		"adjustments":       adjustments,
		"total_outstanding": totalOutstanding.StringFixed(2),
	})
}

// FinanceDashboard returns the tiles the bursar dashboard shows.
func (h *Handler) FinanceDashboard(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")

	var collected, outstanding money.Decimal
	var invoiceCount, unmatched int
	// A failed read must not render as a zero tile: "nothing collected" and
	// "we could not find out" mean very different things on a bursar's dashboard.
	// money.Decimal scans NUMERIC directly, so no float64 round-trip here.
	for _, stat := range []struct {
		query string
		dest  any
	}{
		{`SELECT COALESCE(SUM(amount_paid), 0) FROM invoices WHERE tenant_id = $1`, &collected},
		{`SELECT COALESCE(SUM(amount_outstanding), 0) FROM invoices WHERE tenant_id = $1`, &outstanding},
		{`SELECT COUNT(*) FROM invoices WHERE tenant_id = $1`, &invoiceCount},
		{`SELECT COUNT(*) FROM mpesa_transactions WHERE tenant_id = $1 AND status = 'UNMATCHED'`, &unmatched},
	} {
		if err := tx.QueryRow(stat.query, tenantID).Scan(stat.dest); err != nil {
			validation.DBError(c, err)
			return
		}
	}

	byGrade := make([]gin.H, 0)
	rows, err := tx.Query(
		`SELECT COALESCE(g.grade_label, 'Unassigned'),
			COALESCE(SUM(i.total_amount)::text, '0'),
			COALESCE(SUM(i.amount_paid)::text, '0'),
			COALESCE(SUM(i.amount_outstanding)::text, '0')
		 FROM invoices i
		 LEFT JOIN learners l ON l.learner_id = i.learner_id
		 LEFT JOIN enrolments e ON e.learner_id = l.learner_id AND e.status = 'ACTIVE'
		 LEFT JOIN class_groups cg ON cg.class_group_id = e.class_group_id
		 LEFT JOIN grades g ON g.grade_id = cg.grade_id
		 WHERE i.tenant_id = $1 GROUP BY g.grade_label ORDER BY g.grade_label`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var label string
		var totalStr, paidStr, outStr string
		if err := rows.Scan(&label, &totalStr, &paidStr, &outStr); err != nil {
			validation.DBError(c, err)
			return
		}
		byGrade = append(byGrade, gin.H{
			"grade_label": label, "total_amount": money.New(totalStr).StringFixed(2),
			"amount_paid": money.New(paidStr).StringFixed(2), "amount_outstanding": money.New(outStr).StringFixed(2),
		})
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusOK, gin.H{
		"collected":       collected.StringFixed(2),
		"outstanding":     outstanding.StringFixed(2),
		"invoice_count":   invoiceCount,
		"unmatched_count": unmatched,
		"collection_rate": collectionRate(collected, outstanding),
		"by_grade":        byGrade,
	})
}

func collectionRate(collected, outstanding money.Decimal) string {
	total := collected.Add(outstanding)
	if total.IsZero() {
		return "0.00"
	}
	return collected.DivRound(total, 4).Mul(money.New(100)).StringFixed(2)
}

// CapitationSummary totals the capitation receipts received by the school.
func (h *Handler) CapitationSummary(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(
		`SELECT receipt_number, capitation_period, learner_count, amount_per_learner, total_amount, status, received_at
		 FROM capitation_receipts WHERE tenant_id = $1 ORDER BY capitation_period DESC`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type receipt struct {
		ReceiptNumber    string         `json:"receipt_number"`
		Period           string         `json:"capitation_period"`
		LearnerCount     int            `json:"learner_count"`
		AmountPerLearner money.Decimal  `json:"amount_per_learner"`
		TotalAmount      money.Decimal  `json:"total_amount"`
		Status           string         `json:"status"`
		ReceivedAt       string         `json:"received_at"`
	}
	receipts := make([]receipt, 0)
	total := money.Zero()
	for rows.Next() {
		var r receipt
		var receivedAt, amountPerLearnerStr, totalAmountStr sql.NullString
		if err := rows.Scan(&r.ReceiptNumber, &r.Period, &r.LearnerCount, &amountPerLearnerStr,
			&totalAmountStr, &r.Status, &receivedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		r.AmountPerLearner = money.New(amountPerLearnerStr.String)
		r.TotalAmount = money.New(totalAmountStr.String)
		r.ReceivedAt = receivedAt.String
		total = total.Add(r.TotalAmount)
		receipts = append(receipts, r)
	}
	c.JSON(http.StatusOK, gin.H{"receipts": receipts, "total_received": total.StringFixed(2)})
}

// CreateCapitationReceipt records a capitation grant received.
func (h *Handler) CreateCapitationReceipt(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	var req struct {
		ReceiptNumber    string         `json:"receipt_number" binding:"required"`
		CapitationPeriod string         `json:"capitation_period" binding:"required"`
		LearnerCount     int            `json:"learner_count"`
		AmountPerLearner money.Decimal  `json:"amount_per_learner"`
		ReceivedAt       string         `json:"received_at"`
		Reference        string         `json:"reference"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	if req.LearnerCount < 0 || req.AmountPerLearner.IsNegative() {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount_per_learner", Code: "OUT_OF_RANGE", Message: "learner_count and amount_per_learner must not be negative"},
		})
		return
	}
	total := money.New(req.LearnerCount).Mul(req.AmountPerLearner)
	if !total.IsPositive() {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "total_amount", Code: "REQUIRED", Message: "capitation receipt total must be greater than zero"},
		})
		return
	}
	var receiptID string
	err := tx.QueryRow(
		`INSERT INTO capitation_receipts
		 (tenant_id, receipt_number, capitation_period, learner_count, amount_per_learner, total_amount, received_at, reference, created_by)
		 VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7, $8, $9) RETURNING receipt_id`,
		tenantID, req.ReceiptNumber, req.CapitationPeriod, req.LearnerCount,
		req.AmountPerLearner.StringFixed(2), total.StringFixed(2), nullableString(req.ReceivedAt), nullableString(req.Reference),
		nullableString(userID)).Scan(&receiptID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	// Post the grant once: debit bank, credit capitation income. The receipt id
	// makes a retried write idempotent.
	if err := postCapitationJournal(c.Request.Context(), tx, tenantID, userID, receiptID, req.ReceiptNumber, total); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"receipt_id": receiptID, "total_amount": total.StringFixed(2)})
}

// STKStatus reports the state of an STK push.
func (h *Handler) STKStatus(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	stkID := c.Param("id")
	tenantID := c.GetString("tenant_id")
	var status, checkoutRequestID string
	var callbackPayload []byte
	err := tx.QueryRow(
		`SELECT status, checkout_request_id, callback_payload FROM mpesa_stk_requests WHERE stk_id = $1 AND tenant_id = $2`,
		stkID, tenantID).Scan(&status, &checkoutRequestID, &callbackPayload)
	if err == sql.ErrNoRows {
		validation.NotFound(c, "STK request not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"stk_id": stkID, "status": status, "checkout_request_id": checkoutRequestID,
	})
}

// How long a payment waits for another transaction to finish settling the same
// invoice before giving up. A var so tests can shorten it; the bound matters
// because a stalled transaction would otherwise hold the clerk's request open.
var paymentLockTimeoutMS = 3000

// isLockTimeout reports whether the statement was cancelled by lock_timeout —
// the invoice is being settled by someone else right now, which is a "try again",
// not a database failure.
func isLockTimeout(err error) bool {
	// 55P03 is lock_not_available, the SQLSTATE lock_timeout raises. Both drivers
	// in the tree can surface it, so both error types are checked.
	var pqErr *pq.Error
	if errors.As(err, &pqErr) {
		return pqErr.Code == "55P03"
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return pgErr.Code == "55P03"
	}
	return false
}

// RecordPayment handles the bursar's manual cash/bank receipt. The
// idempotency key makes a double submit harmless.
func (h *Handler) RecordPayment(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	var req struct {
		PaymentReference string         `json:"payment_reference"`
		LearnerID        string         `json:"learner_id" binding:"required"`
		Source           string         `json:"source" binding:"required"`
		Amount           money.Decimal  `json:"amount" binding:"required"`
		InvoiceID        string         `json:"invoice_id"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	source := strings.ToUpper(strings.TrimSpace(req.Source))
	switch source {
	case "CASH", "BANK", "CHEQUE", "CREDIT", "MPESA":
	default:
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "source", Code: "INVALID_VALUE", Message: "'source' must be CASH, BANK, CHEQUE, CREDIT or MPESA"},
		})
		return
	}
	reference := strings.TrimSpace(req.PaymentReference)
	tenantID := c.GetString("tenant_id")
	_, methodActive, methodNeedsRef, methodErr := activePaymentMethod(tx, tenantID, source)
	if methodErr != nil {
		validation.DBError(c, methodErr)
		return
	}
	if !methodActive {
		c.JSON(http.StatusConflict, gin.H{
			"code":    "PAYMENT_METHOD_DISABLED",
			"message": "This payment method is switched off in finance settings",
		})
		return
	}
	if methodNeedsRef && reference == "" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "payment_reference", Code: "REQUIRED", Message: "this payment method requires a reference"},
		})
		return
	}
	if reference == "" {
		reference = fmt.Sprintf("PAY-%s-%s", time.Now().Format("20060102"), strings.ToUpper(uuid.NewString()[:8]))
	}
	if !req.Amount.IsPositive() {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "amount", Code: "OUT_OF_RANGE", Message: "'amount' must be at least 0.01"},
		})
		return
	}

	paymentAmount := req.Amount
	userID := c.GetString("user_id")
	idempotencyKey := c.GetHeader("Idempotency-Key")
	if idempotencyKey == "" {
		idempotencyKey = reference
	}
	// The unique index on idempotency_key spans the whole table, so the
	// tenant has to be part of the key.
	idempotencyKey = tenantID + ":" + idempotencyKey

	// Replay protection: the same key returns the original payment, including the
	// receipt number it was given, so the clerk can print the same receipt again.
	var existingID, existingReceipt string
	err := tx.QueryRow(
		`SELECT p.payment_id, COALESCE(l.receipt_number, '')
		   FROM payments p
		   LEFT JOIN payment_ledger l ON l.payment_id = p.payment_id AND l.tenant_id = p.tenant_id
		  WHERE p.tenant_id = $1 AND p.idempotency_key = $2`,
		tenantID, idempotencyKey).Scan(&existingID, &existingReceipt)
	if err == nil {
		c.JSON(http.StatusOK, gin.H{
			"payment_id":        existingID,
			"receipt_number":    existingReceipt,
			"idempotent_replay": true,
		})
		return
	}
	if !errors.Is(err, sql.ErrNoRows) {
		// A failed read cannot be read as "not replayed": that would record the same
		// payment twice.
		validation.DBError(c, err)
		return
	}

	var paymentID string
	err = tx.QueryRow(
		`INSERT INTO payments (tenant_id, payment_reference, learner_id, source, amount, status, recorded_by, idempotency_key)
		 VALUES ($1, $2, $3, $4, $5::numeric, 'COMPLETED', $6, $7) RETURNING payment_id`,
		tenantID, reference, req.LearnerID, source, paymentAmount.StringFixed(2),
		nullableString(userID), idempotencyKey).Scan(&paymentID)
	if err != nil {
		validation.DBError(c, err)
		return
	}

	// Spread the receipt over the learner's open lines: oldest term first, with
	// anything beyond the debt parked as an unapplied credit. A bursar who picked
	// one invoice restricts the spread to that invoice. Bound the wait for a
	// locked invoice.
	if _, err := tx.Exec(`SELECT set_config('lock_timeout', $1, true)`,
		fmt.Sprintf("%dms", paymentLockTimeoutMS)); err != nil {
		validation.DBError(c, err)
		return
	}
	outcome, allocErr := ApplyReceipt(c.Request.Context(), tx, ReceiptApplication{
		TenantID:      tenantID,
		UserID:        userID,
		PaymentID:     paymentID,
		LearnerID:     req.LearnerID,
		Amount:        paymentAmount,
		OnlyInvoiceID: req.InvoiceID,
		Rule:          AllocationPriority,
		Reference:     reference,
		SkipLedger:    true,
	})
	if allocErr != nil {
		if isLockTimeout(allocErr) {
			invoiceBusy(c)
			return
		}
		validation.DBError(c, allocErr)
		return
	}
	allocationInvoice := ""
	if len(outcome.InvoiceIDs) > 0 {
		allocationInvoice = outcome.InvoiceIDs[0]
	}
	allocatedAmount := outcome.Allocated
	overpayment := outcome.Prepayment

	// Issue the receipt number and write the immutable ledger row in this same
	// transaction: a payment with no receipt number cannot be reconciled, and a
	// number without a ledger row could be issued twice.
	receiptNumber, err := issueReceiptNumber(tx, tenantID, time.Now().Format("2006"))
	if err != nil {
		validation.DBError(c, err)
		return
	}
	balanceAfter, err := learnerOutstanding(tx, tenantID, req.LearnerID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	balanceBefore := balanceAfter.Add(allocatedAmount)
	ledgerActor := userID
	if strings.TrimSpace(ledgerActor) == "" {
		ledgerActor = "SYSTEM"
	}
	if _, err := tx.Exec(
		`INSERT INTO payment_ledger (tenant_id, payment_id, receipt_number, student_id, invoice_id,
			amount, balance_before, balance_after, allocated_by)
		 VALUES ($1, $2, $3, $4, NULLIF($5, '')::uuid, $6::numeric, $7::numeric, $8::numeric, $9)`,
		tenantID, paymentID, receiptNumber, req.LearnerID, allocationInvoice,
		paymentAmount.StringFixed(2), balanceBefore.StringFixed(2), balanceAfter.StringFixed(2), ledgerActor); err != nil {
		validation.DBError(c, err)
		return
	}

	// Best-effort receipt notification to primary payer guardian (idempotent).
	idem := "payment-receipt:" + tenantID + ":" + paymentID
	msg := fmt.Sprintf("Payment received: KES %s (Ref %s). Thank you.", paymentAmount.StringFixed(2), reference)
	// Best-effort notification, but inside the payment's transaction: a failure has
	// to be reported rather than left to abort the commit with no explanation.
	if _, err := tx.Exec(`
		INSERT INTO outbound_messages (tenant_id, recipient_type, recipient_id, channel, recipient_address, body_text, status, idempotency_key)
		SELECT $1, 'GUARDIAN', g.guardian_id, 'SMS',
		       COALESCE(NULLIF(g.phone_number,''), NULLIF(u.phone_number,'')),
		       $2, 'QUEUED', $4::varchar
		  FROM learner_guardians lg
		  JOIN guardians g ON g.guardian_id = lg.guardian_id AND g.tenant_id = $1
		  LEFT JOIN users u ON u.user_id = g.user_id
		 WHERE lg.learner_id = $3
		   AND COALESCE(NULLIF(g.phone_number,''), NULLIF(u.phone_number,'')) IS NOT NULL
		   AND NOT EXISTS (
		     SELECT 1 FROM outbound_messages om
		      WHERE om.tenant_id = $1 AND om.channel = 'SMS'
		        AND (om.idempotency_key = $4::varchar OR (om.body_text = $2 AND om.recipient_address = COALESCE(NULLIF(g.phone_number,''), NULLIF(u.phone_number,''))))
		   )
		  ORDER BY lg.is_primary_payer DESC NULLS LAST, lg.created_at
		  LIMIT 1
		ON CONFLICT (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
		tenantID, msg, req.LearnerID, idem,
	); err != nil {
		validation.DBError(c, err)
		return
	}

	if err := summary.RefreshLearnerFeeBalance(tx, tenantID, req.LearnerID); err != nil {
		validation.DBError(c, err)
		return
	}

	c.JSON(http.StatusCreated, gin.H{
		"payment_id":       paymentID,
		"receipt_number":   receiptNumber,
		"invoice_id":       allocationInvoice,
		"invoice_ids":      outcome.InvoiceIDs,
		"allocated_amount": allocatedAmount.StringFixed(2),
		"overpayment":      overpayment.StringFixed(2),
		"prepayment":       overpayment.StringFixed(2),
	})
}

// ReversePayment voids one receipt. Negative allocations point at the rows they
// reverse and each invoice walks back down the state machine; nothing is
// deleted, and a receipt whose prepayment was already spent is refused with a
// message the bursar can act on.
func (h *Handler) ReversePayment(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	paymentID := c.Param("payment_id")
	var req struct {
		Reason string `json:"reason" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if err := ReverseReceipt(c.Request.Context(), tx, c.GetString("tenant_id"), c.GetString("user_id"), paymentID, req.Reason); err != nil {
		validation.Conflict(c, err.Error())
		return
	}
	c.JSON(http.StatusOK, gin.H{"payment_id": paymentID, "status": "REVERSED"})
}

// invoiceBusy tells the clerk the payment was not recorded because another
// transaction is mid-settlement on the same invoice, so they can retry rather
// than assume the money went through.
func invoiceBusy(c *gin.Context) {
	c.JSON(http.StatusConflict, gin.H{
		"code":    "INVOICE_BUSY",
		"message": "Another payment is being applied to this invoice. Try again in a moment.",
	})
}

// ---------- helpers ----------

// issueReceiptNumber consumes the tenant's sequence for the period under a row
// lock and returns the number it issued. receipt_sequences.last_number is the
// only counter (there is no serial and payments has no receipt column), so this
// and the ledger write must share the payment's transaction: a rollback gives
// the number back, and no two payments can read the same last_number.
func issueReceiptNumber(tx *sqlx.Tx, tenantID, period string) (string, error) {
	if _, err := tx.Exec(
		`INSERT INTO receipt_sequences (tenant_id, prefix, last_number, reset_frequency, current_period)
		 VALUES ($1, 'RCP', 0, 'YEARLY', $2)
		 ON CONFLICT (tenant_id, current_period) DO NOTHING`, tenantID, period); err != nil {
		return "", err
	}
	var prefix string
	var last int
	if err := tx.QueryRow(
		`UPDATE receipt_sequences
		    SET last_number = last_number + 1, updated_at = now()
		  WHERE tenant_id = $1 AND current_period = $2
		  RETURNING prefix, last_number`, tenantID, period).Scan(&prefix, &last); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%s-%06d", prefix, period, last), nil
}

// learnerOutstanding is the sum the learner still owes across their invoices.
func learnerOutstanding(tx *sqlx.Tx, tenantID, learnerID string) (money.Decimal, error) {
	var raw string
	if err := tx.QueryRow(
		`SELECT COALESCE(SUM(amount_outstanding), 0)::text
		   FROM invoices WHERE tenant_id = $1 AND learner_id = $2`,
		tenantID, learnerID).Scan(&raw); err != nil {
		return money.Zero(), err
	}
	return money.New(raw), nil
}

func nullableString(s string) interface{} {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}

// shortID trims a uuid to a short, human-friendly reference fragment.
func shortID(id string) string {
	clean := strings.ReplaceAll(id, "-", "")
	if len(clean) > 8 {
		return clean[:8]
	}
	return clean
}
