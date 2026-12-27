package migrator

import (
	"os"
	"path/filepath"
	"testing"
)

// The API image has no migrations directory, so it applies the embedded copy.
// This test catches a migration added on disk without regenerating that copy.
func TestEmbeddedMigrationsMatchDisk(t *testing.T) {
	dir := filepath.Join("..", "..", "..", "migrations")
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read migrations dir: %v", err)
	}
	disk := map[string]string{}
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".sql" {
			continue
		}
		body, err := os.ReadFile(filepath.Join(dir, entry.Name()))
		if err != nil {
			t.Fatalf("read %s: %v", entry.Name(), err)
		}
		disk[entry.Name()] = string(body)
	}

	embedded := Embedded()
	if len(embedded) != len(disk) {
		t.Fatalf("embedded %d migrations, disk has %d; run node scripts/gen-migrations-embed.mjs", len(embedded), len(disk))
	}
	for _, file := range embedded {
		want, ok := disk[file.Name]
		if !ok {
			t.Fatalf("embedded migration %s is not on disk", file.Name)
		}
		if string(file.Body) != want {
			t.Fatalf("embedded migration %s differs from disk; run node scripts/gen-migrations-embed.mjs", file.Name)
		}
		delete(disk, file.Name)
	}
	for name := range disk {
		t.Fatalf("disk migration %s is missing from the embedded set; run node scripts/gen-migrations-embed.mjs", name)
	}
}
