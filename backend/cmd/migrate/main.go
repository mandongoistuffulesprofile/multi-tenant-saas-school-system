// Command migrate applies SQL migrations in lexical order.
//
// It is deliberately separate from the API process: multiple API replicas
// starting at once must never race DDL. The API also applies the same embedded
// migrations at startup (best effort), and both paths serialize each migration
// with a transaction-scoped advisory lock, so the two cannot collide.
//
//	schema_migrations(filename, checksum, applied_at)
//
// A changed file that has already been applied aborts the run. Add a new file
// instead of editing history. The only exception is the repairedChecksums map
// in internal/migrator: migrations whose historical content was syntactically
// invalid or missing a required index and had to be corrected in place. Those
// exact old checksums are adopted; the accompanying new migration applies the
// schema delta, so the corrected file is never re-executed against a live
// database.
package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	_ "github.com/lib/pq"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/migrator"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/pgurl"
)

func main() {
	dir := flag.String("dir", "migrations", "directory containing *.sql migrations")
	seed := flag.Bool("seed", false, "also apply migrations/seed/*.sql")
	dryRun := flag.Bool("dry-run", false, "print pending migrations without applying them")
	baseline := flag.String("baseline", "", "record this migration as already applied (adopt an existing database)")
	flag.Parse()

	// DDL plus the session-level advisory lock below do not work through a
	// transaction pooler: the lock is taken on one server session and the next
	// statement may run on another. Neon (and any PgBouncer deployment) provides
	// a direct URL next to the pooled one, so prefer it and refuse a pooler.
	url := strings.TrimSpace(os.Getenv("DATABASE_URL_UNPOOLED"))
	if url != "" {
		fmt.Println("migrate: using DATABASE_URL_UNPOOLED (direct connection, not the pooler)")
	} else {
		url = strings.TrimSpace(os.Getenv("DATABASE_URL"))
		if url == "" {
			fatal("DATABASE_URL is required (set DATABASE_URL_UNPOOLED to migrate through a direct connection)")
		}
		if pgurl.IsPooled(url) {
			fatal("DATABASE_URL points at a pooled endpoint (Neon -pooler or PgBouncer); migrations need a direct connection. Set DATABASE_URL_UNPOOLED to the direct URL.")
		}
	}

	// Refuse to apply seed/demo data in production.
	if *seed && os.Getenv("APP_ENV") == "production" {
		fatal("seed flag is disabled when APP_ENV=production; remove demo data from production deployments")
	}

	db, err := sql.Open("postgres", url)
	if err != nil {
		fatal("open database: %v", err)
	}
	defer func() { _ = db.Close() }()

	if err := run(db, *dir, *seed, *dryRun, *baseline); err != nil {
		fatal("%v", err)
	}
}

func run(db *sql.DB, dir string, seed, dryRun bool, baseline string) error {
	ctx := context.Background()

	if err := migrator.EnsureTable(ctx, db); err != nil {
		return err
	}

	if baseline != "" {
		if dryRun {
			return fmt.Errorf("-baseline cannot be combined with -dry-run")
		}
		var count int
		if err := db.QueryRow(`SELECT count(*) FROM schema_migrations`).Scan(&count); err != nil {
			return err
		}
		if count > 0 {
			return fmt.Errorf("-baseline only applies to an empty schema_migrations table")
		}
		path := filepath.Join(dir, baseline)
		body, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("read baseline %s: %w", baseline, err)
		}
		sum := sha256.Sum256(body)
		if _, err := db.Exec(
			`INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)`,
			baseline, hex.EncodeToString(sum[:]),
		); err != nil {
			return fmt.Errorf("record baseline: %w", err)
		}
		fmt.Printf("baselined: %s\n", baseline)
	}

	paths, err := filepath.Glob(filepath.Join(dir, "*.sql"))
	if err != nil {
		return err
	}
	if seed {
		seedFiles, err := filepath.Glob(filepath.Join(dir, "seed", "*.sql"))
		if err != nil {
			return err
		}
		paths = append(paths, seedFiles...)
	}
	sort.Strings(paths)

	files := make([]migrator.File, 0, len(paths))
	for _, path := range paths {
		name, err := filepath.Rel(dir, path)
		if err != nil {
			name = path
		}
		body, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("read %s: %w", name, err)
		}
		files = append(files, migrator.File{Name: name, Body: body})
	}

	applied, err := migrator.Apply(ctx, db, files, migrator.Options{DryRun: dryRun, Out: os.Stdout})
	if err != nil {
		return err
	}
	if dryRun {
		fmt.Println("dry run: no changes applied")
	} else {
		fmt.Printf("%d migration(s) applied\n", applied)
	}
	return nil
}

func fatal(format string, args ...any) {
	fmt.Fprintf(os.Stderr, "migrate: "+format+"\n", args...)
	os.Exit(1)
}
