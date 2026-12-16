package platform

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
type sentMail struct{ to, subject, body string }

// seedSchoolAdmin attaches an active school administrator to the tenant so the
// reminder worker has a real recipient address to find.
func seedSchoolAdmin(t *testing.T, h *Handler, tenantID, address string) {
	t.Helper()
	tx := platformTx(t, h)
	defer tx.Rollback()

	var userID string
	if err := tx.QueryRow(
		`INSERT INTO users (email, email_norm) VALUES ($1::citext, lower($1::text)) RETURNING user_id`,
		address).Scan(&userID); err != nil {
		t.Fatalf("create admin user: %v", err)
	}
	if _, err := tx.Exec(
		`INSERT INTO tenant_memberships (user_id, tenant_id, role, status)
		 VALUES ($1, $2, 'SCHOOL_ADMIN', 'ACTIVE')`,
		userID, tenantID); err != nil {
		t.Fatalf("create admin membership: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit admin seed: %v", err)
	}
	t.Cleanup(func() {
		cleanup := platformTx(t, h)
		defer cleanup.Rollback()
		_, _ = cleanup.Exec(`DELETE FROM tenant_memberships WHERE user_id = $1`, userID)
		_, _ = cleanup.Exec(`DELETE FROM users WHERE user_id = $1`, userID)
	})
}

func TestSubscriptionSweepSendsRemindersBeforeAndAfterExpiry(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	id := func(name string) string { return "reminder-" + name + "-" + token }

	at := func(offset time.Duration) *time.Time {
		value := base.Add(offset)
		return &value
	}

	// Ends within the lead window: one reminder before expiry.
	soon := id("soon")
	seedSubscription(t, h, soon, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), at(3*24*time.Hour))
	seedSchoolAdmin(t, h, soon, "soon-"+token+"@example.test")

	// Ends much later: no reminder yet.
	far := id("far")
	seedSubscription(t, h, far, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), at(30*24*time.Hour))
	seedSchoolAdmin(t, h, far, "far-"+token+"@example.test")

	// Already ended and still ACTIVE: the sweep moves it to PAST_DUE and sends
	// the post-expiry reminder in the same pass.
	lapsed := id("lapsed")
	seedSubscription(t, h, lapsed, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), at(-24*time.Hour))
	seedSchoolAdmin(t, h, lapsed, "lapsed-"+token+"@example.test")

	// Suspended after grace: also gets its post-expiry reminder once.
	suspended := id("suspended")
	seedSubscription(t, h, suspended, "SUSPENDED", "MONTHLY", base.AddDate(0, -2, 0), at(-20*24*time.Hour))
	seedSchoolAdmin(t, h, suspended, "suspended-"+token+"@example.test")

	worker.SetBillingContact("renewals@example.test", "+254700000000")
	var sent []sentMail
	worker.sendEmail = func(to, subject, body string) error {
		sent = append(sent, sentMail{to: to, subject: subject, body: body})
		return nil
	}

	res, err := worker.Sweep(context.Background(), base)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if res.RemindersBefore != 1 || res.RemindersAfter != 2 {
		t.Fatalf("reminder counts = before %d after %d, want 1 and 2", res.RemindersBefore, res.RemindersAfter)
	}

	byTo := map[string]sentMail{}
	for _, mail := range sent {
		byTo[mail.to] = mail
	}
	if len(sent) != 3 {
		t.Fatalf("sent %d emails, want 3: %+v", len(sent), sent)
	}

	before := byTo["soon-"+token+"@example.test"]
	if !strings.Contains(before.subject, "ends on 2026-06-04") {
		t.Fatalf("pre-expiry subject %q does not name the due date", before.subject)
	}
	if !strings.Contains(before.body, "renewals@example.test") || !strings.Contains(before.body, "+254700000000") {
		t.Fatalf("pre-expiry body does not show the renewal contact: %s", before.body)
	}

	after := byTo["lapsed-"+token+"@example.test"]
	if !strings.Contains(after.subject, "has expired") {
		t.Fatalf("post-expiry subject %q does not say the subscription expired", after.subject)
	}
	if !strings.Contains(after.body, "2026-05-31") || !strings.Contains(after.body, "renewals@example.test") {
		t.Fatalf("post-expiry body does not name the end date and contact: %s", after.body)
	}
	if _, ok := byTo["far-"+token+"@example.test"]; ok {
		t.Fatal("a subscription ending in 30 days got a reminder")
	}
	if _, ok := byTo["suspended-"+token+"@example.test"]; !ok {
		t.Fatal("a suspended subscription got no post-expiry reminder")
	}
	if status, _ := readSubscription(t, h, lapsed); status != "PAST_DUE" {
		t.Fatalf("lapsed status is %q, want PAST_DUE", status)
	}

	// A second sweep for the same period must not send duplicates.
	sent = nil
	res, err = worker.Sweep(context.Background(), base)
	if err != nil {
		t.Fatalf("second sweep: %v", err)
	}
	if len(sent) != 0 || res.RemindersBefore != 0 || res.RemindersAfter != 0 {
		t.Fatalf("second sweep sent %d emails (%+v)", len(sent), res)
	}

	// Renewal changes ends_at: the new period arms a fresh pre-expiry reminder.
	renewTx := platformTx(t, h)
	if _, err := renewTx.Exec(
		`UPDATE subscriptions SET ends_at = $2 WHERE tenant_id = $1`,
		soon, base.Add(2*24*time.Hour)); err != nil {
		renewTx.Rollback()
		t.Fatalf("renew: %v", err)
	}
	if err := renewTx.Commit(); err != nil {
		t.Fatalf("commit renewal: %v", err)
	}
	sent = nil
	res, err = worker.Sweep(context.Background(), base)
	if err != nil {
		t.Fatalf("sweep after renewal: %v", err)
	}
	if res.RemindersBefore != 1 || len(sent) != 1 || sent[0].to != "soon-"+token+"@example.test" {
		t.Fatalf("renewal reminder = %+v, sent %+v", res, sent)
	}
}

