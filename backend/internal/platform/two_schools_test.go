package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// Production check: onboarding two schools must produce two independent, billable
// tenants. Each school has to get its own plan, its own due date and its own
// invoices, and it must not see the other school's learners. This test drives
// the real handlers against a migrated database.
func TestOnboardTwoSchoolsKeepsThemSeparateAndBillable(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())

	type school struct {
		tenantID string
		plan     string
		email    string
	}
	schools := []school{
		{tenantID: "two-a-" + token, plan: "BASIC", email: "admin-a-" + token + "@two-test.example"},
		{tenantID: "two-b-" + token, plan: "STANDARD", email: "admin-b-" + token + "@two-test.example"},
	}
	for i := range schools {
		cleanupTenant(t, h, schools[i].tenantID, schools[i].email)
	}

	for i, s := range schools {
		w := postCreateTenant(t, h, map[string]any{
			"school_name": fmt.Sprintf("Two School %d Primary", i+1),
			"subdomain":   s.tenantID,
			"admin_email": s.email,
			"admin_phone": fmt.Sprintf("2547%08d", (time.Now().UnixNano()/1000+int64(i))%100000000),
			"plan_code":   s.plan,
			"county":      "Nairobi",
		})
		if w.Code != http.StatusCreated {
			t.Fatalf("onboard %s: got %d, want 201: %s", s.tenantID, w.Code, w.Body.String())
		}
		if got, _ := decodeBody(t, w)["plan_code"].(string); got != s.plan {
			t.Fatalf("onboard %s reported plan %q, want %q", s.tenantID, got, s.plan)
		}
	}

	// Each school has exactly one active subscription, on its own plan, with a
	// due date about one month out. Without that row the school can never be
	// expired or billed.
	for _, s := range schools {
		tx := platformTx(t, h)
		var planCode, status, cycle string
		var endsAt time.Time
		var count int
		if err := tx.QueryRow(
			`SELECT COUNT(*) FROM subscriptions WHERE tenant_id = $1`, s.tenantID).Scan(&count); err != nil {
			tx.Rollback()
			t.Fatalf("count subscriptions for %s: %v", s.tenantID, err)
		}
		if count != 1 {
			tx.Rollback()
			t.Fatalf("%s has %d subscriptions, want 1", s.tenantID, count)
		}
		if err := tx.QueryRow(
			`SELECT p.plan_code, s.status, s.billing_cycle, s.ends_at
			   FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
			  WHERE s.tenant_id = $1`, s.tenantID).Scan(&planCode, &status, &cycle, &endsAt); err != nil {
			tx.Rollback()
			t.Fatalf("read subscription for %s: %v", s.tenantID, err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit read: %v", err)
		}

		if planCode != s.plan {
			t.Fatalf("%s subscribed to %q, want %q", s.tenantID, planCode, s.plan)
		}
		if status != "ACTIVE" || cycle != "MONTHLY" {
			t.Fatalf("%s subscription is %s/%s, want ACTIVE/MONTHLY", s.tenantID, status, cycle)
		}
		days := int(time.Until(endsAt).Hours() / 24)
		if days < 28 || days > 30 {
			t.Fatalf("%s ends in %d days, want about 30", s.tenantID, days)
		}
	}

	// Billing is per school: the invoice issued to the first school must not
	// appear on the second school's billing page.
	invoiceFor := func(tenantID string) string {
		payload, _ := json.Marshal(map[string]any{"tenant_id": tenantID})
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/platform/invoices", bytes.NewReader(payload))
		c.Request.Header.Set("Content-Type", "application/json")
		tx := platformTx(t, h)
		c.Set("tx", tx)
		h.IssuePlatformInvoice(c)
		if w.Code != http.StatusCreated {
			tx.Rollback()
			t.Fatalf("issue invoice for %s: got %d: %s", tenantID, w.Code, w.Body.String())
		}
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit invoice for %s: %v", tenantID, err)
		}
		id, _ := decodeBody(t, w)["invoice_id"].(string)
		return id
	}
	billingFor := func(tenantID string) SchoolBilling {
		tx, err := h.service.database.BeginTxx(context.Background(), nil)
		if err != nil {
			t.Fatalf("begin: %v", err)
		}
		defer tx.Rollback()
		if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
			t.Fatalf("tenant context: %v", err)
		}
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/school/billing", nil)
		c.Set("tenant_id", tenantID)
		c.Set("tx", tx)
		h.GetSchoolBilling(c)
		if w.Code != http.StatusOK {
			t.Fatalf("billing for %s: got %d: %s", tenantID, w.Code, w.Body.String())
		}
		var out SchoolBilling
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatalf("decode billing for %s: %v", tenantID, err)
		}
		return out
	}

	invoiceID := invoiceFor(schools[0].tenantID)

	first := billingFor(schools[0].tenantID)
	if !first.HasSubscription || first.Plan == nil || first.Plan.PlanCode != schools[0].plan {
		t.Fatalf("first school billing = %+v, want its own plan %s", first, schools[0].plan)
	}
	if len(first.Invoices) != 1 || first.Invoices[0].InvoiceID != invoiceID {
		t.Fatalf("first school invoices = %+v, want exactly the issued invoice", first.Invoices)
	}
	if first.DueDate == "" || first.DaysLeft == nil || *first.DaysLeft < 28 {
		t.Fatalf("first school due date = %q (%v days), want about 30 days", first.DueDate, first.DaysLeft)
	}

	second := billingFor(schools[1].tenantID)
	if !second.HasSubscription || second.Plan == nil || second.Plan.PlanCode != schools[1].plan {
		t.Fatalf("second school billing = %+v, want its own plan %s", second, schools[1].plan)
	}
	if len(second.Invoices) != 0 {
		t.Fatalf("second school sees %d invoices, want none: %+v", len(second.Invoices), second.Invoices)
	}

	// Learner data is tenant-scoped. A learner admitted at the first school must
	// be invisible from the second school's session.
	ctx := context.Background()
	insertLearner := func(tenantID, admission string) {
		err := h.service.database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
			_, err := tx.Exec(
				`INSERT INTO learners (tenant_id, admission_number, first_name, last_name)
				 VALUES ($1, $2, 'Amina', 'Wanjiru')`, tenantID, admission)
			return err
		})
		if err != nil {
			t.Fatalf("insert learner for %s: %v", tenantID, err)
		}
	}
	insertLearner(schools[0].tenantID, "TWO-001")

	countLearners := func(tenantID string) int {
		var count int
		err := h.service.database.WithTenant(ctx, tenantID, "", func(tx *db.Tx) error {
			return tx.QueryRow(`SELECT COUNT(*) FROM learners`).Scan(&count)
		})
		if err != nil {
			t.Fatalf("count learners for %s: %v", tenantID, err)
		}
		return count
	}
	if got := countLearners(schools[0].tenantID); got != 1 {
		t.Fatalf("first school sees %d learners, want 1", got)
	}
	if got := countLearners(schools[1].tenantID); got != 0 {
		t.Fatalf("second school sees %d learners from another school, want 0", got)
	}

	// Keep the platforms tables tidy for the next run.
	cleanup := platformTx(t, h)
	defer cleanup.Rollback()
	for _, s := range schools {
		if _, err := cleanup.Exec(`DELETE FROM platform_invoices WHERE tenant_id = $1`, s.tenantID); err != nil {
			t.Fatalf("cleanup invoices for %s: %v", s.tenantID, err)
		}
		if _, err := cleanup.Exec(`DELETE FROM learners WHERE tenant_id = $1`, s.tenantID); err != nil {
			t.Fatalf("cleanup learners for %s: %v", s.tenantID, err)
		}
	}
}
