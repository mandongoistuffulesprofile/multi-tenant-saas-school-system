package middleware

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
)

// RequireAdminHost restricts a route group to the separate platform admin
// host (ADMIN_HOST, default admin.<PLATFORM_DOMAIN>). Localhost stays open so
// development and tests do not need a hosts-file entry.
func RequireAdminHost() gin.HandlerFunc {
	return func(c *gin.Context) {
		host := auth.RequestHost(c)
		if auth.IsLocalHostname(host) {
			c.Next()
			return
		}
		adminHost := config.AdminHost()
		if adminHost == "" || !auth.IsAdminHost(host) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    "ADMIN_HOST_REQUIRED",
				"message": "Platform admin actions are only available on the admin host.",
			})
			return
		}
		c.Next()
	}
}
