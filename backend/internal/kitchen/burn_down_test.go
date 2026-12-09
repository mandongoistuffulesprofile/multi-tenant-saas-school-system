package kitchen

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

// The burn-down is arithmetic over real issues, so the test drives it through
// the handler exactly as the router does and checks the numbers and the
// written-out working.

func TestBurnDownRunwayAndAlerts(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	ctx := context.Background()
	suffix := time.Now().UnixNano()
	tenantID := fmt.Sprintf("kitchen-bd-%d", suffix)

	maizeID, oilID, saltID := uuid.NewString(), uuid.NewString(), uuid.NewString()

	err = database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1,$2,$3)`,
			tenantID, "Burn Down School", tenantID); err != nil {
			return err
		}
		items := []struct {
			id        string
			code      string
			name      string
			unit      string
			reorder   float64
		}{
			{maizeID, "MAIZE", "Maize flour", "kg", 50},
			{oilID, "OIL", "Cooking oil", "L", 5},
			{saltID, "SALT", "Salt", "kg", 0},
		}
		for _, it := range items {
			if _, err := tx.Exec(
				`INSERT INTO inventory_items (tenant_id, id, code, name, unit, reorder_level)
				 VALUES ($1,$2,$3,$4,$5,$6)`,
				tenantID, it.id, it.code, it.name, it.unit, it.reorder,
			); err != nil {
				return err
			}
		}
		lots := []struct {
			itemID string
			qty    float64
		}{{maizeID, 120}, {oilID, 4}, {saltID, 30}}
		for _, lot := range lots {
			if _, err := tx.Exec(
				`INSERT INTO inventory_lots (tenant_id, source_type, inventory_item_id, qty_received, qty_remaining, unit_cost)
				 VALUES ($1,'PURCHASE',$2,$3,$3,10)`,
				tenantID, lot.itemID, lot.qty,
			); err != nil {
				return err
			}
		}
		// Two slips in the window: maize 100 (lunch) + 75 (supper) = 175 over 14
		// days, oil 28. Salt is never issued.
		slips := []struct {
			slip   string
			meal   string
			items  []struct {
				id  string
				qty float64
			}
		}{
			{"BD-1", "LUNCH", []struct {
				id  string
				qty float64
			}{{maizeID, 100}, {oilID, 28}}},
			{"BD-2", "SUPPER", []struct {
				id  string
				qty float64
			}{{maizeID, 75}}},
		}
		for _, s := range slips {
			var reqID string
			if err := tx.QueryRow(
				`INSERT INTO daily_store_requisitions (tenant_id, slip_number, requisition_date, meal_type, boarder_count_fed)
				 VALUES ($1,$2,CURRENT_DATE - 1,$3,120) RETURNING id`,
				tenantID, s.slip, s.meal,
			).Scan(&reqID); err != nil {
				return err
			}
			for _, line := range s.items {
				if _, err := tx.Exec(
					`INSERT INTO store_requisition_items (tenant_id, requisition_id, inventory_item_id, expected_qty, actual_issued_qty)
					 VALUES ($1,$2,$3,$4,$4)`,
					tenantID, reqID, line.id, line.qty,
				); err != nil {
					return err
				}
			}
		}
		return nil
	})
	if err != nil {
		t.Fatalf("fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
			return nil
		})
	})

	tx, err := database.BeginTxx(ctx, nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}

	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/kitchen/burn-down?days=14&alert_days=7", nil)
	c.Request = c.Request.WithContext(middleware.WithTx(ctx, tx))
	c.Set("tenant_id", tenantID)
	handler := NewHandler(NewService(database))
	handler.GetBurnDown(c)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", w.Code, w.Body.String())
	}
	var report BurnDownReport
	if err := json.Unmarshal(w.Body.Bytes(), &report); err != nil {
		t.Fatalf("decode: %v (%s)", err, w.Body.String())
	}
	if report.WindowDays != 14 || report.AlertDays != 7 {
		t.Fatalf("window = %+v, want 14/7", report)
	}

	byName := map[string]BurnDownItem{}
	for _, item := range report.Items {
		byName[item.Name] = item
	}

	maize, ok := byName["Maize flour"]
	if !ok {
		t.Fatalf("maize missing from %+v", report.Items)
	}
	if maize.OnHandQty != 120 || maize.ConsumedQty != 175 {
		t.Fatalf("maize quantities = %v on hand / %v issued, want 120/175", maize.OnHandQty, maize.ConsumedQty)
	}
	if maize.RunwayDays == nil || *maize.RunwayDays != 9.6 {
		t.Fatalf("maize runway = %v, want 9.6", maize.RunwayDays)
	}
	if maize.Alert {
		t.Fatalf("maize should not alert at 9.6 days with a 7-day window: %s", maize.Reason)
	}
	if !strings.Contains(maize.Calculation.AverageDaily, "175.000 kg ÷ 14 days = 12.500 kg/day") {
		t.Fatalf("average working = %q", maize.Calculation.AverageDaily)
	}
	if !strings.Contains(maize.Calculation.Runway, "120.000 kg on hand ÷ 12.500 kg/day = 9.6 days") {
		t.Fatalf("runway working = %q", maize.Calculation.Runway)
	}
	if len(maize.ByMealType) != 2 {
		t.Fatalf("maize meal split = %+v, want lunch and supper", maize.ByMealType)
	}

	oil, ok := byName["Cooking oil"]
	if !ok {
		t.Fatalf("oil missing")
	}
	if oil.RunwayDays == nil || *oil.RunwayDays != 2 {
		t.Fatalf("oil runway = %v, want 2", oil.RunwayDays)
	}
	if !oil.Alert || !oil.BelowReorderLevel {
		t.Fatalf("oil should alert: 4 L on hand is at or below the 5 L reorder level: %+v", oil)
	}

	salt, ok := byName["Salt"]
	if !ok {
		t.Fatalf("salt missing")
	}
	if salt.RunwayDays != nil || salt.Alert {
		t.Fatalf("salt has no issues, so it has no runway and must not alert: %+v", salt)
	}

	// The most urgent row comes first: oil is alerting at 2 days.
	if len(report.Items) == 0 || report.Items[0].Name != "Cooking oil" {
		t.Fatalf("order = %+v, want the alerting item first", report.Items[0])
	}
	if report.Alerts != 1 {
		t.Fatalf("alerts = %d, want 1", report.Alerts)
	}
}
