package middleware

import (
	"context"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/redis/go-redis/v9"
)

type txKey struct{}

const (
	tenantStatusCacheTTL  = 30 * time.Second
	tenantStatusKeyPrefix = "tenant:status:"
	// How long one process keeps a status it has already read. Short enough that a
	// suspension takes effect promptly, long enough that a Redis outage does not
	// turn every request into a platform-role transaction.
	tenantStatusLocalTTL = 10 * time.Second
)

// localStatusCache keeps recently read licence statuses in memory.
//
// It exists for one case: Redis is the shared cache, and when it is unavailable
// every tenant request would otherwise read the status from the database. Entries
// are only ever written after a successful read, so a status that could not be
// established is never cached as "active".
type localStatusCache struct {
	mu      sync.RWMutex
	entries map[string]localStatusEntry
	ttl     time.Duration
}

type localStatusEntry struct {
	status    string
	expiresAt time.Time
}

func newLocalStatusCache(ttl time.Duration) *localStatusCache {
	return &localStatusCache{entries: make(map[string]localStatusEntry), ttl: ttl}
}

func (l *localStatusCache) get(tenantID string) (string, bool) {
	l.mu.RLock()
	entry, ok := l.entries[tenantID]
	l.mu.RUnlock()
	if !ok || time.Now().After(entry.expiresAt) {
		return "", false
	}
	return entry.status, true
}

func (l *localStatusCache) set(tenantID, status string) {
	l.mu.Lock()
	l.entries[tenantID] = localStatusEntry{status: status, expiresAt: time.Now().Add(l.ttl)}
	l.mu.Unlock()
}

