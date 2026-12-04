package calendar

import (
	"testing"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

func strPtr(value string) *string { return &value }
func intPtr(value int) *int       { return &value }
func boolPtr(value bool) *bool    { return &value }

func hasFieldError(errs []validation.FieldError, field, code string) bool {
	for _, err := range errs {
		if err.Field == field && err.Code == code {
			return true
		}
	}
	return false
}

func baseTerm() Term {
	return Term{
		TermID:       "term-1",
		TenantID:     "school-a",
		YearID:       "year-2026",
		TermNumber:   1,
		TermLabel:    "Term 1",
		StartDate:    "2026-01-05",
		EndDate:      "2026-04-03",
		MidtermStart: "2026-02-20",
		MidtermEnd:   "2026-02-24",
		IsCurrent:    true,
	}
}

// A correction must touch only what was sent. Sending one field must not blank
// the term label, the midterm break or the term number.
func TestMergeTermLeavesAbsentFieldsAlone(t *testing.T) {
	existing := baseTerm()
	updated := mergeTerm(existing, UpdateTermRequest{EndDate: strPtr(" 2026-04-10 ")})

	if updated.EndDate != "2026-04-10" {
		t.Fatalf("end date = %q, want trimmed 2026-04-10", updated.EndDate)
	}
	if updated.StartDate != existing.StartDate {
		t.Fatalf("start date changed to %q", updated.StartDate)
	}
	if updated.TermLabel != existing.TermLabel || updated.TermNumber != existing.TermNumber {
		t.Fatalf("identity fields changed: %+v", updated)
	}
	if updated.MidtermStart != existing.MidtermStart || updated.MidtermEnd != existing.MidtermEnd {
		t.Fatalf("midterm changed: %+v", updated)
	}
	if updated.IsCurrent != existing.IsCurrent {
		t.Fatalf("is_current changed: %v", updated.IsCurrent)
	}
}

// A school that moves its midterm break out of the term entirely needs to be
// able to remove it, so an explicit empty string must clear the dates.
func TestMergeTermCanClearMidterm(t *testing.T) {
	updated := mergeTerm(baseTerm(), UpdateTermRequest{
		MidtermStart: strPtr(""),
		MidtermEnd:   strPtr(""),
	})
	if updated.MidtermStart != "" || updated.MidtermEnd != "" {
		t.Fatalf("midterm was not cleared: %q to %q", updated.MidtermStart, updated.MidtermEnd)
	}
	if errs := validateTerm(updated); len(errs) > 0 {
		t.Fatalf("a term without a midterm break must validate, got %+v", errs)
	}
}

func TestValidateTermAcceptsCorrectDates(t *testing.T) {
	if errs := validateTerm(baseTerm()); len(errs) > 0 {
		t.Fatalf("valid term rejected: %+v", errs)
	}
}

func TestValidateTermRejectsEndBeforeStart(t *testing.T) {
	term := baseTerm()
	term.EndDate = "2026-01-01"
	errs := validateTerm(term)
	if !hasFieldError(errs, "end_date", "DATE_ORDER") {
		t.Fatalf("expected DATE_ORDER on end_date, got %+v", errs)
	}
}

func TestValidateTermRejectsMidtermOutsideTheTerm(t *testing.T) {
	term := baseTerm()
	term.MidtermStart = "2025-12-01"
	term.MidtermEnd = "2025-12-05"
	errs := validateTerm(term)
	if !hasFieldError(errs, "midterm_start", "OUTSIDE_TERM") {
		t.Fatalf("expected OUTSIDE_TERM on midterm_start, got %+v", errs)
	}
}

func TestValidateTermRejectsHalfAMidterm(t *testing.T) {
	term := baseTerm()
	term.MidtermEnd = ""
	errs := validateTerm(term)
	if !hasFieldError(errs, "midterm_end", "INCOMPLETE") {
		t.Fatalf("expected INCOMPLETE on midterm_end, got %+v", errs)
	}
}

func TestValidateTermRejectsUnparseableDate(t *testing.T) {
	term := baseTerm()
	term.StartDate = "05/01/2026"
	errs := validateTerm(term)
	if !hasFieldError(errs, "start_date", "INVALID_DATE") {
		t.Fatalf("expected INVALID_DATE on start_date, got %+v", errs)
	}
}

func TestValidateTermRejectsTermNumberOutOfRange(t *testing.T) {
	term := baseTerm()
	term.TermNumber = 4
	errs := validateTerm(term)
	if !hasFieldError(errs, "term_number", "OUT_OF_RANGE") {
		t.Fatalf("expected OUT_OF_RANGE on term_number, got %+v", errs)
	}
}

func TestValidateTermRejectsBlankLabel(t *testing.T) {
	term := baseTerm()
	term.TermLabel = "   "
	merged := mergeTerm(term, UpdateTermRequest{TermLabel: strPtr(term.TermLabel)})
	errs := validateTerm(merged)
	if !hasFieldError(errs, "term_label", "REQUIRED") {
		t.Fatalf("expected REQUIRED on term_label, got %+v", errs)
	}
}

func TestValidateAcademicYearRejectsEndBeforeStart(t *testing.T) {
	year := AcademicYear{
		YearID:    "year-2026",
		YearLabel: "2026",
		StartDate: "2026-09-01",
		EndDate:   "2026-01-01",
	}
	errs := validateAcademicYear(year)
	if !hasFieldError(errs, "end_date", "DATE_ORDER") {
		t.Fatalf("expected DATE_ORDER on end_date, got %+v", errs)
	}
}

func TestValidateAcademicYearAcceptsCorrectDates(t *testing.T) {
	year := AcademicYear{YearLabel: "2026", StartDate: "2026-01-01", EndDate: "2026-12-31"}
	if errs := validateAcademicYear(year); len(errs) > 0 {
		t.Fatalf("valid year rejected: %+v", errs)
	}
}

// The audit row must record the correction, not a full copy of the row.
func TestChangedTermFieldsReportsOnlyDifferences(t *testing.T) {
	before := baseTerm()
	after := before
	after.EndDate = "2026-04-10"

	oldValues, newValues := changedTermFields(before, after)
	if len(newValues) != 1 {
		t.Fatalf("expected exactly one changed field, got %v", newValues)
	}
	if newValues["end_date"] != "2026-04-10" {
		t.Fatalf("new end_date = %v", newValues["end_date"])
	}
	if oldValues["end_date"] != "2026-04-03" {
		t.Fatalf("old end_date = %v", oldValues["end_date"])
	}
	if _, present := newValues["term_label"]; present {
		t.Fatalf("unchanged term_label was recorded as changed")
	}
}

func TestUpdateRequestsRecogniseEmptyBodies(t *testing.T) {
	if !(UpdateYearRequest{}).empty() {
		t.Fatal("empty year request not recognised")
	}
	if (UpdateYearRequest{EndDate: strPtr("2026-04-10")}).empty() {
		t.Fatal("year request with a field treated as empty")
	}
	if !(UpdateTermRequest{}).empty() {
		t.Fatal("empty term request not recognised")
	}
	if (UpdateTermRequest{IsCurrent: boolPtr(false)}).empty() {
		t.Fatal("term request setting is_current=false treated as empty")
	}
	if (UpdateTermRequest{TermNumber: intPtr(2)}).empty() {
		t.Fatal("term request with term_number treated as empty")
	}
}
