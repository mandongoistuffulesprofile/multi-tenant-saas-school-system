package ledger

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

// Queryer is the part of *sql.Tx / *sqlx.Tx / *sql.DB that ledger writes need.
type Queryer interface {
	ExecContext(ctx context.Context, query string, args ...interface{}) (sql.Result, error)
	QueryRowContext(ctx context.Context, query string, args ...interface{}) *sql.Row
	QueryContext(ctx context.Context, query string, args ...interface{}) (*sql.Rows, error)
}

// Line is one debit or credit in a journal entry. An account is referenced by
// its code; missing baseline accounts are created on demand.
type Line struct {
	AccountCode string
	StudentID   string
	Debit       money.Decimal
	Credit      money.Decimal
}

// Entry is a balanced double-entry journal.
type Entry struct {
	Date       time.Time
	SourceType string
	SourceID   string
	Memo       string
	CreatedBy  string
	Lines      []Line
}

// EnsureBaseline creates any missing baseline accounts for one school.
// Existing accounts keep their edited names and active flags.
func EnsureBaseline(ctx context.Context, q Queryer, tenantID string) error {
	for _, account := range BaselineChart {
		if _, err := q.ExecContext(ctx,
			`INSERT INTO ledger_accounts (tenant_id, code, name, type)
			 VALUES ($1, $2, $3, $4)
			 ON CONFLICT (tenant_id, code) DO NOTHING`,
			tenantID, account.Code, account.Name, account.Type); err != nil {
			return err
		}
	}
	return nil
}

// AccountType returns the baseline type for a code, or "" when unknown.
func AccountType(code string) string {
	for _, account := range BaselineChart {
		if account.Code == code {
			return account.Type
		}
	}
	return ""
}

// AccountID resolves a tenant account by code.
func AccountID(ctx context.Context, q Queryer, tenantID, code string) (string, error) {
	var id string
	err := q.QueryRowContext(ctx,
		`SELECT id::text FROM ledger_accounts WHERE tenant_id = $1 AND code = $2`,
		tenantID, code).Scan(&id)
	if err == nil {
		return id, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", err
	}
	name := code
	accountType := AccountType(code)
	for _, account := range BaselineChart {
		if account.Code == code {
			name = account.Name
			break
		}
	}
	if accountType == "" {
		return "", fmt.Errorf("ledger has no account %s", code)
	}
	err = q.QueryRowContext(ctx,
		`INSERT INTO ledger_accounts (tenant_id, code, name, type)
		 VALUES ($1, $2, $3, $4)
		 ON CONFLICT (tenant_id, code) DO UPDATE SET name = ledger_accounts.name
		 RETURNING id::text`,
		tenantID, code, name, accountType).Scan(&id)
	return id, err
}

