package config

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	AppEnv        string
	APIBaseURL    string
	Timezone      string
	Currency      string
	DatabaseURL   string
	RedisURL      string
	JWTSigningKey string
	OTPExpiryMin  int
	OTPMaxAttempt int
	Port          string
	SMTPHost      string
	SMTPPort      int
	SMTPUser      string
	SMTPPass      string
	SMTPFrom      string
	SMTPFromName  string
	// Billing contact shown on the school billing page and in reminder emails.
	BillingContactEmail string
	BillingContactPhone string
	// Session lifetimes. AccessTTL and RefreshTTL are token lifetimes;
	// RefreshIdleTTL limits inactivity between refreshes and
	// RefreshAbsoluteTTL caps the total life of a refresh-token family.
	AccessTTL          time.Duration
	RefreshTTL         time.Duration
	RefreshIdleTTL     time.Duration
	RefreshAbsoluteTTL time.Duration
}

// Load reads configuration from the process environment. Every value has a
// development-safe default except the secrets the application cannot invent:
// the database URL, the Redis URL and the JWT signing key.
func Load() (*Config, error) {
	cfg := &Config{
		AppEnv:              env("APP_ENV", "development"),
		APIBaseURL:          env("API_BASE_URL", "/api/v1"),
		Timezone:            env("TIMEZONE", "Africa/Nairobi"),
		Currency:            env("CURRENCY", "KES"),
		DatabaseURL:         os.Getenv("DATABASE_URL"),
		RedisURL:            os.Getenv("REDIS_URL"),
		JWTSigningKey:       os.Getenv("JWT_SIGNING_KEY"),
		OTPExpiryMin:        envInt("OTP_EXPIRY_MIN", 5),
		OTPMaxAttempt:       envInt("OTP_MAX_ATTEMPT", 5),
		Port:                env("PORT", "8080"),
		SMTPHost:            env("SMTP_HOST", "localhost"),
		SMTPPort:            envInt("SMTP_PORT", 1025),
		SMTPUser:            env("SMTP_USER", ""),
		SMTPPass:            env("SMTP_PASS", ""),
		SMTPFrom:            env("SMTP_FROM", "no-reply@shuleyetu.local"),
		SMTPFromName:        env("SMTP_FROM_NAME", "Termly"),
		BillingContactEmail: env("BILLING_CONTACT_EMAIL", "support@shuleyetu.local"),
		BillingContactPhone: env("BILLING_CONTACT_PHONE", ""),
		AccessTTL:           envDuration("ACCESS_TTL", 15*time.Minute),
		RefreshTTL:          envDuration("REFRESH_TTL", 8*time.Hour),
		RefreshIdleTTL:      envDuration("REFRESH_IDLE_TTL", 60*time.Minute),
		RefreshAbsoluteTTL:  envDuration("REFRESH_ABSOLUTE_TTL", 8*time.Hour),
	}

	if cfg.DatabaseURL == "" {
		return nil, fmt.Errorf("DATABASE_URL is required")
	}
	if cfg.JWTSigningKey == "" {
		return nil, fmt.Errorf("JWT_SIGNING_KEY is required")
	}
	if cfg.RedisURL == "" {
		return nil, fmt.Errorf("REDIS_URL is required")
	}
	if cfg.AppEnv == "production" {
		// Short keys are brute-forceable; fail at boot rather than silently
		// accepting a development placeholder in production.
		if len(cfg.JWTSigningKey) < 32 {
			return nil, fmt.Errorf("JWT_SIGNING_KEY must be at least 32 bytes in production")
		}
	}

	return cfg, nil
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

// AppBaseURL returns the public origin the SPA is served from. It is used to
// build invite and password-reset links. APP_BASE_URL wins when it is set;
// otherwise the value is derived from DOMAIN (or PLATFORM_DOMAIN) so a missing
// variable cannot silently point links at localhost in a deployed environment.
func AppBaseURL() string {
	if v := strings.TrimRight(os.Getenv("APP_BASE_URL"), "/"); v != "" {
		return v
	}
	if d := strings.TrimSpace(os.Getenv("DOMAIN")); d != "" {
		return "https://" + d
	}
	if d := strings.TrimSpace(os.Getenv("PLATFORM_DOMAIN")); d != "" {
		return "https://" + d
	}
	return "http://localhost:5173"
}

// PlatformDomain returns the domain school subdomains hang off, in lower case
// and without a leading dot. PLATFORM_DOMAIN wins. When it is unset the host of
// APP_BASE_URL (or DOMAIN) is used, with a leading "app." or "www." label
// removed, so a deployment that only sets APP_BASE_URL still enforces hosts.
func PlatformDomain() string {
	if d := normalizeDomain(os.Getenv("PLATFORM_DOMAIN")); d != "" {
		return d
	}
	if v := strings.TrimSpace(os.Getenv("APP_BASE_URL")); v != "" {
		if u, err := url.Parse(v); err == nil {
			if d := platformDomainFromHost(u.Hostname()); d != "" {
				return d
			}
		}
	}
	return platformDomainFromHost(os.Getenv("DOMAIN"))
}

// AdminHost returns the host that serves the platform admin console.
// ADMIN_HOST wins; otherwise it is admin.<PlatformDomain>. An empty value
// means no separate admin host is configured (local development and tests).
func AdminHost() string {
	if v := normalizeDomain(os.Getenv("ADMIN_HOST")); v != "" {
		return v
	}
	if d := PlatformDomain(); d != "" {
		return "admin." + d
	}
	return ""
}

func normalizeDomain(raw string) string {
	d := strings.ToLower(strings.TrimSpace(raw))
	d = strings.TrimPrefix(d, ".")
	if host, _, err := net.SplitHostPort(d); err == nil {
		d = host
	}
	return d
}

func platformDomainFromHost(raw string) string {
	h := normalizeDomain(raw)
	if h == "" {
		return ""
	}
	first := h
	if i := strings.Index(h, "."); i > 0 {
		first = h[:i]
	}
	if (first == "app" || first == "www") && strings.Count(h, ".") >= 2 {
		return h[len(first)+1:]
	}
	return h
}

// SchoolBaseURL returns the origin a school's pages and links live on:
// https://<subdomain>.<platform domain>. It falls back to AppBaseURL when the
// platform domain is unknown, the subdomain is empty, or the tenant is the
// internal platform tenant.
func SchoolBaseURL(subdomain string) string {
	sub := strings.ToLower(strings.TrimSpace(subdomain))
	if sub == "" || sub == "platform-ops" || sub == "platform" {
		return AppBaseURL()
	}
	if d := PlatformDomain(); d != "" {
		return "https://" + sub + "." + d
	}
	return AppBaseURL()
}

func envInt(key string, fallback int) int {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return value
}

func envDuration(key string, fallback time.Duration) time.Duration {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	value, err := time.ParseDuration(raw)
	if err != nil || value <= 0 {
		return fallback
	}
	return value
}
