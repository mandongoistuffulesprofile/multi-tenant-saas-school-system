package valueledger

import (
	"context"
	"database/sql"
	"fmt"
	"time"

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
	QueryContext(ctx context.Context, query string, args ...interface{}) (*sql.Rows, error)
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

// TrendPoint is one calendar month of posted ledger activity. Months with no
// entries are returned as zeroes so the chart has an unbroken timeline.
type TrendPoint struct {
	Period   string  `json:"period"` // YYYY-MM
	Revenue  float64 `json:"revenue"`
	Expenses float64 `json:"expenses"`
	Net      float64 `json:"net"`
	// Usage counters come from the monthly tenant_usage snapshot. They are
	// zero for months the snapshot has not covered yet.
	ActiveLearners    int `json:"active_learners"`
	SmsSent           int `json:"sms_sent"`
	PaymentsProcessed int `json:"payments_processed"`
}

// Trend returns revenue, expenses and surplus per month for the last `months`
// months, oldest first. It is the same definition of revenue and expenses as
// Compute, just grouped by month.
func (s *Service) Trend(ctx context.Context, tenantID string, months int) ([]TrendPoint, error) {
	q := s.q(ctx)
	if months <= 0 {
		months = 12
	}
	if months > 36 {
		months = 36
	}

	rows, err := q.QueryContext(ctx, `
		SELECT to_char(date_trunc('month', je.entry_date), 'YYYY-MM') AS period,
		       COALESCE(SUM(CASE WHEN la.type = 'INCOME' THEN jl.credit - jl.debit ELSE 0 END), 0) AS revenue,
		       COALESCE(SUM(CASE WHEN la.type = 'EXPENSE' THEN jl.debit - jl.credit ELSE 0 END), 0) AS expenses
		FROM journal_lines jl
		JOIN journal_entries je ON je.id = jl.entry_id AND je.tenant_id = jl.tenant_id
		JOIN ledger_accounts la ON la.id = jl.account_id AND la.tenant_id = jl.tenant_id
		WHERE jl.tenant_id = $1
		  AND je.entry_date <= CURRENT_DATE
		  AND je.entry_date >= date_trunc('month', CURRENT_DATE) - make_interval(months => $2::int - 1)
		GROUP BY 1
		ORDER BY 1`, tenantID, months)
	if err != nil {
		return nil, fmt.Errorf("value ledger trend: %w", err)
	}
	defer rows.Close()

	byPeriod := map[string]TrendPoint{}
	for rows.Next() {
		var p TrendPoint
		if err := rows.Scan(&p.Period, &p.Revenue, &p.Expenses); err != nil {
			return nil, fmt.Errorf("value ledger trend scan: %w", err)
		}
		p.Net = p.Revenue - p.Expenses
		byPeriod[p.Period] = p
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("value ledger trend rows: %w", err)
	}

	// Usage counters for the same months, where the snapshot has them.
	usageRows, err := q.QueryContext(ctx, `
		SELECT period_month, active_learners, sms_sent, payments_processed
		FROM tenant_usage
		WHERE tenant_id = $1
		  AND period_month >= to_char(date_trunc('month', CURRENT_DATE) - make_interval(months => $2::int - 1), 'YYYY-MM')`,
		tenantID, months)
	if err != nil {
		return nil, fmt.Errorf("value ledger usage: %w", err)
	}
	defer usageRows.Close()
	for usageRows.Next() {
		var period string
		var learners, sms, payments int
		if err := usageRows.Scan(&period, &learners, &sms, &payments); err != nil {
			return nil, fmt.Errorf("value ledger usage scan: %w", err)
		}
		point := byPeriod[period]
		point.Period = period
		point.ActiveLearners = learners
		point.SmsSent = sms
		point.PaymentsProcessed = payments
		byPeriod[period] = point
	}
	if err := usageRows.Err(); err != nil {
		return nil, fmt.Errorf("value ledger usage rows: %w", err)
	}

	// Fill the months with no activity: a chart that skips empty months lies
	// about the shape of the year.
	now := time.Now().UTC()
	points := make([]TrendPoint, 0, months)
	for i := months - 1; i >= 0; i-- {
		key := now.AddDate(0, -i, 0).Format("2006-01")
		if p, ok := byPeriod[key]; ok {
			points = append(points, p)
		} else {
			points = append(points, TrendPoint{Period: key})
		}
	}
	return points, nil
}
