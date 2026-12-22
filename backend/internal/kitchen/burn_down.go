package kitchen

// Kitchen burn-down: for every food item, how many days of stock remain at the
// rate the store has actually been issuing it, with the arithmetic returned
// alongside the alert so a bursar can check it on paper.
//
//	runway = stock on hand ÷ (issued over the window ÷ window days)
//
// An item is alerted when its runway is inside the alert window or its stock is
// at or below the reorder level. Both numbers come from the database: lots for
// stock, reconciled issue slips for consumption.

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

const (
	defaultBurnDownWindowDays = 14
	defaultBurnDownAlertDays  = 7
	maxBurnDownWindowDays     = 90
)

// BurnDownCalculation is the working, written out. Strings are preformatted so
// the screen and a printed pack show the same sentence a bursar can redo.
type BurnDownCalculation struct {
	WindowDays   int    `json:"window_days"`
	AverageDaily string `json:"average_daily"`
	Runway       string `json:"runway"`
	ReorderRule  string `json:"reorder_rule"`
}

// MealConsumption is how much of one item went to one meal, so a school with
// separate breakfast, lunch and supper kitchens can see which line is eating
// the stock.
type MealConsumption struct {
	MealType    string  `json:"meal_type"`
	ConsumedQty float64 `json:"consumed_qty"`
}

type BurnDownItem struct {
	InventoryItemID string  `json:"inventory_item_id"`
	Code            string  `json:"code"`
	Name            string  `json:"name"`
	Unit            string  `json:"unit"`
	OnHandQty       float64 `json:"on_hand_qty"`
	ConsumedQty     float64 `json:"consumed_qty"`
	AverageDailyQty float64 `json:"average_daily_qty"`
	// RunwayDays is nil when nothing has been issued in the window: no rate
	// means no projection, and an invented one would be worse than a blank.
	RunwayDays        *float64            `json:"runway_days"`
	ReorderLevel      float64             `json:"reorder_level"`
	BelowReorderLevel bool                `json:"below_reorder_level"`
	Alert             bool                `json:"alert"`
	Reason            string              `json:"reason"`
	Calculation       BurnDownCalculation `json:"calculation"`
	ByMealType        []MealConsumption   `json:"by_meal_type"`
}

type BurnDownReport struct {
	WindowDays  int            `json:"window_days"`
	AlertDays   int            `json:"alert_days"`
	GeneratedAt string         `json:"generated_at"`
	Items       []BurnDownItem `json:"items"`
	// Alerts counts the rows a head teacher has to act on, so a dashboard does
	// not have to filter the list to show a number.
	Alerts int `json:"alerts"`
}

type burnDownSettings struct {
	WindowDays int `json:"window_days"`
	AlertDays  int `json:"alert_days"`
}

