package valueledger

import (
	"context"
	"database/sql"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

type Service struct {
	db *db.DB
}

func NewService(database *db.DB) *Service { return &Service{db: database} }

type queryer interface {
	QueryRowContext(ctx context.Context, query string, args ...interface{}) *sql.Row
}

// q returns the request transaction when there is one. It used to look for a
// *sql.Tx under a plain string context key that nothing ever set, so every
// figure was computed on a pool connection with no tenant context: RLS hid every
// row and the dashboard reported zero for a school full of activity.
func (s *Service) q(ctx context.Context) queryer {
	if tx := middleware.TxFromContext(ctx); tx != nil {
		return tx
	}
	return s.db.DB
}

type ValueMetrics struct {
	TotalRevenue    money.Decimal `json:"total_revenue"`
	TotalExpenses   money.Decimal `json:"total_expenses"`
	NetPosition     money.Decimal `json:"net_position"`
	OutstandingFees money.Decimal `json:"outstanding_fees"`
	InventoryValue  money.Decimal `json:"inventory_value"`
	StudentCount    int           `json:"student_count"`
}

// Compute reads the school's value position from the ledger and the fee desk.
//
// Revenue and expenses come from the account type, not from the whole journal:
// every double-entry transaction has equal debits and credits, so summing them
// as "revenue" and "expenses" made the net position always zero. Errors are
// returned rather than discarded — a query against a table that does not exist
// used to look exactly like a school with no money.
func (s *Service) Compute(ctx context.Context, tenantID string) (*ValueMetrics, error) {
	q := s.q(ctx)
	m := &ValueMetrics{}

	var revenueStr, expensesStr, outstandingStr, inventoryStr string
	if err := q.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(jl.credit - jl.debit), 0)::text
		   FROM journal_lines jl
		   JOIN journal_entries je ON je.id = jl.entry_id AND je.tenant_id = jl.tenant_id
		   JOIN ledger_accounts la ON la.id = jl.account_id AND la.tenant_id = jl.tenant_id
		  WHERE jl.tenant_id = $1 AND la.type = 'INCOME' AND je.entry_date <= CURRENT_DATE`,
		tenantID).Scan(&revenueStr); err != nil {
		return nil, err
	}
	m.TotalRevenue = money.New(revenueStr)

	if err := q.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text
		   FROM journal_lines jl
		   JOIN journal_entries je ON je.id = jl.entry_id AND je.tenant_id = jl.tenant_id
		   JOIN ledger_accounts la ON la.id = jl.account_id AND la.tenant_id = jl.tenant_id
		  WHERE jl.tenant_id = $1 AND la.type = 'EXPENSE' AND je.entry_date <= CURRENT_DATE`,
		tenantID).Scan(&expensesStr); err != nil {
		return nil, err
	}
	m.TotalExpenses = money.New(expensesStr)

	m.NetPosition = m.TotalRevenue.Sub(m.TotalExpenses)

	if err := q.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(amount_outstanding), 0)::text
		   FROM invoices WHERE tenant_id = $1 AND amount_outstanding > 0`,
		tenantID).Scan(&outstandingStr); err != nil {
		return nil, err
	}
	m.OutstandingFees = money.New(outstandingStr)

	if err := q.QueryRowContext(ctx,
		`SELECT COALESCE(SUM(qty_remaining * unit_cost), 0)::text
		   FROM inventory_lots WHERE tenant_id = $1`,
		tenantID).Scan(&inventoryStr); err != nil {
		return nil, err
	}
	m.InventoryValue = money.New(inventoryStr)

	if err := q.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM learners WHERE tenant_id = $1`,
		tenantID).Scan(&m.StudentCount); err != nil {
		return nil, err
	}
	return m, nil
}
