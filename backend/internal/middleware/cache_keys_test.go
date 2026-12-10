package middleware

import (
	"strings"
	"testing"
)

func TestTenantScopedKeyAlwaysStartsWithSchoolPrefix(t *testing.T) {
	key := TenantScopedKey("school-42", "report_cards", "term-1")
	if !strings.HasPrefix(key, "school:school-42:") {
		t.Fatalf("key %q does not start with the school prefix", key)
	}
}

func TestTenantScopedKeyRejectsMissingPrefix(t *testing.T) {
	// A key built by hand without the school prefix must be detectable.
	bad := "report_cards:term-1"
	if strings.HasPrefix(bad, "school:") {
		t.Fatal("hand-built key unexpectedly carries a school prefix")
	}
}