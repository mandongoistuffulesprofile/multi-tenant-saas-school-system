package auth

import (
	"net"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
)

// reservedHostLabels are platform service names, never school codes. Keep this
// list in sync with frontend/src/utils/tenantResolver.ts.
var reservedHostLabels = map[string]bool{
	"www":      true,
	"app":      true,
	"api":      true,
	"admin":    true,
	"platform": true,
	"static":   true,
}

// schoolCodeFromHost returns the school code when a request arrived on a school
// subdomain of PLATFORM_DOMAIN (for example mandongoi.termly.co.ke). It returns
// "" on the platform host, on localhost, or when PLATFORM_DOMAIN is unset, so
// local development and CI keep the platform behaviour.
func schoolCodeFromHost(host string) string {
	platform := strings.ToLower(strings.TrimSpace(os.Getenv("PLATFORM_DOMAIN")))
	platform = strings.TrimPrefix(platform, ".")
	if platform == "" {
		return ""
	}
	host = strings.ToLower(strings.TrimSpace(host))
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	suffix := "." + platform
	if !strings.HasSuffix(host, suffix) {
		return ""
	}
	label := strings.TrimSuffix(host, suffix)
	if label == "" || strings.Contains(label, ".") || reservedHostLabels[label] {
		return ""
	}
	return label
}

// requestSchoolCode reads the school host from the request. Caddy forwards the
// original Host header unchanged; X-Forwarded-Host is not trusted here because
// a client could set it.
func requestSchoolCode(c *gin.Context) string {
	if c == nil || c.Request == nil {
		return ""
	}
	return schoolCodeFromHost(c.Request.Host)
}

// filterMembershipsForHost keeps only the member's membership in the school the
// address belongs to. A school host must never list other schools.
func filterMembershipsForHost(memberships []Membership, hostCode string) []Membership {
	if hostCode == "" {
		return memberships
	}
	out := make([]Membership, 0, 1)
	for _, m := range memberships {
		if strings.EqualFold(strings.TrimSpace(m.Subdomain), hostCode) {
			out = append(out, m)
		}
	}
	return out
}
