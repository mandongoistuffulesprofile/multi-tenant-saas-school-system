package platform

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// The expiry job is what makes the 402 block fire on its own. These tests drive
// Sweep with a fixed clock against a migrated database and read the row back,
// because the rule that matters is the stored status, not the count reported.

func newSubscriptionWorker(t *testing.T) (*Handler, *SubscriptionWorker) {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	h := NewHandler(NewService(database, nil))
	return h, NewSubscriptionWorker(database.DB.DB, nil)
}

// seedSubscription creates a school with one subscription row in the state a
// test needs. startsAt and endsAt are absolute, so the assertions do not depend
// on when the test runs.
func seedSubscription(t *testing.T, h *Handler, tenantID, status, cycle string, startsAt time.Time, endsAt *time.Time) {
	t.Helper()

	tx := platformTx(t, h)
	defer tx.Rollback()

	if _, err := tx.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain, status) VALUES ($1, $2, $3, 'ACTIVE')`,
		tenantID, "Expiry Test School", tenantID); err != nil {
		t.Fatalf("create school: %v", err)
	}

	var planID string
	if err := tx.QueryRow(`SELECT plan_id FROM plans ORDER BY price_monthly LIMIT 1`).Scan(&planID); err != nil {
		t.Fatalf("pick a plan (migrations seed plans): %v", err)
	}

	if _, err := tx.Exec(
		`INSERT INTO subscriptions (tenant_id, plan_id, status, billing_cycle, started_at, ends_at)
		 VALUES ($1, $2, $3, $4, $5, $6)`,
		tenantID, planID, status, cycle, startsAt, endsAt); err != nil {
		t.Fatalf("create subscription: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit seed: %v", err)
	}
	t.Cleanup(func() {
		cleanup := platformTx(t, h)
		defer cleanup.Rollback()
		_, _ = cleanup.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
	})
}

func readSubscription(t *testing.T, h *Handler, tenantID string) (status string, endsAt time.Time) {
	t.Helper()
	// subscriptions is FORCE RLS protected: read it with the platform role, as
	// the console and the sweep do.
	tx := platformTx(t, h)
	defer tx.Rollback()
	var ends *time.Time
	if err := tx.QueryRow(
		`SELECT status, ends_at FROM subscriptions WHERE tenant_id = $1`, tenantID).
		Scan(&status, &ends); err != nil {
		t.Fatalf("read subscription: %v", err)
	}
	if ends != nil {
		endsAt = *ends
	}
	return status, endsAt
}

func TestSubscriptionSweepSetsEndDatesAndAgesStatuses(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	id := func(name string) string { return "expiry-" + name + "-" + token }

	ended := func(offset time.Duration) *time.Time {
		at := base.Add(offset)
		return &at
	}

	// An ACTIVE subscription written before ends_at existed.
	noEnd := id("no-end")
	seedSubscription(t, h, noEnd, "ACTIVE", "MONTHLY", base.AddDate(0, 0, -10), nil)

	// Just ended: one hour past its end date.
	justEnded := id("just-ended")
	seedSubscription(t, h, justEnded, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), ended(-time.Hour))

	// Ended exactly at the sweep instant: still past due, not active.
	onTheDot := id("on-the-dot")
	seedSubscription(t, h, onTheDot, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), ended(0))

	// Past due but inside the grace period: keeps access, keeps PAST_DUE.
	inGrace := id("in-grace")
	seedSubscription(t, h, inGrace, "PAST_DUE", "MONTHLY", base.AddDate(0, -1, 0), ended(-2*24*time.Hour))

	// Past due beyond the grace period: suspended.
	afterGrace := id("after-grace")
	seedSubscription(t, h, afterGrace, "PAST_DUE", "MONTHLY", base.AddDate(0, -1, 0), ended(-8*24*time.Hour))

	// Renewed: the end date was pushed forward, so it is active again.
	renewed := id("renewed")
	seedSubscription(t, h, renewed, "PAST_DUE", "YEARLY", base.AddDate(-1, 0, 0), ended(24*time.Hour))

	if _, err := worker.Sweep(context.Background(), base); err != nil {
		t.Fatalf("sweep: %v", err)
	}

	// 1. The missing end date comes from the start plus one cycle.
	status, endsAt := readSubscription(t, h, noEnd)
	if status != "ACTIVE" {
		t.Fatalf("no-end status is %q, want ACTIVE", status)
	}
	wantEnd := base.AddDate(0, 0, -10).AddDate(0, 1, 0)
	if !endsAt.Equal(wantEnd) {
		t.Fatalf("no-end ends_at is %s, want %s", endsAt, wantEnd)
	}

	// 3. An ended period moves the school into arrears.
	if status, _ := readSubscription(t, h, justEnded); status != "PAST_DUE" {
		t.Fatalf("just-ended status is %q, want PAST_DUE", status)
	}
	if status, _ := readSubscription(t, h, onTheDot); status != "PAST_DUE" {
		t.Fatalf("on-the-dot status is %q, want PAST_DUE", status)
	}

	// 4. Grace decides between arrears and suspension.
	if status, _ := readSubscription(t, h, inGrace); status != "PAST_DUE" {
		t.Fatalf("in-grace status is %q, want PAST_DUE", status)
	}
	if status, _ := readSubscription(t, h, afterGrace); status != "SUSPENDED" {
		t.Fatalf("after-grace status is %q, want SUSPENDED", status)
	}

	// 2. A renewed end date restores the subscription.
	if status, _ := readSubscription(t, h, renewed); status != "ACTIVE" {
		t.Fatalf("renewed status is %q, want ACTIVE", status)
	}

	// A second sweep must not move anything, so a frequent ticker is harmless.
	if _, err := worker.Sweep(context.Background(), base); err != nil {
		t.Fatalf("second sweep: %v", err)
	}
	for name, want := range map[string]string{
		noEnd:      "ACTIVE",
		justEnded:  "PAST_DUE",
		onTheDot:   "PAST_DUE",
		inGrace:    "PAST_DUE",
		afterGrace: "SUSPENDED",
		renewed:    "ACTIVE",
	} {
		if status, _ := readSubscription(t, h, name); status != want {
			t.Fatalf("%s status is %q after a second sweep, want %q", name, status, want)
		}
	}
}

// A yearly subscription spans twelve months, not one. The cycle column is what
// mark-paid uses too, so the job has to read it the same way.
func TestSubscriptionSweepHonoursTheYearlyCycle(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	tenantID := fmt.Sprintf("expiry-yearly-%d", time.Now().UnixNano())

	seedSubscription(t, h, tenantID, "ACTIVE", "YEARLY", base.AddDate(0, 0, -30), nil)
	if _, err := worker.Sweep(context.Background(), base); err != nil {
		t.Fatalf("sweep: %v", err)
	}

	status, endsAt := readSubscription(t, h, tenantID)
	if status != "ACTIVE" {
		t.Fatalf("status is %q, want ACTIVE", status)
	}
	wantEnd := base.AddDate(0, 0, -30).AddDate(1, 0, 0)
	if !endsAt.Equal(wantEnd) {
		t.Fatalf("yearly ends_at is %s, want %s", endsAt, wantEnd)
	}
}
