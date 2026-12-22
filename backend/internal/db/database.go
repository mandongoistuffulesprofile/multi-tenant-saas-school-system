package db

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"fmt"
	"log/slog"
	"math/rand"
	"sync"
	"time"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/pgurl"
)

// DB is a thin wrapper over sqlx.DB with pooled connections,
// per-statement/idle timeouts, retry with backoff+jitter, and a circuit breaker.
type DB struct {
	*sqlx.DB
	cb *circuitBreaker
	// txGuards is set when the connection string targets a transaction pooler.
	// Limits are then applied per transaction (SET LOCAL) instead of per session.
	txGuards bool
}

// poolSettings holds tunable connection-pool limits. Values are sized so the
// aggregate across app instances stays below Postgres max_connections (200 in
// docker-compose, reserving connections for superuser/maintenance).
type poolSettings struct {
	MaxOpenConns int
	MaxIdleConns int
	ConnMaxIdle  time.Duration
	ConnMaxLife  time.Duration
}

func defaultPoolSettings() poolSettings {
	return poolSettings{
		MaxOpenConns: 20,
		MaxIdleConns: 8,
		ConnMaxIdle:  5 * time.Minute,
		ConnMaxLife:  30 * time.Minute,
	}
}

// Connect opens a pooled connection to Postgres and applies guards: statement
// timeout, idle-in-transaction timeout and application name. On a direct
// connection they are session-level; behind a transaction pooler they are
// applied per transaction so they cannot leak to another client.
func Connect(databaseURL string) (*DB, error) {
	return ConnectWithSettings(databaseURL, defaultPoolSettings())
}

// ConnectWithSettings opens a pooled connection with explicit pool limits.
func ConnectWithSettings(databaseURL string, ps poolSettings) (*DB, error) {
	pooled := pgurl.IsPooled(databaseURL)
	dsn := databaseURL
	if pooled {
		// application_name is a start-up parameter, which poolers pass through
		// per client. A session-level SET would stick to a shared connection.
		dsn = pgurl.WithApplicationName(dsn, "skulapp-api")
	}
	connector, err := pq.NewConnector(dsn)
	if err != nil {
		return nil, fmt.Errorf("failed to create connector: %w", err)
	}
	wrapped := &guardedConnector{Connector: connector, sessionGuards: !pooled}
	db := sqlx.NewDb(sql.OpenDB(wrapped), "postgres")

	db.SetMaxOpenConns(ps.MaxOpenConns)
	db.SetMaxIdleConns(ps.MaxIdleConns)
	db.SetConnMaxIdleTime(ps.ConnMaxIdle)
	db.SetConnMaxLifetime(ps.ConnMaxLife)

	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("failed to ping database: %w", err)
	}

	d := &DB{DB: db, cb: newCircuitBreaker(5, 30*time.Second), txGuards: pooled}
	slog.Info("database_connected", "max_open", ps.MaxOpenConns, "max_idle", ps.MaxIdleConns, "pooled", pooled)
	return d, nil
}

// txGuardsSQL applies the same limits as the session guards, scoped to one
// transaction. Transaction-local set_config works through a transaction
// pooler (Neon's -pooler endpoint, PgBouncer transaction mode).
const txGuardsSQL = "SELECT set_config('statement_timeout', '30s', true), " +
	"set_config('idle_in_transaction_session_timeout', '600s', true)"

// BeginTxx starts a transaction and, when the API uses a transaction pooler,
// applies transaction-local statement and idle-in-transaction timeouts.
func (db *DB) BeginTxx(ctx context.Context, opts *sql.TxOptions) (*sqlx.Tx, error) {
	tx, err := db.DB.BeginTxx(ctx, opts)
	if err != nil {
		return nil, err
	}
	if !db.txGuards {
		return tx, nil
	}
	if _, err := tx.ExecContext(ctx, txGuardsSQL); err != nil {
		_ = tx.Rollback()
		return nil, fmt.Errorf("apply transaction guards: %w", err)
	}
	return tx, nil
}

// Beginx is the no-context form of BeginTxx with the same transaction guards.
func (db *DB) Beginx() (*sqlx.Tx, error) {
	tx, err := db.DB.Beginx()
	if err != nil {
		return nil, err
	}
	if !db.txGuards {
		return tx, nil
	}
	if _, err := tx.Exec(txGuardsSQL); err != nil {
		_ = tx.Rollback()
		return nil, fmt.Errorf("apply transaction guards: %w", err)
	}
	return tx, nil
}

func (db *DB) Close() error {
	return db.DB.Close()
}

// WithTenant runs fn inside a transaction whose RLS context is scoped with
// set_config(..., true). This is the only safe way to set tenant identity on a
// pooled connection: the value is discarded on COMMIT/ROLLBACK and can never
// leak to the next request that checks out the same connection.
//
// Note: PostgreSQL's SET statement does not accept bind parameters, so
// set_config is used instead of `SET LOCAL ... = $1`.
func (db *DB) WithTenant(ctx context.Context, tenantID, userID string, fn func(*Tx) error) error {
	tx, err := db.BeginTxx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin tenant tx: %w", err)
	}
	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("set tenant context: %w", err)
	}
	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.current_user_id', $1, true)", userID); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("set user context: %w", err)
	}

	wrapped := &Tx{Tx: tx, tenantID: tenantID, userID: userID}
	if err := fn(wrapped); err != nil {
		_ = tx.Rollback()
		return err
	}
	if err := tx.Commit(); err != nil {
		_ = tx.Rollback()
		return fmt.Errorf("commit tenant tx: %w", err)
	}
	return nil
}

// Tx wraps a transaction with automatic tenant/user context setting.
type Tx struct {
	*sqlx.Tx
	tenantID string
	userID   string
}

