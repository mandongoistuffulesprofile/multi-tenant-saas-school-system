package main

import (
	"context"
	"io"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/bootstrap"
	dbpkg "github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/migrator"
)

// runStartupProvisioning applies pending migrations from the embedded copy and,
// when BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD are set, creates or resets that
// admin login. Both steps are best effort: a migration or bootstrap error is
// logged and the API still starts, so an existing deployment keeps serving and
// its login stays reachable. Set AUTO_MIGRATE=false to skip migrations.
func runStartupProvisioning(database *dbpkg.DB) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	sqlDB := database.DB.DB

	if autoMigrateEnabled() {
		if err := migrator.EnsureTable(ctx, sqlDB); err != nil {
			slog.Error("startup_migrations_failed", "error", err)
		} else if applied, err := migrator.Apply(ctx, sqlDB, migrator.Embedded(), migrator.Options{Out: io.Discard}); err != nil {
			slog.Error("startup_migrations_failed", "error", err)
		} else {
			slog.Info("startup_migrations_ready", "applied", applied)
		}
	}

	email := strings.TrimSpace(os.Getenv("BOOTSTRAP_EMAIL"))
	password := os.Getenv("BOOTSTRAP_PASSWORD")
	if email == "" || password == "" {
		if email != "" || password != "" {
			slog.Warn("bootstrap_admin_skipped", "reason", "set both BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD")
		}
		return
	}

	role := envOr("BOOTSTRAP_ROLE", "SAAS_ADMIN")
	tenantID := envOr("BOOTSTRAP_TENANT", "platform-ops")
	result, err := bootstrap.EnsureAdmin(ctx, sqlDB, bootstrap.Params{
		Email:      email,
		Phone:      os.Getenv("BOOTSTRAP_PHONE"),
		Password:   password,
		Role:       role,
		TenantID:   tenantID,
		SchoolName: envOr("BOOTSTRAP_SCHOOL_NAME", "Platform Operations"),
	})
	if err != nil {
		slog.Error("bootstrap_admin_failed", "email", email, "error", err)
		return
	}
	slog.Info("bootstrap_admin_ready", "email", strings.ToLower(email), "role", role, "tenant", tenantID, "created", result.Created)
}

func autoMigrateEnabled() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("AUTO_MIGRATE"))) {
	case "false", "0", "no", "off":
		return false
	default:
		return true
	}
}

func envOr(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
