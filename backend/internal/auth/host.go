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

// requestSchoolCode reads the school host from the request. Direct deployments
// (and local development) keep the original Host header. When the Cloudflare
// Worker proxies a school subdomain to api.termly.co.ke, the Host is the API
// host, so the Worker sends the public host in X-Forwarded-Host. That header
// only narrows access to one school (login, refresh and membership filtering);
// a spoofed value can never widen access.
func requestSchoolCode(c *gin.Context) string {
	if c == nil || c.Request == nil {
		return ""
	}
	if forwarded := c.GetHeader("X-Forwarded-Host"); forwarded != "" {
		first := strings.TrimSpace(strings.Split(forwarded, ",")[0])
		if code := schoolCodeFromHost(first); code != "" {
			return code
		}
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
