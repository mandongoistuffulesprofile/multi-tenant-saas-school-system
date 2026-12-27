// Package bootstrap creates or resets the first administrative login. It is
// shared by cmd/bootstrapadmin and the API startup hook so a deployment can
// recover a locked-out or missing admin after a redeploy.
package bootstrap

import (
	"context"
	"crypto/rand"
	"database/sql"
	"fmt"
	"math/big"
	"strings"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"
)

// Params describes the account to create or reset.
type Params struct {
	Email      string
	Phone      string
	Password   string
	Role       string
	TenantID   string
	SchoolName string
}

// Result reports what EnsureAdmin changed.
type Result struct {
	UserID  string
	Created bool
}

// EnsureAdmin creates the tenant and an ACTIVE membership for the account, or
// updates an existing user matched by email or phone. The password is reset,
// login lockout is cleared, and the account is re-activated so a redeploy can
// recover a locked-out admin. Tenant tables have FORCE RLS, so the whole write
// is scoped to the target tenant inside one transaction.
func EnsureAdmin(ctx context.Context, db *sql.DB, p Params) (Result, error) {
	email := strings.ToLower(strings.TrimSpace(p.Email))
	if email == "" {
		return Result{}, fmt.Errorf("email is required")
	}
	role := strings.TrimSpace(p.Role)
	if role == "" {
		role = "SAAS_ADMIN"
	}
	tenantID := strings.TrimSpace(p.TenantID)
	if tenantID == "" {
		tenantID = "platform-ops"
	}
	schoolName := strings.TrimSpace(p.SchoolName)
	if schoolName == "" {
		schoolName = "Platform Operations"
	}
	phone := strings.TrimSpace(p.Phone)
	if phone == "" {
		phone = PlaceholderPhone()
	}
	if msg := auth.ValidatePasswordPolicy(p.Password); msg != "" {
		return Result{}, fmt.Errorf("password: %s", msg)
	}
	hash, err := auth.HashPassword(p.Password)
	if err != nil {
		return Result{}, fmt.Errorf("hash password: %w", err)
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return Result{}, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		return Result{}, fmt.Errorf("set tenant context: %w", err)
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO schools (tenant_id, school_name, subdomain)
		 VALUES ($1, $2, $1)
		 ON CONFLICT (tenant_id) DO NOTHING`,
		tenantID, schoolName,
	); err != nil {
		return Result{}, fmt.Errorf("upsert school: %w", err)
	}

	var userID string
	created := false
	err = tx.QueryRowContext(ctx,
		`SELECT user_id FROM users WHERE email_norm = $1 OR phone_number = $2 LIMIT 1`,
		email, phone,
	).Scan(&userID)
	switch {
	case err == sql.ErrNoRows:
		if err := tx.QueryRowContext(ctx,
			`INSERT INTO users (email, phone_number, password_hash, status, email_norm)
			 VALUES ($1, $2, $3, 'ACTIVE', $4) RETURNING user_id`,
			email, phone, hash, email,
		).Scan(&userID); err != nil {
			return Result{}, fmt.Errorf("create user: %w", err)
		}
		created = true
	case err != nil:
		return Result{}, fmt.Errorf("look up user: %w", err)
	default:
		if _, err := tx.ExecContext(ctx,
			`UPDATE users
			    SET password_hash = $1,
			        status = 'ACTIVE',
			        is_active = true,
			        email_norm = LOWER(email),
			        failed_login_count = 0,
			        locked_until = NULL,
			        must_change_password = false
			  WHERE user_id = $2`,
			hash, userID,
		); err != nil {
			return Result{}, fmt.Errorf("update user: %w", err)
		}
	}

	if _, err := tx.ExecContext(ctx,
		`INSERT INTO tenant_memberships (user_id, tenant_id, role, status)
		 VALUES ($1, $2, $3, 'ACTIVE')
		 ON CONFLICT (user_id, tenant_id) DO UPDATE
		 SET role = EXCLUDED.role, status = 'ACTIVE'`,
		userID, tenantID, role,
	); err != nil {
		return Result{}, fmt.Errorf("upsert membership: %w", err)
	}

	if err := tx.Commit(); err != nil {
		return Result{}, fmt.Errorf("commit: %w", err)
	}
	return Result{UserID: userID, Created: created}, nil
}

// PlaceholderPhone returns a random phone number used when the bootstrap
// account has no real one.
func PlaceholderPhone() string {
	max := big.NewInt(900000)
	n, err := rand.Int(rand.Reader, max)
	if err != nil {
		return ""
	}
	return fmt.Sprintf("2547%08d", n.Int64()+10000000)
}
