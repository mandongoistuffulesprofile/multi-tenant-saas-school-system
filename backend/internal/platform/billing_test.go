package platform

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/email"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

// Billing handlers are the platform's money path: an invoice has to be stored
// with the right amount and due date, mark-paid has to settle the oldest debt
// and extend the period by the cycle, and reminders must not nag a school
// before the due date or more than once every seven days. These tests drive
// the real handlers against a migrated database.

// billingCall builds a request context that carries a platform transaction,
// runs fn, and commits on success or rolls back on an error status.
func billingCall(t *testing.T, h *Handler, method, path string, body any, params gin.Params, fn func(*gin.Context)) *httptest.ResponseRecorder {
	t.Helper()
	var reader *bytes.Reader
	if body != nil {
		payload, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal: %v", err)
		}
		reader = bytes.NewReader(payload)
	} else {
		reader = bytes.NewReader(nil)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(method, path, reader)
	c.Request.Header.Set("Content-Type", "application/json")
	c.Params = params
	tx := platformTx(t, h)
	c.Set("tx", tx)
	fn(c)
	if w.Code >= 400 {
		tx.Rollback()
		return w
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}
	return w
}

func subscriptionIDFor(t *testing.T, h *Handler, tenantID string) string {
	t.Helper()
	tx := platformTx(t, h)
	defer tx.Rollback()
	var id string
	if err := tx.QueryRow(`SELECT subscription_id FROM subscriptions WHERE tenant_id = $1`, tenantID).Scan(&id); err != nil {
		t.Fatalf("read subscription id: %v", err)
	}
	return id
}

func cleanupInvoices(t *testing.T, h *Handler, tenantID string) {
	t.Helper()
	t.Cleanup(func() {
		tx := platformTx(t, h)
		defer tx.Rollback()
		_, _ = tx.Exec(`DELETE FROM platform_invoices WHERE tenant_id = $1`, tenantID)
	})
}

func TestIssuePlatformInvoiceStoresThePlanPrice(t *testing.T) {
	h, _ := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	tenantID := fmt.Sprintf("bi-%d", time.Now().UnixNano())
	seedSubscription(t, h, tenantID, "ACTIVE", "TERM", base.AddDate(0, -1, 0), ptrTime(base.AddDate(0, 1, 0)))
	cleanupInvoices(t, h, tenantID)

	var termly string
	var currency string
	tx := platformTx(t, h)
	if err := tx.QueryRow(
		`SELECT p.price_termly, p.currency FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.tenant_id = $1`, tenantID).Scan(&termly, &currency); err != nil {
		tx.Rollback()
		t.Fatalf("read plan price: %v", err)
	}
	tx.Rollback()

	// No amount given: the invoice must use the school's plan price.
	w := billingCall(t, h, http.MethodPost, "/platform/invoices", map[string]any{"tenant_id": tenantID}, nil, h.IssuePlatformInvoice)
	if w.Code != http.StatusCreated {
		t.Fatalf("issue invoice: got %d, want 201: %s", w.Code, w.Body.String())
	}
	body := decodeBody(t, w)
	gotAmount := money.New(fmt.Sprint(body["amount"]))
	if !gotAmount.Equal(money.New(termly)) {
		t.Fatalf("invoice amount = %v, want plan price %v", body["amount"], termly)
	}
	if got, _ := body["currency"].(string); got != currency {
		t.Fatalf("invoice currency = %q, want %q", got, currency)
	}
	if got, _ := body["status"].(string); got != "SENT" {
		t.Fatalf("invoice status = %q, want SENT", got)
	}
	wantDue := time.Now().AddDate(0, 0, 14).Format("2006-01-02")
	if got, _ := body["due_date"].(string); got != wantDue {
		t.Fatalf("invoice due date = %q, want %q", got, wantDue)
	}

	// The row is really stored, with the same amount and status.
	invoiceID, _ := body["invoice_id"].(string)
	tx = platformTx(t, h)
	defer tx.Rollback()
	var storedAmount string
	var storedStatus, storedDue string
	if err := tx.QueryRow(
		`SELECT amount, status, due_date::text FROM platform_invoices WHERE invoice_id = $1`,
		invoiceID).Scan(&storedAmount, &storedStatus, &storedDue); err != nil {
		t.Fatalf("read stored invoice: %v", err)
	}
	if !money.New(storedAmount).Equal(money.New(termly)) || storedStatus != "SENT" || storedDue != wantDue {
		t.Fatalf("stored invoice = %v/%s/%s, want %v/SENT/%s", storedAmount, storedStatus, storedDue, termly, wantDue)
	}

	// An operator-typed amount and due date are kept as given.
	w = billingCall(t, h, http.MethodPost, "/platform/invoices", map[string]any{
		"tenant_id": tenantID, "amount": 1234.5, "due_date": "2026-07-01",
	}, nil, h.IssuePlatformInvoice)
	if w.Code != http.StatusCreated {
		t.Fatalf("issue custom invoice: got %d, want 201: %s", w.Code, w.Body.String())
	}
	body = decodeBody(t, w)
	if got, _ := body["amount"].(string); got == "" || !money.New(got).Equal(money.New("1234.5")) {
		t.Fatalf("custom invoice amount = %v, want 1234.5", body["amount"])
	}
	if got, _ := body["due_date"].(string); got != "2026-07-01" {
		t.Fatalf("custom invoice due date = %q, want 2026-07-01", got)
	}
}

