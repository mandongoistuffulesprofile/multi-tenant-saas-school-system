package openingbalance

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

type Service struct {
	db *db.DB
}

func NewService(db *db.DB) *Service { return &Service{db: db} }

// queryer is the part of *sql.Tx (or *sql.DB) these writes need. A request runs
// inside the tenant transaction so RLS sees app.current_tenant_id.
type queryer interface {
	QueryRowContext(context.Context, string, ...interface{}) *sql.Row
	ExecContext(context.Context, string, ...interface{}) (sql.Result, error)
}

func (s *Service) q(ctx context.Context) queryer {
	if tx, ok := ctx.Value("tx").(*sql.Tx); ok {
		return tx
	}
	return s.db.DB
}

// The opening-balance accounts. They are the standard codes the finance reports
// expect: fee receivable, inventory, opening balance equity.
const (
	codeFeeReceivable = "FEE_RECEIVABLE"
	codeInventory     = "INV_FOOD"
	codeOpeningEquity = "3900"
)

var maxOpeningAmount = money.New("1000000000")

// accountID returns the tenant's account id for code, creating the account on
// first use. ledger_accounts is the canonical chart of accounts (0013): the
// earlier query read a chart_of_accounts table that no migration ever created,
// so opening balances failed on every database.
func (s *Service) accountID(ctx context.Context, q queryer, tenantID, code, name, accountType string) (string, error) {
	var id string
	err := q.QueryRowContext(ctx, `
		WITH ins AS (
			INSERT INTO ledger_accounts (tenant_id, code, name, type)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (tenant_id, code) DO NOTHING
			RETURNING id
		)
		SELECT id FROM ins
		UNION ALL
		SELECT id FROM ledger_accounts WHERE tenant_id = $1 AND code = $2
		LIMIT 1`,
		tenantID, code, name, accountType,
	).Scan(&id)
	if err != nil {
		return "", err
	}
	return id, nil
}

// exactAmount rejects values that a Decimal cannot carry and returns the value
// as a fixed-point string, so the amount reaches the numeric column without a
// float64 round trip.
func exactAmount(v money.Decimal, places int32, label string) (string, error) {
	if v.IsNegative() {
		return "", errors.New(label + " must not be negative")
	}
	if v.GreaterThan(maxOpeningAmount) {
		return "", errors.New(label + " is too large")
	}
	rounded := v.Round(places)
	return rounded.StringFixed(places), nil
}

type OpeningBalanceRequest struct {
	StudentID  string  `json:"student_id" binding:"required"`
	VoteheadID string  `json:"votehead_id" binding:"required"`
	Amount     float64 `json:"amount" binding:"required"`
	AsOfDate   string  `json:"as_of_date" binding:"required"`
}

func (s *Service) PostStudentArrears(ctx context.Context, tenantID, userID string, req OpeningBalanceRequest) (string, error) {
	q := s.q(ctx)
	asOf, err := time.Parse("2006-01-02", req.AsOfDate)
	if err != nil {
		return "", err
	}
	amount, err := exactAmount(money.New(req.Amount), 2, "amount")
	if err != nil {
		return "", err
	}
	receivable, err := s.accountID(ctx, q, tenantID, codeFeeReceivable, "Fee receivable", "ASSET")
	if err != nil {
		return "", err
	}
	equity, err := s.accountID(ctx, q, tenantID, codeOpeningEquity, "Opening balance equity", "EQUITY")
	if err != nil {
		return "", err
	}

	// Create journal entry
	var entryID string
	err = q.QueryRowContext(ctx,
		`INSERT INTO journal_entries (tenant_id, entry_date, source_type, source_id, memo, created_by)
		 VALUES ($1,$2,'OPENING_BALANCE',$3,$4,$5) RETURNING id`,
		tenantID, asOf, req.StudentID, "Opening arrears", userID).Scan(&entryID)
	if err != nil {
		return "", err
	}
	// Debit receivable, credit opening balance equity
	_, err = q.ExecContext(ctx,
		`INSERT INTO journal_lines (tenant_id, entry_id, account_id, student_id, debit, credit)
		 VALUES ($1,$2,$3,$4,$5,0)`,
		tenantID, entryID, receivable, req.StudentID, amount)
	if err != nil {
		return "", err
	}
	_, err = q.ExecContext(ctx,
		`INSERT INTO journal_lines (tenant_id, entry_id, account_id, student_id, debit, credit)
		 VALUES ($1,$2,$3,$4,0,$5)`,
		tenantID, entryID, equity, req.StudentID, amount)
	if err != nil {
		return "", err
	}
	return entryID, nil
}

type OpeningStockRequest struct {
	InventoryItemID string  `json:"inventory_item_id" binding:"required"`
	Quantity        float64 `json:"quantity" binding:"required"`
	UnitCost        float64 `json:"unit_cost" binding:"required"`
	AsOfDate        string  `json:"as_of_date" binding:"required"`
}

func (s *Service) PostOpeningStock(ctx context.Context, tenantID, userID string, req OpeningStockRequest) (string, error) {
	q := s.q(ctx)
	asOf, err := time.Parse("2006-01-02", req.AsOfDate)
	if err != nil {
		return "", err
	}
	// Quantities carry three decimals and unit costs four, matching
	// inventory_lots in 0014.
	quantity, err := exactAmount(money.New(req.Quantity), 3, "quantity")
	if err != nil {
		return "", err
	}
	unitCost, err := exactAmount(money.New(req.UnitCost), 4, "unit_cost")
	if err != nil {
		return "", err
	}
	total, err := exactAmount(
		money.New(req.Quantity).Mul(money.New(req.UnitCost)), 2, "opening stock value")
	if err != nil {
		return "", err
	}
	inventory, err := s.accountID(ctx, q, tenantID, codeInventory, "Inventory", "ASSET")
	if err != nil {
		return "", err
	}
	equity, err := s.accountID(ctx, q, tenantID, codeOpeningEquity, "Opening balance equity", "EQUITY")
	if err != nil {
		return "", err
	}

	var entryID string
	err = q.QueryRowContext(ctx,
		`INSERT INTO journal_entries (tenant_id, entry_date, source_type, source_id, memo, created_by)
		 VALUES ($1,$2,'OPENING_STOCK',$3,$4,$5) RETURNING id`,
		tenantID, asOf, req.InventoryItemID, "Opening stock", userID).Scan(&entryID)
	if err != nil {
		return "", err
	}
	_, err = q.ExecContext(ctx,
		`INSERT INTO journal_lines (tenant_id, entry_id, account_id, debit, credit)
		 VALUES ($1,$2,$3,$4,0)`,
		tenantID, entryID, inventory, total)
	if err != nil {
		return "", err
	}
	_, err = q.ExecContext(ctx,
		`INSERT INTO journal_lines (tenant_id, entry_id, account_id, debit, credit)
		 VALUES ($1,$2,$3,0,$4)`,
		tenantID, entryID, equity, total)
	if err != nil {
		return "", err
	}
	// Create inventory lot
	_, err = q.ExecContext(ctx,
		`INSERT INTO inventory_lots (tenant_id, inventory_item_id, qty_received, qty_remaining, unit_cost, source_type, source_id)
		 VALUES ($1,$2,$3,$3,$4,'OPENING',$5)`,
		tenantID, req.InventoryItemID, quantity, unitCost, entryID)
	if err != nil {
		return "", err
	}
	return entryID, nil
}
