package kitchen

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

type queryer interface {
	Query(query string, args ...interface{}) (*sql.Rows, error)
	QueryRow(query string, args ...interface{}) *sql.Row
	Exec(query string, args ...interface{}) (sql.Result, error)
}

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service {
	return &Service{database: database}
}

type MealRecipe struct {
	ID               string  `json:"id"`
	TenantID         string  `json:"tenant_id"`
	RecipeName       string  `json:"recipe_name"`
	MealType         string  `json:"meal_type"`
	ServingsPerBatch int     `json:"servings_per_batch"`
	Instructions     *string `json:"instructions,omitempty"`
	IsActive         bool    `json:"is_active"`
	CreatedBy        *string `json:"created_by,omitempty"`
	CreatedAt        string  `json:"created_at"`
	UpdatedAt        string  `json:"updated_at"`
}

type CreateMealRecipeRequest struct {
	RecipeName       string  `json:"recipe_name" binding:"required"`
	MealType         string  `json:"meal_type" binding:"required"`
	ServingsPerBatch int     `json:"servings_per_batch" binding:"required,min=1"`
	Instructions     *string `json:"instructions"`
}

type StoreRequisition struct {
	ID              string                 `json:"id"`
	TenantID        string                 `json:"tenant_id"`
	SlipNumber      string                 `json:"slip_number"`
	RequisitionDate string                 `json:"requisition_date"`
	MealType        string                 `json:"meal_type"`
	RecipeID        *string                `json:"recipe_id,omitempty"`
	BoarderCountFed int                    `json:"boarder_count_fed"`
	Status          string                 `json:"status"`
	ApprovedBy      *string                `json:"approved_by,omitempty"`
	ApprovedAt      *string                `json:"approved_at,omitempty"`
	ApprovalReason  *string                `json:"approval_reason,omitempty"`
	CreatedBy       *string                `json:"created_by,omitempty"`
	CreatedAt       string                 `json:"created_at"`
	UpdatedAt       string                 `json:"updated_at"`
	Items           []StoreRequisitionItem `json:"items,omitempty"`
}

type StoreRequisitionItem struct {
	ID              string   `json:"id"`
	TenantID        string   `json:"tenant_id"`
	RequisitionID   string   `json:"requisition_id"`
	InventoryItemID string   `json:"inventory_item_id"`
	ExpectedQty     float64  `json:"expected_qty"`
	ActualIssuedQty float64  `json:"actual_issued_qty"`
	VarianceQty     float64  `json:"variance_qty"`
	VariancePct     float64  `json:"variance_pct"`
	UnitCostAtTime  *float64 `json:"unit_cost_at_time,omitempty"`
	Notes           *string  `json:"notes,omitempty"`
	CreatedAt       string   `json:"created_at"`
}

type CreateRequisitionRequest struct {
	SlipNumber      string                         `json:"slip_number" binding:"required"`
	RequisitionDate string                         `json:"requisition_date" binding:"required"`
	MealType        string                         `json:"meal_type" binding:"required"`
	RecipeID        *string                        `json:"recipe_id"`
	BoarderCountFed int                            `json:"boarder_count_fed" binding:"required,min=1"`
	Notes           *string                        `json:"notes"`
	Items           []CreateRequisitionItemRequest `json:"items" binding:"required,min=1"`
}

type CreateRequisitionItemRequest struct {
	InventoryItemID string   `json:"inventory_item_id" binding:"required"`
	ExpectedQty     float64  `json:"expected_qty" binding:"required,gte=0"`
	ActualIssuedQty float64  `json:"actual_issued_qty" binding:"required,gt=0"`
	UnitCost        *float64 `json:"unit_cost"`
}

func (s *Service) q(ctx context.Context) queryer {
	if q := middleware.TxFromContext(ctx); q != nil {
		return q
	}
	return s.database
}

