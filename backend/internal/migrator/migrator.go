// Package migrator applies SQL migrations with recorded checksums. It is
// shared by cmd/migrate (files on disk) and the API (migrations embedded in the
// binary so a container image needs no migrations directory).
package migrator

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"slices"
	"sort"
)

// File is one migration: its path relative to the migrations directory and its
// SQL body.
type File struct {
	Name string
	Body []byte
}

// Options controls Apply.
type Options struct {
	// DryRun prints pending files without applying them.
	DryRun bool
	// Out receives one line per applied or pending file. Nil discards output.
	Out io.Writer
}

// repairedChecksums maps a migration that had to be corrected in place to the
// checksums of its historical content. A database that recorded any of those
// exact versions is adopted (checksum updated) instead of aborting deployment.
// 0001 never executed anywhere (its statements ended in '.'), so adoption can
// only come from -baseline. 0029 was executable; 0039 applies its index delta.
//
// 0001 has two historical versions in the wild: the compact 2026-11-12 rewrite
// and the pg_dump-style baseline that preceded it. The dump version is a
// superset of the rewrite (the extra tables now live in 0000 and the extra
// indexes are not required), so adopting either is safe.
var repairedChecksums = map[string][]string{
	"0001_baseline.sql": {
		"65be7a029b50ac61a95e9bcd09c0e237bc414ae86a25139786bf904a0e9e5e6c",
		"fc5d534942291a0e39bc8921d53d276ae7f69c21dfba61ab1cc38572a4a8b7b4",
	},
	"0029_seed_plans.sql": {
		"08e09becd1db397b858cf39126a28346116e4cf1faf0ca3d52114adfd2f97462",
	},
	// 0062 first shipped without the SET LOCAL that lets its backfill read
	// tenant_memberships through forced RLS. A database that applied that
	// version did so while staff_profiles was still empty, so there is nothing
	// to re-backfill and adopting the corrected file is safe.
	"0062_staff_profiles_tenant_scope.sql": {
		"0757890ada53940a277c13564a298a352abfe9262d9896e95250a0526a45e1b3",
	},
	// 0087 originally validated new constraints against all existing rows, which
	// could fail on legacy data and abort the whole migration (leaving the
	// allocation reconciliation view missing). Constraints are now validated
	// best-effort (NOT VALID retained), so a database that recorded the old
	// 0087 checksum adopts the corrected file without re-running it.
	"0087_finance_allocation_ledger.sql": {
		"ac655f778f2fd114decac9eaf3ca264a354635387b03ba5cf5a981da98b285aa",
	},
	// 0088 first reused staff_profiles.employment_status (TSC/BOM from 0068)
	// for the ACTIVE/SUSPENDED/LEFT staff status. 0092 moves that state to
	// staff_status and restores the TSC/BOM constraint, so a database that
	// recorded the old 0088 checksum is adopted and repaired by 0092.
	"0088_staff_compensation_profiles.sql": {
		"b443d64bd52d99756faef48da57241465ecd3214f0a30245b25c0eba73c3f6fa",
	},
	// The demo seed's chart of accounts moved out into the generated
	// seed/0002_ledger_accounts.sql. These are the earlier versions of
	// 0001_demo.sql that seeded a database: the one before the accounts were
	// added, the one with them inline, and the one before the payment-allocation
	// seed switched to ON CONFLICT DO NOTHING after 0087 replaced the unique
	// index with partial indexes.
	"seed/0001_demo.sql": {
		"964785c6ba0356eb2a3b48672987df088dad9d23c19e11003ab327883118dad5",
		"a6f04bd0cb2f053118348b8eb5eaed13c27eb37a33f0d1c27e9e60b8bb7d6bec",
		"8d8ded1fb00e20e5c6667ba71f01eaf44f200967857683541425ab8a1174c378",
	},
}

const advisoryLockKey = `skulapp_schema_migrations`