// BurnDown reports stock runway for every active food item.
func (s *Service) BurnDown(ctx context.Context, tenantID string, windowDays, alertDays int) (*BurnDownReport, error) {
	q := s.q(ctx)

	var raw []byte
	err := q.QueryRow(
		`SELECT value FROM tenant_settings WHERE tenant_id = $1 AND key = 'kitchen_burn_down'`,
		tenantID,
	).Scan(&raw)
	if err != nil && err != sql.ErrNoRows {
		return nil, err
	}
	windowDays, alertDays = parseBurnDownSettings(raw, windowDays, alertDays)

	stock := map[string]float64{}
	rows, err := q.Query(
		`SELECT inventory_item_id, COALESCE(SUM(qty_remaining), 0)::float8
		   FROM inventory_lots WHERE tenant_id = $1 GROUP BY inventory_item_id`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		var qty float64
		if err := rows.Scan(&id, &qty); err != nil {
			rows.Close()
			return nil, err
		}
		stock[id] = qty
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Consumption over the window, per item and per meal.
	const consumedQuery = `
		SELECT sri.inventory_item_id, dsr.meal_type, COALESCE(SUM(sri.actual_issued_qty), 0)::float8
		  FROM store_requisition_items sri
		  JOIN daily_store_requisitions dsr
		    ON dsr.tenant_id = sri.tenant_id AND dsr.id = sri.requisition_id
		 WHERE sri.tenant_id = $1
		   AND dsr.requisition_date > CURRENT_DATE - ($2::int)
		 GROUP BY sri.inventory_item_id, dsr.meal_type`
	consumed := map[string]float64{}
	byMeal := map[string][]MealConsumption{}
	rows, err = q.Query(consumedQuery, tenantID, windowDays)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, meal string
		var qty float64
		if err := rows.Scan(&id, &meal, &qty); err != nil {
			rows.Close()
			return nil, err
		}
		consumed[id] += qty
		byMeal[id] = append(byMeal[id], MealConsumption{MealType: meal, ConsumedQty: qty})
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	itemRows, err := q.Query(
		`SELECT id, code, name, unit, COALESCE(reorder_level, 0)::float8
		   FROM inventory_items WHERE tenant_id = $1 AND is_active ORDER BY name`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer func() { _ = itemRows.Close() }()

	report := &BurnDownReport{
		WindowDays:  windowDays,
		AlertDays:   alertDays,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
		Items:       make([]BurnDownItem, 0),
	}
	for itemRows.Next() {
		var item BurnDownItem
		if err := itemRows.Scan(&item.InventoryItemID, &item.Code, &item.Name, &item.Unit, &item.ReorderLevel); err != nil {
			return nil, err
		}
		item.OnHandQty = round3(stock[item.InventoryItemID])
		item.ConsumedQty = round3(consumed[item.InventoryItemID])
		item.ByMealType = byMeal[item.InventoryItemID]
		sort.Slice(item.ByMealType, func(i, j int) bool {
			return item.ByMealType[i].MealType < item.ByMealType[j].MealType
		})

		if item.ConsumedQty > 0 {
			item.AverageDailyQty = item.ConsumedQty / float64(windowDays)
			runway := round1(item.OnHandQty / item.AverageDailyQty)
			item.RunwayDays = &runway
			item.Calculation.AverageDaily = fmt.Sprintf(
				"%s %s ÷ %d days = %s %s/day", formatQty(item.ConsumedQty), item.Unit, windowDays,
				formatQty(item.AverageDailyQty), item.Unit)
			item.Calculation.Runway = fmt.Sprintf(
				"%s %s on hand ÷ %s %s/day = %.1f days", formatQty(item.OnHandQty), item.Unit,
				formatQty(item.AverageDailyQty), item.Unit, runway)
		} else {
			item.Calculation.AverageDaily = fmt.Sprintf(
				"nothing issued in the last %d days, so there is no daily rate", windowDays)
			item.Calculation.Runway = fmt.Sprintf(
				"%s %s on hand, with no rate to project from", formatQty(item.OnHandQty), item.Unit)
		}
		item.Calculation.WindowDays = windowDays
		item.Calculation.ReorderRule = fmt.Sprintf(
			"alerts when fewer than %d days remain or stock is at or below %s %s",
			alertDays, formatQty(item.ReorderLevel), item.Unit)

		item.BelowReorderLevel = item.ReorderLevel > 0 && item.OnHandQty <= item.ReorderLevel
		runwayAlert := item.RunwayDays != nil && *item.RunwayDays < float64(alertDays)
		item.Alert = item.BelowReorderLevel || runwayAlert
		switch {
		case runwayAlert && item.BelowReorderLevel:
			item.Reason = fmt.Sprintf("%.1f days left at the rate the kitchen is issuing, and at or below the reorder level",
				*item.RunwayDays)
		case runwayAlert:
			item.Reason = fmt.Sprintf("%.1f days left at the rate the kitchen is issuing (alert under %d)",
				*item.RunwayDays, alertDays)
		case item.BelowReorderLevel:
			item.Reason = fmt.Sprintf("stock is at or below the reorder level of %s %s", formatQty(item.ReorderLevel), item.Unit)
		default:
			if item.RunwayDays != nil {
				item.Reason = fmt.Sprintf("%.1f days left, above the %d-day alert", *item.RunwayDays, alertDays)
			} else {
				item.Reason = "no issues recorded in the window"
			}
		}
		if item.Alert {
			report.Alerts++
		}
		report.Items = append(report.Items, item)
	}
	if err := itemRows.Err(); err != nil {
		return nil, err
	}

	sortBurnDown(report.Items)
	return report, nil
}

// parseBurnDownSettings reads the tenant's window and alert days, falling back
// to the defaults for missing, malformed or out-of-range values.
func parseBurnDownSettings(raw []byte, windowDays, alertDays int) (int, int) {
	var set burnDownSettings
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &set)
	}
	if windowDays == 0 {
		windowDays = set.WindowDays
	}
	if alertDays == 0 {
		alertDays = set.AlertDays
	}
	if windowDays <= 0 {
		windowDays = defaultBurnDownWindowDays
	}
	if windowDays > maxBurnDownWindowDays {
		windowDays = maxBurnDownWindowDays
	}
	if alertDays <= 0 {
		alertDays = defaultBurnDownAlertDays
	}
	return windowDays, alertDays
}

// round1 keeps the runway to one decimal, the precision a storekeeper uses.
func round1(v float64) float64 { return math.Round(v*10) / 10 }

func round3(v float64) float64 { return math.Round(v*1000) / 1000 }

func formatQty(v float64) string { return strconv.FormatFloat(v, 'f', 3, 64) }

// GetBurnDown serves GET /kitchen/burn-down.
func (h *Handler) GetBurnDown(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	windowDays, alertDays := 0, 0
	if raw := strings.TrimSpace(c.Query("days")); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v < 1 || v > maxBurnDownWindowDays {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "days", Code: "INVALID_RANGE", Message: "days must be between 1 and 90"},
			})
			return
		}
		windowDays = v
	}
	if raw := strings.TrimSpace(c.Query("alert_days")); raw != "" {
		v, err := strconv.Atoi(raw)
		if err != nil || v < 1 || v > maxBurnDownWindowDays {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "alert_days", Code: "INVALID_RANGE", Message: "alert_days must be between 1 and 90"},
			})
			return
		}
		alertDays = v
	}
	report, err := h.service.BurnDown(c.Request.Context(), tenantID, windowDays, alertDays)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, report)
}

// sortBurnDown puts what a head teacher must act on first: alerted items by
// runway, then items with a rate but no alert, then items with no issues at all.
func sortBurnDown(items []BurnDownItem) {
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.Alert != b.Alert {
			return a.Alert
		}
		switch {
		case a.RunwayDays != nil && b.RunwayDays != nil:
			if *a.RunwayDays != *b.RunwayDays {
				return *a.RunwayDays < *b.RunwayDays
			}
		case a.RunwayDays != nil:
			return true
		case b.RunwayDays != nil:
			return false
		}
		return a.Name < b.Name
	})
}
