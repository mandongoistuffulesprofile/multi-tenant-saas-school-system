package middleware

import (
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
)

// CORS allows only the configured origins. CORS_ALLOWED_ORIGIN may contain a
// comma-separated list; "*" is accepted for local development but credentials
// are then disabled. Unknown origins get no CORS headers, and preflights from
// them are rejected.
//
// An entry may name a school-subdomain wildcard, for example
// "https://*.shule.example": every origin whose scheme and parent domain match
// is allowed, with credentials. Each school is served from its own subdomain,
// so an allowlist of every host would otherwise need an edit for each new
// school. The wildcard covers one label only: "https://*.shule.example" does
// not allow "https://a.b.shule.example".
func CORS(allowedOrigins string) gin.HandlerFunc {
	allowed := map[string]bool{}
	var subdomains []subdomainRule
	wildcard := strings.TrimSpace(allowedOrigins) == "" || strings.TrimSpace(allowedOrigins) == "*"
	// Fail closed in production: never fall back to wildcard when unset.
	if os.Getenv("APP_ENV") == "production" && (strings.TrimSpace(allowedOrigins) == "" || strings.TrimSpace(allowedOrigins) == "*") {
		wildcard = false
	}
	for _, origin := range strings.Split(allowedOrigins, ",") {
		origin = strings.TrimSpace(origin)
		if origin == "" || origin == "*" {
			continue
		}
		if rule, ok := parseSubdomainRule(origin); ok {
			subdomains = append(subdomains, rule)
			continue
		}
		allowed[origin] = true
	}

	return func(c *gin.Context) {
		origin := c.GetHeader("Origin")
		permitted := wildcard || allowed[origin] || matchesSubdomainRule(subdomains, origin) || sameOriginRequest(c, origin)
		if origin != "" && !permitted {
			// Preflights and actual writes from a foreign origin are refused.
			// Safe reads are left to the browser's CORS policy (no headers).
			if c.Request.Method == http.MethodOptions || isUnsafeMethod(c.Request.Method) {
				c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
					"code":    "ORIGIN_FORBIDDEN",
					"message": "This origin may not send requests to this API.",
				})
				return
			}
			c.Next()
			return
		}

		if wildcard {
			c.Header("Access-Control-Allow-Origin", "*")
		} else if origin != "" {
			c.Header("Access-Control-Allow-Origin", origin)
			c.Header("Access-Control-Allow-Credentials", "true")
			c.Header("Vary", "Origin")
		}
		c.Header("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
		c.Header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Tenant-ID, X-Request-ID, X-CSRF-Token")
		c.Header("Access-Control-Expose-Headers", "Content-Length, X-Tenant-ID, X-Request-ID, X-Total-Count")

		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}

		c.Next()
	}
}

// sameOriginRequest reports whether the browser origin is the same host that
// served the page. Each school calls /api on its own subdomain, so same-origin
// requests are legitimate without an environment allowlist entry.
func sameOriginRequest(c *gin.Context, origin string) bool {
	if origin == "" {
		return false
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return false
	}
	requestHost := c.GetHeader("X-Forwarded-Host")
	if requestHost == "" {
		requestHost = c.Request.Host
	}
	requestHost = strings.ToLower(strings.TrimSpace(strings.Split(requestHost, ",")[0]))
	if requestHost == "" || !strings.EqualFold(parsed.Host, requestHost) {
		return false
	}
	requestScheme := c.GetHeader("X-Forwarded-Proto")
	if requestScheme == "" {
		if c.Request.TLS != nil {
			requestScheme = "https"
		} else {
			requestScheme = "http"
		}
	}
	return strings.EqualFold(parsed.Scheme, strings.TrimSpace(strings.Split(requestScheme, ",")[0]))
}

// subdomainRule is one "https://*.example.com" entry, split into the scheme and
// the parent domain that a request origin must match.
type subdomainRule struct {
	scheme string
	parent string
}

func parseSubdomainRule(origin string) (subdomainRule, bool) {
	if !strings.Contains(origin, "://*.") {
		return subdomainRule{}, false
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme == "" {
		return subdomainRule{}, false
	}
	parent := strings.ToLower(strings.TrimPrefix(parsed.Host, "*."))
	if parent == "" || !strings.Contains(parent, ".") {
		return subdomainRule{}, false
	}
	return subdomainRule{scheme: strings.ToLower(parsed.Scheme), parent: parent}, true
}

func matchesSubdomainRule(rules []subdomainRule, origin string) bool {
	if len(rules) == 0 || origin == "" {
		return false
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return false
	}
	scheme := strings.ToLower(parsed.Scheme)
	host := strings.ToLower(parsed.Hostname())
	for _, rule := range rules {
		if scheme != rule.scheme {
			continue
		}
		label, ok := strings.CutSuffix(host, "."+rule.parent)
		if !ok || label == "" || strings.Contains(label, ".") {
			continue
		}
		return true
	}
	return false
}
