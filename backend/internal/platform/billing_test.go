package platform

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/email"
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
	seedSubscription(t, h, tenantID, "ACTIVE", "MONTHLY", base.AddDate(0, -1, 0), ptrTime(base.AddDate(0, 1, 0)))
	cleanupInvoices(t, h, tenantID)

	var monthly float64
	var currency string
	tx := platformTx(t, h)
	if err := tx.QueryRow(
		`SELECT p.price_monthly, p.currency FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.tenant_id = $1`, tenantID).Scan(&monthly, &currency); err != nil {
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
	if got, _ := body["amount"].(float64); got != monthly {
		t.Fatalf("invoice amount = %v, want plan price %v", got, monthly)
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
	var storedAmount float64
	var storedStatus, storedDue string
	if err := tx.QueryRow(
		`SELECT amount, status, due_date::text FROM platform_invoices WHERE invoice_id = $1`,
		invoiceID).Scan(&storedAmount, &storedStatus, &storedDue); err != nil {
		t.Fatalf("read stored invoice: %v", err)
	}
	if storedAmount != monthly || storedStatus != "SENT" || storedDue != wantDue {
		t.Fatalf("stored invoice = %v/%s/%s, want %v/SENT/%s", storedAmount, storedStatus, storedDue, monthly, wantDue)
	}

	// An operator-typed amount and due date are kept as given.
	w = billingCall(t, h, http.MethodPost, "/platform/invoices", map[string]any{
		"tenant_id": tenantID, "amount": 1234.5, "due_date": "2026-07-01",
	}, nil, h.IssuePlatformInvoice)
	if w.Code != http.StatusCreated {
		t.Fatalf("issue custom invoice: got %d, want 201: %s", w.Code, w.Body.String())
	}
	body = decodeBody(t, w)
	if got, _ := body["amount"].(float64); got != 1234.5 {
		t.Fatalf("custom invoice amount = %v, want 1234.5", got)
	}
	if got, _ := body["due_date"].(string); got != "2026-07-01" {
		t.Fatalf("custom invoice due date = %q, want 2026-07-01", got)
	}
}

func TestMarkSubscriptionPaidExtendsCycleAndSettlesOldestInvoice(t *testing.T) {
	h, _ := newSubscriptionWorker(t)
	now := time.Now().UTC()
	token := fmt.Sprintf("%d", time.Now().UnixNano())

	// Monthly school whose period ended five days ago.
	monthly := "billing-paid-monthly-" + token
	seedSubscription(t, h, monthly, "PAST_DUE", "MONTHLY", now.AddDate(0, -2, 0), ptrTime(now.AddDate(0, 0, -5)))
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
	wantEnd := now.AddDate(0, 1, 0)
	if diff := endsAt.Sub(wantEnd); diff < -2*time.Minute || diff > 2*time.Minute {
		t.Fatalf("ends_at = %s, want about one month from now (%s)", endsAt, wantEnd)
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
	_, yearlyEnd := readSubscription(t, h, yearly)
	wantYearlyEnd := now.AddDate(1, 0, 0)
	if diff := yearlyEnd.Sub(wantYearlyEnd); diff < -2*time.Minute || diff > 2*time.Minute {
		t.Fatalf("yearly ends_at = %s, want about twelve months from now (%s)", yearlyEnd, wantYearlyEnd)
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
	seedSubscription(t, h, tenantID, "ACTIVE", "MONTHLY", now.AddDate(0, -1, 0), ptrTime(now.AddDate(0, 1, 0)))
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