// insertPlatformInvoice stores an invoice directly so a test can set the
// payment state the sweep must react to.
func insertPlatformInvoice(t *testing.T, h *Handler, tenantID, number, status string, paidAt *time.Time) string {
	t.Helper()
	tx := platformTx(t, h)
	defer tx.Rollback()
	var id string
	if err := tx.QueryRow(
		`INSERT INTO platform_invoices (tenant_id, invoice_number, amount, currency, status, issue_date, due_date, paid_at)
		 VALUES ($1, $2, 1000, 'KES', $3, CURRENT_DATE, CURRENT_DATE + 14, $4)
		 RETURNING invoice_id`,
		tenantID, number, status, paidAt).Scan(&id); err != nil {
		t.Fatalf("insert invoice %s: %v", number, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit invoice %s: %v", number, err)
	}
	return id
}

func readSubscriptionEndSource(t *testing.T, h *Handler, tenantID string) string {
	t.Helper()
	tx := platformTx(t, h)
	defer tx.Rollback()
	var source string
	if err := tx.QueryRow(
		`SELECT COALESCE(ends_at_source, '') FROM subscriptions WHERE tenant_id = $1`, tenantID,
	).Scan(&source); err != nil {
		t.Fatalf("read ends_at_source: %v", err)
	}
	return source
}

func TestListSubscriptionsReportsEndDateSource(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	now := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())

	// Activation path: an expired subscription reactivated in the console.
	activated := "source-activated-" + token
	seedSubscription(t, h, activated, "ACTIVE", "TERM", now.AddDate(0, -2, 0), ptrTime(now.AddDate(0, 0, -5)))
	cleanupInvoices(t, h, activated)
	activatedSubID := subscriptionIDFor(t, h, activated)
	w := billingCall(t, h, http.MethodPatch, "/platform/subscriptions/"+activatedSubID,
		map[string]any{"status": "ACTIVE"}, gin.Params{{Key: "id", Value: activatedSubID}}, h.UpdateSubscription)
	if w.Code != http.StatusOK {
		t.Fatalf("reactivate subscription: got %d, want 200: %s", w.Code, w.Body.String())
	}
	if source := readSubscriptionEndSource(t, h, activated); source != "ACTIVATION" {
		t.Fatalf("activated source = %q, want ACTIVATION", source)
	}

	// Renewal path: a paid invoice credited by the sweep.
	renewed := "source-renewed-" + token
	seedSubscription(t, h, renewed, "PAST_DUE", "TERM", now.AddDate(0, -2, 0), ptrTime(now.AddDate(0, 0, -5)))
	cleanupInvoices(t, h, renewed)
	insertPlatformInvoice(t, h, renewed, "SRC-PAID-"+token, "PAID", nil)
	if _, err := worker.Sweep(context.Background(), now); err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if source := readSubscriptionEndSource(t, h, renewed); source != "RENEWAL" {
		t.Fatalf("renewed source = %q, want RENEWAL", source)
	}

	// The platform list returns the end date and its source for both schools.
	w = billingCall(t, h, http.MethodGet, "/platform/subscriptions", nil, nil, h.ListSubscriptions)
	if w.Code != http.StatusOK {
		t.Fatalf("list subscriptions: got %d, want 200: %s", w.Code, w.Body.String())
	}
	var subs []Subscription
	if err := json.Unmarshal(w.Body.Bytes(), &subs); err != nil {
		t.Fatalf("decode subscriptions: %v", err)
	}
	byTenant := map[string]Subscription{}
	for _, sub := range subs {
		byTenant[sub.TenantID] = sub
	}
	for tenantID, wantSource := range map[string]string{activated: "ACTIVATION", renewed: "RENEWAL"} {
		sub, ok := byTenant[tenantID]
		if !ok {
			t.Fatalf("subscription for %s missing from list", tenantID)
		}
		if sub.EndsAt == "" {
			t.Fatalf("%s ends_at is empty, want a date", tenantID)
		}
		if sub.EndsAtSource != wantSource {
			t.Fatalf("%s ends_at_source = %q, want %q", tenantID, sub.EndsAtSource, wantSource)
		}
	}
}