// EnsureTable creates the schema_migrations tracking table if it does not
// exist. Existing databases created by the original migrator already have it,
// including the checksum column.
func EnsureTable(ctx context.Context, db *sql.DB) error {
	_, err := db.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename   text PRIMARY KEY,
			checksum   text NOT NULL,
			applied_at timestamptz NOT NULL DEFAULT now()
		)`)
	if err != nil {
		return fmt.Errorf("create schema_migrations: %w", err)
	}
	return nil
}

// Apply records any baseline migration already marked in schema_migrations and
// applies every pending file in lexical order. Each file runs in its own
// transaction under a transaction-scoped advisory lock, so the runner is safe
// through a transaction pooler (Neon -pooler, PgBouncer) and against concurrent
// API instances.
func Apply(ctx context.Context, db *sql.DB, files []File, opts Options) (int, error) {
	out := opts.Out
	if out == nil {
		out = io.Discard
	}

	// A fresh production database needs the extensions schema/extension before
	// the baseline runs. Both statements are idempotent and the official
	// postgres images ship contrib.
	if _, err := db.ExecContext(ctx, `
		CREATE SCHEMA IF NOT EXISTS extensions;
		CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
	`); err != nil {
		return 0, fmt.Errorf("bootstrap extensions schema: %w", err)
	}

	sorted := append([]File(nil), files...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].Name < sorted[j].Name })

	applied := 0
	for _, file := range sorted {
		sum := sha256.Sum256(file.Body)
		checksum := hex.EncodeToString(sum[:])

		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return applied, fmt.Errorf("begin %s: %w", file.Name, err)
		}
		rollback := func() { _ = tx.Rollback() }

		if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, advisoryLockKey); err != nil {
			rollback()
			return applied, fmt.Errorf("acquire migration lock: %w", err)
		}

		var existing string
		err = tx.QueryRowContext(ctx, `SELECT checksum FROM schema_migrations WHERE filename = $1`, file.Name).Scan(&existing)
		switch {
		case err == nil && existing == checksum:
			rollback()
			continue
		case err == nil && existing != checksum:
			if repaired, ok := repairedChecksums[file.Name]; ok && slices.Contains(repaired, existing) {
				if _, uerr := tx.ExecContext(ctx,
					`UPDATE schema_migrations SET checksum = $1 WHERE filename = $2`, checksum, file.Name); uerr != nil {
					rollback()
					return applied, fmt.Errorf("adopt repaired checksum for %s: %w", file.Name, uerr)
				}
				if cerr := tx.Commit(); cerr != nil {
					return applied, fmt.Errorf("commit %s: %w", file.Name, cerr)
				}
				_, _ = fmt.Fprintf(out, "adopted repaired checksum: %s\n", file.Name)
				continue
			}
			rollback()
			return applied, fmt.Errorf("%s was already applied with a different checksum; create a new migration instead", file.Name)
		case !errors.Is(err, sql.ErrNoRows):
			rollback()
			return applied, fmt.Errorf("check %s: %w", file.Name, err)
		}

		if opts.DryRun {
			rollback()
			_, _ = fmt.Fprintf(out, "pending: %s\n", file.Name)
			continue
		}

		if _, err := tx.ExecContext(ctx, string(file.Body)); err != nil {
			rollback()
			return applied, fmt.Errorf("apply %s: %w", file.Name, err)
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)`, file.Name, checksum); err != nil {
			rollback()
			return applied, fmt.Errorf("record %s: %w", file.Name, err)
		}
		if err := tx.Commit(); err != nil {
			return applied, fmt.Errorf("commit %s: %w", file.Name, err)
		}
		_, _ = fmt.Fprintf(out, "applied: %s\n", file.Name)
		applied++
	}
	return applied, nil
}

// Embedded returns the root-level migrations compiled into the binary. Demo
// seed files are deliberately not included: production never seeds.
func Embedded() []File {
	return append([]File(nil), embeddedFiles...)
}
