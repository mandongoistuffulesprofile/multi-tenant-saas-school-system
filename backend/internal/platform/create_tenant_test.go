package platform

import (
	"bytes"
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

// Onboarding a school creates a real account in the shared users table. Doing it
// twice with the same email or phone has to come back as a stated conflict, not
// as a 500 carrying a unique-index message, and it must not leave a half-built
// school behind.

func newOnboardingHandler(t *testing.T) *Handler {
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
	gin.SetMode(gin.TestMode)
	return NewHandler(NewService(database, nil))
}

func cleanupTenant(t *testing.T, h *Handler, tenantID, email string) {
	t.Helper()
	t.Cleanup(func() {
		// Schools cascade to memberships, finance settings and subscriptions;
		// the administrator account lives on its own.
		_, _ = h.service.database.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
		_, _ = h.service.database.Exec(`DELETE FROM users WHERE email = $1`, email)
	})
}

func postCreateTenant(t *testing.T, h *Handler, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	payload, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodPost, "/platform/tenants", bytes.NewReader(payload))
	c.Request.Header.Set("Content-Type", "application/json")
	h.CreateTenant(c)
	return w
}

func tenantExists(t *testing.T, h *Handler, tenantID string) bool {
	t.Helper()
	var exists bool
	if err := h.service.database.QueryRow(`SELECT EXISTS (SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).
		Scan(&exists); err != nil {
		t.Fatalf("lookup tenant %s: %v", tenantID, err)
	}
	return exists
}

func decodeBody(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode %q: %v", w.Body.String(), err)
	}
	return body
}

func TestCreateTenantReportsDuplicateAdministrator(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	email := "admin-" + token + "@dup-test.example"
	phone := "2547" + token[len(token)-8:]
	otherEmail := "admin-b-" + token + "@dup-test.example"
	otherPhone := "2541" + token[len(token)-8:]

	first := map[string]any{
		"school_name": "Duplicate Test Primary",
		"subdomain":   "dup-a-" + token,
		"admin_email": email,
		"admin_phone": phone,
		"plan_code":   "STANDARD",
	}
	cleanupTenant(t, h, "dup-a-"+token, email)

	if w := postCreateTenant(t, h, first); w.Code != http.StatusCreated {
		t.Fatalf("first onboarding: got %d, want 201: %s", w.Code, w.Body.String())
	}

	t.Run("same email in a different case", func(t *testing.T) {
		second := map[string]any{
			"school_name": "Second Primary",
			"subdomain":   "dup-b-" + token,
			"admin_email": "ADMIN-" + token + "@DUP-TEST.EXAMPLE",
			"admin_phone": otherPhone,
		}
		second["plan_code"] = "STANDARD"
		w := postCreateTenant(t, h, second)
		if w.Code != http.StatusConflict {
			t.Fatalf("got %d, want 409: %s", w.Code, w.Body.String())
		}
		message, _ := decodeBody(t, w)["message"].(string)
		if !bytes.Contains([]byte(message), []byte("administrator email")) {
			t.Fatalf("message %q does not name the administrator email", message)
		}
		if tenantExists(t, h, "dup-b-"+token) {
			t.Fatal("the rejected onboarding left a school row behind")
		}
	})

	t.Run("same phone number", func(t *testing.T) {
		third := map[string]any{
			"school_name": "Third Primary",
			"subdomain":   "dup-c-" + token,
			"admin_email": otherEmail,
			"admin_phone": phone,
		}
		third["plan_code"] = "STANDARD"
		w := postCreateTenant(t, h, third)
		if w.Code != http.StatusConflict {
			t.Fatalf("got %d, want 409: %s", w.Code, w.Body.String())
		}
		message, _ := decodeBody(t, w)["message"].(string)
		if !bytes.Contains([]byte(message), []byte("phone number")) {
			t.Fatalf("message %q does not name the phone number", message)
		}
		if tenantExists(t, h, "dup-c-"+token) {
			t.Fatal("the rejected onboarding left a school row behind")
		}
	})

	t.Run("both already in use", func(t *testing.T) {
		fourth := map[string]any{
			"school_name": "Fourth Primary",
			"subdomain":   "dup-d-" + token,
			"admin_email": email,
			"admin_phone": phone,
		}
		fourth["plan_code"] = "STANDARD"
		w := postCreateTenant(t, h, fourth)
		if w.Code != http.StatusConflict {
			t.Fatalf("got %d, want 409: %s", w.Code, w.Body.String())
		}
		if message, _ := decodeBody(t, w)["message"].(string); !bytes.Contains([]byte(message), []byte("email and phone")) {
			t.Fatalf("message %q does not name both fields", message)
		}
	})
}

func TestCreateTenantSubscribesToTheChosenPlan(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "dup-plan-" + token
	email := "admin-" + token + "@dup-test.example"
	cleanupTenant(t, h, tenantID, email)

	// A plan code used to fail here: the subscription insert pointed at a table
	// that only existed in the archived migration chain.
	w := postCreateTenant(t, h, map[string]any{
		"school_name": "Plan Test Primary",
		"subdomain":   tenantID,
		"admin_email": email,
		"admin_phone": "2547" + token[len(token)-8:],
		"plan_code":   "STANDARD",
	})
	if w.Code != http.StatusCreated {
		t.Fatalf("got %d, want 201: %s", w.Code, w.Body.String())
	}

	// subscriptions is RLS-protected; read it as the platform console does.
	tx := platformTx(t, h)
	defer tx.Rollback()
	var planCode string
	if err := tx.QueryRow(
		`SELECT p.plan_code FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id WHERE s.tenant_id = $1`,
		tenantID).Scan(&planCode); err != nil {
		t.Fatalf("no subscription for the new school: %v", err)
	}
	if planCode != "STANDARD" {
		t.Fatalf("subscribed to %q, want STANDARD", planCode)
	}
}

func TestCreateTenantRejectsAnUnknownPlan(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "dup-plan-unknown-" + token
	email := "admin-unknown-" + token + "@dup-test.example"
	cleanupTenant(t, h, tenantID, email)

	// The plan lookup used to swallow its own miss: the school was created with no
	// subscription, and nobody was told the plan code did not exist.
	w := postCreateTenant(t, h, map[string]any{
		"school_name": "Unknown Plan Primary",
		"subdomain":   tenantID,
		"admin_email": email,
		"admin_phone": "2547" + token[len(token)-8:],
		"plan_code":   "STARTER_PLUS",
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400: %s", w.Code, w.Body.String())
	}
	if body := decodeBody(t, w); body["code"] != "VALIDATION_ERROR" {
		t.Fatalf("code is %v, want VALIDATION_ERROR", body["code"])
	}

	// Refusing the plan must leave nothing behind: the whole create is one tx.
	tx := platformTx(t, h)
	defer tx.Rollback()
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).Scan(&exists); err != nil {
		t.Fatalf("check school: %v", err)
	}
	if exists {
		t.Fatalf("school %q exists after a rejected plan", tenantID)
	}
}

// When a statement inside the create fails, the response has to name that
// statement's error. Postgres aborts the transaction at that point, so an
// unattended error turns every later statement into the same unhelpful message
// ("current transaction is aborted ...") and the create ends at Commit with a
// failure that says nothing about the cause.
func TestCreateTenantReportsTheFailingStatement(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "stmt-fail-" + token
	email := "admin-" + token + "@dup-test.example"
	cleanupTenant(t, h, tenantID, email)

	// The school row is written first and the phone column is 20 characters, so
	// the administrator insert fails after the school exists inside the tx.
	overlongPhone := "254" + strings.Repeat("7", 30)
	w := postCreateTenant(t, h, map[string]any{
		"school_name": "Statement Failure Primary",
		"subdomain":   tenantID,
		"admin_email": email,
		"admin_phone": overlongPhone,
		"plan_code":   "STANDARD",
	})
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("got %d, want 500: %s", w.Code, w.Body.String())
	}

	body := decodeBody(t, w)
	if body["code"] != "DB_ERROR" {
		t.Fatalf("code is %v, want DB_ERROR", body["code"])
	}
	// The response must not echo the driver error (that is a schema map); the
	// detail goes to the log with the request id instead, and the create still
	// has to fail on the statement rather than at Commit.
	message, _ := body["message"].(string)
	for _, leak := range []string{"pq:", "value too long", "varchar"} {
		if strings.Contains(strings.ToLower(message), strings.ToLower(leak)) {
			t.Fatalf("message %q leaks the driver error", message)
		}
	}
	if strings.TrimSpace(message) == "" {
		t.Fatalf("message is empty")
	}

	// And the school written before the failure must not survive it.
	tx := platformTx(t, h)
	defer tx.Rollback()
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM schools WHERE tenant_id = $1)`, tenantID).Scan(&exists); err != nil {
		t.Fatalf("check school: %v", err)
	}
	if exists {
		t.Fatalf("school %q survived a failed create", tenantID)
	}
}

