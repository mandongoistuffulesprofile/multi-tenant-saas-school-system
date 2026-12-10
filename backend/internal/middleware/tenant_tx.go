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
func tenantAccessStatus(ctx context.Context, db *sqlx.DB, tenantID string, platformAdmin bool) (string, error) {
	tx, err := db.BeginTxx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)"); err != nil {
		return "", err
	}
	var schoolStatus string
	var subscriptionExpired bool
	if err := tx.QueryRowContext(ctx, `SELECT s.status,
		COALESCE((SELECT (sub.status <> 'ACTIVE' OR (sub.ends_at IS NOT NULL AND sub.ends_at + interval '7 days' <= now()))
		          FROM subscriptions sub WHERE sub.tenant_id = s.tenant_id), false)
		FROM schools s WHERE s.tenant_id = $1`, tenantID).Scan(&schoolStatus, &subscriptionExpired); err != nil {
		return "", err
	}
	if schoolStatus == "SUSPENDED" {
		return "SUSPENDED", nil
	}
	// Platform administrators keep access so they can manage the tenant and its
	// subscription even after it lapses.
	if !platformAdmin && subscriptionExpired {
		return "SUBSCRIPTION_EXPIRED", nil
	}
	return "ACTIVE", nil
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

		// Suspended schools cannot make API calls.
		//
		// Redis is only the cache; the database holds the answer. Neither a missing
		// cache nor a failed read may be taken for "active" — that is the one answer
		// this gate must not invent, because everything behind it would then run for
		// a suspended school. When the status cannot be established, the request is
		// refused (503) instead of let through.
		cacheKey := tenantStatusKeyPrefix + tenantID
		suspend := func() {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": "TENANT_SUSPENDED", "message": "Tenant is suspended"})
		}
		expired := func() {
			c.AbortWithStatusJSON(http.StatusPaymentRequired, gin.H{"code": "SUBSCRIPTION_EXPIRED", "message": "The school's subscription has expired. Renew it to continue."})
		}

		platformAdmin := isPlatformAdmin(c)
		skipCache := platformAdmin

		// Platform admins bypass the shared cache so a cached expired status
		// never blocks them from managing the tenant and its subscription.
		var cacheErr error = redis.Nil
		if redisClient != nil && !skipCache {
			status, err := redisClient.Get(c.Request.Context(), cacheKey).Result()
			cacheErr = err
			if err == nil {
				local.set(tenantID, status)
				if status == "SUSPENDED" {
					suspend()
					return
				}
				if status == "SUBSCRIPTION_EXPIRED" {
					expired()
					return
				}
			}
		}
		if skipCache {
			cacheErr = redis.Nil
		}

		usedLocal := false
		if cacheErr != nil && !skipCache {
			if status, ok := local.get(tenantID); ok {
				usedLocal = true
				if status == "SUSPENDED" {
					suspend()
					return
				}
				if status == "SUBSCRIPTION_EXPIRED" {
					expired()
					return
				}
			}
		}
		if cacheErr != nil && !usedLocal {
			accessStatus, err := tenantAccessStatus(c.Request.Context(), db, tenantID, platformAdmin)
			if err != nil {
				c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
					"code":    "TENANT_STATUS_UNAVAILABLE",
					"message": "Cannot confirm the school's status right now. Try again shortly.",
				})
				return
			}
			if !platformAdmin {
				local.set(tenantID, accessStatus)
			}
			if accessStatus == "SUSPENDED" {
				suspend()
				return
			}
			if accessStatus == "SUBSCRIPTION_EXPIRED" {
				expired()
				return
			}
			if redisClient != nil && !platformAdmin {
				_ = redisClient.Set(c.Request.Context(), cacheKey, accessStatus, tenantStatusCacheTTL).Err()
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
				tx.Rollback()
				c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "failed to set read-only transaction"})
				return
			}
		}

		if _, err := tx.ExecContext(c.Request.Context(), "SELECT set_config('app.current_tenant_id', $1, true)", tenantID); err != nil {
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
		if err := tx.Commit(); err != nil {
			// best effort; response already sent
		}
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