// BeginTenantTx starts a read/write transaction and sets tenant + user context
// with set_config(..., true) so RLS policies are enforced for the duration of
// the transaction.
func (db *DB) BeginTenantTx(tenantID, userID string) (*Tx, error) {
	tx, err := db.Beginx()
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec("SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	if _, err := tx.Exec("SELECT set_config('app.current_user_id', $1, true)", userID); err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	return &Tx{Tx: tx, tenantID: tenantID, userID: userID}, nil
}

// BeginReadTx starts a read-only transaction and sets tenant + user context.
// Use for read paths that must be enforced by RLS rather than explicit WHERE clauses.
func (db *DB) BeginReadTx(tenantID, userID string) (*Tx, error) {
	tx, err := db.Beginx()
	if err != nil {
		return nil, err
	}
	if _, err := tx.Exec("SET TRANSACTION READ ONLY"); err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	if _, err := tx.Exec("SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	if _, err := tx.Exec("SELECT set_config('app.current_user_id', $1, true)", userID); err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	return &Tx{Tx: tx, tenantID: tenantID, userID: userID}, nil
}

func (tx *Tx) Commit() error {
	return tx.Tx.Commit()
}

func (tx *Tx) Rollback() error {
	return tx.Tx.Rollback()
}

// transientPGCode reports whether a lib/pq error code warrants a retry.
func transientPGCode(code string) bool {
	switch code {
	case "40001", // serialization_failure
		"40P01", // deadlock_detected
		"57P01", // admin_shutdown
		"57P02", // crash_shutdown
		"57P03", // cannot_connect_now
		"08003", // connection_exception
		"08006", // connection_failure
		"08001": // sql_client_unable_to_establish_sqlconnection
		return true
	}
	return false
}

// DoWithRetry executes an idempotent function, retrying with exponential
// backoff + jitter on transient Postgres failures. Short-circuits when the
// circuit breaker is open. fn must be safe to run more than once.
func (db *DB) DoWithRetry(fn func() error) error {
	if db.cb.state() == open {
		return fmt.Errorf("circuit breaker open: database calls rejected")
	}

	const maxAttempts = 5
	base := 50 * time.Millisecond
	var lastErr error

	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 {
			multiplier := 1 << (attempt - 1)
			backoff := time.Duration(float64(base) * float64(multiplier))
			// #nosec G404 -- retry jitter only needs to spread wake-ups; it is not
			// a secret and predictability has no security consequence here.
			jitter := time.Duration(rand.Float64() * float64(backoff))
			time.Sleep(backoff + jitter)
		}

		err := fn()
		if err == nil {
			db.cb.success()
			return nil
		}

		if isTransient(err) {
			lastErr = err
			db.cb.fail()
			continue
		}
		return err
	}

	db.cb.fail()
	return fmt.Errorf("database operation failed after %d attempts: %w", maxAttempts, lastErr)
}

// isTransient inspects lib/pq errors and connection errors for retryability.
func isTransient(err error) bool {
	if err == nil {
		return false
	}
	if e, ok := err.(*pq.Error); ok && transientPGCode(string(e.Code)) {
		return true
	}
	// Generic connection-level errors are also transient.
	msg := err.Error()
	for _, marker := range []string{
		"connection refused",
		"connection reset",
		"connection terminated",
		"unexpected response",
		"canceling statement",
		"terminating connection",
		"no such host",
		"i/o timeout",
		"context deadline exceeded",
	} {
		if contains(msg, marker) {
			return true
		}
	}
	return false
}

func contains(s, sub string) bool {
	return len(s) >= len(sub) && (func() bool {
		for i := 0; i+len(sub) <= len(s); i++ {
			if s[i:i+len(sub)] == sub {
				return true
			}
		}
		return false
	})()
}

// ---------- circuit breaker ----------

type cbState int

const (
	closed cbState = iota
	open
	halfOpen
)

type circuitBreaker struct {
	mu        sync.Mutex
	st        cbState
	failures  int
	threshold int
	openUntil time.Time
	timeout   time.Duration
}

func newCircuitBreaker(threshold int, timeout time.Duration) *circuitBreaker {
	return &circuitBreaker{
		st:        closed,
		threshold: threshold,
		timeout:   timeout,
	}
}

func (c *circuitBreaker) state() cbState {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.st == open && time.Now().After(c.openUntil) {
		c.st = halfOpen
	}
	return c.st
}

func (c *circuitBreaker) success() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.failures = 0
	c.st = closed
}

func (c *circuitBreaker) fail() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.failures++
	if c.failures >= c.threshold {
		c.st = open
		c.openUntil = time.Now().Add(c.timeout)
	}
}

// Compile-time check that database/sql types are used (avoid unused import noise in some builds).
var _ = sql.ErrNoRows

// guardedConnector wraps a pq connector so session-level guards are applied on
// every new connection, not just once at startup. Session guards are skipped
// when the URL targets a transaction pooler; BeginTxx/Beginx apply transaction
// guards instead.
type guardedConnector struct {
	driver.Connector
	sessionGuards bool
}

func (g *guardedConnector) Connect(ctx context.Context) (driver.Conn, error) {
	c, err := g.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	if !g.sessionGuards {
		return c, nil
	}
	for _, q := range []string{
		"SET statement_timeout = '30s'",
		"SET idle_in_transaction_session_timeout = '600s'",
		"SET application_name = 'skulapp-api'",
	} {
		if _, err := c.(interface {
			Exec(string, []driver.Value) (driver.Result, error)
		}).Exec(q, nil); err != nil {
			_ = c.Close()
			return nil, err
		}
	}
	return c, nil
}