// HasEntry reports whether an automatic entry already exists for a source.
func HasEntry(ctx context.Context, q Queryer, tenantID, sourceType, sourceID string) (bool, error) {
	if !isUUID(sourceID) {
		return false, nil
	}
	var count int
	err := q.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM journal_entries
		  WHERE tenant_id = $1 AND source_type = $2 AND source_id = $3::uuid`,
		tenantID, sourceType, sourceID).Scan(&count)
	return count > 0, err
}

// Post writes one balanced journal entry. Automatic postings pass a source
// type and id; when that source is already posted the call is a no-op, so a
// retried payment or invoice run cannot double-post.
func Post(ctx context.Context, q Queryer, tenantID string, entry Entry) (string, error) {
	if entry.SourceType == "" {
		return "", errors.New("journal entry needs a source type")
	}
	if len(entry.Lines) < 2 {
		return "", errors.New("journal entry needs at least two lines")
	}
	totalDebit := money.Zero()
	totalCredit := money.Zero()
	for i, line := range entry.Lines {
		if line.AccountCode == "" {
			return "", fmt.Errorf("journal line %d has no account", i+1)
		}
		if line.Debit.IsNegative() || line.Credit.IsNegative() {
			return "", fmt.Errorf("journal line %d has a negative amount", i+1)
		}
		if !line.Debit.IsPositive() && !line.Credit.IsPositive() {
			return "", fmt.Errorf("journal line %d has no amount", i+1)
		}
		if line.Debit.IsPositive() && line.Credit.IsPositive() {
			return "", fmt.Errorf("journal line %d has both debit and credit", i+1)
		}
		totalDebit = totalDebit.Add(line.Debit)
		totalCredit = totalCredit.Add(line.Credit)
	}
	if totalDebit.StringFixed(2) != totalCredit.StringFixed(2) {
		return "", fmt.Errorf("journal entry is not balanced: debit %s, credit %s",
			totalDebit.StringFixed(2), totalCredit.StringFixed(2))
	}
	if entry.SourceID != "" && isUUID(entry.SourceID) {
		exists, err := HasEntry(ctx, q, tenantID, entry.SourceType, entry.SourceID)
		if err != nil {
			return "", err
		}
		if exists {
			return "", nil
		}
	}
	date := entry.Date
	if date.IsZero() {
		date = time.Now()
	}
	var entryID string
	if err := q.QueryRowContext(ctx,
		`INSERT INTO journal_entries (tenant_id, entry_date, source_type, source_id, memo, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 RETURNING id::text`,
		tenantID, date, entry.SourceType, nullableUUID(entry.SourceID), nullableText(entry.Memo),
		nullableUUID(entry.CreatedBy)).Scan(&entryID); err != nil {
		return "", err
	}
	for _, line := range entry.Lines {
		accountID, err := AccountID(ctx, q, tenantID, line.AccountCode)
		if err != nil {
			return "", err
		}
		if _, err := q.ExecContext(ctx,
			`INSERT INTO journal_lines (tenant_id, entry_id, account_id, student_id, debit, credit)
			 VALUES ($1, $2::uuid, $3::uuid, $4, $5::numeric, $6::numeric)`,
			tenantID, entryID, accountID, nullableUUID(line.StudentID),
			line.Debit.StringFixed(2), line.Credit.StringFixed(2)); err != nil {
			return "", err
		}
	}
	return entryID, nil
}

// ReverseEntry posts the mirror of an existing automatic entry. Reversing the
// same source twice is a no-op because the reversal source is unique.
func ReverseEntry(ctx context.Context, q Queryer, tenantID, userID, sourceType, sourceID, reversalType, memo string) (string, error) {
	if !isUUID(sourceID) {
		return "", nil
	}
	exists, err := HasEntry(ctx, q, tenantID, reversalType, sourceID)
	if err != nil || exists {
		return "", err
	}
	rows, err := q.QueryContext(ctx,
		`SELECT la.code, jl.student_id::text, jl.debit::text, jl.credit::text
		   FROM journal_entries je
		   JOIN journal_lines jl ON jl.entry_id = je.id AND jl.tenant_id = je.tenant_id
		   JOIN ledger_accounts la ON la.id = jl.account_id AND la.tenant_id = jl.tenant_id
		  WHERE je.tenant_id = $1 AND je.source_type = $2 AND je.source_id = $3::uuid
		  ORDER BY jl.id`,
		tenantID, sourceType, sourceID)
	if err != nil {
		return "", err
	}
	defer rows.Close()
	var lines []Line
	for rows.Next() {
		var code string
		var studentID sql.NullString
		var debitStr, creditStr string
		if err := rows.Scan(&code, &studentID, &debitStr, &creditStr); err != nil {
			return "", err
		}
		lines = append(lines, Line{
			AccountCode: code,
			StudentID:   studentID.String,
			Debit:       money.New(creditStr),
			Credit:      money.New(debitStr),
		})
	}
	if err := rows.Err(); err != nil {
		return "", err
	}
	if len(lines) == 0 {
		return "", nil
	}
	return Post(ctx, q, tenantID, Entry{
		SourceType: reversalType,
		SourceID:   sourceID,
		Memo:       memo,
		CreatedBy:  userID,
		Lines:      lines,
	})
}

// IncomeAccountForCategory maps a fee category code to its income account.
func IncomeAccountForCategory(categoryCode string) string {
	switch strings.ToUpper(strings.TrimSpace(categoryCode)) {
	case "TUITION":
		return "4000"
	case "MEALS":
		return "4010"
	case "BOARDING":
		return "4020"
	case "TRANSPORT":
		return "4030"
	case "EXAM":
		return "4040"
	case "ACTIVITY":
		return "4050"
	case "UNIFORM":
		return "4060"
	case "PTA":
		return "4070"
	case "CAPITATION":
		return "4080"
	default:
		return "4090"
	}
}

// PaymentAssetAccount maps a payment source to the account that receives money.
func PaymentAssetAccount(source string) string {
	switch strings.ToUpper(strings.TrimSpace(source)) {
	case "BANK", "CHEQUE":
		return "1010"
	case "MPESA":
		return "1020"
	case "CREDIT":
		return "4900"
	case "IN_KIND_PRODUCE", "IN_KIND":
		// In-kind produce is food inventory, not cash on hand.
		return "INV_FOOD"
	default:
		return "1000"
	}
}

func isUUID(s string) bool {
	_, err := uuid.Parse(strings.TrimSpace(s))
	return err == nil
}

func nullableUUID(s string) interface{} {
	if !isUUID(s) {
		return nil
	}
	return strings.TrimSpace(s)
}

func nullableText(s string) interface{} {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil
	}
	return s
}
