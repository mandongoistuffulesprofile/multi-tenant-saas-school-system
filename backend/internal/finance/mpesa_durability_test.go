package finance

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"reflect"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	dbpkg "github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	_ "github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/money"
)

const testWebhookToken = "test-webhook-token"

func TestMpesaC2BDuplicateIdempotency(t *testing.T) {
	if testing.Short() {
		t.Skip("DB-free short mode")
	}

	db, teardown := mustPrepareDB(t)
	defer teardown()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()

	mustExec(t, tx, `
		INSERT INTO school_payment_channels (tenant_id, shortcode_or_account, status)
		VALUES ($1, $2, 'ACTIVE')`,
		testTenantID(), "123456")

	mustExec(t, tx,
		`INSERT INTO mpesa_inbox (tenant_id, trans_id, trans_time, trans_amount,
		         business_short_code, bill_ref_number, msisdn, first_name, raw_payload)
		 VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8, $9)`,
		testTenantID(), "DUP-C2B-001", "20261202101010", "1000.00",
		"123456", "ADM-1001", "0712345678", "MMU", "{}")

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit setup: %v", err)
	}

	db2 := mustPingDB(t)
	defer db2.Close()

	handler := NewMpesaHandler(db2)
	w1 := postC2B(t, handler, "DUP-C2B-001", "1000.00", "ADM-1001")
	if w1.Code != http.StatusOK {
		t.Fatalf("first callback: %v", w1.Code)
	}

	w2 := postC2B(t, handler, "DUP-C2B-001", "1000.00", "ADM-1001")
	if w2.Code != http.StatusOK {
		t.Fatalf("duplicate callback: %v", w2.Code)
	}

	// Exactly one inbox row for the duplicate TransID.
	var count int
	if err := db2.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM mpesa_inbox WHERE tenant_id = $1 AND trans_id = $2`,
		testTenantID(), "DUP-C2B-001",
	).Scan(&count); err != nil {
		t.Fatalf("inbox count: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected 1 inbox row for duplicate TransID, got %d", count)
	}
}

func TestMpesaSTKCallbackDuplicateIdempotency(t *testing.T) {
	if testing.Short() {
		t.Skip("DB-free short mode")
	}

	db, teardown := mustPrepareDB(t)
	defer teardown()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()

	mustExec(t, tx, `
		INSERT INTO mpesa_stk_requests (tenant_id, checkout_request_id, merchant_request_id,
		         phone_number, amount, account_reference, status)
		VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')`,
		testTenantID(), "CK-001", "MR-001", "0712345678", 100.0, "ADM-1001")

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit setup: %v", err)
	}

	db2 := mustPingDB(t)
	defer db2.Close()

	handler := NewMpesaHandler(db2)

	stkPayload := map[string]any{
		"Body": map[string]any{
			"stkCallback": map[string]any{
				"MerchantRequestID": "MR-001",
				"CheckoutRequestID": "CK-001",
				"ResultCode":        0,
				"ResultDesc":        "Success",
				"CallbackMetadata": map[string]any{
					"Item": []map[string]any{
						{"Name": "MpesaReceiptNumber", "Value": "STK-REC-001"},
						{"Name": "Amount", "Value": "100.00"},
						{"Name": "PhoneNumber", "Value": "0712345678"},
					},
				},
			},
		},
	}
	payloadBytes, _ := json.Marshal(stkPayload)

	// First callback.
	req1 := httptest.NewRequest(http.MethodPost, "/webhooks/mpesa/stk", strings.NewReader(string(payloadBytes)))
	req1.Header.Set("Content-Type", "application/json")
	req1.Header.Set("X-Webhook-Token", testWebhookToken)
	w1 := httptest.NewRecorder()
	runHandler(w1, handler.HandleSTKCallback, req1)
	if w1.Code != http.StatusOK {
		t.Fatalf("first STK callback: %v", w1.Code)
	}

	// Duplicate callback with same result code.
	req2 := httptest.NewRequest(http.MethodPost, "/webhooks/mpesa/stk", strings.NewReader(string(payloadBytes)))
	req2.Header.Set("Content-Type", "application/json")
	req2.Header.Set("X-Webhook-Token", testWebhookToken)
	w2 := httptest.NewRecorder()
	runHandler(w2, handler.HandleSTKCallback, req2)
	if w2.Code != http.StatusOK {
		t.Fatalf("duplicate STK callback: %v", w2.Code)
	}

	var count int
	if err := db2.QueryRowContext(context.Background(),
		`SELECT COUNT(*) FROM mpesa_inbox WHERE tenant_id = $1 AND trans_id = $2`,
		testTenantID(), "STK-REC-001",
	).Scan(&count); err != nil {
		t.Fatalf("inbox count: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected 1 inbox row for duplicate STK callback, got %d", count)
	}
}

