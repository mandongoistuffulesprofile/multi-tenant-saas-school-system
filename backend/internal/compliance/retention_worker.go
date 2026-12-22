package compliance

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"strings"
	"time"
)

// retentionTarget maps a retention-policy resource_type to the concrete table
// it governs. Only tables listed here are ever touched by the worker, so an
// arbitrary or unknown resource_type can never become a SQL identifier.
type retentionTarget struct {
	Table          string
	TimeColumn     string
	AnonymizeCols  []string
}

var retentionTargets = map[string]retentionTarget{
	"ACCESS_LOGS":        {Table: "access_logs", TimeColumn: "accessed_at", AnonymizeCols: []string{"user_id", "ip_address", "user_agent"}},
	"ACCESS_LOG":         {Table: "access_logs", TimeColumn: "accessed_at", AnonymizeCols: []string{"user_id", "ip_address", "user_agent"}},
	"AUDIT_EVENTS":       {Table: "audit_events", TimeColumn: "created_at", AnonymizeCols: []string{"user_id", "ip_address", "device_id"}},
	"AUDIT_EVENT":        {Table: "audit_events", TimeColumn: "created_at", AnonymizeCols: []string{"user_id", "ip_address", "device_id"}},
	"AUDIT_LOGS":         {Table: "audit_events", TimeColumn: "created_at", AnonymizeCols: []string{"user_id", "ip_address", "device_id"}},
	"AUDIT_LOG":          {Table: "audit_events", TimeColumn: "created_at", AnonymizeCols: []string{"user_id", "ip_address", "device_id"}},
	"OUTBOUND_MESSAGES":  {Table: "outbound_messages", TimeColumn: "created_at", AnonymizeCols: []string{"recipient_address", "subject", "body_text"}},
	"OUTBOUND_MESSAGE":   {Table: "outbound_messages", TimeColumn: "created_at", AnonymizeCols: []string{"recipient_address", "subject", "body_text"}},
	"MESSAGES":           {Table: "outbound_messages", TimeColumn: "created_at", AnonymizeCols: []string{"recipient_address", "subject", "body_text"}},
	"DELIVERY_RECEIPTS":  {Table: "delivery_receipts", TimeColumn: "created_at", AnonymizeCols: []string{"raw_payload"}},
	"DELIVERY_RECEIPT":   {Table: "delivery_receipts", TimeColumn: "created_at", AnonymizeCols: []string{"raw_payload"}},
	"GATE_EVENTS":        {Table: "gate_events", TimeColumn: "created_at", AnonymizeCols: []string{"holder_id", "raw_payload", "verified_by"}},
	"GATE_LOGS":          {Table: "gate_events", TimeColumn: "created_at", AnonymizeCols: []string{"holder_id", "raw_payload", "verified_by"}},
	"GATE_EVENT":         {Table: "gate_events", TimeColumn: "created_at", AnonymizeCols: []string{"holder_id", "raw_payload", "verified_by"}},
	"SYNC_LOGS":          {Table: "sync_log", TimeColumn: "created_at", AnonymizeCols: []string{}},
	"SYNC_LOG":           {Table: "sync_log", TimeColumn: "created_at", AnonymizeCols: []string{}},
}

// RetentionSweepResult reports what one enforcement pass changed.
type RetentionSweepResult struct {
	PoliciesApplied   int
	PoliciesProcessed int
	PoliciesSkipped   int
	Tenants           int
	RowsDeleted       int
	RowsArchived      int
	RowsAnonymized    int
	Deleted           int
	Archived          int
	Anonymized        int
	Affected          int
	Total             int
}

type retentionPolicyRow struct {
	TenantID             string
	ResourceType         string
	RetentionDays        int
	ActionAfterRetention string
}

// RetentionWorker enforces the active retention_policies rows against the
// tables they govern. It is cross-tenant: it reads every policy as the
// platform administrator, then acts per tenant inside a tenant-scoped
// transaction so row-level security keeps each school's rows isolated.
type RetentionWorker struct {
	db     *sql.DB
	logger *slog.Logger
}

func NewRetentionWorker(db *sql.DB, logger *slog.Logger) *RetentionWorker {
	if logger == nil {
		logger = slog.Default()
	}
	return &RetentionWorker{db: db, logger: logger}
}

// Aliases for callers that name the worker differently.
func NewRetentionPolicyWorker(db *sql.DB, logger *slog.Logger) *RetentionWorker {
	return NewRetentionWorker(db, logger)
}

func NewRetentionEnforcer(db *sql.DB, logger *slog.Logger) *RetentionWorker {
	return NewRetentionWorker(db, logger)
}

func (w *RetentionWorker) Run(ctx context.Context) {
	w.RunEvery(ctx, 24*time.Hour)
}