func (s *Service) ListRecipes(ctx context.Context, tenantID string, mealType string, includeInactive bool) ([]MealRecipe, error) {
	q := s.q(ctx)
	// The table column is name, and timestamps are cast so they scan into the
	// JSON string fields instead of failing on a time.Time.
	query := `SELECT id, tenant_id, name, meal_type, is_active, created_at::text, updated_at::text
			  FROM meal_recipes WHERE tenant_id = $1`
	args := []interface{}{tenantID}
	if mealType != "" {
		query += ` AND meal_type = $2`
		args = append(args, mealType)
	}
	if !includeInactive {
		query += ` AND is_active = true`
	}
	query += ` ORDER BY name`

	rows, err := q.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var recipes []MealRecipe
	for rows.Next() {
		var r MealRecipe
		if err := rows.Scan(&r.ID, &r.TenantID, &r.RecipeName, &r.MealType, &r.IsActive, &r.CreatedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		recipes = append(recipes, r)
	}
	return recipes, rows.Err()
}

func (s *Service) CreateRecipe(ctx context.Context, tenantID, userID string, req CreateMealRecipeRequest) (*MealRecipe, error) {
	q := s.q(ctx)
	var r MealRecipe
	err := q.QueryRow(
		// meal_recipes has no created_by column; the creator is not recorded there.
		`INSERT INTO meal_recipes (tenant_id, name, meal_type)
		 VALUES ($1, $2, $3)
		 RETURNING id, tenant_id, name, meal_type, is_active, created_at::text, updated_at::text`,
		tenantID, req.RecipeName, req.MealType,
	).Scan(&r.ID, &r.TenantID, &r.RecipeName, &r.MealType, &r.IsActive, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return nil, errors.New("recipe already exists")
		}
		return nil, err
	}
	return &r, nil
}