func readInvoicePayment(t *testing.T, h *Handler, id string) (status string, paidAt, appliedAt *time.Time) {
	t.Helper()
	tx := platformTx(t, h)
	defer tx.Rollback()
	if err := tx.QueryRow(
		`SELECT status, paid_at, renewal_applied_at FROM platform_invoices WHERE invoice_id = $1`, id,
	).Scan(&status, &paidAt, &appliedAt); err != nil {
		t.Fatalf("read invoice payment: %v", err)
	}
	return status, paidAt, appliedAt
}

func TestSubscriptionSweepRenewsFromPaidPlatformInvoices(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	base := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	token := fmt.Sprintf("%d", time.Now().UnixNano())

	// Monthly school, suspended, with two PAID invoices: two cycles from now.
	monthly := "renew-paid-monthly-" + token
	seedSubscription(t, h, monthly, "SUSPENDED", "TERM", base.AddDate(0, -3, 0), ptrTime(base.AddDate(0, 0, -10)))
	cleanupInvoices(t, h, monthly)
	paidEarlier := base.AddDate(0, 0, -2)
	firstID := insertPlatformInvoice(t, h, monthly, "RENEW-A-"+token, "PAID", &paidEarlier)
	secondID := insertPlatformInvoice(t, h, monthly, "RENEW-B-"+token, "PAID", nil)

	// Yearly school, past due, with one PAID invoice: twelve months from now.
	yearly := "renew-paid-yearly-" + token
	seedSubscription(t, h, yearly, "PAST_DUE", "YEARLY", base.AddDate(-2, 0, 0), ptrTime(base.AddDate(0, 0, -5)))
	cleanupInvoices(t, h, yearly)
	yearlyInvoiceID := insertPlatformInvoice(t, h, yearly, "RENEW-Y-"+token, "PAID", &paidEarlier)

	// Unpaid SENT invoice: must not renew or be marked applied.
	unpaid := "renew-unpaid-" + token
	seedSubscription(t, h, unpaid, "PAST_DUE", "TERM", base.AddDate(0, -2, 0), ptrTime(base.AddDate(0, 0, -5)))
	cleanupInvoices(t, h, unpaid)
	sentID := insertPlatformInvoice(t, h, unpaid, "RENEW-SENT-"+token, "SENT", nil)

	res, err := worker.Sweep(context.Background(), base)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if res.RenewalsApplied != 3 {
		t.Fatalf("renewals_applied = %d, want 3", res.RenewalsApplied)
	}

	status, endsAt := readSubscription(t, h, monthly)
	wantMonthlyEnd := base.AddDate(0, 6, 0)
	if status != "ACTIVE" {
		t.Fatalf("monthly status = %q, want ACTIVE", status)
	}
	if !endsAt.Equal(wantMonthlyEnd) {
		t.Fatalf("monthly ends_at = %s, want %s (two cycles from the sweep instant)", endsAt, wantMonthlyEnd)
	}

	status, endsAt = readSubscription(t, h, yearly)
	wantYearlyEnd := base.AddDate(1, 0, 0)
	if status != "ACTIVE" {
		t.Fatalf("yearly status = %q, want ACTIVE", status)
	}
	if !endsAt.Equal(wantYearlyEnd) {
		t.Fatalf("yearly ends_at = %s, want %s (one year from the sweep instant)", endsAt, wantYearlyEnd)
	}
	for tenantID, wantSource := range map[string]string{monthly: "RENEWAL", yearly: "RENEWAL"} {
		if source := readSubscriptionEndSource(t, h, tenantID); source != wantSource {
			t.Fatalf("%s ends_at_source = %q, want %q", tenantID, source, wantSource)
		}
	}

	if status, _ := readSubscription(t, h, unpaid); status != "PAST_DUE" {
		t.Fatalf("unpaid school status = %q, want PAST_DUE", status)
	}
	if st, _, applied := readInvoicePayment(t, h, sentID); st != "SENT" || applied != nil {
		t.Fatalf("unpaid invoice = %s (applied %v), want SENT and unapplied", st, applied)
	}
	for name, id := range map[string]string{"first": firstID, "second": secondID, "yearly": yearlyInvoiceID} {
		if st, paidAt, applied := readInvoicePayment(t, h, id); st != "PAID" || paidAt == nil || applied == nil {
			t.Fatalf("%s paid invoice = %s (paid %v, applied %v), want PAID with both stamps", name, st, paidAt, applied)
		}
	}

	// A second sweep must not credit the same paid invoices again.
	if _, err := worker.Sweep(context.Background(), base); err != nil {
		t.Fatalf("second sweep: %v", err)
	}
	if _, endsAgain := readSubscription(t, h, monthly); !endsAgain.Equal(wantMonthlyEnd) {
		t.Fatalf("monthly ends_at after second sweep = %s, want %s", endsAgain, wantMonthlyEnd)
	}
	if _, endsAgain := readSubscription(t, h, yearly); !endsAgain.Equal(wantYearlyEnd) {
		t.Fatalf("yearly ends_at after second sweep = %s, want %s", endsAgain, wantYearlyEnd)
	}
}

