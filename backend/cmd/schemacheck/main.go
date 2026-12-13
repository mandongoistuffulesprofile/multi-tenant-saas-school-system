// Command schemacheck compares the tables the Go code names in SQL with the
// tables the canonical migrations create.
//
// It exists because a table that only lives in migrations/archive — as
// chart_of_accounts did — compiles, passes vet and unit tests that use mocks,
// and fails only when a real request reaches it. Run it from backend/:
//
//	go run ./cmd/schemacheck
//
// cmd/schemacheck has a test, so `go test ./...` in CI runs the same check on
// every push.
package main

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
)

var (
	createTable = regexp.MustCompile(`(?i)create\s+(?:table|view|materialized\s+view)\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)`)
	cteName     = regexp.MustCompile(`(?i)(?:\bwith\b|,)\s*([a-z_][a-z0-9_]*)\s+as\s*(?:not\s+)?(?:materialized\s+)?\(`)
	referenced  = regexp.MustCompile(`(?i)\b(?:from|join|into|update)\s+(?:public\.)?([a-z_][a-z0-9_]*)`)
)

// ignored are words that follow FROM/JOIN/INTO/UPDATE in SQL but are not table
// names. Anything else missing from the migrations is a finding.
var ignored = map[string]bool{
	"lateral":              true,
	"only":                 true,
	"select":               true,
	"unnest":               true,
	"generate_series":      true,
	"jsonb_array_elements": true,
	"jsonb_each":           true,
	"jsonb_each_text":      true,
	"json_array_elements":  true,
	"information_schema":   true,
	"pg_catalog":           true,
	"pg_stat_activity":     true,
	"rows":                 true,
	"t":                    true,
	"v":                    true,
}

// Run returns the referenced table names that no migration creates.
func Run(migrationsDir, codeDir string) ([]string, error) {
	created := map[string]bool{}
	err := eachSQL(migrationsDir, func(path string, body string) {
		for _, m := range createTable.FindAllStringSubmatch(body, -1) {
			created[strings.ToLower(m[1])] = true
		}
		_ = path
	})
	if err != nil {
		return nil, err
	}
	// The demo seed creates no schema, but including it costs nothing and keeps
	// the check honest if a seed ever adds a table.
	_ = eachSQL(filepath.Join(migrationsDir, "seed"), func(_ string, body string) {
		for _, m := range createTable.FindAllStringSubmatch(body, -1) {
			created[strings.ToLower(m[1])] = true
		}
	})

	missing := map[string]bool{}
	err = filepath.Walk(codeDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if info.IsDir() {
			if info.Name() == "vendor" || strings.HasPrefix(info.Name(), ".") {
				return filepath.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(path, ".go") {
			return nil
		}
		body, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		src := string(body)
		local := map[string]bool{}
		for _, m := range cteName.FindAllStringSubmatch(src, -1) {
			local[strings.ToLower(m[1])] = true
		}
		for _, m := range referenced.FindAllStringSubmatch(src, -1) {
			name := strings.ToLower(m[1])
			if created[name] || local[name] || ignored[name] {
				continue
			}
			missing[name] = true
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	out := make([]string, 0, len(missing))
	for name := range missing {
		out = append(out, name)
	}
	sort.Strings(out)
	return out, nil
}

func eachSQL(dir string, fn func(path, body string)) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		path := filepath.Join(dir, e.Name())
		body, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		fn(path, string(body))
	}
	return nil
}

func main() {
	migrations := flag.String("migrations", "../migrations", "directory of canonical *.sql migrations")
	code := flag.String("code", ".", "directory of Go source to scan")
	flag.Parse()

	missing, err := Run(*migrations, *code)
	if err != nil {
		fmt.Fprintf(os.Stderr, "schemacheck: %v\n", err)
		os.Exit(1)
	}
	if len(missing) == 0 {
		fmt.Println("schemacheck: every table named by the code is created by a migration")
		return
	}
	fmt.Fprintln(os.Stderr, "schemacheck: tables named by the code but not created by a canonical migration:")
	for _, name := range missing {
		fmt.Fprintf(os.Stderr, "  %s\n", name)
	}
	os.Exit(1)
}
