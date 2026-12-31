package middleware

import (
	"crypto/subtle"
	"database/sql"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
)

// TenantContextMiddleware establishes the request identity:
//
//  1. If a bearer token is present it is verified once and the user, tenant and
//     role claims are copied into the gin context.
//  2. Without a valid token the tenant remains unset; there is no header or
//     subdomain fallback, so callers cannot spoof a tenant.
//
// Handlers read the values with c.GetString("tenant_id") etc., and pass them to
// db.BeginTenantTx so PostgreSQL RLS enforces isolation inside each transaction.
func TenantContextMiddleware(jwtManager *auth.JWTManager, database *db.DB) gin.HandlerFunc {
	return func(c *gin.Context) {
		claims, fromCookie, err := ParseAccessToken(c, jwtManager)
		if err != nil {
			// A browser sends every same-site cookie it holds, so a stale
			// access_token arrives on the very routes that replace it: login,
			// refresh and invite acceptance. Rejecting the request here closed
			// those routes to anyone whose access cookie had expired but whose
			// refresh cookie was still good. On those paths an invalid cookie is
			// treated as "no session" and the handler decides. A bearer token the
			// caller chose to send still fails closed.
			if !isSessionEstablishingPath(c.Request.URL.Path) || hasBearerToken(c) {
				c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{
					"code":       "UNAUTHORIZED",
					"message":    "Invalid or expired token",
					"request_id": c.GetString(ContextRequestID),
				})
				return
			}
			claims, fromCookie = nil, false
		}

		// Login and refresh establish a session; they cannot present a CSRF
		// token yet (or may carry an expired access cookie alongside a valid
		// refresh cookie). Every other cookie-authenticated mutation needs it.
		skipCSRF := isSessionEstablishingPath(c.Request.URL.Path)
		if claims != nil && fromCookie && isUnsafeMethod(c.Request.Method) && !skipCSRF {
			cookie := auth.ReadCSRFCookie(c)
			header := c.GetHeader("X-CSRF-Token")
			if cookie == "" || subtle.ConstantTimeCompare([]byte(cookie), []byte(header)) != 1 {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
					"code":       "CSRF_FAILED",
					"message":    "Missing or invalid CSRF token",
					"request_id": c.GetString(ContextRequestID),
				})
				return
			}
		}

		if claims != nil {
			// A session minted for school A must never work on school B's
			// subdomain, even if a cookie was copied by hand. The host is the
			// only tenant identity; the token must agree with it.
			hostCode := auth.SchoolCodeFromHost(auth.RequestHost(c))
			if hostCode != "" {
				tenantForHost := hostCode
				if database != nil {
					var resolved string
					err := database.QueryRowContext(c.Request.Context(),
						`SELECT tenant_id FROM public_school_by_subdomain($1)`, hostCode).Scan(&resolved)
					switch {
					case err == sql.ErrNoRows:
						c.AbortWithStatusJSON(http.StatusNotFound, gin.H{
							"code":    "SCHOOL_NOT_FOUND",
							"message": "This school address does not exist.",
						})
						return
					case err != nil:
						c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
							"code":    "TENANT_STATUS_UNAVAILABLE",
							"message": "Cannot confirm the school's address right now. Try again shortly.",
						})
						return
					default:
						tenantForHost = resolved
					}
				}
				if claims.TenantID != tenantForHost {
					c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
						"code":    "TENANT_HOST_MISMATCH",
						"message": "This session belongs to another school. Sign in at this school's address.",
					})
					return
				}
			}
			c.Set(ContextUserID, claims.UserID)
			c.Set("current_user_id", claims.UserID)
			c.Set(ContextTenantID, claims.TenantID)
			c.Set(ContextRoles, claims.Roles)
			// Propagate the read-only flag (set on impersonation tokens) so
			// TenantTxMiddleware, which runs next, can open a READ ONLY
			// transaction. Without this the flag never reaches the DB layer.
			c.Set(ContextReadOnly, claims.ReadOnly)
			if len(claims.Roles) > 0 {
				c.Set(ContextRole, claims.Roles[0])
			}
		}

		c.Next()
	}
}

// isSessionEstablishingPath reports whether a route creates, renews or first
// uses a session. Signing in is exactly when a browser is most likely to hold a
// stale access cookie, so these routes must reach their handler to replace it.
func isSessionEstablishingPath(path string) bool {
	switch path {
	case "/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/auth/invite/accept":
		return true
	default:
		return false
	}
}

// hasBearerToken reports whether the request carried an Authorization: Bearer
// token, which is an explicit credential rather than a cookie the browser sent
// on its own. Such a token must still be rejected when it does not validate.
func hasBearerToken(c *gin.Context) bool {
	authHeader := c.GetHeader("Authorization")
	return authHeader != "" && strings.HasPrefix(authHeader, "Bearer ")
}

func isUnsafeMethod(method string) bool {
	switch method {
	case http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete:
		return true
	default:
		return false
	}
}

// ParseAccessToken extracts and validates an access token from the Gin
// context. It first checks the Authorization header, then falls back to the
// HttpOnly access_token cookie. Returns the claims, whether the token came
// from a cookie, and any validation error.
func ParseAccessToken(c *gin.Context, jm *auth.JWTManager) (*auth.Claims, bool, error) {
	authHeader := c.GetHeader("Authorization")
	if authHeader != "" && strings.HasPrefix(authHeader, "Bearer ") {
		tokenStr := strings.TrimPrefix(authHeader, "Bearer ")
		claims, err := jm.ValidateToken(tokenStr, auth.TokenTypeAccess)
		if err != nil {
			return nil, false, err
		}
		return claims, false, nil
	}

	// Fall back to the HttpOnly access_token cookie.
	cookie, err := auth.ReadSessionCookie(c, auth.AccessCookie)
	if err != nil || cookie == "" {
		return nil, false, nil
	}
	claims, err := jm.ValidateToken(cookie, auth.TokenTypeAccess)
	if err != nil {
		return nil, false, err
	}
	return claims, true, nil
}
