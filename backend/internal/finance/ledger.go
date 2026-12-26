package finance

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/ledger"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// LedgerAccount is one row of the school chart of accounts with its current
// net balance (debit minus credit).
type LedgerAccount struct {
	ID       string        `json:"id"`
	Code     string        `json:"code"`
	Name     string        `json:"name"`
	Type     string        `json:"type"`
	IsActive bool          `json:"is_active"`
	Balance  money.Decimal `json:"balance"`
}

// ListLedgerAccounts handles GET /finance/ledger/accounts. It first makes sure
// every baseline school account exists for this tenant.
func (h *Handler) ListLedgerAccounts(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	if err := ledger.EnsureBaseline(c.Request.Context(), tx, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}
	rows, err := tx.QueryContext(c.Request.Context(),
		`SELECT la.id::text, la.code, la.name, la.type, la.is_active,
		        COALESCE(SUM(jl.debit - jl.credit), 0)::text
		   FROM ledger_accounts la
		   LEFT JOIN journal_lines jl ON jl.account_id = la.id AND jl.tenant_id = la.tenant_id
		  WHERE la.tenant_id = $1
		  GROUP BY la.id, la.code, la.name, la.type, la.is_active
		  ORDER BY la.code`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	accounts := make([]LedgerAccount, 0)
	for rows.Next() {
		var a LedgerAccount
		var balance string
		if err := rows.Scan(&a.ID, &a.Code, &a.Name, &a.Type, &a.IsActive, &balance); err != nil {
			validation.DBError(c, err)
			return
		}
		a.Balance = money.New(balance)
		accounts = append(accounts, a)
	}
	c.JSON(http.StatusOK, accounts)
}

// CreateLedgerAccount handles POST /finance/ledger/accounts for a custom
// account (for example a new donor or project account).
func (h *Handler) CreateLedgerAccount(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	var req struct {
		Code string `json:"code" binding:"required"`
		Name string `json:"name" binding:"required"`
		Type string `json:"type" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	code := strings.ToUpper(strings.TrimSpace(req.Code))
	name := strings.TrimSpace(req.Name)
	accountType := strings.ToUpper(strings.TrimSpace(req.Type))
	if code == "" || len(code) > 40 || strings.ContainsAny(code, " \t\n") {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "code", Code: "INVALID_VALUE", Message: "code must be 1–40 characters with no spaces"},
		})
		return
	}
	switch accountType {
	case "ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE":
	default:
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "type", Code: "INVALID_VALUE", Message: "type must be ASSET, LIABILITY, EQUITY, INCOME or EXPENSE"},
		})
		return
	}
	tenantID := c.GetString("tenant_id")
	var id string
	err := tx.QueryRowContext(c.Request.Context(),
		`INSERT INTO ledger_accounts (tenant_id, code, name, type)
		 VALUES ($1, $2, $3, $4) RETURNING id::text`,
		tenantID, code, name, accountType).Scan(&id)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "duplicate") {
			validation.Conflict(c, "An account with this code already exists")
			return
		}
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"id": id, "code": code, "name": name, "type": accountType})
}

// JournalLineView is one debit or credit line in a journal listing.
type JournalLineView struct {
	AccountID   string        `json:"account_id"`
	AccountCode string        `json:"account_code"`
	AccountName string        `json:"account_name"`
	StudentID   string        `json:"student_id,omitempty"`
	Debit       money.Decimal `json:"debit"`
	Credit      money.Decimal `json:"credit"`
}

// JournalEntryView is one balanced journal entry with its lines.
type JournalEntryView struct {
	EntryID     string            `json:"entry_id"`
	EntryDate   string            `json:"entry_date"`
	SourceType  string            `json:"source_type"`
	SourceID    string            `json:"source_id,omitempty"`
	Memo        string            `json:"memo"`
	CreatedBy   string            `json:"created_by,omitempty"`
	TotalDebit  money.Decimal     `json:"total_debit"`
	TotalCredit money.Decimal     `json:"total_credit"`
	Lines       []JournalLineView `json:"lines"`
}

// ListJournal handles GET /finance/ledger/journal.
func (h *Handler) ListJournal(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	limit, offset := 100, 0
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	if v := c.Query("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			offset = n
		}
	}
	query := `SELECT je.id::text, je.entry_date::text, COALESCE(je.source_type, ''),
	                 COALESCE(je.source_id::text, ''), COALESCE(je.memo, ''),
	                 COALESCE(je.created_by::text, '')
	            FROM journal_entries je
	           WHERE je.tenant_id = $1`
	args := []interface{}{tenantID}
	if accountID := strings.TrimSpace(c.Query("account_id")); accountID != "" {
		query += ` AND EXISTS (SELECT 1 FROM journal_lines jl
		                      WHERE jl.entry_id = je.id AND jl.tenant_id = je.tenant_id
		                        AND jl.account_id = $2::uuid)`
		args = append(args, accountID)
	}
	if from := strings.TrimSpace(c.Query("from")); from != "" {
		query += ` AND je.entry_date >= $` + strconv.Itoa(len(args)+1) + `::date`
		args = append(args, from)
	}
	if to := strings.TrimSpace(c.Query("to")); to != "" {
		query += ` AND je.entry_date < ($` + strconv.Itoa(len(args)+1) + `::date + interval '1 day')`
		args = append(args, to)
	}
	query += ` ORDER BY je.entry_date DESC, je.created_at DESC LIMIT $` + strconv.Itoa(len(args)+1) +
		` OFFSET $` + strconv.Itoa(len(args)+2)
	args = append(args, limit, offset)

	rows, err := tx.QueryContext(c.Request.Context(), query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	entries := make([]JournalEntryView, 0)
	for rows.Next() {
		var e JournalEntryView
		if err := rows.Scan(&e.EntryID, &e.EntryDate, &e.SourceType, &e.SourceID, &e.Memo, &e.CreatedBy); err != nil {
			rows.Close()
			validation.DBError(c, err)
			return
		}
		entries = append(entries, e)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}
	for i := range entries {
		lines, totalDebit, totalCredit, err := loadJournalLines(c.Request.Context(), tx, tenantID, entries[i].EntryID)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		entries[i].Lines = lines
		entries[i].TotalDebit = totalDebit
		entries[i].TotalCredit = totalCredit
	}
	c.JSON(http.StatusOK, entries)
}

func loadJournalLines(ctx context.Context, tx *sqlx.Tx, tenantID, entryID string) ([]JournalLineView, money.Decimal, money.Decimal, error) {
	rows, err := tx.QueryContext(ctx,
		`SELECT la.id::text, la.code, la.name, COALESCE(jl.student_id::text, ''),
		        jl.debit::text, jl.credit::text
		   FROM journal_lines jl
		   JOIN ledger_accounts la ON la.id = jl.account_id AND la.tenant_id = jl.tenant_id
		  WHERE jl.tenant_id = $1 AND jl.entry_id = $2::uuid
		  ORDER BY jl.id`, tenantID, entryID)
	if err != nil {
		return nil, money.Zero(), money.Zero(), err
	}
	defer rows.Close()
	lines := make([]JournalLineView, 0)
	totalDebit := money.Zero()
	totalCredit := money.Zero()
	for rows.Next() {
		var l JournalLineView
		var debit, credit string
		if err := rows.Scan(&l.AccountID, &l.AccountCode, &l.AccountName, &l.StudentID, &debit, &credit); err != nil {
			return nil, money.Zero(), money.Zero(), err
		}
		l.Debit = money.New(debit)
		l.Credit = money.New(credit)
		totalDebit = totalDebit.Add(l.Debit)
		totalCredit = totalCredit.Add(l.Credit)
		lines = append(lines, l)
	}
	return lines, totalDebit, totalCredit, rows.Err()
}

// PostManualJournal handles POST /finance/ledger/journal. A bursar or
// accountant can post a balanced adjustment (for example bank charges or a
// correction) with at least two lines.
func (h *Handler) PostManualJournal(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	var req struct {
		EntryDate string `json:"entry_date"`
		Memo      string `json:"memo" binding:"required"`
		Lines     []struct {
			AccountCode string        `json:"account_code"`
			AccountID   string        `json:"account_id"`
			StudentID   string        `json:"student_id"`
			Debit       money.Decimal `json:"debit"`
			Credit      money.Decimal `json:"credit"`
		} `json:"lines" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	tenantID := c.GetString("tenant_id")
	if err := ledger.EnsureBaseline(c.Request.Context(), tx, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}
	lines := make([]ledger.Line, 0, len(req.Lines))
	totalDebit := money.Zero()
	for _, l := range req.Lines {
		totalDebit = totalDebit.Add(l.Debit)
		code := strings.ToUpper(strings.TrimSpace(l.AccountCode))
		if code == "" && l.AccountID != "" {
			if err := tx.QueryRowContext(c.Request.Context(),
				`SELECT code FROM ledger_accounts WHERE tenant_id = $1 AND id::text = $2`,
				tenantID, l.AccountID).Scan(&code); err != nil {
				validation.BadRequest(c, "Invalid request", []validation.FieldError{
					{Field: "lines", Code: "INVALID_VALUE", Message: "unknown account id"},
				})
				return
			}
		}
		lines = append(lines, ledger.Line{
			AccountCode: code,
			StudentID:   l.StudentID,
			Debit:       l.Debit,
			Credit:      l.Credit,
		})
	}
	entryDate := time.Now()
	if strings.TrimSpace(req.EntryDate) != "" {
		parsed, err := time.Parse("2006-01-02", strings.TrimSpace(req.EntryDate))
		if err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "entry_date", Code: "INVALID_VALUE", Message: "use YYYY-MM-DD"},
			})
			return
		}
		entryDate = parsed
	}
	entryID, err := ledger.Post(c.Request.Context(), tx, tenantID, ledger.Entry{
		Date:       entryDate,
		SourceType: "MANUAL",
		Memo:       strings.TrimSpace(req.Memo),
		CreatedBy:  c.GetString("user_id"),
		Lines:      lines,
	})
	if err != nil {
		validation.BadRequest(c, err.Error(), nil)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"entry_id": entryID, "total_debit": totalDebit.StringFixed(2)})
}