func TestCreateTenantStoresTheAdministratorName(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	email := "admin-name-" + token + "@dup-test.example"
	tenantID := "dup-name-" + token

	cleanupTenant(t, h, tenantID, email)

	// The console used to write the name into staff_memberships, a table no
	// migration creates: onboarding with a name failed after the user row was
	// written. The name belongs on the users row.
	w := postCreateTenant(t, h, map[string]any{
		"school_name":     "Named Admin Primary",
		"subdomain":       tenantID,
		"admin_email":     email,
		"admin_phone":     "2547" + token[len(token)-8:],
		"admin_full_name": "Wanjiku Mary Njeri",
		"plan_code":       "STANDARD",
	})
	if w.Code != http.StatusCreated {
		t.Fatalf("got %d, want 201: %s", w.Code, w.Body.String())
	}

	var firstName, lastName string
	if err := h.service.database.QueryRow(
		`SELECT COALESCE(first_name, ''), COALESCE(last_name, '') FROM users WHERE email = $1`,
		email).Scan(&firstName, &lastName); err != nil {
		t.Fatalf("read administrator name: %v", err)
	}
	if firstName != "Wanjiku Mary" || lastName != "Njeri" {
		t.Fatalf("stored name %q %q, want %q %q", firstName, lastName, "Wanjiku Mary", "Njeri")
	}
}