func TestGetSchoolBillingReturnsPlanDueDateAndContact(t *testing.T) {
	h, _ := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	tenantID := fmt.Sprintf("billing-view-%d", time.Now().UnixNano())
	endsAt := base.AddDate(0, 0, 14)

	seedSubscription(t, h, tenantID, "ACTIVE", "YEARLY", base.AddDate(-1, 0, 0), &endsAt)
	h.service.SetBillingContact("renewals@example.test", "+254700000000")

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
		t.Fatalf("status = %d, want 200: %s", w.Code, w.Body.String())
	}
	var got SchoolBilling
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode billing: %v", err)
	}
	if !got.HasSubscription || got.Plan == nil || got.Plan.Name == "" {
		t.Fatalf("billing has no plan: %+v", got)
	}
	if got.DueDate == "" {
		t.Fatal("billing has no due date")
	}
	if got.BillingCycle != "YEARLY" {
		t.Fatalf("billing cycle = %q, want YEARLY", got.BillingCycle)
	}
	if got.RenewalContact.Email != "renewals@example.test" || got.RenewalContact.Phone != "+254700000000" {
		t.Fatalf("renewal contact = %+v, want configured email and phone", got.RenewalContact)
	}
}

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

// setActivation records the instant a plan became ACTIVE, which is what the
// sweep reads when it sets the end date.
func setActivation(t *testing.T, h *Handler, tenantID string, at time.Time) {
	t.Helper()
	tx := platformTx(t, h)
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE subscriptions SET activated_at = $2 WHERE tenant_id = $1`, tenantID, at); err != nil {
		t.Fatalf("set activation: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit activation: %v", err)
	}
}

// A plan that is activated with a stale or missing end date has to get a due
// date from its own cycle in the sweep. Before this, only an operator clicking
// Mark paid produced a correct date, and a reactivated school was moved back to
// PAST_DUE on the next pass.
func TestSubscriptionSweepDatesANewlyActivatedPlan(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	id := func(name string) string { return "activation-" + name + "-" + token }

	// Reactivated monthly plan whose previous period ended long ago.
	monthly := id("monthly")
	seedSubscription(t, h, monthly, "ACTIVE", "MONTHLY", base.AddDate(0, -3, 0), ptrTime(base.AddDate(0, -2, 0)))
	setActivation(t, h, monthly, base)

	// Same for a yearly plan: the cycle decides the length.
	yearly := id("yearly")
	seedSubscription(t, h, yearly, "ACTIVE", "YEARLY", base.AddDate(-2, 0, 0), ptrTime(base.AddDate(-1, 0, 0)))
	setActivation(t, h, yearly, base)

	// A paid renewal already has a later end date; activation must not shorten it.
	paid := id("paid")
	seedSubscription(t, h, paid, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), ptrTime(base.AddDate(0, 0, 10)))
	setActivation(t, h, paid, base.AddDate(0, 0, -1))

	res, err := worker.Sweep(context.Background(), base)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if res.ActivationDated != 2 {
		t.Fatalf("activation dated = %d, want 2", res.ActivationDated)
	}

	status, endsAt := readSubscription(t, h, monthly)
	if status != "ACTIVE" {
		t.Fatalf("monthly status is %q, want ACTIVE", status)
	}
	if want := base.AddDate(0, 1, 0); !endsAt.Equal(want) {
		t.Fatalf("monthly ends_at is %s, want %s", endsAt, want)
	}

	status, endsAt = readSubscription(t, h, yearly)
	if status != "ACTIVE" {
		t.Fatalf("yearly status is %q, want ACTIVE", status)
	}
	if want := base.AddDate(1, 0, 0); !endsAt.Equal(want) {
		t.Fatalf("yearly ends_at is %s, want %s", endsAt, want)
	}

	status, endsAt = readSubscription(t, h, paid)
	if status != "ACTIVE" {
		t.Fatalf("paid status is %q, want ACTIVE", status)
	}
	if want := base.AddDate(0, 0, 10); !endsAt.Equal(want) {
		t.Fatalf("paid ends_at is %s, want the renewal date %s", endsAt, want)
	}

	// The date is written once; a later sweep must report no activation work.
	res, err = worker.Sweep(context.Background(), base)
	if err != nil {
		t.Fatalf("second sweep: %v", err)
	}
	if res.ActivationDated != 0 {
		t.Fatalf("second sweep dated %d activations, want 0", res.ActivationDated)
	}
}

func ptrTime(at time.Time) *time.Time { return &at }

// The API is the other activation path. Upserting a plan as ACTIVE has to start
// a period, or the tenant gate reads the old, expired date on the next request.
func TestUpsertSubscriptionActivatesWithACycleEndDate(t *testing.T) {
	h, _ := newSubscriptionWorker(t)
	base := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())

	post := func(body map[string]any) *httptest.ResponseRecorder {
		payload, _ := json.Marshal(body)
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/platform/subscriptions", strings.NewReader(string(payload)))
		c.Request.Header.Set("Content-Type", "application/json")
		tx := platformTx(t, h)
		c.Set("tx", tx)
		h.UpsertSubscription(c)
		if w.Code != http.StatusOK {
			tx.Rollback()
			t.Fatalf("upsert: got %d, want 200: %s", w.Code, w.Body.String())
		}
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit upsert: %v", err)
		}
		return w
	}

	var planID string
	tx := platformTx(t, h)
	if err := tx.QueryRow(`SELECT plan_id FROM plans WHERE plan_code = 'STANDARD'`).Scan(&planID); err != nil {
		tx.Rollback()
		t.Fatalf("pick plan: %v", err)
	}
	tx.Rollback()

	// A school reactivated after its period ran out.
	stale := "activation-stale-" + token
	seedSubscription(t, h, stale, "ACTIVE", "MONTHLY", base.AddDate(0, -2, 0), ptrTime(base.AddDate(0, -1, 0)))

	post(map[string]any{"tenant_id": stale, "plan_id": planID, "status": "ACTIVE"})

	status, endsAt := readSubscription(t, h, stale)
	if status != "ACTIVE" {
		t.Fatalf("status is %q, want ACTIVE", status)
	}
	days := int(time.Until(endsAt).Hours() / 24)
	if days < 27 || days > 31 {
		t.Fatalf("ends_at is %s (%d days away), want one month from activation", endsAt, days)
	}

	// Activating a plan that still has a live period must not shorten it.
	live := "activation-live-" + token
	liveEnd := base.AddDate(0, 0, 10)
	seedSubscription(t, h, live, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), &liveEnd)

	post(map[string]any{"tenant_id": live, "plan_id": planID, "status": "ACTIVE"})

	// Postgres keeps microseconds, so compare to that precision.
	if _, endsAt := readSubscription(t, h, live); endsAt.Sub(liveEnd).Abs() > time.Microsecond {
		t.Fatalf("live ends_at is %s, want the untouched %s", endsAt, liveEnd)
	}
}
