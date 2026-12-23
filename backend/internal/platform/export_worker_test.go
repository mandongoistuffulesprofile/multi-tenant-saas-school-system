package platform

import (
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLearnerRegisterExportIsTenantScoped(t *testing.T) {
	spec, ok := exportSpecFor("learner_register")
	if !ok {
		t.Fatalf("LEARNER_REGISTER should have a generator")
	}
	if len(spec.header) != 10 {
		t.Fatalf("expected 10 columns, got %d", len(spec.header))
	}
	if !strings.Contains(spec.query, "FROM learners") {
		t.Fatalf("learner register should read the learners table")
	}
	// Row-level security is the second line of defence; the filter is the first.
	if !strings.Contains(spec.query, "WHERE tenant_id = $1") {
		t.Fatalf("learner register query must filter by tenant_id")
	}
	// Dates are cast to text so the CSV is stable across drivers.
	for _, column := range []string{"date_of_birth::text", "admitted_on::text"} {
		if !strings.Contains(spec.query, column) {
			t.Fatalf("expected %s in the query", column)
		}
	}
}

// The other five templates are advertised by the API but have no generator.
// They must fail loudly rather than produce a CSV with invented columns.
func TestUnimplementedExportTypesAreRejected(t *testing.T) {
	for _, exportType := range []string{"ATTENDANCE_SUMMARY", "ASSESSMENT_SUMMARY", "FINANCE_REPORT", "AUDIT_EXPORT", "KNEC_SHEET"} {
		if _, ok := exportSpecFor(exportType); ok {
			t.Fatalf("%s has no confirmed column set and should not be presented as supported", exportType)
		}
	}
}

func TestExportFileNameCannotEscapeDirectory(t *testing.T) {
	at := time.Date(2026, time.December, 4, 10, 11, 12, 0, time.UTC)

	for _, exportType := range []string{"../../etc/passwd", "LEARNER REGISTER", "..", ""} {
		name := exportFileName(exportType, "../../../etc/shadow", at)

		if strings.ContainsAny(name, `/\`) {
			t.Fatalf("file name %q contains a path separator", name)
		}
		if strings.HasPrefix(name, ".") {
			t.Fatalf("file name %q starts with a dot", name)
		}
		if filepath.Clean(name) != name {
			t.Fatalf("file name %q is not a clean base name", name)
		}
		if !strings.HasSuffix(name, ".csv") {
			t.Fatalf("file name %q should end in .csv", name)
		}
	}
}

func TestExportFileNameIsStableForATimestamp(t *testing.T) {
	at := time.Date(2026, time.December, 4, 10, 11, 12, 0, time.UTC)

	got := exportFileName("LEARNER_REGISTER", "1f2e3d4c-aaaa-bbbb-cccc-dddddddddddd", at)
	want := "learner_register_1f2e3d4c_20261204T101112Z.csv"

	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}
