// Package pgurl classifies PostgreSQL connection strings so each tool uses the
// right endpoint: the pooled (PgBouncer transaction mode) URL for the API, and
// a direct URL for migrations, backups and one-shot admin commands.
package pgurl

import (
	"net/url"
	"os"
	"strings"
)

// IsPooled reports whether dsn targets a transaction pooler. Neon pooled
// hostnames contain "-pooler."; other poolers can be marked with
// "pgbouncer=true" or "pool_mode=transaction" in the query string.
func IsPooled(dsn string) bool {
	u, err := url.Parse(dsn)
	if err != nil {
		return false
	}
	host := strings.ToLower(u.Hostname())
	if strings.Contains(host, "-pooler.") || strings.HasSuffix(host, "-pooler") {
		return true
	}
	q := u.Query()
	return strings.EqualFold(q.Get("pgbouncer"), "true") ||
		strings.EqualFold(q.Get("pool_mode"), "transaction")
}

// PreferDirect returns DATABASE_URL_UNPOOLED when it is set, otherwise
// DATABASE_URL.
func PreferDirect() string {
	if u := strings.TrimSpace(os.Getenv("DATABASE_URL_UNPOOLED")); u != "" {
		return u
	}
	return strings.TrimSpace(os.Getenv("DATABASE_URL"))
}

// WithApplicationName adds application_name as a startup parameter when the
// DSN is a URL and does not already set one. Startup parameters such as
// application_name are safe through a transaction pooler; a session-level SET
// is not, because it sticks to a shared server connection.
func WithApplicationName(dsn, name string) string {
	u, err := url.Parse(dsn)
	if err != nil || u.Scheme == "" {
		return dsn
	}
	q := u.Query()
	if q.Get("application_name") != "" {
		return dsn
	}
	q.Set("application_name", name)
	u.RawQuery = q.Encode()
	return u.String()
}
