package config

import (
	"fmt"
	"os"
	"strings"
	"strconv"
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
