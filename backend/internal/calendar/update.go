package calendar

import (
	"strings"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// dateLayout is the wire format the calendar UI sends and the database stores.
const dateLayout = "2006-01-02"

// UpdateYearRequest corrects an academic year. Every field is optional: a nil
// pointer means "leave this as it is", which is what separates a correction
// from a create request.
type UpdateYearRequest struct {
	YearLabel *string `json:"year_label"`
	StartDate *string `json:"start_date"`
	EndDate   *string `json:"end_date"`
	IsCurrent *bool   `json:"is_current"`
}

// UpdateTermRequest corrects a term. Marks, assessments and report cards store
// a term_id, so the dates here decide which term a mark belongs to; a wrong
// date is corrected, never silently created a second time.
type UpdateTermRequest struct {
	YearID       *string `json:"year_id"`
	TermNumber   *int    `json:"term_number"`
	TermLabel    *string `json:"term_label"`
	StartDate    *string `json:"start_date"`
	EndDate      *string `json:"end_date"`
	MidtermStart *string `json:"midterm_start"`
	MidtermEnd   *string `json:"midterm_end"`
	IsCurrent    *bool   `json:"is_current"`
}

func (r UpdateYearRequest) empty() bool {
	return r.YearLabel == nil && r.StartDate == nil && r.EndDate == nil && r.IsCurrent == nil
}

func (r UpdateTermRequest) empty() bool {
	return r.YearID == nil && r.TermNumber == nil && r.TermLabel == nil &&
		r.StartDate == nil && r.EndDate == nil && r.MidtermStart == nil &&
		r.MidtermEnd == nil && r.IsCurrent == nil
}

func fieldError(field, code, message string) validation.FieldError {
	return validation.FieldError{Field: field, Code: code, Message: message}
}

// parseDate reads a YYYY-MM-DD string. Dates are parsed here rather than left
// to PostgreSQL so a typo comes back as a field error on the date input instead
// of a generic database failure.
func parseDate(field, value string) (time.Time, *validation.FieldError) {
	parsed, err := time.Parse(dateLayout, strings.TrimSpace(value))
	if err != nil {
		fe := fieldError(field, "INVALID_DATE", "Enter a date as YYYY-MM-DD.")
		return time.Time{}, &fe
	}
	return parsed, nil
}

func mergeAcademicYear(year AcademicYear, req UpdateYearRequest) AcademicYear {
	if req.YearLabel != nil {
		year.YearLabel = strings.TrimSpace(*req.YearLabel)
	}
	if req.StartDate != nil {
		year.StartDate = strings.TrimSpace(*req.StartDate)
	}
	if req.EndDate != nil {
		year.EndDate = strings.TrimSpace(*req.EndDate)
	}
	if req.IsCurrent != nil {
		year.IsCurrent = *req.IsCurrent
	}
	return year
}

func mergeTerm(term Term, req UpdateTermRequest) Term {
	if req.YearID != nil {
		term.YearID = strings.TrimSpace(*req.YearID)
	}
	if req.TermNumber != nil {
		term.TermNumber = *req.TermNumber
	}
	if req.TermLabel != nil {
		term.TermLabel = strings.TrimSpace(*req.TermLabel)
	}
	if req.StartDate != nil {
		term.StartDate = strings.TrimSpace(*req.StartDate)
	}
	if req.EndDate != nil {
		term.EndDate = strings.TrimSpace(*req.EndDate)
	}
	if req.MidtermStart != nil {
		term.MidtermStart = strings.TrimSpace(*req.MidtermStart)
	}
	if req.MidtermEnd != nil {
		term.MidtermEnd = strings.TrimSpace(*req.MidtermEnd)
	}
	if req.IsCurrent != nil {
		term.IsCurrent = *req.IsCurrent
	}
	return term
}

// validateAcademicYear checks the merged year, not just the fields that were
// sent: moving only the start date past an existing end date is still invalid.
func validateAcademicYear(year AcademicYear) []validation.FieldError {
	var errs []validation.FieldError
	if year.YearLabel == "" {
		errs = append(errs, fieldError("year_label", "REQUIRED", "Year label is required."))
	}
	start, startErr := parseDate("start_date", year.StartDate)
	end, endErr := parseDate("end_date", year.EndDate)
	if startErr != nil {
		errs = append(errs, *startErr)
	}
	if endErr != nil {
		errs = append(errs, *endErr)
	}
	if startErr == nil && endErr == nil && end.Before(start) {
		errs = append(errs, fieldError("end_date", "DATE_ORDER", "End date must be on or after the start date."))
	}
	return errs
}

// validateTerm applies the invariants the database does not enforce: term
// number range, date order, and a midterm break that either is absent or sits
// inside the term.
func validateTerm(term Term) []validation.FieldError {
	var errs []validation.FieldError
	if term.TermLabel == "" {
		errs = append(errs, fieldError("term_label", "REQUIRED", "Term label is required."))
	}
	if term.TermNumber < 1 || term.TermNumber > 3 {
		errs = append(errs, fieldError("term_number", "OUT_OF_RANGE", "Term must be 1, 2 or 3."))
	}

	start, startErr := parseDate("start_date", term.StartDate)
	end, endErr := parseDate("end_date", term.EndDate)
	if startErr != nil {
		errs = append(errs, *startErr)
	}
	if endErr != nil {
		errs = append(errs, *endErr)
	}
	if startErr == nil && endErr == nil && end.Before(start) {
		errs = append(errs, fieldError("end_date", "DATE_ORDER", "End date must be on or after the start date."))
	}

	hasMidStart := term.MidtermStart != ""
	hasMidEnd := term.MidtermEnd != ""
	if hasMidStart != hasMidEnd {
		errs = append(errs, fieldError("midterm_end", "INCOMPLETE", "Set both midterm dates, or neither."))
		return errs
	}
	if !hasMidStart {
		return errs
	}

	midStart, midStartErr := parseDate("midterm_start", term.MidtermStart)
	midEnd, midEndErr := parseDate("midterm_end", term.MidtermEnd)
	if midStartErr != nil {
		errs = append(errs, *midStartErr)
	}
	if midEndErr != nil {
		errs = append(errs, *midEndErr)
	}
	if midStartErr != nil || midEndErr != nil {
		return errs
	}
	if midEnd.Before(midStart) {
		errs = append(errs, fieldError("midterm_end", "DATE_ORDER", "Midterm end must be on or after its start."))
	}
	if startErr == nil && midStart.Before(start) {
		errs = append(errs, fieldError("midterm_start", "OUTSIDE_TERM", "Midterm break must fall inside the term dates."))
	}
	if endErr == nil && midEnd.After(end) {
		errs = append(errs, fieldError("midterm_end", "OUTSIDE_TERM", "Midterm break must fall inside the term dates."))
	}
	return errs
}

// changedYearFields returns only the fields that actually differ, so the audit
// row records the correction rather than a full copy of the row.
func changedYearFields(before, after AcademicYear) (map[string]any, map[string]any) {
	oldValues := map[string]any{}
	newValues := map[string]any{}
	if before.YearLabel != after.YearLabel {
		oldValues["year_label"] = before.YearLabel
		newValues["year_label"] = after.YearLabel
	}
	if before.StartDate != after.StartDate {
		oldValues["start_date"] = before.StartDate
		newValues["start_date"] = after.StartDate
	}
	if before.EndDate != after.EndDate {
		oldValues["end_date"] = before.EndDate
		newValues["end_date"] = after.EndDate
	}
	if before.IsCurrent != after.IsCurrent {
		oldValues["is_current"] = before.IsCurrent
		newValues["is_current"] = after.IsCurrent
	}
	return oldValues, newValues
}

func changedTermFields(before, after Term) (map[string]any, map[string]any) {
	oldValues := map[string]any{}
	newValues := map[string]any{}
	if before.YearID != after.YearID {
		oldValues["year_id"] = before.YearID
		newValues["year_id"] = after.YearID
	}
	if before.TermNumber != after.TermNumber {
		oldValues["term_number"] = before.TermNumber
		newValues["term_number"] = after.TermNumber
	}
	if before.TermLabel != after.TermLabel {
		oldValues["term_label"] = before.TermLabel
		newValues["term_label"] = after.TermLabel
	}
	if before.StartDate != after.StartDate {
		oldValues["start_date"] = before.StartDate
		newValues["start_date"] = after.StartDate
	}
	if before.EndDate != after.EndDate {
		oldValues["end_date"] = before.EndDate
		newValues["end_date"] = after.EndDate
	}
	if before.MidtermStart != after.MidtermStart {
		oldValues["midterm_start"] = before.MidtermStart
		newValues["midterm_start"] = after.MidtermStart
	}
	if before.MidtermEnd != after.MidtermEnd {
		oldValues["midterm_end"] = before.MidtermEnd
		newValues["midterm_end"] = after.MidtermEnd
	}
	if before.IsCurrent != after.IsCurrent {
		oldValues["is_current"] = before.IsCurrent
		newValues["is_current"] = after.IsCurrent
	}
	return oldValues, newValues
}