func TestMarkPlatformInvoicePaidRenewsAndIsIdempotent(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	now := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "invoice-paid-" + token
	seedSubscription(t, h, tenantID, "SUSPENDED", "TERM", now.AddDate(0, -2, 0), ptrTime(now.AddDate(0, 0, -10)))
	cleanupInvoices(t, h, tenantID)
	invoiceID := insertPlatformInvoice(t, h, tenantID, "PLAT-PAY-"+token, "SENT", nil)

	w := billingCall(t, h, http.MethodPost, "/platform/invoices/"+invoiceID+"/mark-paid", nil,
		gin.Params{{Key: "id", Value: invoiceID}}, h.MarkPlatformInvoicePaid)
	if w.Code != http.StatusOK {
		t.Fatalf("mark invoice paid: got %d, want 200: %s", w.Code, w.Body.String())
	}
	body := decodeBody(t, w)
	if got, _ := body["status"].(string); got != "PAID" {
		t.Fatalf("invoice status = %q, want PAID", got)
	}
	if applied, _ := body["renewal_applied"].(bool); !applied {
		t.Fatalf("renewal_applied = %v, want true", body["renewal_applied"])
	}
	if got, _ := body["subscription_status"].(string); got != "ACTIVE" {
		t.Fatalf("subscription_status = %q, want ACTIVE", got)
	}

	status, endsAt := readSubscription(t, h, tenantID)
	wantEnd := now.AddDate(0, 3, 0)
	if status != "ACTIVE" {
		t.Fatalf("subscription status = %q, want ACTIVE", status)
	}
	if diff := endsAt.Sub(wantEnd); diff < -2*time.Minute || diff > 2*time.Minute {
		t.Fatalf("ends_at = %s, want about one term from now (%s)", endsAt, wantEnd)
	}
	if st, paidAt, appliedAt := readInvoicePayment(t, h, invoiceID); st != "PAID" || paidAt == nil || appliedAt == nil {
		t.Fatalf("stored invoice = %s (paid %v, applied %v), want PAID with both stamps", st, paidAt, appliedAt)
	}

	// A second call must not add another month.
	w = billingCall(t, h, http.MethodPost, "/platform/invoices/"+invoiceID+"/mark-paid", nil,
		gin.Params{{Key: "id", Value: invoiceID}}, h.MarkPlatformInvoicePaid)
	if w.Code != http.StatusOK {
		t.Fatalf("second mark invoice paid: got %d, want 200: %s", w.Code, w.Body.String())
	}
	body = decodeBody(t, w)
	if applied, _ := body["renewal_applied"].(bool); applied {
		t.Fatalf("second call renewal_applied = true, want false")
	}
	if _, endsAgain := readSubscription(t, h, tenantID); !endsAgain.Equal(endsAt) {
		t.Fatalf("ends_at after second call = %s, want %s", endsAgain, endsAt)
	}

	// The sweep must also leave the already-applied invoice alone.
	if _, err := worker.Sweep(context.Background(), time.Now().UTC()); err != nil {
		t.Fatalf("sweep after mark paid: %v", err)
	}
	if _, endsSwept := readSubscription(t, h, tenantID); !endsSwept.Equal(endsAt) {
		t.Fatalf("ends_at after sweep = %s, want %s", endsSwept, endsAt)
	}

	// An unknown invoice is a 404, not a renewal.
	w = billingCall(t, h, http.MethodPost, "/platform/invoices/00000000-0000-0000-0000-000000000000/mark-paid", nil,
		gin.Params{{Key: "id", Value: "00000000-0000-0000-0000-000000000000"}}, h.MarkPlatformInvoicePaid)
	if w.Code != http.StatusNotFound {
		t.Fatalf("unknown invoice: got %d, want 404: %s", w.Code, w.Body.String())
	}
}

