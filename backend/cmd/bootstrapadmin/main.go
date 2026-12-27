// Command bootstrapadmin creates the first login for a fresh installation.
//
// On a new database nobody can sign in: every administrative action needs an
// authenticated user, and users only exist after someone creates them. This
// command is the single supported bootstrap path for a production install. The
// API applies the same operation at startup when BOOTSTRAP_EMAIL and
// BOOTSTRAP_PASSWORD are set.
//
// Usage (from the production compose file, after migrations have run):
//
//	docker compose -f docker-compose.prod.yml --env-file .env.prod \
//	  run --rm bootstrap
//
// Environment:
//
//	BOOTSTRAP_EMAIL       required — login email for the new account
//	BOOTSTRAP_PHONE       optional — defaults to a generated placeholder
//	BOOTSTRAP_PASSWORD    optional — generated and printed once when unset
//	BOOTSTRAP_ROLE        optional — SAAS_ADMIN (default) or a school role
//	BOOTSTRAP_TENANT      optional — tenant id, default platform-ops
//	BOOTSTRAP_SCHOOL_NAME optional — display name for that tenant
//
// The command is idempotent: re-running with the same email resets that user's
// password, clears any login lockout, and leaves the tenant intact (use
// cmd/setpassword for routine changes).
package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"strings"

	_ "github.com/lib/pq"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/bootstrap"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/pgurl"
)

func main() {
	// Prefer the direct URL when DATABASE_URL is a transaction pooler.
	url := pgurl.PreferDirect()
	if url == "" {
		fail("DATABASE_URL is required (or DATABASE_URL_UNPOOLED for a direct connection)")
	}

	email := strings.ToLower(strings.TrimSpace(os.Getenv("BOOTSTRAP_EMAIL")))
	if email == "" {
		fail("BOOTSTRAP_EMAIL is required")
	}
	phone := strings.TrimSpace(os.Getenv("BOOTSTRAP_PHONE"))
	if phone == "" {
		phone = bootstrap.PlaceholderPhone()
	}
	role := env("BOOTSTRAP_ROLE", "SAAS_ADMIN")
	tenantID := env("BOOTSTRAP_TENANT", "platform-ops")
	schoolName := env("BOOTSTRAP_SCHOOL_NAME", "Platform Operations")

	password := os.Getenv("BOOTSTRAP_PASSWORD")
	generated := ""
	if password == "" {
		pw, err := auth.GeneratePassword(24)
		if err != nil {
			fail("generate password: %v", err)
		}
		password = pw
		generated = pw
	}
	if msg := auth.ValidatePasswordPolicy(password); msg != "" {
		fail("password: %s", msg)
	}

	db, err := sql.Open("postgres", url)
	if err != nil {
		fail("connect: %v", err)
	}
	defer func() { _ = db.Close() }()
	if err := db.Ping(); err != nil {
		fail("connect: %v", err)
	}

	if _, err := bootstrap.EnsureAdmin(context.Background(), db, bootstrap.Params{
		Email:      email,
		Phone:      phone,
		Password:   password,
		Role:       role,
		TenantID:   tenantID,
		SchoolName: schoolName,
	}); err != nil {
		fail("%v", err)
	}

	fmt.Printf("Bootstrap account ready\n  email:  %s\n  role:   %s\n  tenant: %s (%s)\n", email, role, tenantID, schoolName)
	if phone != "" {
		fmt.Printf("  phone:  %s\n", phone)
	}
	if generated != "" {
		fmt.Printf("  password (shown once): %s\n", generated)
	} else {
		fmt.Println("  password: unchanged (BOOTSTRAP_PASSWORD was supplied)")
	}
}

func env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}