func TestMpesaRawPayloadStoredBeforeParsing(t *testing.T) {
	if testing.Short() {
		t.Skip("DB-free short mode")
	}

	db, teardown := mustPrepareDB(t)
	defer teardown()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()

	mustExec(t, tx, `
		INSERT INTO school_payment_channels (tenant_id, shortcode_or_account, status)
		VALUES ($1, $2, 'ACTIVE')`,
		testTenantID(), "123456")

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit setup: %v", err)
	}

	db2 := mustPingDB(t)
	defer db2.Close()

	handler := NewMpesaHandler(db2)

	rawBody := `{"TransactionType":"Paybill CustomerPayBillOnline","TransID":"RAW-001","TransTime":"20261202101010","TransAmount":"2000.00","BusinessShortCode":"123456","BillRefNumber":"ADM-1001","MSISDN":"0712345678","FirstName":"MMU"}`

	req := httptest.NewRequest(http.MethodPost, "/webhooks/mpesa/c2b", strings.NewReader(rawBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Webhook-Token", testWebhookToken)
	w := httptest.NewRecorder()
	runHandler(w, handler.HandleC2BConfirmation, req)
	if w.Code != http.StatusOK {
		t.Fatalf("callback: %v", w.Code)
	}

	var storedRaw sql.NullString
	if err := db2.QueryRowContext(context.Background(),
		`SELECT raw_payload FROM mpesa_inbox WHERE tenant_id = $1 AND trans_id = $2`,
		testTenantID(), "RAW-001",
	).Scan(&storedRaw); err != nil {
		t.Fatalf("raw payload lookup: %v", err)
	}
	// raw_payload is jsonb, so Postgres normalises key order and whitespace:
	// compare the decoded document rather than the byte string that was sent.
	var sent, stored map[string]any
	if err := json.Unmarshal([]byte(rawBody), &sent); err != nil {
		t.Fatalf("decode sent payload: %v", err)
	}
	if !storedRaw.Valid {
		t.Fatal("raw payload is null")
	}
	if err := json.Unmarshal([]byte(storedRaw.String), &stored); err != nil {
		t.Fatalf("decode stored payload: %v", err)
	}
	if !reflect.DeepEqual(sent, stored) {
		t.Fatalf("stored raw payload mismatch: got %q", storedRaw.String)
	}
}

func TestMpesaReplayStoredRawPayload(t *testing.T) {
	if testing.Short() {
		t.Skip("DB-free short mode")
	}

	db, teardown := mustPrepareDB(t)
	defer teardown()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()

	mustExec(t, tx, `
		INSERT INTO school_payment_channels (tenant_id, shortcode_or_account, status)
		VALUES ($1, $2, 'ACTIVE')`,
		testTenantID(), "123456")

	mustExec(t, tx,
		`INSERT INTO learners (learner_id, tenant_id, admission_number, first_name, last_name, status)
		 VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
		uuid.New(), testTenantID(), "ADM-1001", "MMU", "TEST")

	mustExec(t, tx, `
		INSERT INTO invoices (invoice_id, tenant_id, invoice_number, learner_id, academic_year_id,
		         status, total_amount, amount_paid, amount_outstanding)
		 VALUES ($1, $2, $3, $4, $5, 'ISSUED', 2000.00, 0.00, 2000.00)`,
		uuid.New(), testTenantID(), "INV-001", uuid.New(), uuid.New())

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit setup: %v", err)
	}

	db2 := mustPingDB(t)
	defer db2.Close()

	handler := NewMpesaHandler(db2)

	// Unique per run: the payment (tenant_id, mpesa_trans_id) key is unique, so a
	// fixed id would make a second run against the same database look like a
	// replay instead of a first resolution.
	transID := "REPLAY-" + uuid.NewString()
	rawBody := fmt.Sprintf(`{"TransactionType":"Paybill CustomerPayBillOnline","TransID":%q,"TransTime":"20261202101010","TransAmount":"2000.00","BusinessShortCode":"123456","BillRefNumber":"ADM-1001","MSISDN":"0712345678","FirstName":"MMU"}`, transID)

	req := httptest.NewRequest(http.MethodPost, "/webhooks/mpesa/c2b", strings.NewReader(rawBody))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Webhook-Token", testWebhookToken)
	w := httptest.NewRecorder()
	runHandler(w, handler.HandleC2BConfirmation, req)
	if w.Code != http.StatusOK {
		t.Fatalf("callback: %v", w.Code)
	}

	// Resolve the inbox row. In this test we resolve directly against the
	// stored inbox row so the test proves replayability without depending on
	// a fully wired autoconfiguration path.
	ctx := context.Background()
	var eventID string
	if err := db2.QueryRowContext(ctx,
		`SELECT id FROM mpesa_inbox WHERE tenant_id = $1 AND trans_id = $2`,
		testTenantID(), transID,
	).Scan(&eventID); err != nil {
		t.Fatalf("event lookup: %v", err)
	}

	// The resolver is a Service method now, so the test needs the wrapper the
	// application uses rather than the raw *sql.DB it opened for fixtures.
	database, err := dbpkg.Connect(durabilityDSN(t))
	if err != nil {
		t.Fatalf("connect service db: %v", err)
	}
	defer database.Close()
	svc := NewService(database)

	var learnerID string
	if err := db2.QueryRowContext(ctx,
		`SELECT learner_id FROM learners WHERE tenant_id = $1 AND admission_number = $2`,
		testTenantID(), "ADM-1001",
	).Scan(&learnerID); err != nil {
		t.Fatalf("learner lookup: %v", err)
	}

	// ResolveMPESAEvent reads its tenant transaction from the context and the
	// tables are RLS-forced, so both calls run inside one tenant transaction.
	tx1, err := database.BeginTxx(ctx, nil)
	if err != nil {
		t.Fatalf("begin resolve tx: %v", err)
	}
	defer tx1.Rollback()
	if _, err := tx1.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, testTenantID()); err != nil {
		t.Fatalf("tenant context: %v", err)
	}
	txctx := middleware.WithTx(ctx, tx1)

	// First resolution.
	res1, err := svc.ResolveMPESAEvent(txctx, testTenantID(), eventID, learnerID, testUserID())
	if err != nil {
		t.Fatalf("first resolve: %v", err)
	}
	if res1["payment_id"] == nil {
		t.Fatalf("expected a payment_id from first resolve")
	}

	// Second resolution of the same inbox row should be a safe replay.
	res2, err := svc.ResolveMPESAEvent(txctx, testTenantID(), eventID, learnerID, testUserID())
	if err != nil {
		t.Fatalf("second resolve: %v", err)
	}
	if res2["already_reconciled"] != true {
		t.Fatalf("expected already_reconciled on replay, got %v", res2)
	}
	if res2["payment_id"] != res1["payment_id"] {
		t.Fatalf("replay resolved a different payment_id: %v vs %v", res2["payment_id"], res1["payment_id"])
	}
}

func TestMpesaUnmatchedResolution(t *testing.T) {
	if testing.Short() {
		t.Skip("DB-free short mode")
	}

	db, teardown := mustPrepareDB(t)
	defer teardown()

	// Unique per run, as in TestMpesaReplayStoredRawPayload: a fixed trans_id
	// would collide with the payment a previous run already posted.
	transID := "UNMATCHED-" + uuid.NewString()

	EnableMpesaUnmatched()
	defer DisableMpesaUnmatched()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()

	mustExec(t, tx, `
		INSERT INTO school_payment_channels (tenant_id, shortcode_or_account, status)
		VALUES ($1, $2, 'ACTIVE')`,
		testTenantID(), "123456")

	mustExec(t, tx,
		`INSERT INTO learners (learner_id, tenant_id, admission_number, first_name, last_name, status)
		 VALUES ($1, $2, $3, $4, $5, 'ACTIVE')`,
		uuid.New(), testTenantID(), "ADM-1001", "MMU", "TEST")

	mustExec(t, tx,
		`INSERT INTO mpesa_inbox (tenant_id, trans_id, trans_time, trans_amount,
		         business_short_code, bill_ref_number, msisdn, first_name, raw_payload, status)
		 VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8, $9, 'PENDING')`,
		testTenantID(), transID, "20261202101010", 1500.00,
		"123456", "TYPO-ADM-999", "0712345678", "MMU", "{}")

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit setup: %v", err)
	}

	db2 := mustPingDB(t)
	defer db2.Close()

	database, err := dbpkg.Connect(durabilityDSN(t))
	if err != nil {
		t.Fatalf("connect service db: %v", err)
	}
	defer database.Close()
	svc := NewService(database)
	ctx := context.Background()

	var eventID string
	if err := db2.QueryRowContext(ctx,
		`SELECT id FROM mpesa_inbox WHERE tenant_id = $1 AND trans_id = $2`,
		testTenantID(), transID,
	).Scan(&eventID); err != nil {
		t.Fatalf("event lookup: %v", err)
	}

	learnerID := func() string {
		var id string
		db2.QueryRowContext(ctx,
			`SELECT learner_id FROM learners WHERE tenant_id = $1 AND admission_number = $2`,
			testTenantID(), "ADM-1001",
		).Scan(&id)
		return id
	}()

	tx1, err := database.BeginTxx(ctx, nil)
	if err != nil {
		t.Fatalf("begin unmatched tx: %v", err)
	}
	defer tx1.Rollback()
	if _, err := tx1.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, testTenantID()); err != nil {
		t.Fatalf("tenant context: %v", err)
	}
	txctx := middleware.WithTx(ctx, tx1)

	// Move to UNMATCHED.
	if err := svc.MarkMpesaInboxUnmatched(txctx, testTenantID(), eventID, testUserID()); err != nil {
		t.Fatalf("mark unmatched: %v", err)
	}

	// Resolve the unmatched row to the matched learner.
	res, err := svc.ResolveMpesaUnmatched(txctx, testTenantID(), eventID, learnerID, testUserID())
	if err != nil {
		t.Fatalf("resolve unmatched: %v", err)
	}
	if res["payment_id"] == nil {
		t.Fatalf("expected a payment_id from unmatched resolution")
	}
	if res["resolved_as_unmatched"] != true {
		t.Fatalf("expected resolved_as_unmatched, got %v", res)
	}

	// The resolution ran inside tx1, so commit before reading the row through
	// the fixture connection.
	if err := tx1.Commit(); err != nil {
		t.Fatalf("commit unmatched resolution: %v", err)
	}

	var status string
	if err := db2.QueryRowContext(ctx,
		`SELECT status FROM mpesa_inbox WHERE id = $1 AND tenant_id = $2`,
		eventID, testTenantID(),
	).Scan(&status); err != nil {
		t.Fatalf("status lookup: %v", err)
	}
	if status != "PROCESSED" {
		t.Fatalf("expected PROCESSED after unmatched resolution, got %q", status)
	}
}

func TestMpesaUnmatchedDisabledByDefault(t *testing.T) {
	if testing.Short() {
		t.Skip("DB-free short mode")
	}

	if IsMpesaUnmatchedEnabled() {
		t.Fatalf("unmatched payments should be disabled by default")
	}

	db, teardown := mustPrepareDB(t)
	defer teardown()

	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer tx.Rollback()

	mustExec(t, tx,
		`INSERT INTO mpesa_inbox (tenant_id, trans_id, trans_time, trans_amount,
		         business_short_code, bill_ref_number, msisdn, first_name, raw_payload, status)
		 VALUES ($1, $2, $3, $4::numeric, $5, $6, $7, $8, $9, 'PENDING')`,
		testTenantID(), "DISABLED-001", "20261202101010", 100.00,
		"123456", "ADM-1001", "0712345678", "MMU", "{}")

	if err := tx.Commit(); err != nil {
		t.Fatalf("commit setup: %v", err)
	}

	database, err := dbpkg.Connect(durabilityDSN(t))
	if err != nil {
		t.Fatalf("connect service db: %v", err)
	}
	defer database.Close()
	svc := NewService(database)
	ctx := context.Background()
	var eventID string
	if err := db.QueryRowContext(ctx,
		`SELECT id FROM mpesa_inbox WHERE tenant_id = $1 AND trans_id = $2`,
		testTenantID(), "DISABLED-001",
	).Scan(&eventID); err != nil {
		t.Fatalf("event lookup: %v", err)
	}

	err = svc.MarkMpesaInboxUnmatched(ctx, testTenantID(), eventID, testUserID())
	if err == nil {
		t.Fatalf("expected an error when unmatched payments are disabled")
	}
	if err.Error() != "mpesa_unmatched: unmatched payments are not enabled" {
		t.Fatalf("unexpected error: %v", err)
	}
}

// Helpers ---------------------------------------------------------
// runHandler invokes a gin handler against an already-built request, filling the
// recorder. The handlers take a *gin.Context, not a ResponseWriter/Request pair.
func runHandler(rec *httptest.ResponseRecorder, h gin.HandlerFunc, req *http.Request) {
	c, _ := gin.CreateTestContext(rec)
	c.Request = req
	h(c)
}

// mustExec runs a statement inside the caller's transaction and fails the test
// on error. Fixture inserts are intentionally fatal: a partially seeded
// transaction would make the assertion that follows meaningless.
func mustExec(t *testing.T, tx *sql.Tx, query string, args ...any) {
	t.Helper()
	if _, err := tx.Exec(query, args...); err != nil {
		t.Fatalf("fixture exec failed: %v\nquery: %s", err, query)
	}
}

// durabilitySchema holds this package's fixture tables. They deliberately do
// not match the migrated tables of the same name (no RLS, fewer NOT NULL
// columns), so they live in their own schema instead of replacing the real
// tables that other packages' tests read.
const durabilitySchema = "mpesa_durability"

// durabilityDSN points every connection at the fixture schema first, so
// unqualified names inside the handler under test resolve to the fixtures and
// real tables stay available through public.
func durabilityDSN(t *testing.T) string {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = os.Getenv("DATABASE_URL")
	}
	if dsn == "" {
		t.Fatal("TEST_DATABASE_URL or DATABASE_URL required for M-Pesa durability tests")
	}
	sep := "?"
	if strings.Contains(dsn, "?") {
		sep = "&"
	}
	return dsn + sep + "options=" + url.QueryEscape("-c search_path="+durabilitySchema+",public")
}

func mustPrepareDB(t *testing.T) (*sql.DB, func()) {
	t.Setenv("MPESA_WEBHOOK_TOKEN", testWebhookToken)
	t.Setenv("MPESA_ALLOWED_IPS", "")
	db, err := sql.Open("postgres", durabilityDSN(t))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.PingContext(context.Background()); err != nil {
		t.Fatalf("ping db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	// Start from an empty schema so a previous run's rows and tables cannot leak
	// into this one.
	if _, err := db.ExecContext(context.Background(), "DROP SCHEMA IF EXISTS "+durabilitySchema+" CASCADE"); err != nil {
		t.Fatalf("drop fixture schema: %v", err)
	}
	if _, err := db.ExecContext(context.Background(), "CREATE SCHEMA "+durabilitySchema); err != nil {
		t.Fatalf("create fixture schema: %v", err)
	}
	t.Cleanup(func() {
		_, _ = db.ExecContext(context.Background(), "DROP SCHEMA IF EXISTS "+durabilitySchema+" CASCADE")
	})
	if _, err := db.ExecContext(context.Background(), `
		CREATE TABLE mpesa_inbox (
			id uuid DEFAULT gen_random_uuid(),
			tenant_id character varying(50) NOT NULL,
			trans_id character varying(100) NOT NULL,
			trans_time character varying(30) NOT NULL,
			trans_amount numeric(12,2) DEFAULT 0 NOT NULL,
			business_short_code character varying(20) NOT NULL,
			bill_ref_number character varying(100),
			msisdn character varying(20),
			first_name character varying(100),
			raw_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
			status character varying(20) DEFAULT 'PENDING' NOT NULL,
			error_message text,
			retry_count integer DEFAULT 0,
			created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
			updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
			CONSTRAINT mpesa_inbox_pkey PRIMARY KEY (id),
			CONSTRAINT mpesa_inbox_tenant_trans UNIQUE (tenant_id, trans_id)
		)`); err != nil {
		t.Fatalf("create mpesa_inbox: %v", err)
	}
	if _, err := db.ExecContext(context.Background(), `
		CREATE TABLE school_payment_channels (
			id uuid DEFAULT gen_random_uuid(),
			tenant_id character varying(50) NOT NULL,
			shortcode_or_account character varying(50) NOT NULL,
			status character varying(20) DEFAULT 'ACTIVE' NOT NULL
		)`); err != nil {
		t.Fatalf("create school_payment_channels: %v", err)
	}
	if _, err := db.ExecContext(context.Background(), `
		CREATE TABLE learners (
			learner_id uuid DEFAULT gen_random_uuid(),
			tenant_id character varying(50) NOT NULL,
			admission_number character varying(50) NOT NULL,
			first_name character varying(100) NOT NULL,
			last_name character varying(100) NOT NULL,
			status character varying(30) DEFAULT 'ACTIVE' NOT NULL
		)`); err != nil {
		t.Fatalf("create learners: %v", err)
	}
	if _, err := db.ExecContext(context.Background(), `
		CREATE TABLE invoices (
			invoice_id uuid DEFAULT gen_random_uuid(),
			tenant_id character varying(50) NOT NULL,
			invoice_number character varying(50) NOT NULL,
			learner_id uuid NOT NULL,
			academic_year_id uuid NOT NULL,
			status character varying(20) DEFAULT 'ISSUED' NOT NULL,
			total_amount numeric(12,2) DEFAULT 0 NOT NULL,
			amount_paid numeric(12,2) DEFAULT 0 NOT NULL,
			amount_outstanding numeric(12,2) DEFAULT 0 NOT NULL,
			-- The resolver allocates to the oldest unpaid invoice ordered by
			-- due_date NULLS LAST, issue_date.
			due_date timestamp with time zone,
			issue_date timestamp with time zone
		)`); err != nil {
		t.Fatalf("create invoices: %v", err)
	}
	// The resolver posts the receipt journal in the same transaction. These
	// fixture tables mirror the ledger schema so EnsureBaseline and ledger.Post
	// work without touching the public tables (whose learner FKs do not know
	// about fixture learners).
	for _, stmt := range []string{
		`CREATE TABLE ledger_accounts (
			id uuid DEFAULT gen_random_uuid(),
			tenant_id character varying(50) NOT NULL,
			code character varying(40) NOT NULL,
			name character varying(100) NOT NULL,
			type character varying(20) NOT NULL,
			is_active boolean DEFAULT true,
			UNIQUE (tenant_id, code)
		)`,
		`CREATE TABLE journal_entries (
			id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
			tenant_id character varying(50) NOT NULL,
			entry_date timestamp with time zone NOT NULL DEFAULT CURRENT_TIMESTAMP,
			source_type character varying(50),
			source_id uuid,
			memo text,
			created_by uuid,
			created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
		)`,
		`CREATE TABLE journal_lines (
			id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
			tenant_id character varying(50) NOT NULL,
			entry_id uuid NOT NULL,
			account_id uuid NOT NULL,
			student_id uuid,
			debit numeric(12,2) DEFAULT 0 NOT NULL,
			credit numeric(12,2) DEFAULT 0 NOT NULL
		)`,
	} {
		if _, err := db.ExecContext(context.Background(), stmt); err != nil {
			t.Fatalf("create ledger fixture: %v", err)
		}
	}
	if _, err := db.ExecContext(context.Background(), `
		CREATE TABLE mpesa_stk_requests (
			stk_id uuid DEFAULT gen_random_uuid(),
			tenant_id character varying(50) NOT NULL,
			checkout_request_id character varying(100) NOT NULL,
			merchant_request_id character varying(100) NOT NULL,
			phone_number character varying(20) NOT NULL,
			amount numeric(12,2) DEFAULT 0 NOT NULL,
			account_reference character varying(100),
			status character varying(20) DEFAULT 'PENDING' NOT NULL
		)`); err != nil {
		t.Fatalf("create mpesa_stk_requests: %v", err)
	}
	return db, func() { db.Close() }
}

func mustPingDB(t *testing.T) *sql.DB {
	db, err := sql.Open("postgres", durabilityDSN(t))
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	if err := db.PingContext(context.Background()); err != nil {
		t.Fatalf("ping db: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func testTenantID() string {
	id, _ := uuid.Parse("00000000-0000-0000-0000-000000000001")
	return id.String()
}

func testUserID() string {
	id, _ := uuid.Parse("00000000-0000-0000-0000-000000000002")
	return id.String()
}

func postC2B(t *testing.T, handler *MpesaHandler, transID, amount, billRef string) *httptest.ResponseRecorder {
	body := fmt.Sprintf(
		`{"TransactionType":"Paybill CustomerPayBillOnline","TransID":"%s","TransTime":"20261202101010","TransAmount":"%s","BusinessShortCode":"123456","BillRefNumber":"%s","MSISDN":"0712345678","FirstName":"MMU"}`,
		transID, amount, billRef)
	req := httptest.NewRequest(http.MethodPost, "/webhooks/mpesa/c2b", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Webhook-Token", testWebhookToken)
	w := httptest.NewRecorder()
	runHandler(w, handler.HandleC2BConfirmation, req)
	return w
}