func TestMarkSubscriptionPaidExtendsCycleAndSettlesOldestInvoice(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	now := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())

	// Monthly school whose period ended five days ago.
	monthly := "billing-paid-monthly-" + token
	seedSubscription(t, h, monthly, "PAST_DUE", "TERM", now.AddDate(0, -2, 0), ptrTime(now.AddDate(0, 0, -5)))
	cleanupInvoices(t, h, monthly)
	subID := subscriptionIDFor(t, h, monthly)

	// Two unpaid invoices; the older due date is the one that must settle.
	insertInvoice := func(tenantID, number, status, dueDate string, reminderAt *time.Time) string {
		t.Helper()
		tx := platformTx(t, h)
		defer tx.Rollback()
		var id string
		if err := tx.QueryRow(
			`INSERT INTO platform_invoices (tenant_id, invoice_number, amount, currency, status, issue_date, due_date, reminder_sent_at)
			 VALUES ($1, $2, 1000, 'KES', $3, CURRENT_DATE, $4::date, $5)
			 RETURNING invoice_id`,
			tenantID, number, status, dueDate, reminderAt).Scan(&id); err != nil {
			t.Fatalf("insert invoice %s: %v", number, err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit invoice %s: %v", number, err)
		}
		return id
	}
	olderID := insertInvoice(monthly, "PLAT-OLD-"+token, "SENT", "2026-01-01", nil)
	newerID := insertInvoice(monthly, "PLAT-NEW-"+token, "SENT", "2026-02-01", nil)

	w := billingCall(t, h, http.MethodPost, "/platform/subscriptions/"+subID+"/mark-paid", nil,
		gin.Params{{Key: "id", Value: subID}}, h.MarkSubscriptionPaid)
	if w.Code != http.StatusOK {
		t.Fatalf("mark paid: got %d, want 200: %s", w.Code, w.Body.String())
	}

	body := decodeBody(t, w)
	if got, _ := body["status"].(string); got != "ACTIVE" {
		t.Fatalf("status = %q, want ACTIVE", got)
	}
	if got, _ := body["invoice_settled"].(string); got != "PLAT-OLD-"+token {
		t.Fatalf("settled invoice = %q, want the oldest unpaid invoice", got)
	}

	status, endsAt := readSubscription(t, h, monthly)
	if status != "ACTIVE" {
		t.Fatalf("stored status = %q, want ACTIVE", status)
	}
	wantEnd := now.AddDate(0, 3, 0)
	if diff := endsAt.Sub(wantEnd); diff < -2*time.Minute || diff > 2*time.Minute {
		t.Fatalf("ends_at = %s, want about one term from now (%s)", endsAt, wantEnd)
	}

	// Oldest invoice is PAID with a paid_at stamp; the newer one is untouched.
	readInvoice := func(id string) (status string, paidAt *time.Time) {
		t.Helper()
		tx := platformTx(t, h)
		defer tx.Rollback()
		if err := tx.QueryRow(`SELECT status, paid_at FROM platform_invoices WHERE invoice_id = $1`, id).
			Scan(&status, &paidAt); err != nil {
			t.Fatalf("read invoice: %v", err)
		}
		return status, paidAt
	}
	if st, paidAt := readInvoice(olderID); st != "PAID" || paidAt == nil {
		t.Fatalf("oldest invoice = %s (paid_at %v), want PAID with a paid_at time", st, paidAt)
	}
	if _, _, appliedAt := readInvoicePayment(t, h, olderID); appliedAt == nil {
		t.Fatalf("oldest invoice renewal_applied_at = nil, want the mark-paid action to stamp it")
	}
	if st, paidAt := readInvoice(newerID); st != "SENT" || paidAt != nil {
		t.Fatalf("newer invoice = %s (paid_at %v), want SENT and unpaid", st, paidAt)
	}

	// A yearly school gets twelve months, not one.
	yearly := "billing-paid-yearly-" + token
	seedSubscription(t, h, yearly, "PAST_DUE", "YEARLY", now.AddDate(-2, 0, 0), ptrTime(now.AddDate(0, 0, -5)))
	cleanupInvoices(t, h, yearly)
	yearlySubID := subscriptionIDFor(t, h, yearly)

	w = billingCall(t, h, http.MethodPost, "/platform/subscriptions/"+yearlySubID+"/mark-paid", nil,
		gin.Params{{Key: "id", Value: yearlySubID}}, h.MarkSubscriptionPaid)
	if w.Code != http.StatusOK {
		t.Fatalf("mark yearly paid: got %d, want 200: %s", w.Code, w.Body.String())
	}
	_, monthlyEnd := readSubscription(t, h, monthly)
	_, yearlyEnd := readSubscription(t, h, yearly)
	wantYearlyEnd := now.AddDate(1, 0, 0)
	if diff := yearlyEnd.Sub(wantYearlyEnd); diff < -2*time.Minute || diff > 2*time.Minute {
		t.Fatalf("yearly ends_at = %s, want about twelve months from now (%s)", yearlyEnd, wantYearlyEnd)
	}

	// The sweep must not extend these schools again for the settled invoices.
	if _, err := worker.Sweep(context.Background(), now); err != nil {
		t.Fatalf("sweep after mark paid: %v", err)
	}
	if _, got := readSubscription(t, h, monthly); !got.Equal(monthlyEnd) {
		t.Fatalf("monthly ends_at after sweep = %s, want %s", got, monthlyEnd)
	}
	if _, got := readSubscription(t, h, yearly); !got.Equal(yearlyEnd) {
		t.Fatalf("yearly ends_at after sweep = %s, want %s", got, yearlyEnd)
	}
}