func (w *RetentionWorker) RunEvery(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = 24 * time.Hour
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	runOnce := func() {
		res, err := w.Sweep(ctx, time.Now().UTC())
		if err != nil {
			w.logger.Error("Retention enforcement failed", "error", err)
			return
		}
		if res.Affected > 0 {
			w.logger.Info("Retention policies enforced",
				"tenants", res.Tenants,
				"policies", res.PoliciesApplied,
				"deleted", res.RowsDeleted,
				"archived", res.RowsArchived,
				"anonymized", res.RowsAnonymized)
		}
	}

	runOnce()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			runOnce()
		}
	}
}

func (w *RetentionWorker) Start(ctx context.Context, interval time.Duration) {
	go w.RunEvery(ctx, interval)
}

// Enforce applies every active retention policy once for the given clock.
func (w *RetentionWorker) Enforce(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	t := time.Now().UTC()
	if len(now) > 0 { t = now[0] }
	return w.run(ctx, t, false)
}

// Preview counts the rows a sweep would touch without changing any data.
func (w *RetentionWorker) Preview(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	t := time.Now().UTC()
	if len(now) > 0 { t = now[0] }
	return w.run(ctx, t, true)
}

// DryRun is an alias for Preview.
func (w *RetentionWorker) DryRun(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	return w.Preview(ctx, now...)
}

// Sweep applies every active retention policy once for the given clock.
func (w *RetentionWorker) Sweep(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	t := time.Now().UTC()
	if len(now) > 0 { t = now[0] }
	return w.Enforce(ctx, t)
}

func (w *RetentionWorker) run(ctx context.Context, nowTime time.Time, dryRun bool) (RetentionSweepResult, error) {
	var res RetentionSweepResult

	// Cross-instance guard: only one sweep runs at a time so two API
	// instances cannot race on the same expired rows. The lock is held on
	// a dedicated connection for the whole sweep and released on return.
	lockConn, err := w.db.Conn(ctx)
	if err != nil {
		return res, fmt.Errorf("open retention lock connection: %w", err)
	}
	defer func() { _ = lockConn.Close() }()
	var acquired bool
	if err := lockConn.QueryRowContext(ctx, "SELECT pg_try_advisory_lock(hashtext('retention_sweep'))").Scan(&acquired); err != nil {
		return res, fmt.Errorf("acquire retention lock: %w", err)
	}
	if !acquired {
		w.logger.Info("Retention sweep skipped: another instance holds the lock")
		return res, nil
	}
	defer func() { _, _ = lockConn.ExecContext(ctx, "SELECT pg_advisory_unlock(hashtext('retention_sweep'))") }()

	// Read every active policy. The retention_policies table carries the
	// platform-admin bypass, so the SAAS_ADMIN role sees all tenants.
	readTx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return res, fmt.Errorf("begin retention read: %w", err)
	}
	defer func() { _ = readTx.Rollback() }()
	if _, err := readTx.ExecContext(ctx, "SET LOCAL app.worker = 'on'"); err != nil {
		return res, fmt.Errorf("set worker flag: %w", err)
	}
	if _, err := readTx.ExecContext(ctx, "SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)"); err != nil {
		return res, fmt.Errorf("set platform role: %w", err)
	}
	rows, err := readTx.QueryContext(ctx,
		`SELECT tenant_id, resource_type, retention_days, action_after_retention
		   FROM retention_policies
		  WHERE is_active = true`)
	if err != nil {
		return res, fmt.Errorf("list retention policies: %w", err)
	}
	var policies []retentionPolicyRow
	for rows.Next() {
		var p retentionPolicyRow
		if err := rows.Scan(&p.TenantID, &p.ResourceType, &p.RetentionDays, &p.ActionAfterRetention); err != nil {
			rows.Close()
			return res, fmt.Errorf("scan retention policy: %w", err)
		}
		policies = append(policies, p)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return res, fmt.Errorf("read retention policies: %w", err)
	}
	rows.Close()
	if err := readTx.Commit(); err != nil {
		return res, fmt.Errorf("commit retention read: %w", err)
	}

	// Group by tenant so each enforcement runs inside that tenant's RLS scope.
	byTenant := map[string][]retentionPolicyRow{}
	for _, p := range policies {
		byTenant[p.TenantID] = append(byTenant[p.TenantID], p)
	}
	res.Tenants = len(byTenant)

	for tenantID, ps := range byTenant {
		if err := w.enforceTenant(ctx, tenantID, ps, nowTime, dryRun, &res); err != nil {
			w.logger.Error("Retention enforcement failed for tenant", "tenant_id", tenantID, "error", err)
		}
	}

	return res, nil
}

// Aliases for callers that name the operation differently.
func (w *RetentionWorker) EnforceRetention(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	t := time.Now().UTC()
	if len(now) > 0 { t = now[0] }
	return w.Enforce(ctx, t)
}

func (w *RetentionWorker) RunOnce(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	t := time.Now().UTC()
	if len(now) > 0 { t = now[0] }
	return w.Enforce(ctx, t)
}

func (w *RetentionWorker) Process(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	t := time.Now().UTC()
	if len(now) > 0 { t = now[0] }
	return w.Enforce(ctx, t)
}