// Every school has to start on a plan. A school without a subscription row can
// never be expired by the sweep and is never billed, so the missing plan is a
// request error rather than a silent skip.
func TestCreateTenantRequiresAPlan(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	tenantID := "dup-no-plan-" + token
	email := "admin-no-plan-" + token + "@dup-test.example"
	cleanupTenant(t, h, tenantID, email)

	w := postCreateTenant(t, h, map[string]any{
		"school_name": "No Plan Primary",
		"subdomain":   tenantID,
		"admin_email": email,
		"admin_phone": "2547" + token[len(token)-8:],
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("got %d, want 400: %s", w.Code, w.Body.String())
	}
	if body := decodeBody(t, w); body["code"] != "VALIDATION_ERROR" {
		t.Fatalf("code is %v, want VALIDATION_ERROR", body["code"])
	}
	if tenantExists(t, h, tenantID) {
		t.Fatalf("the refused onboarding left school %q behind", tenantID)
	}
}

func TestCreateTenantStoresLoginLookupFields(t *testing.T) {
	h := newOnboardingHandler(t)
	token := fmt.Sprintf("%d", time.Now().UnixNano())
	email := "admin-" + token + "@dup-test.example"
	tenantID := "dup-login-" + token

	cleanupTenant(t, h, tenantID, email)

	w := postCreateTenant(t, h, map[string]any{
		"school_name": "Login Lookup Primary",
		"subdomain":   tenantID,
		"admin_email": email,
		"admin_phone": "2547" + token[len(token)-8:],
		"plan_code":  "STANDARD",
	})
	if w.Code != http.StatusCreated {
		t.Fatalf("got %d, want 201: %s", w.Code, w.Body.String())
	}

	// The console's account has to be findable by the login path, which looks up
	// auth_lookup_credentials by email_norm.
	var found string
	if err := h.service.database.QueryRow(`SELECT user_id FROM auth_lookup_credentials($1)`, email).
		Scan(&found); err != nil {
		t.Fatalf("new administrator cannot be looked up for login: %v", err)
	}
}