type captureSender struct {
	sent []sentMail
}

func (s *captureSender) Send(to, subject, body string) error {
	s.sent = append(s.sent, sentMail{to: to, subject: subject, body: body})
	return nil
}

func TestSendBillingRemindersSkipsNotYetDueAndHonoursSevenDayHold(t *testing.T) {
	h, _ := newSubscriptionWorker(t)
	now := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "billing-remind-" + token
	seedSubscription(t, h, tenantID, "ACTIVE", "TERM", now.AddDate(0, -1, 0), ptrTime(now.AddDate(0, 1, 0)))
	cleanupInvoices(t, h, tenantID)
	address := "billing-admin-" + token + "@example.test"
	seedSchoolAdmin(t, h, tenantID, address)

	insertInvoice := func(number, status string, dueDate time.Time, reminderAt *time.Time) string {
		t.Helper()
		tx := platformTx(t, h)
		defer tx.Rollback()
		var id string
		if err := tx.QueryRow(
			`INSERT INTO platform_invoices (tenant_id, invoice_number, amount, currency, status, issue_date, due_date, reminder_sent_at)
			 VALUES ($1, $2, 500, 'KES', $3, CURRENT_DATE, $4::date, $5)
			 RETURNING invoice_id`,
			tenantID, number, status, dueDate.Format("2006-01-02"), reminderAt).Scan(&id); err != nil {
			t.Fatalf("insert invoice %s: %v", number, err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit invoice %s: %v", number, err)
		}
		return id
	}

	// Not yet due: must be skipped.
	futureID := insertInvoice("REM-FUTURE-"+token, "SENT", now.AddDate(0, 0, 5), nil)
	// Due today, never reminded: must be sent.
	dueNowID := insertInvoice("REM-DUE-"+token, "SENT", now, nil)
	// Overdue but reminded two days ago: inside the 7-day hold, skipped.
	heldAt := now.AddDate(0, 0, -2)
	heldID := insertInvoice("REM-HELD-"+token, "SENT", now.AddDate(0, 0, -10), &heldAt)
	// Overdue and last reminded eight days ago: hold expired, must be sent.
	oldAt := now.AddDate(0, 0, -8)
	expiredHoldID := insertInvoice("REM-EXPIRED-"+token, "SENT", now.AddDate(0, 0, -15), &oldAt)
	// Already paid: never reminded.
	paidID := insertInvoice("REM-PAID-"+token, "PAID", now.AddDate(0, 0, -20), nil)

	previous := email.Default
	sender := &captureSender{}
	email.Default = sender
	t.Cleanup(func() { email.Default = previous })

	w := billingCall(t, h, http.MethodPost, "/platform/billing/reminders", nil, nil, h.SendBillingReminders)
	if w.Code != http.StatusOK {
		t.Fatalf("send reminders: got %d, want 200: %s", w.Code, w.Body.String())
	}

	if len(sender.sent) != 2 {
		t.Fatalf("sent %d reminders, want 2: %+v", len(sender.sent), sender.sent)
	}
	for _, mail := range sender.sent {
		if mail.to != address {
			t.Fatalf("reminder went to %q, want %q", mail.to, address)
		}
	}
	subjects := sender.sent[0].subject + " " + sender.sent[1].subject
	if !strings.Contains(subjects, "REM-DUE-"+token) || !strings.Contains(subjects, "REM-EXPIRED-"+token) {
		t.Fatalf("reminder subjects %q do not name the two due invoices", subjects)
	}
	if strings.Contains(subjects, "REM-FUTURE-"+token) || strings.Contains(subjects, "REM-HELD-"+token) || strings.Contains(subjects, "REM-PAID-"+token) {
		t.Fatalf("reminder subjects %q include an invoice that should be skipped", subjects)
	}

	// Only the two sent invoices get a fresh reminder_sent_at; the held one
	// keeps its old stamp and the skipped ones stay NULL.
	reminderAt := func(id string) *time.Time {
		t.Helper()
		tx := platformTx(t, h)
		defer tx.Rollback()
		var at *time.Time
		if err := tx.QueryRow(`SELECT reminder_sent_at FROM platform_invoices WHERE invoice_id = $1`, id).Scan(&at); err != nil {
			t.Fatalf("read reminder_sent_at: %v", err)
		}
		return at
	}
	if at := reminderAt(dueNowID); at == nil || time.Since(*at) > 2*time.Minute {
		t.Fatalf("due invoice reminder_sent_at = %v, want about now", at)
	}
	if at := reminderAt(expiredHoldID); at == nil || time.Since(*at) > 2*time.Minute {
		t.Fatalf("expired-hold invoice reminder_sent_at = %v, want about now", at)
	}
	if at := reminderAt(heldID); at == nil || at.Sub(heldAt).Abs() > time.Minute {
		t.Fatalf("held invoice reminder_sent_at = %v, want the old stamp %v", at, heldAt)
	}
	if at := reminderAt(futureID); at != nil {
		t.Fatalf("not-yet-due invoice reminder_sent_at = %v, want NULL", at)
	}
	if at := reminderAt(paidID); at != nil {
		t.Fatalf("paid invoice reminder_sent_at = %v, want NULL", at)
	}

	// A second run right away must not send again: the fresh stamps hold.
	sender.sent = nil
	w = billingCall(t, h, http.MethodPost, "/platform/billing/reminders", nil, nil, h.SendBillingReminders)
	if w.Code != http.StatusOK {
		t.Fatalf("second send reminders: got %d, want 200: %s", w.Code, w.Body.String())
	}
	if len(sender.sent) != 0 {
		t.Fatalf("second run sent %d reminders, want 0: %+v", len(sender.sent), sender.sent)
	}
}

// The scheduled worker must send overdue reminders on its own, without an
// admin calling the endpoint. RunEvery runs one pass on boot and then ticks,
// so a short interval exercises the scheduled path end to end.
func TestSubscriptionWorkerRunSendsOverdueBillingReminders(t *testing.T) {
	h, worker := newSubscriptionWorker(t)
	now := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "billing-scheduled-" + token
	seedSubscription(t, h, tenantID, "ACTIVE", "TERM", now.AddDate(0, -1, 0), ptrTime(now.AddDate(0, 1, 0)))
	cleanupInvoices(t, h, tenantID)
	address := "billing-scheduled-admin-" + token + "@example.test"
	seedSchoolAdmin(t, h, tenantID, address)

	number := "REM-SCHEDULED-" + token
	tx := platformTx(t, h)
	var invoiceID string
	if err := tx.QueryRow(
		`INSERT INTO platform_invoices (tenant_id, invoice_number, amount, currency, status, issue_date, due_date)
		 VALUES ($1, $2, 750, 'KES', 'SENT', CURRENT_DATE, $3::date)
		 RETURNING invoice_id`,
		tenantID, number, now.AddDate(0, 0, -3).Format("2006-01-02")).Scan(&invoiceID); err != nil {
		tx.Rollback()
		t.Fatalf("insert overdue invoice: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit overdue invoice: %v", err)
	}

	var sent []sentMail
	worker.sendEmail = func(to, subject, body string) error {
		sent = append(sent, sentMail{to: to, subject: subject, body: body})
		return nil
	}

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		worker.RunEvery(ctx, 20*time.Millisecond)
		close(done)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})

	readReminderAt := func() *time.Time {
		t.Helper()
		rtx := platformTx(t, h)
		defer rtx.Rollback()
		var at *time.Time
		if err := rtx.QueryRow(`SELECT reminder_sent_at FROM platform_invoices WHERE invoice_id = $1`, invoiceID).Scan(&at); err != nil {
			t.Fatalf("read reminder_sent_at: %v", err)
		}
		return at
	}

	deadline := time.Now().Add(3 * time.Second)
	for {
		if at := readReminderAt(); at != nil {
			break
		}
		if time.Now().After(deadline) {
			cancel()
			<-done
			t.Fatal("scheduled worker did not stamp reminder_sent_at for the overdue invoice")
		}
		time.Sleep(20 * time.Millisecond)
	}
	cancel()
	<-done

	found := false
	for _, mail := range sent {
		if mail.to != address {
			continue
		}
		found = true
		if !strings.Contains(mail.subject, number) {
			t.Fatalf("scheduled reminder subject %q does not name invoice %s", mail.subject, number)
		}
		if !strings.Contains(mail.body, number) {
			t.Fatalf("scheduled reminder body %q does not name invoice %s", mail.body, number)
		}
	}
	if !found {
		t.Fatalf("scheduled worker sent no reminder to %s: %+v", address, sent)
	}
}