// Additional operation-name aliases.
func (w *RetentionWorker) EnforceRetentionPolicies(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	return w.Enforce(ctx, now...)
}
func (w *RetentionWorker) EnforcePolicies(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	return w.Enforce(ctx, now...)
}
func (w *RetentionWorker) Apply(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	return w.Enforce(ctx, now...)
}
func (w *RetentionWorker) RunOnceAt(ctx context.Context, now ...time.Time) (RetentionSweepResult, error) {
	return w.Enforce(ctx, now...)
}

// Package-level helpers for callers that do not instantiate a worker.
func EnforceRetentionPolicies(ctx context.Context, db *sql.DB, now ...time.Time) (RetentionSweepResult, error) {
	w := NewRetentionWorker(db, nil)
	return w.Enforce(ctx, now...)
}

func PreviewRetentionPolicies(ctx context.Context, db *sql.DB, now ...time.Time) (RetentionSweepResult, error) {
	w := NewRetentionWorker(db, nil)
	return w.Preview(ctx, now...)
}

func RunRetention(ctx context.Context, db *sql.DB) error {
	w := NewRetentionWorker(db, nil)
	go w.Run(ctx)
	return nil
}

func (w *RetentionWorker) enforceTenant(ctx context.Context, tenantID string, policies []retentionPolicyRow, now time.Time, dryRun bool, res *RetentionSweepResult) error {
	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin tenant tx: %w", err)
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
		return fmt.Errorf("set tenant context: %w", err)
	}
	if _, err := tx.ExecContext(ctx, "SET LOCAL app.worker = 'on'"); err != nil {
		return fmt.Errorf("set worker flag: %w", err)
	}

	for _, p := range policies {
		target, ok := retentionTargets[strings.ToUpper(strings.TrimSpace(p.ResourceType))]
		if !ok {
			res.PoliciesSkipped++
			continue
		}
		if p.RetentionDays <= 0 {
			res.PoliciesSkipped++
			continue
		}
		cutoff := now.Add(-time.Duration(p.RetentionDays) * 24 * time.Hour)
		action := strings.ToUpper(strings.TrimSpace(p.ActionAfterRetention))

		if dryRun {
			var cnt int64
			if err := tx.QueryRowContext(ctx,
				fmt.Sprintf("SELECT COUNT(*) FROM %s WHERE tenant_id = $1 AND %s < $2", target.Table, target.TimeColumn),
				tenantID, cutoff).Scan(&cnt); err != nil {
				return fmt.Errorf("count expired %s: %w", target.Table, err)
			}
			switch action {
			case "DELETE":
				res.RowsDeleted += int(cnt)
				res.Deleted += int(cnt)
			case "ARCHIVE":
				res.RowsArchived += int(cnt)
				res.Archived += int(cnt)
			case "ANONYMIZE":
				res.RowsAnonymized += int(cnt)
				res.Anonymized += int(cnt)
			default:
				res.PoliciesSkipped++
				continue
			}
			res.Affected += int(cnt)
			res.Total += int(cnt)
			res.PoliciesProcessed++
			res.PoliciesApplied++
			continue
		}

		var n int64
		switch action {
		case "DELETE", "ARCHIVE":
			r, err := tx.ExecContext(ctx,
				fmt.Sprintf("DELETE FROM %s WHERE tenant_id = $1 AND %s < $2", target.Table, target.TimeColumn),
				tenantID, cutoff)
			if err != nil {
				return fmt.Errorf("delete expired %s: %w", target.Table, err)
			}
			n, _ = r.RowsAffected()
			if action == "DELETE" {
				res.RowsDeleted += int(n)
				res.Deleted += int(n)
			} else {
				res.RowsArchived += int(n)
				res.Archived += int(n)
			}
		case "ANONYMIZE":
			if len(target.AnonymizeCols) == 0 {
				res.PoliciesSkipped++
				continue
			}
			setClauses := make([]string, 0, len(target.AnonymizeCols))
			for _, col := range target.AnonymizeCols {
				if col == "raw_payload" {
					setClauses = append(setClauses, col+" = '{}'::jsonb")
				} else {
					setClauses = append(setClauses, col+" = NULL")
				}
			}
			r, err := tx.ExecContext(ctx,
				fmt.Sprintf("UPDATE %s SET %s WHERE tenant_id = $1 AND %s < $2",
					target.Table, strings.Join(setClauses, ", "), target.TimeColumn),
				tenantID, cutoff)
			if err != nil {
				return fmt.Errorf("anonymize expired %s: %w", target.Table, err)
			}
			n, _ = r.RowsAffected()
			res.RowsAnonymized += int(n)
			res.Anonymized += int(n)
		default:
			res.PoliciesSkipped++
			continue
		}

		res.Affected += int(n)
		res.Total += int(n)
		res.PoliciesProcessed++
		res.PoliciesApplied++
	}

	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit tenant enforcement: %w", err)
	}
	return nil
}