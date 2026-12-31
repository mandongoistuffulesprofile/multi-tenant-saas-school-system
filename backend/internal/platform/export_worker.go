package platform

import (
	"context"
	"database/sql"
	"encoding/csv"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ExportWorker drains the `exports` queue.
//
// POST /platform/exports inserts a row as PENDING. Before this worker existed
// nothing ever read it again, so every export stayed pending forever while the
// list screen showed a spinner that never resolved.
//
// The worker claims one row at a time with FOR UPDATE SKIP LOCKED, so several
// API instances can run it without producing the same file twice. Files are
// written to EXPORT_DIR (default: a directory under the system temp dir) and
// the row records the path, size, row count and a seven-day expiry.
type ExportWorker struct {
	db     *sql.DB
	dir    string
	logger *slog.Logger
}

// NewExportWorker builds a worker. An empty dir means a directory under the
// system temp dir, which survives restarts but not a machine rebuild — point
// EXPORT_DIR at a mounted volume for anything that must outlive the host.
func NewExportWorker(db *sql.DB, dir string, logger *slog.Logger) *ExportWorker {
	if strings.TrimSpace(dir) == "" {
		dir = filepath.Join(os.TempDir(), "shule-exports")
	}
	if logger == nil {
		logger = slog.Default()
	}
	return &ExportWorker{db: db, dir: dir, logger: logger}
}

// Run processes the queue until ctx is cancelled.
func (w *ExportWorker) Run(ctx context.Context) {
	if err := os.MkdirAll(w.dir, 0o750); err != nil {
		w.logger.Error("export_worker: cannot create export directory", "dir", w.dir, "error", err)
		return
	}

	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()

	for {
		w.reap(ctx)
		w.drain(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// exportLeaseTimeout is how long a PROCESSING row may sit without progress
// before the reaper assumes its worker died and returns it to the queue.
const (
	exportLeaseTimeout = 10 * time.Minute
	exportMaxAttempts  = 3
)

// reap resets exports stranded in PROCESSING by a crashed or restarted
// worker. After exportMaxAttempts it marks the job FAILED with a reason so a
// poison job cannot retry forever.
func (w *ExportWorker) reap(ctx context.Context) {
	err := w.withWorkerTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE exports
			SET status = CASE WHEN attempt_count >= $2 THEN 'FAILED' ELSE 'PENDING' END,
			    error_message = CASE WHEN attempt_count >= $2
			        THEN 'Export worker stopped before completing after ' || attempt_count || ' attempt(s)'
			        ELSE error_message END,
			    completed_at = CASE WHEN attempt_count >= $2 THEN now() ELSE completed_at END,
			    claimed_at = NULL
			WHERE status = 'PROCESSING'
			  AND (claimed_at IS NULL OR claimed_at < now() - ($1 * interval '1 second'))`,
			int(exportLeaseTimeout.Seconds()), exportMaxAttempts)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			w.logger.Warn("export_worker: reaped stale processing exports", "count", n)
		}
		return nil
	})
	if err != nil {
		w.logger.Error("export_worker: reaper failed", "error", err)
	}
}

// drain processes a bounded batch so one very large export cannot starve the
// rest of the queue between ticks.
func (w *ExportWorker) drain(ctx context.Context) {
	const maxPerTick = 10
	for i := 0; i < maxPerTick; i++ {
		if ctx.Err() != nil {
			return
		}
		processed, err := w.processNext(ctx)
		if err != nil {
			w.logger.Error("export_worker: processing failed", "error", err)
			return
		}
		if !processed {
			return
		}
	}
}

type pendingExport struct {
	id         string
	tenantID   string
	exportType string
}

// withWorkerTx runs fn in a transaction that may cross tenants.
//
// `exports` is RLS-protected and its tenant policy compares tenant_id with
// app.current_tenant_id, which a worker does not have: the queue itself is
// cross-tenant. Migration 0086 adds the same `app.worker` escape hatch the
// outbox tables use. That migration must be applied before this worker can
// claim anything.
func (w *ExportWorker) withWorkerTx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, "SET LOCAL app.worker = 'on'"); err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// withTenantTx runs fn with the export's tenant in scope, so row-level
// security sees the school while the CSV is read. Tenant IDs in this schema are
// subdomain strings, not UUIDs, so set_config takes the value as text.
func (w *ExportWorker) withTenantTx(ctx context.Context, tenantID string, fn func(tx *sql.Tx) error) error {
	tx, err := w.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// claim atomically takes the oldest pending export. A single UPDATE ... RETURNING
// with SKIP LOCKED means two instances cannot claim the same row, and a worker
// that dies mid-export leaves a PROCESSING row rather than a duplicate.
func (w *ExportWorker) claim(ctx context.Context) (*pendingExport, error) {
	var claimed *pendingExport

	err := w.withWorkerTx(ctx, func(tx *sql.Tx) error {
		row := tx.QueryRowContext(ctx, `
			UPDATE exports SET status = 'PROCESSING', claimed_at = now(),
			    attempt_count = attempt_count + 1
			WHERE export_id = (
				SELECT export_id FROM exports
				WHERE status = 'PENDING'
				ORDER BY created_at ASC
				LIMIT 1
				FOR UPDATE SKIP LOCKED
			)
			RETURNING export_id, tenant_id, export_type`)

		var export pendingExport
		if err := row.Scan(&export.id, &export.tenantID, &export.exportType); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			return err
		}
		claimed = &export
		return nil
	})
	if err != nil {
		return nil, err
	}
	return claimed, nil
}

// processNext returns false when the queue is empty.
func (w *ExportWorker) processNext(ctx context.Context) (bool, error) {
	export, err := w.claim(ctx)
	if err != nil {
		return false, err
	}
	if export == nil {
		return false, nil
	}

	if err := w.build(ctx, export); err != nil {
		w.logger.Error("export_worker: export failed",
			"export_id", export.id, "export_type", export.exportType, "error", err)
		w.fail(ctx, export.id, err)
		return true, nil
	}
	return true, nil
}

// build writes the CSV and marks the export complete.
func (w *ExportWorker) build(ctx context.Context, export *pendingExport) error {
	spec, ok := exportSpecFor(export.exportType)
	if !ok {
		return fmt.Errorf("no generator for export type %q", export.exportType)
	}

	fileName := exportFileName(export.exportType, export.tenantID, time.Now())
	finalPath := filepath.Join(w.dir, fileName)
	tempPath := filepath.Join(w.dir, "."+export.id+".csv.tmp")

	file, err := os.OpenFile(tempPath, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o640)
	if err != nil {
		return fmt.Errorf("create export file: %w", err)
	}
	// Cleanup on every exit path; a successful run renames the file away first.
	defer func() {
		_ = file.Close()
		_ = os.Remove(tempPath)
	}()

	writer := csv.NewWriter(file)
	if err := writer.Write(spec.header); err != nil {
		return fmt.Errorf("write header: %w", err)
	}

	recordCount := 0
	// Reads run inside a tenant transaction so row-level security sees the
	// school, and so a long export never holds the pool's default settings.
	queryErr := w.withTenantTx(ctx, export.tenantID, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, spec.query, export.tenantID)
		if err != nil {
			return err
		}
		defer rows.Close()

		values := make([]sql.NullString, len(spec.header))
		dest := make([]any, len(spec.header))
		for i := range values {
			dest[i] = &values[i]
		}

		for rows.Next() {
			if err := rows.Scan(dest...); err != nil {
				return err
			}
			record := make([]string, len(values))
			for i, value := range values {
				if value.Valid {
					record[i] = value.String
				}
			}
			if err := writer.Write(record); err != nil {
				return err
			}
			recordCount++
		}
		return rows.Err()
	})
	if queryErr != nil {
		return queryErr
	}

	writer.Flush()
	if err := writer.Error(); err != nil {
		return fmt.Errorf("flush csv: %w", err)
	}
	if err := file.Sync(); err != nil {
		return fmt.Errorf("sync export file: %w", err)
	}
	if err := file.Close(); err != nil {
		return fmt.Errorf("close export file: %w", err)
	}

	info, err := os.Stat(tempPath)
	if err != nil {
		return fmt.Errorf("stat export file: %w", err)
	}
	// Rename last: a reader never sees a half-written file at the final path.
	if err := os.Rename(tempPath, finalPath); err != nil {
		return fmt.Errorf("publish export file: %w", err)
	}

	err = w.withWorkerTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			UPDATE exports
			SET status = 'COMPLETED', file_ref = $2, file_name = $3, file_size = $4,
			    record_count = $5, error_message = NULL, completed_at = now(),
			    expires_at = now() + INTERVAL '7 days'
			WHERE export_id = $1`,
			export.id, finalPath, fileName, info.Size(), recordCount)
		return err
	})
	if err != nil {
		return fmt.Errorf("mark export complete: %w", err)
	}

	w.logger.Info("export_worker: export completed",
		"export_id", export.id, "export_type", export.exportType, "records", recordCount)
	return nil
}

// fail records why an export could not be produced, so the row explains itself
// instead of sitting at PENDING.
func (w *ExportWorker) fail(ctx context.Context, exportID string, cause error) {
	message := cause.Error()
	if len(message) > 1000 {
		message = message[:1000]
	}
	err := w.withWorkerTx(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, `
			UPDATE exports
			SET status = 'FAILED', error_message = $2, completed_at = now()
			WHERE export_id = $1`, exportID, message)
		return err
	})
	if err != nil {
		w.logger.Error("export_worker: could not record failure", "export_id", exportID, "error", err)
	}
}