// tenantLicenseStatus reads a school's licence status for the suspension gate.
//
// schools is FORCE-RLS protected and the pool has no tenant context, so the read
// runs in its own short transaction carrying the platform role — the same
// condition the platform routes use — rather than as the unprivileged app role,
// which would see no row and look like "nothing to check".
func tenantSchoolStatus(ctx context.Context, db *sqlx.DB, tenantID string) (string, error) {
	tx, err := db.BeginTxx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true), set_config('statement_timeout', '30s', true)"); err != nil {
		return "", err
	}
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM schools WHERE tenant_id = $1`, tenantID).Scan(&status); err != nil {
		return "", err
	}
	return status, nil
}

func tenantSubscriptionExpired(ctx context.Context, db *sqlx.DB, tenantID string) (bool, error) {
	tx, err := db.BeginTxx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true), set_config('statement_timeout', '30s', true)`, tenantID); err != nil {
		return false, err
	}
	var expired bool
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE((SELECT (sub.status <> 'ACTIVE' OR (sub.ends_at IS NOT NULL AND sub.ends_at + interval '7 days' <= now()))
		          FROM subscriptions sub WHERE sub.tenant_id = $1), false)`, tenantID).Scan(&expired); err != nil {
		return false, err
	}
	return expired, nil
}

// TenantTxMiddleware opens a request-scoped transaction, sets the tenant
// context for RLS, and commits on success / rolls back on error.
// It also checks that the tenant is not suspended (cached in Redis).
// If the JWT has read_only claim, the transaction is set to READ ONLY.
func TenantTxMiddleware(db *sqlx.DB, redisClient *redis.Client) gin.HandlerFunc {
	// One cache per middleware instance, i.e. per process.
	local := newLocalStatusCache(tenantStatusLocalTTL)
	return func(c *gin.Context) {
		tenantID := c.GetString(ContextTenantID)
		if tenantID == "" {
			c.Next()
			return
		}

		// Check if this is a read-only session (impersonation)
		readOnly := false
		if v, ok := c.Get("read_only"); ok {
			if b, ok := v.(bool); ok {
				readOnly = b
			}
		}

		// An impersonation session is read-only by default: refuse mutating
		// requests up front with a clear answer instead of letting them fail
		// deep in the database with a generic error.
		if readOnly && c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead && c.Request.Method != http.MethodOptions {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    "READ_ONLY_SESSION",
				"message": "This support session is read-only. End it and sign in directly to make changes.",
			})
			return
		}

		// Suspended schools cannot make API calls.
		//
		// Redis is only the cache; the database holds the answer. Neither a missing
		// cache nor a failed read may be taken for "active" — that is the one answer
		// this gate must not invent, because everything behind it would then run for
		// a suspended school. When the status cannot be established, the request is
		// refused (503) instead of let through.
		cacheKey := TenantScopedKey(tenantID, "status")
		suspend := func() {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": "TENANT_SUSPENDED", "message": "Tenant is suspended"})
		}
		expired := func() {
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{"code": "SUBSCRIPTION_EXPIRED", "message": "The school's subscription has expired. Renew it to continue."})
		}

		platformAdmin := isPlatformAdmin(c)

		// Read the school status (ACTIVE / SUSPENDED / ARCHIVED / ...) from the
		// cache, falling back to the database. The cache holds only the school
		// status, so subscription checks below cannot be poisoned by it.
		var schoolStatus string
		var cacheErr error = redis.Nil
		if redisClient != nil {
			if v, err := redisClient.Get(c.Request.Context(), cacheKey).Result(); err == nil {
				schoolStatus = v
				cacheErr = nil
			} else {
				cacheErr = err
			}
		}
		if cacheErr != nil {
			if v, ok := local.get(tenantID); ok {
				schoolStatus = v
				cacheErr = nil
			}
		}
		if cacheErr != nil {
			st, err := tenantSchoolStatus(c.Request.Context(), db, tenantID)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
					"code":    "TENANT_STATUS_UNAVAILABLE",
					"message": "Cannot confirm the school's status right now. Try again shortly.",
				})
				return
			}
			schoolStatus = st
			local.set(tenantID, schoolStatus)
			if redisClient != nil {
				_ = redisClient.Set(c.Request.Context(), cacheKey, schoolStatus, tenantStatusCacheTTL).Err()
			}
		}
		if schoolStatus != "ACTIVE" {
			suspend()
			return
		}

		// Subscription check: non-admins only, not cached.
		if !platformAdmin {
			isExpired, err := tenantSubscriptionExpired(c.Request.Context(), db, tenantID)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
					"code":    "TENANT_STATUS_UNAVAILABLE",
					"message": "Cannot confirm the school's status right now. Try again shortly.",
				})
				return
			}
			if isExpired {
				expired()
				return
			}
		}

		tx, err := db.BeginTxx(c.Request.Context(), nil)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to begin transaction"})
			return
		}

		// Set read-only mode if the token has read_only claim
		if readOnly {
			if _, err := tx.ExecContext(c.Request.Context(), "SET TRANSACTION READ ONLY"); err != nil {
				_ = tx.Rollback()
				c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to set read-only transaction"})
				return
			}
		}

		// Transaction-local guards also cover pooled connections (Neon -pooler /
		// PgBouncer transaction mode), where session-level SET is not safe.
		if _, err := tx.ExecContext(c.Request.Context(),
			"SELECT set_config('app.current_tenant_id', $1, true), set_config('statement_timeout', '30s', true), set_config('idle_in_transaction_session_timeout', '600s', true)",
			tenantID,
		); err != nil {
			tx.Rollback()
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to set tenant context"})
			return
		}

		// Platform (SaaS) administrators operate across tenants. Mark the
		// transaction so the platform_admin_bypass RLS policy can grant them
		// cross-tenant reads; tenant sessions never set this GUC.
		if isPlatformAdmin(c) {
			if _, err := tx.ExecContext(c.Request.Context(), "SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)"); err != nil {
				tx.Rollback()
				c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to set platform role context"})
				return
			}
		}

		c.Request = c.Request.WithContext(WithTx(c.Request.Context(), tx))
		c.Set("tx", tx)

		c.Next()

		if len(c.Errors) > 0 || c.Writer.Status() >= 400 {
			tx.Rollback()
			return
		}
		// Best effort: the response has already been sent.
		_ = tx.Commit()
	}
}

// isPlatformAdmin reports whether the signed session carries a SaaS platform
// administrator role. It reads the same claims RequireRole uses.
func isPlatformAdmin(c *gin.Context) bool {
	if rolesVal, ok := c.Get(ContextRoles); ok {
		if roles, ok := rolesVal.([]string); ok {
			for _, role := range roles {
				if role == RoleSaasAdmin || role == RoleSuperAdmin {
					return true
				}
			}
		}
	}
	switch c.GetString(ContextRole) {
	case RoleSaasAdmin, RoleSuperAdmin:
		return true
	}
	return false
}

// WithTx attaches tx to ctx so the handler chain — and a test driving a handler
// directly — can retrieve it with TxFromContext.
func WithTx(ctx context.Context, tx *sqlx.Tx) context.Context {
	return context.WithValue(ctx, txKey{}, tx)
}

// TxFromContext returns the request-scoped transaction if present.
func TxFromContext(ctx context.Context) *sqlx.Tx {
	if v := ctx.Value(txKey{}); v != nil {
		if tx, ok := v.(*sqlx.Tx); ok {
			return tx
		}
	}
	return nil
}

// TxFromGin returns the request-scoped transaction from a gin context.
func TxFromGin(c *gin.Context) *sqlx.Tx {
	if v, ok := c.Get("tx"); ok {
		if tx, ok := v.(*sqlx.Tx); ok {
			return tx
		}
	}
	return TxFromContext(c.Request.Context())
}