func (s *Service) ListRequisitions(ctx context.Context, tenantID string, status string, fromDate, toDate string, limit, offset int) ([]StoreRequisition, error) {
	q := s.q(ctx)
	query := `SELECT id, tenant_id, slip_number, requisition_date::text, meal_type, recipe_id, boarder_count_fed,
			  status, approved_by, approved_at::text, approval_reason, created_by, created_at::text, updated_at::text
			  FROM daily_store_requisitions WHERE tenant_id = $1`
	args := []interface{}{tenantID}
	argIdx := 2
	if status != "" {
		query += ` AND status = $` + strconv.Itoa(argIdx)
		args = append(args, status)
		argIdx++
	}
	if fromDate != "" {
		query += ` AND requisition_date >= $` + strconv.Itoa(argIdx)
		args = append(args, fromDate)
		argIdx++
	}
	if toDate != "" {
		query += ` AND requisition_date <= $` + strconv.Itoa(argIdx)
		args = append(args, toDate)
		argIdx++
	}
	query += ` ORDER BY requisition_date DESC, meal_type LIMIT $` + strconv.Itoa(argIdx) + ` OFFSET $` + strconv.Itoa(argIdx+1)
	args = append(args, limit, offset)

	rows, err := q.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var reqs []StoreRequisition
	for rows.Next() {
		var r StoreRequisition
		if err := rows.Scan(&r.ID, &r.TenantID, &r.SlipNumber, &r.RequisitionDate, &r.MealType, &r.RecipeID,
			&r.BoarderCountFed, &r.Status, &r.ApprovedBy, &r.ApprovedAt, &r.ApprovalReason, &r.CreatedBy,
			&r.CreatedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		reqs = append(reqs, r)
	}
	return reqs, rows.Err()
}

type RequisitionWithItems struct {
	Requisition   StoreRequisition       `json:"requisition"`
	Items         []StoreRequisitionItem `json:"items"`
	RecipeName    *string                `json:"recipe_name,omitempty"`
	TotalIssuedKg float64                `json:"total_issued_kg"`
}

// GetRequisition returns one store requisition with its issued items, recipe
// name and total issued quantity for the bursar's review board.
func (s *Service) GetRequisition(ctx context.Context, tenantID, requisitionID string) (*RequisitionWithItems, error) {
	q := s.q(ctx)
	var r StoreRequisition
	err := q.QueryRow(
		`SELECT id, tenant_id, slip_number, requisition_date::text, meal_type, recipe_id, boarder_count_fed,
				status, approved_by, approved_at::text, approval_reason, created_by, created_at::text, updated_at::text
		 FROM daily_store_requisitions WHERE tenant_id = $1 AND id = $2`,
		tenantID, requisitionID,
	).Scan(&r.ID, &r.TenantID, &r.SlipNumber, &r.RequisitionDate, &r.MealType, &r.RecipeID, &r.BoarderCountFed,
		&r.Status, &r.ApprovedBy, &r.ApprovedAt, &r.ApprovalReason, &r.CreatedBy, &r.CreatedAt, &r.UpdatedAt)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var recipeName *string
	if r.RecipeID != nil && *r.RecipeID != "" {
		var name string
		if err := q.QueryRow(
			`SELECT name FROM meal_recipes WHERE tenant_id = $1 AND id = $2`,
			tenantID, *r.RecipeID,
		).Scan(&name); err == nil {
			recipeName = &name
		}
	}

	rows, err := q.Query(
		`SELECT id, tenant_id, requisition_id, inventory_item_id, expected_qty, actual_issued_qty,
				variance_qty, variance_pct, unit_cost_at_time, created_at::text
		 FROM store_requisition_items WHERE tenant_id = $1 AND requisition_id = $2
		 ORDER BY id`,
		tenantID, requisitionID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]StoreRequisitionItem, 0)
	var totalIssued float64
	for rows.Next() {
		var item StoreRequisitionItem
		if err := rows.Scan(&item.ID, &item.TenantID, &item.RequisitionID, &item.InventoryItemID, &item.ExpectedQty,
			&item.ActualIssuedQty, &item.VarianceQty, &item.VariancePct, &item.UnitCostAtTime, &item.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, item)
		totalIssued += item.ActualIssuedQty
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	return &RequisitionWithItems{
		Requisition:   r,
		Items:         items,
		RecipeName:    recipeName,
		TotalIssuedKg: totalIssued,
	}, nil
}

func (s *Service) CreateRequisition(ctx context.Context, tenantID, userID string, req CreateRequisitionRequest) (*StoreRequisition, error) {
	q := s.q(ctx)
	// The request transaction is *sqlx.Tx, so asserting *sql.Tx here refused every
	// real request with "transaction required".
	tx, ok := q.(*sqlx.Tx)
	if !ok {
		return nil, errors.New("transaction required")
	}

	var r StoreRequisition
	err := tx.QueryRow(
		`INSERT INTO daily_store_requisitions (tenant_id, slip_number, requisition_date, meal_type, recipe_id, boarder_count_fed, status, created_by)
		 VALUES ($1, $2, $3, $4, $5, $6, 'RECONCILED', $7)
		 RETURNING id, tenant_id, slip_number, requisition_date::text, meal_type, recipe_id, boarder_count_fed, status, approved_by, approved_at::text, approval_reason, created_by, created_at::text, updated_at::text`,
		tenantID, req.SlipNumber, req.RequisitionDate, req.MealType, nullIfEmptyStr(req.RecipeID), req.BoarderCountFed, nullIfEmpty(userID),
	).Scan(&r.ID, &r.TenantID, &r.SlipNumber, &r.RequisitionDate, &r.MealType, &r.RecipeID, &r.BoarderCountFed, &r.Status,
		&r.ApprovedBy, &r.ApprovedAt, &r.ApprovalReason, &r.CreatedBy, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return nil, errors.New("requisition exists")
		}
		return nil, err
	}

	for _, item := range req.Items {
		_, err := tx.Exec(
			`INSERT INTO store_requisition_items (tenant_id, requisition_id, inventory_item_id, expected_qty, actual_issued_qty, unit_cost_at_time)
			 VALUES ($1, $2, $3, $4, $5, $6)`,
			tenantID, r.ID, item.InventoryItemID, item.ExpectedQty, item.ActualIssuedQty, item.UnitCost,
		)
		if err != nil {
			return nil, err
		}
	}

	rows, err := tx.Query(
		// store_requisition_items has no notes column; selecting it failed the
		// whole create on any database migrated from this schema.
		`SELECT id, tenant_id, requisition_id, inventory_item_id, expected_qty, actual_issued_qty,
		 variance_qty, variance_pct, unit_cost_at_time, created_at::text
		 FROM store_requisition_items WHERE tenant_id = $1 AND requisition_id = $2`,
		tenantID, r.ID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var i StoreRequisitionItem
		var unitCost *float64
		if err := rows.Scan(&i.ID, &i.TenantID, &i.RequisitionID, &i.InventoryItemID,
			&i.ExpectedQty, &i.ActualIssuedQty, &i.VarianceQty, &i.VariancePct,
			&unitCost, &i.CreatedAt); err != nil {
			return nil, err
		}
		i.UnitCostAtTime = unitCost
		r.Items = append(r.Items, i)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return &r, nil
}

func nullIfEmpty(s string) interface{} {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}

func nullIfEmptyStr(s *string) interface{} {
	if s == nil || strings.TrimSpace(*s) == "" {
		return nil
	}
	return *s
}

// ProcessRequisition computes expected quantities from the recipe, checks
// variance against tenant thresholds, and deducts stock by FIFO.
func (s *Service) ProcessRequisition(ctx context.Context, tenantID, userID, requisitionID string, boarderCount int) (*StoreRequisition, error) {
	q := s.q(ctx)
	tx, ok := q.(*sqlx.Tx)
	if !ok {
		return nil, errors.New("transaction required")
	}

	// Load requisition
	var r StoreRequisition
	err := tx.QueryRow(
		`SELECT id, tenant_id, slip_number, requisition_date::text, meal_type, recipe_id, boarder_count_fed, status
		 FROM daily_store_requisitions WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
		tenantID, requisitionID,
	).Scan(&r.ID, &r.TenantID, &r.SlipNumber, &r.RequisitionDate, &r.MealType, &r.RecipeID, &r.BoarderCountFed, &r.Status)
	if err != nil {
		return nil, err
	}

	// Load tenant variance thresholds
	var softPct, hardPct float64
	softPct, hardPct = 5, 10
	var settingsJSON []byte
	if err := tx.QueryRow(`SELECT value FROM tenant_settings WHERE tenant_id = $1 AND key = 'variance_thresholds'`, tenantID).Scan(&settingsJSON); err == nil {
		var ts map[string]float64
		if json.Unmarshal(settingsJSON, &ts) == nil {
			if v, ok := ts["soft_threshold_pct"]; ok {
				softPct = v
			}
			if v, ok := ts["hard_threshold_pct"]; ok {
				hardPct = v
			}
		}
	}

	// Load recipe items
	type recipeItem struct {
		InventoryItemID string
		QtyPer100       float64
	}
	var recipeItems []recipeItem
	if r.RecipeID != nil && *r.RecipeID != "" {
		rows, err := tx.Query(
			`SELECT inventory_item_id, qty_per_100 FROM recipe_items WHERE tenant_id = $1 AND recipe_id = $2`,
			tenantID, *r.RecipeID,
		)
		if err != nil {
			// Without the recipe there is no expected quantity, and every issued item
			// would look like a 100% variance against zero.
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var ri recipeItem
			if err := rows.Scan(&ri.InventoryItemID, &ri.QtyPer100); err != nil {
				return nil, err
			}
			recipeItems = append(recipeItems, ri)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}

	// Compute expected quantities
	expectedMap := make(map[string]float64)
	for _, ri := range recipeItems {
		expectedMap[ri.InventoryItemID] = ri.QtyPer100 * float64(boarderCount) / 100.0
	}

	// Load requisition items. The rows are closed before the lot queries below:
	// lib/pq cannot run a new query on the connection while a result set is open,
	// and the deferred Close poisoned the rest of the transaction.
	rows, err := tx.Query(
		`SELECT id, inventory_item_id, actual_issued_qty FROM store_requisition_items WHERE tenant_id = $1 AND requisition_id = $2`,
		tenantID, requisitionID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type reqItem struct {
		ID              string
		InventoryItemID string
		ActualIssued    float64
	}
	var reqItems []reqItem
	for rows.Next() {
		var ri reqItem
		if err := rows.Scan(&ri.ID, &ri.InventoryItemID, &ri.ActualIssued); err != nil {
			return nil, err
		}
		reqItems = append(reqItems, ri)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()

	// Determine variance status
	status := "RECONCILED"
	for _, ri := range reqItems {
		expected := expectedMap[ri.InventoryItemID]
		var variancePct float64
		if expected > 0 {
			variancePct = (ri.ActualIssued - expected) / expected * 100
			if variancePct < 0 {
				variancePct = -variancePct
			}
		} else if ri.ActualIssued > 0 {
			variancePct = 100 // hard lock
		}

		// Only expected_qty is writable: variance_qty and variance_pct are generated
		// columns, so assigning them failed every requisition that had a variance.
		_, err = tx.Exec(
			`UPDATE store_requisition_items SET expected_qty = $1
			 WHERE tenant_id = $2 AND id = $3`,
			expected, tenantID, ri.ID,
		)
		if err != nil {
			return nil, err
		}

		// Determine status
		if variancePct > hardPct {
			status = "PENDING_APPROVAL"
		} else if variancePct > softPct && status != "PENDING_APPROVAL" {
			status = "FLAGGED"
		}
	}

	// Update requisition status
	_, err = tx.Exec(
		`UPDATE daily_store_requisitions SET status = $1, boarder_count_fed = $2, updated_at = CURRENT_TIMESTAMP
		 WHERE tenant_id = $3 AND id = $4`,
		status, boarderCount, tenantID, requisitionID,
	)
	if err != nil {
		return nil, err
	}

	// If OK or soft warning, deduct stock by FIFO
	if status == "RECONCILED" || status == "FLAGGED" {
		for _, ri := range reqItems {
			remaining := ri.ActualIssued
			// Get lots ordered by received_at, id
			lotRows, err := tx.Query(
				`SELECT id, qty_remaining, unit_cost FROM inventory_lots
				 WHERE tenant_id = $1 AND inventory_item_id = $2 AND qty_remaining > 0
				 ORDER BY received_at, id FOR UPDATE`,
				tenantID, ri.InventoryItemID,
			)
			if err != nil {
				return nil, err
			}
			// Drain the lots before writing: the updates below would otherwise run
			// on the connection while this result set is still open, which lib/pq
			// answers with a protocol error and a dead transaction.
			type lot struct {
				id   string
				qty  float64
				cost float64
			}
			var lots []lot
			for lotRows.Next() {
				var l lot
				if err := lotRows.Scan(&l.id, &l.qty, &l.cost); err != nil {
					_ = lotRows.Close()
					return nil, err
				}
				lots = append(lots, l)
			}
			if err := lotRows.Err(); err != nil {
				_ = lotRows.Close()
				return nil, err
			}
			_ = lotRows.Close()
			for _, l := range lots {
				if remaining <= 0 {
					break
				}
				lotID, lotQty, lotCost := l.id, l.qty, l.cost
				consume := lotQty
				if consume > remaining {
					consume = remaining
				}
				// Update lot
				_, err = tx.Exec(
					`UPDATE inventory_lots SET qty_remaining = qty_remaining - $1 WHERE tenant_id = $2 AND id = $3`,
					consume, tenantID, lotID,
				)
				if err != nil {
					_ = lotRows.Close()
					return nil, err
				}
				// Create movement
				_, err = tx.Exec(
					`INSERT INTO inventory_movements (tenant_id, lot_id, inventory_item_id, qty, unit_cost, ref_type, ref_id)
					 VALUES ($1, $2, $3, $4, $5, 'REQUISITION', $6)`,
					tenantID, lotID, ri.InventoryItemID, -consume, lotCost, requisitionID,
				)
				if err != nil {
					_ = lotRows.Close()
					return nil, err
				}
				remaining -= consume
			}
			if remaining > 0 {
				return nil, errors.New("insufficient stock for item " + ri.InventoryItemID)
			}
		}
	}

	r.Status = status
	r.BoarderCountFed = boarderCount
	return &r, nil
}
