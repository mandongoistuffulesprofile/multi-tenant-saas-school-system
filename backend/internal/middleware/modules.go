package middleware

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Module flag keys stored in feature_flags.flag_key.
const (
	ModuleInKind       = "IN_KIND"
	ModuleTransport    = "TRANSPORT"
	ModuleBoarding     = "BOARDING"
	ModuleTimetable    = "TIMETABLE"
	ModuleParentPortal = "PARENT_PORTAL"
	ModuleComms        = "COMMS"
)

// AllModules is the fixed, ordered list of module toggles a school admin can
// see and change.
var AllModules = []string{
	ModuleInKind,
	ModuleTransport,
	ModuleBoarding,
	ModuleTimetable,
	ModuleParentPortal,
	ModuleComms,
}

// IsKnownModule reports whether key is one of the toggle keys.
func IsKnownModule(key string) bool {
	for _, m := range AllModules {
		if key == m {
			return true
		}
	}
	return false
}

// ModuleDefaultEnabled is the answer when a school has no feature_flags row
// for a module. The table was unused before module toggles existed, so a
// missing row must not turn off modules that already work for every school.
// An explicit row with enabled = false is what disables a module.
const ModuleDefaultEnabled = true

// RequireModule blocks a request with 403 MODULE_DISABLED when the tenant has
// turned the module off in feature_flags. It must run after the tenant
// transaction middleware, which sets the tenant context and puts the request
// transaction in the gin context.
func RequireModule(module string) gin.HandlerFunc {
	return func(c *gin.Context) {
		tenantID := c.GetString(ContextTenantID)
		if tenantID == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
				"code":    "UNAUTHORIZED",
				"message": "A tenant session is required",
			})
			return
		}
		tx := TxFromGin(c)
		if tx == nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code":    "MODULE_STATUS_UNAVAILABLE",
				"message": "Cannot check module status right now. Try again shortly.",
			})
			return
		}

		var enabled bool
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT enabled FROM feature_flags WHERE tenant_id = $1 AND flag_key = $2`,
			tenantID, module,
		).Scan(&enabled)
		if errors.Is(err, sql.ErrNoRows) {
			enabled = ModuleDefaultEnabled
		} else if err != nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code":    "MODULE_STATUS_UNAVAILABLE",
				"message": "Cannot check module status right now. Try again shortly.",
			})
			return
		}

		if !enabled {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    "MODULE_DISABLED",
				"message": "This module is disabled for this school",
				"module":  module,
			})
			return
		}
		c.Next()
	}
}