// TrialBalanceAccount is one account row in the trial balance.
type TrialBalanceAccount struct {
	Code        string        `json:"code"`
	Name        string        `json:"name"`
	Type        string        `json:"type"`
	TotalDebit  money.Decimal `json:"total_debit"`
	TotalCredit money.Decimal `json:"total_credit"`
	Balance     money.Decimal `json:"balance"`
}

// GetTrialBalance handles GET /finance/ledger/trial-balance.
func (h *Handler) GetTrialBalance(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.QueryContext(c.Request.Context(),
		`SELECT la.code, la.name, la.type,
		        COALESCE(SUM(jl.debit), 0)::text, COALESCE(SUM(jl.credit), 0)::text
		   FROM ledger_accounts la
		   LEFT JOIN journal_lines jl ON jl.account_id = la.id AND jl.tenant_id = la.tenant_id
		  WHERE la.tenant_id = $1
		  GROUP BY la.code, la.name, la.type
		 ORDER BY la.code`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	accounts := make([]TrialBalanceAccount, 0)
	totalDebit := money.Zero()
	totalCredit := money.Zero()
	for rows.Next() {
		var a TrialBalanceAccount
		var d, cr string
		if err := rows.Scan(&a.Code, &a.Name, &a.Type, &d, &cr); err != nil {
			validation.DBError(c, err)
			return
		}
		a.TotalDebit = money.New(d)
		a.TotalCredit = money.New(cr)
		a.Balance = a.TotalDebit.Sub(a.TotalCredit)
		totalDebit = totalDebit.Add(a.TotalDebit)
		totalCredit = totalCredit.Add(a.TotalCredit)
		accounts = append(accounts, a)
	}
	c.JSON(http.StatusOK, gin.H{
		"accounts":     accounts,
		"total_debit":  totalDebit,
		"total_credit": totalCredit,
		"balanced":     totalDebit.StringFixed(2) == totalCredit.StringFixed(2),
	})
}

// VerifyLedger handles GET /finance/ledger/verify. It checks that every
// automatic entry balances and that no journal line lost its entry or account.
func (h *Handler) VerifyLedger(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	var entries, unbalanced, orphanLines int
	if err := tx.QueryRowContext(c.Request.Context(),
		`SELECT COUNT(*) FROM journal_entries WHERE tenant_id = $1`, tenantID).Scan(&entries); err != nil {
		validation.DBError(c, err)
		return
	}
	if err := tx.QueryRowContext(c.Request.Context(),
		`SELECT COUNT(*) FROM (
		   SELECT je.id
		     FROM journal_entries je
		     LEFT JOIN journal_lines jl ON jl.entry_id = je.id AND jl.tenant_id = je.tenant_id
		    WHERE je.tenant_id = $1
		    GROUP BY je.id
		   HAVING COALESCE(SUM(jl.debit), 0) <> COALESCE(SUM(jl.credit), 0)
		       OR COUNT(jl.id) < 2
		 ) bad`, tenantID).Scan(&unbalanced); err != nil {
		validation.DBError(c, err)
		return
	}
	if err := tx.QueryRowContext(c.Request.Context(),
		`SELECT COUNT(*) FROM journal_lines jl
		  WHERE jl.tenant_id = $1
		    AND (NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.id = jl.entry_id AND je.tenant_id = jl.tenant_id)
		         OR NOT EXISTS (SELECT 1 FROM ledger_accounts la WHERE la.id = jl.account_id AND la.tenant_id = jl.tenant_id))`,
		tenantID).Scan(&orphanLines); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"valid":              unbalanced == 0 && orphanLines == 0,
		"entries":            entries,
		"unbalanced_entries": unbalanced,
		"orphan_lines":       orphanLines,
		"depth":              entries,
	})
}