// exportSpec is the query and header for one export type. The tenant id is
// passed as $1 and also set on the transaction, so the filter holds even if a
// table is later added without row-level security.
type exportSpec struct {
	header []string
	query  string
}

// exportSpecFor returns the generator for an export type.
//
// Only the learner register is implemented. The other five templates listed by
// GET /platform/exports/templates need column sets confirmed against the
// assessment, attendance and finance schemas; they fail with an explicit
// message rather than emitting a CSV with the wrong columns, which would be
// worse than no file at all.
func exportSpecFor(exportType string) (exportSpec, bool) {
	switch strings.ToUpper(strings.TrimSpace(exportType)) {
	case "LEARNER_REGISTER":
		return exportSpec{
			header: []string{
				"ADMISSION_NUMBER", "UPI_NEMIS_NUMBER", "FIRST_NAME", "MIDDLE_NAME",
				"LAST_NAME", "GENDER", "DATE_OF_BIRTH", "BOARDING_TYPE", "STATUS",
				"ADMITTED_ON",
			},
			query: `
				SELECT admission_number,
				       COALESCE(upi_nemis_number, ''),
				       first_name,
				       COALESCE(middle_name, ''),
				       last_name,
				       COALESCE(gender, ''),
				       COALESCE(date_of_birth::text, ''),
				       COALESCE(boarding_type, ''),
				       COALESCE(status, ''),
				       COALESCE(admitted_on::text, '')
				FROM learners
				WHERE tenant_id = $1
				ORDER BY admission_number`,
		}, true
	default:
		return exportSpec{}, false
	}
}

// exportFileName is deterministic apart from the timestamp. Both the type and
// the tenant segment are reduced to a safe alphabet, because the file name is
// built from values that reach the API and must never contain a path separator.
func exportFileName(exportType, tenantID string, at time.Time) string {
	safeType := sanitizeSegment(exportType)
	if safeType == "" {
		safeType = "export"
	}

	short := strings.ReplaceAll(sanitizeSegment(tenantID), "-", "")
	if len(short) > 8 {
		short = short[:8]
	}
	if short == "" {
		short = "tenant"
	}

	return fmt.Sprintf("%s_%s_%s.csv", safeType, short, at.UTC().Format("20060102T150405Z"))
}

// sanitizeSegment lowercases a value and replaces anything outside
// [a-z0-9_-] with a dash, so it is safe as one path segment.
func sanitizeSegment(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	return strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '-'
	}, value)
}
