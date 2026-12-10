package middleware

import "strings"

// TenantScopedKey builds a Redis key that always starts with the school
// (tenant) ID. Every cache entry that holds tenant data must use this helper
// so a missing prefix cannot leak one school's data to another.
func TenantScopedKey(tenantID string, parts ...string) string {
	key := "school:" + strings.TrimSpace(tenantID)
	for _, p := range parts {
		key += ":" + strings.TrimSpace(p)
	}
	return key
}
