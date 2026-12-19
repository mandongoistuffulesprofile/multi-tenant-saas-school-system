package compliance

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

func newRetentionWorkerTestDB(t *testing.T) (*db.DB, *RetentionWorker) {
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
	return database, NewRetentionWorker(database.DB.DB, nil)
}

func platformTxCompliance(t *testing.T, database *db.DB) *sqlx.Tx {
	t.Helper()
	tx, err := database.BeginTxx(context.Background(), nil)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if _, err := tx.Exec(`SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`); err != nil {
		tx.Rollback()
		t.Fatalf("platform role context: %v", err)
	}
	return tx
}

func seedRetentionTenant(t *testing.T, database *db.DB, tenantID string) {
	t.Helper()
	tx := platformTxCompliance(t, database)
	defer tx.Rollback()
	if _, err := tx.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain, status) VALUES ($1, $2, $3, 'ACTIVE')`,
		tenantID, "Retention Test School", tenantID); err != nil {
		t.Fatalf("create school: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit school: %v", err)
	}
	t.Cleanup(func() {
		cx := platformTxCompliance(t, database)
		defer cx.Rollback()
		_, _ = cx.Exec(`DELETE FROM access_logs WHERE tenant_id = $1`, tenantID)
		_, _ = cx.Exec(`DELETE FROM retention_policies WHERE tenant_id = $1`, tenantID)
		_, _ = cx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, tenantID)
		_ = cx.Commit()
	})
}

func TestRetentionWorkerDeletesExpiredAccessLogs(t *testing.T) {
	database, worker := newRetentionWorkerTestDB(t)
	tenantID := fmt.Sprintf("ret-del-%d", time.Now().UnixNano())
	seedRetentionTenant(t, database, tenantID)

	// policy: delete access logs older than 1 day
	tx := platformTxCompliance(t, database)
	if _, err := tx.Exec(
		`INSERT INTO retention_policies (tenant_id, resource_type, retention_days, action_after_retention, is_active)
		 VALUES ($1, 'ACCESS_LOGS', 1, 'DELETE', true)`, tenantID); err != nil {
		t.Fatalf("insert policy: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit policy: %v", err)
	}

	// seed expired + recent rows
	cx := platformTxCompliance(t, database)
	defer cx.Rollback()
	oldTime := time.Now().UTC().AddDate(0, 0, -10)
	newTime := time.Now().UTC()
	if _, err := cx.Exec(
		`INSERT INTO access_logs (tenant_id, action, resource_type, resource_id, accessed_at)
		 VALUES ($1, 'VIEW', 'learner', '00000000-0000-0000-0000-000000000001', $2)`,
		tenantID, oldTime); err != nil {
		t.Fatalf("insert old log: %v", err)
	}
	if _, err := cx.Exec(
		`INSERT INTO access_logs (tenant_id, action, resource_type, resource_id, accessed_at)
		 VALUES ($1, 'VIEW', 'learner', '00000000-0000-0000-0000-000000000002', $2)`,
		tenantID, newTime); err != nil {
		t.Fatalf("insert new log: %v", err)
	}
	if err := cx.Commit(); err != nil {
		t.Fatalf("commit logs: %v", err)
	}

	now := time.Now().UTC()
	res, err := worker.Sweep(context.Background(), now)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if res.RowsDeleted < 1 {
		t.Fatalf("expected at least one deleted row, got %d", res.RowsDeleted)
	}

	// verify recent row remains, expired gone
	rx := platformTxCompliance(t, database)
	defer rx.Rollback()
	var remaining int
	if err := rx.QueryRow(`SELECT COUNT(*) FROM access_logs WHERE tenant_id = $1`, tenantID).Scan(&remaining); err != nil {
		t.Fatalf("count: %v", err)
	}
	if remaining != 1 {
		t.Fatalf("expected 1 remaining access log, got %d", remaining)
	}
}

func TestRetentionWorkerAnonymizesExpiredAccessLogs(t *testing.T) {
	database, worker := newRetentionWorkerTestDB(t)
	tenantID := fmt.Sprintf("ret-anon-%d", time.Now().UnixNano())
	seedRetentionTenant(t, database, tenantID)

	tx := platformTxCompliance(t, database)
	if _, err := tx.Exec(
		`INSERT INTO retention_policies (tenant_id, resource_type, retention_days, action_after_retention, is_active)
		 VALUES ($1, 'ACCESS_LOGS', 1, 'ANONYMIZE', true)`, tenantID); err != nil {
		t.Fatalf("insert policy: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit policy: %v", err)
	}

	cx := platformTxCompliance(t, database)
	defer cx.Rollback()
	oldTime := time.Now().UTC().AddDate(0, 0, -10)
	if _, err := cx.Exec(
		`INSERT INTO access_logs (tenant_id, user_id, action, resource_type, resource_id, ip_address, user_agent, accessed_at)
		 VALUES ($1, '11111111-1111-1111-1111-111111111111', 'VIEW', 'learner', '00000000-0000-0000-0000-000000000001', '127.0.0.1', 'ua', $2)`,
		tenantID, oldTime); err != nil {
		t.Fatalf("insert log: %v", err)
	}
	if err := cx.Commit(); err != nil {
		t.Fatalf("commit log: %v", err)
	}

	now := time.Now().UTC()
	res, err := worker.Sweep(context.Background(), now)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if res.RowsAnonymized < 1 {
		t.Fatalf("expected at least one anonymized row, got %d", res.RowsAnonymized)
	}

	rx := platformTxCompliance(t, database)
	defer rx.Rollback()
	var userID *string
	var ip *string
	if err := rx.QueryRow(`SELECT user_id::text, ip_address::text FROM access_logs WHERE tenant_id = $1`, tenantID).Scan(&userID, &ip); err != nil {
		t.Fatalf("read: %v", err)
	}
	if userID != nil || ip != nil {
		t.Fatalf("expected anonymized columns null, got user_id=%v ip=%v", userID, ip)
	}
}
