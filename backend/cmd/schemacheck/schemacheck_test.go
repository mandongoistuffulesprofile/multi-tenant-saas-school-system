package main

import (
	"strings"
	"testing"
)

// This runs under `go test ./...`, so CI fails when the code names a table that
// the canonical migrations do not create.
func TestCodeTablesExistInMigrations(t *testing.T) {
	missing, err := Run("../../../migrations", "../..")
	if err != nil {
		t.Fatalf("schemacheck: %v", err)
	}
	if len(missing) > 0 {
		t.Fatalf("tables named by the code but not created by a canonical migration:\n  %s",
			strings.Join(missing, "\n  "))
	}
}
