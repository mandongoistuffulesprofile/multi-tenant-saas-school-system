package auth

import (
	"net"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
)

// reservedHostLabels are platform service names, never school codes. Keep this
// list in sync with frontend/src/utils/tenantResolver.ts.
var reservedHostLabels = map[string]bool{
	"www":          true,
	"app":          true,
	"api":          true,
	"admin":        true,
	"platform":     true,
	"static":       true,
	"platform-ops": true,
}

// platformTenantSubdomains are the internal tenants that belong to the platform
// itself, not to a customer school.
var platformTenantSubdomains = map[string]bool{
	"platform-ops": true,
	"platform":     true,
}

// AdminHost reports whether host is the configured platform admin host.
func IsAdminHost(host string) bool {
	admin := config.AdminHost()
	return admin != "" && hostOnly(host) == admin
}

// RequestHost returns the public host the browser used (X-Forwarded-Host first).
func RequestHost(c *gin.Context) string { return requestHost(c) }

// SchoolCodeFromHost returns the school label for a school subdomain, or "".
func SchoolCodeFromHost(host string) string { return schoolCodeFromHost(host) }

// IsLocalHostname reports whether host is local development or loopback.
func IsLocalHostname(host string) bool { return isLocalHostname(host) }

// HostLabel returns the single label below the platform domain, including
// reserved labels such as www or admin. It returns "" for the apex, localhost
// and deeper host names.
func HostLabel(host string) string {
	platform := config.PlatformDomain()
	if platform == "" {
		return ""
	}
	h := hostOnly(host)
	suffix := "." + platform
	if !strings.HasSuffix(h, suffix) {
		return ""
	}
	label := strings.TrimSuffix(h, suffix)
	if label == "" || strings.Contains(label, ".") {
		return ""
	}
	return label
}

func hostOnly(host string) string {
	host = strings.ToLower(strings.TrimSpace(host))
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return strings.TrimSuffix(host, ".")
}

func isLocalHostname(host string) bool {
	h := hostOnly(host)
	return h == "" || h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "[::1]"
}

// schoolCodeFromHost returns the school code when a request arrived on a school
// subdomain of the platform domain (for example mandongoi.termly.co.ke). It
// returns "" on the platform host, on localhost, or when no platform domain can
// be determined, so local development and CI keep the platform behaviour.
func schoolCodeFromHost(host string) string {
	platform := config.PlatformDomain()
	if platform == "" {
		return ""
	}
	h := hostOnly(host)
	suffix := "." + platform
	if !strings.HasSuffix(h, suffix) {
		return ""
	}
	label := strings.TrimSuffix(h, suffix)
	if label == "" || strings.Contains(label, ".") || reservedHostLabels[label] {
		return ""
	}
	return label
}

// isPlatformHost reports whether the host is the platform address itself: the
// apex of the platform domain or one of the reserved service labels (www, app,
// api, admin, platform, static). A school host is not a platform host.
func isPlatformHost(host string) bool {
	platform := config.PlatformDomain()
	if platform == "" {
		return false
	}
	h := hostOnly(host)
	if h == platform {
		return true
	}
	suffix := "." + platform
	if !strings.HasSuffix(h, suffix) {
		return false
	}
	label := strings.TrimSuffix(h, suffix)
	return label != "" && !strings.Contains(label, ".") && reservedHostLabels[label]
}

// requestHost is the public host the browser used. The Cloudflare Worker sends
// it in X-Forwarded-Host when it proxies a school host to the API host.
func requestHost(c *gin.Context) string {
	if c == nil || c.Request == nil {
		return ""
	}
	if forwarded := c.GetHeader("X-Forwarded-Host"); forwarded != "" {
		if first := strings.TrimSpace(strings.Split(forwarded, ",")[0]); first != "" {
			return first
		}
	}
	return c.Request.Host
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

func isPlatformTenantSubdomain(subdomain string) bool {
	return platformTenantSubdomains[strings.ToLower(strings.TrimSpace(subdomain))]
}

func isPlatformRole(role string) bool {
	switch strings.ToUpper(strings.TrimSpace(role)) {
	case "SAAS_ADMIN", "SUPER_ADMIN":
		return true
	}
	return false
}

// isPlatformMembership reports whether a membership belongs to the platform
// itself, so it may open a session on the platform address.
func isPlatformMembership(m Membership) bool {
	return isPlatformTenantSubdomain(m.Subdomain) || isPlatformRole(m.Role)
}

// filterPlatformMemberships keeps only platform memberships for the school
// picker on the platform address.
func filterPlatformMemberships(memberships []Membership) []Membership {
	out := make([]Membership, 0, len(memberships))
	for _, m := range memberships {
		if isPlatformMembership(m) {
			out = append(out, m)
		}
	}
	return out
}

// filterMembershipsForRequest applies the address rule to a membership list: a
// school address lists only its own school, and the platform address lists
// only platform memberships.
func filterMembershipsForRequest(c *gin.Context, memberships []Membership) []Membership {
	if code := requestSchoolCode(c); code != "" {
		return filterMembershipsForHost(memberships, code)
	}
	if isPlatformHost(requestHost(c)) {
		return filterPlatformMemberships(memberships)
	}
	return memberships
}

// isPlatformTenant reports whether a tenant may open a session on the platform
// address: it is the internal platform tenant or one of the caller's roles is a
// platform administrator role.
func isPlatformTenant(subdomain string, roles []string) bool {
	if isPlatformTenantSubdomain(subdomain) {
		return true
	}
	for _, role := range roles {
		if isPlatformRole(role) {
			return true
		}
	}
	return false
}
