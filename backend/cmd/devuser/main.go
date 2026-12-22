package main

import (
	"database/sql"
	"fmt"
	"os"
	"strings"

	_ "github.com/lib/pq"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/pgurl"
)

// Creates or updates a development school and user so role-based access can
// be exercised locally.
//
// Use this when you want to take full charge of a local instance with your own
// credentials instead of relying on the demo accounts.
//
// Fastest local SaaS-admin bootstrap:
//
//	DATABASE_URL=postgres://school_admin:dev_secret_password@localhost:5432/school_system?sslmode=disable \
//	  DEV_EMAIL=you@yourdomain.test DEV_PHONE=254700000000 \
//	  DEV_ROLE=SAAS_ADMIN DEV_TENANT=platform-ops DEV_PASSWORD="YourStrongLocalPassword1!" \
//	  go run ./cmd/devuser
//
// After that, sign in as the SaaS admin at /auth/login with the email and
// password above. The demo accounts still exist unless you delete or rotate
// them yourself.
func main() {
	url := pgurl.PreferDirect()
	if url == "" {
		fmt.Fprintln(os.Stderr, "DATABASE_URL is required (or DATABASE_URL_UNPOOLED for a direct connection)")
		os.Exit(1)
	}

	email := env("DEV_EMAIL", "")
	if email == "" {
		fmt.Fprintln(os.Stderr, "DEV_EMAIL is required")
		os.Exit(1)
	}
	phone := env("DEV_PHONE", "")
	role := env("DEV_ROLE", "")
	if role == "" {
		fmt.Fprintln(os.Stderr, "DEV_ROLE is required")
		os.Exit(1)
	}
	tenantID := env("DEV_TENANT", "")
	if tenantID == "" {
		fmt.Fprintln(os.Stderr, "DEV_TENANT is required")
		os.Exit(1)
	}

	password := os.Getenv("DEV_PASSWORD")
	generatedPassword := ""
	if password == "" {
		pw, err := auth.GeneratePassword(24)
		if err != nil {
			fmt.Fprintf(os.Stderr, "generate password: %v\n", err)
			os.Exit(1)
		}
		password = pw
		generatedPassword = pw
	}
	if msg := auth.ValidatePasswordPolicy(password); msg != "" {
		fmt.Fprintf(os.Stderr, "password: %s\n", msg)
		os.Exit(1)
	}

	hash, err := auth.HashPassword(password)
	if err != nil {
		fmt.Fprintf(os.Stderr, "hash: %v\n", err)
		os.Exit(1)
	}

	db, err := sql.Open("postgres", url)
	if err != nil {
		fmt.Fprintf(os.Stderr, "connect: %v\n", err)
		os.Exit(1)
	}
	defer func() { _ = db.Close() }()

	tx, err := db.Begin()
	if err != nil {
		fmt.Fprintf(os.Stderr, "begin: %v\n", err)
		os.Exit(1)
	}
	defer func() { _ = tx.Rollback() }()

	// Tenant tables are FORCE-RLS protected. Scope this bootstrap transaction to
	// the tenant it is creating; otherwise the school insert is rejected.
	if _, err := tx.Exec(
		`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID,
	); err != nil {
		fmt.Fprintf(os.Stderr, "set tenant context: %v\n", err)
		os.Exit(1)
	}

	// tenant_memberships (and the other tenant tables) only accept writes from
	// the tenant policy or from the platform bypass policy keyed on
	// app.current_user_role. Without this GUC the membership INSERT is silently
	// filtered by RLS: the user row exists but login finds no membership and
	// answers NO_ACTIVE_SCHOOL/INVALID_CREDENTIALS. Bootstrap as the platform
	// admin so personas created here can actually sign in.
	if _, err := tx.Exec(
		`SELECT set_config('app.current_user_role', 'SAAS_ADMIN', true)`,
	); err != nil {
		fmt.Fprintf(os.Stderr, "set user role context: %v\n", err)
		os.Exit(1)
	}

	// The school is the tenant root; memberships and every domain row point at
	// schools.tenant_id.
	if _, err := tx.Exec(
		`INSERT INTO schools (tenant_id, school_name, subdomain)
		 VALUES ($1, $2, $1)
		 ON CONFLICT (tenant_id) DO NOTHING`,
		tenantID, "Development School",
	); err != nil {
		fmt.Fprintf(os.Stderr, "upsert school: %v\n", err)
		os.Exit(1)
	}

	var userID string
	lookup, lookupArgs := credentialLookup(email, phone)
	err = tx.QueryRow(lookup, lookupArgs...).Scan(&userID)
	switch err {
	case sql.ErrNoRows:
		err = tx.QueryRow(
			`INSERT INTO users (email, phone_number, password_hash, status, email_norm)
			 VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING user_id`,
			email, phone, hash, strings.ToLower(email),
		).Scan(&userID)
	case nil:
		_, err = tx.Exec(
			`UPDATE users SET password_hash = $1, status = 'ACTIVE', email_norm = LOWER(email)
			 WHERE user_id = $2`,
			hash, userID,
		)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "upsert user: %v\n", err)
		os.Exit(1)
	}

	if _, err := tx.Exec(
		`INSERT INTO tenant_memberships (user_id, tenant_id, role, status)
		 VALUES ($1, $2, $3, 'ACTIVE')
		 ON CONFLICT (user_id, tenant_id) DO UPDATE
		 SET role = EXCLUDED.role, status = 'ACTIVE'`,
		userID, tenantID, role,
	); err != nil {
		fmt.Fprintf(os.Stderr, "upsert membership: %v\n", err)
		os.Exit(1)
	}

	// A parent persona is only useful once the seeded guardian row points at
	// this user: every /parent and /me/linked-learners query resolves through
	// guardians.user_id. Link it here rather than asking the caller to run SQL.
	guardianPhone := os.Getenv("DEV_GUARDIAN_PHONE")
	if guardianPhone != "" {
		var guardianID string
		err := tx.QueryRow(
			`SELECT guardian_id FROM guardians
			  WHERE tenant_id = $1 AND phone_number = $2
			  ORDER BY created_at
			  LIMIT 1`,
			tenantID, guardianPhone,
		).Scan(&guardianID)
		if err == sql.ErrNoRows {
			fmt.Fprintf(os.Stderr, "no guardian with phone %s in tenant %s (run migrate -seed first)\n", guardianPhone, tenantID)
			os.Exit(1)
		}
		if err != nil {
			fmt.Fprintf(os.Stderr, "find guardian: %v\n", err)
			os.Exit(1)
		}
		if _, err := tx.Exec(
			`UPDATE guardians SET user_id = $1, updated_at = now()
			  WHERE guardian_id = $2 AND tenant_id = $3`,
			userID, guardianID, tenantID,
		); err != nil {
			fmt.Fprintf(os.Stderr, "link guardian: %v\n", err)
			os.Exit(1)
		}
		if _, err := tx.Exec(
			`INSERT INTO consent_records
			     (tenant_id, user_id, notice_id, notice_version, granted, granted_at)
			 SELECT $1::varchar, $2::uuid, notice_id, version, true, now()
			   FROM consent_notices
			  WHERE notice_code = 'DATA_PROCESSING' AND is_active
			    AND NOT EXISTS (
			      SELECT 1 FROM consent_records cr
			       WHERE cr.tenant_id = $1::varchar AND cr.user_id = $2::uuid
			         AND cr.notice_id = consent_notices.notice_id
			         AND cr.notice_version = consent_notices.version
			    )
			  LIMIT 1`,
			tenantID, userID,
		); err != nil {
			fmt.Fprintf(os.Stderr, "seed consent record: %v\n", err)
			os.Exit(1)
		}
	}

	if err := tx.Commit(); err != nil {
		fmt.Fprintf(os.Stderr, "commit: %v\n", err)
		os.Exit(1)
	}

	fmt.Printf("Dev user ready: %s (%s) role=%s tenant=%s\n", email, phone, role, tenantID)
	if guardianPhone != "" {
		fmt.Printf("Linked guardian phone: %s\n", guardianPhone)
	}
	if generatedPassword != "" {
		fmt.Printf("Generated password (shown once): %s\n", generatedPassword)
	}
}

// credentialLookup returns the identity probe used to find an existing user.
// The phone branch is only present when a phone was supplied: an empty
// DEV_PHONE used to make `phone_number = '' OR email = ...` match any account
// whose phone is NULL/empty, so successive personas overwrote one another.
func credentialLookup(email, phone string) (string, []interface{}) {
	if phone == "" {
		return `SELECT user_id FROM users WHERE email = $1 LIMIT 1`,
			[]interface{}{email}
	}
	return `SELECT user_id FROM users WHERE phone_number = $1 OR email = $2 LIMIT 1`,
		[]interface{}{phone, email}
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
