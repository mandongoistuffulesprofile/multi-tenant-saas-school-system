package staff

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
)

// These tests need a migrated database (TEST_DATABASE_URL); without one they are
// skipped so `go test ./...` stays hermetic on a laptop.

type staffFixture struct {
	tenantID     string
	yearID       string
	classGroupID string
	otherClassID string
	absentID     string // Otieno: TSC, teaches Maths on Monday period 3
	coverID      string // Wambui: BOM, Maths specialist, free period 3
	busyID       string // Kiptoo: TSC, teaching English period 3
	slotID       string // the absent teacher's Monday period 3 lesson
}

func newStaffFixture(t *testing.T, database *db.DB) staffFixture {
	t.Helper()
	ctx := context.Background()
	suffix := time.Now().UnixNano()
	f := staffFixture{
		tenantID:     fmt.Sprintf("staff-load-%d", suffix),
		yearID:       uuid.NewString(),
		classGroupID: uuid.NewString(),
		otherClassID: uuid.NewString(),
		absentID:     uuid.NewString(),
		coverID:      uuid.NewString(),
		busyID:       uuid.NewString(),
		slotID:       uuid.NewString(),
	}
	streamID := uuid.NewString()

	mkStaff := func(tx *db.Tx, membershipID, first, role string, nth int) error {
		userID := uuid.NewString()
		email := fmt.Sprintf("%s-%d@staff.test", first, suffix)
		// Phone numbers are unique across the whole users table, so each fixture
		// user needs its own.
		phone := fmt.Sprintf("2547%08d", (suffix+int64(nth))%100000000)
		if _, err := tx.Exec(
			`INSERT INTO users (user_id, email, email_norm, phone_number, status, first_name, last_name)
			 VALUES ($1, $2, $3, $4, 'ACTIVE', $5, 'Test')`,
			userID, email, email, phone, first,
		); err != nil {
			return err
		}
		_, err := tx.Exec(
			`INSERT INTO tenant_memberships (membership_id, user_id, tenant_id, role, status)
			 VALUES ($1, $2, $3, $4, 'ACTIVE')`,
			membershipID, userID, f.tenantID, role,
		)
		return err
	}

	err := database.WithTenant(ctx, f.tenantID, "", func(tx *db.Tx) error {
		if _, err := tx.Exec(
			`INSERT INTO schools (tenant_id, school_name, subdomain) VALUES ($1, $2, $3)`,
			f.tenantID, "Staff Load School", f.tenantID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO academic_years (year_id, tenant_id, year_label, start_date, end_date, is_current)
			 VALUES ($1, $2, '2027', '2027-01-05', '2027-10-30', true)`,
			f.yearID, f.tenantID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO streams (stream_id, tenant_id, stream_name) VALUES ($1, $2, 'Blue')`,
			streamID, f.tenantID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO class_groups (class_group_id, tenant_id, year_id, grade_id, stream_id)
			 VALUES ($1, $2, $3, 'Grade 7', $4)`,
			f.classGroupID, f.tenantID, f.yearID, streamID,
		); err != nil {
			return err
		}
		// A second class, so the busy teacher has somewhere else to be at period 3
		// (one class cannot have two lessons in the same period).
		if _, err := tx.Exec(
			`INSERT INTO class_groups (class_group_id, tenant_id, year_id, grade_id, stream_id)
			 VALUES ($1, $2, $3, 'Grade 8', $4)`,
			f.otherClassID, f.tenantID, f.yearID, streamID,
		); err != nil {
			return err
		}
		if err := mkStaff(tx, f.absentID, "Otieno", "TEACHER", 1); err != nil {
			return err
		}
		if err := mkStaff(tx, f.coverID, "Wambui", "TEACHER", 2); err != nil {
			return err
		}
		if err := mkStaff(tx, f.busyID, "Kiptoo", "TEACHER", 3); err != nil {
			return err
		}
		// staff_profiles is RLS-forced on tenant_id (0062), so every row names its tenant.
		if _, err := tx.Exec(
			`INSERT INTO staff_profiles (membership_id, tenant_id, tsc_number, subjects, employment_status)
			 VALUES ($1, $2, 'TSC-1001', '["Mathematics"]'::jsonb, 'TSC')`, f.absentID, f.tenantID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO staff_profiles (membership_id, tenant_id, subjects, employment_status, weekly_lesson_cap)
			 VALUES ($1, $2, '["Mathematics"]'::jsonb, 'BOM', 28)`, f.coverID, f.tenantID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO staff_profiles (membership_id, tenant_id, subjects, employment_status, weekly_lesson_cap)
			 VALUES ($1, $2, '["English"]'::jsonb, 'TSC', 1)`, f.busyID, f.tenantID,
		); err != nil {
			return err
		}
		if _, err := tx.Exec(
			`INSERT INTO timetable_slots (slot_id, tenant_id, academic_year_id, class_group_id,
			        staff_membership_id, subject_id, day_of_week, period_number, room)
			 VALUES ($1, $2, $3, $4, $5, 'Mathematics', 1, 3, 'Room 4')`,
			f.slotID, f.tenantID, f.yearID, f.classGroupID, f.absentID,
		); err != nil {
			return err
		}
		_, err := tx.Exec(
			`INSERT INTO timetable_slots (tenant_id, academic_year_id, class_group_id,
			        staff_membership_id, subject_id, day_of_week, period_number, room)
			 VALUES ($1, $2, $3, $4, 'English', 1, 3, 'Room 7')`,
			f.tenantID, f.yearID, f.otherClassID, f.busyID,
		)
		return err
	})
	if err != nil {
		t.Fatalf("fixture: %v", err)
	}
	t.Cleanup(func() {
		_ = database.WithTenant(ctx, f.tenantID, "", func(tx *db.Tx) error {
			_, _ = tx.Exec(`DELETE FROM schools WHERE tenant_id = $1`, f.tenantID)
			return nil
		})
	})
	return f
}

// call runs one handler inside a live tenant transaction, the way the router
// does, and returns the status and the response body.
func call(t *testing.T, database *db.DB, tenantID, method, path string, body any, handler gin.HandlerFunc, params gin.Params) (int, []byte) {
	t.Helper()
	ctx := context.Background()
	tx, err := database.BeginTxx(ctx, nil)
	if err != nil {
		t.Fatalf("begin tx: %v", err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`SELECT set_config('app.current_tenant_id', $1, true)`, tenantID); err != nil {
		t.Fatalf("tenant context: %v", err)
	}

	var payload []byte
	if body != nil {
		payload, _ = json.Marshal(body)
	}
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(method, path, bytes.NewReader(payload))
	c.Request.Header.Set("Content-Type", "application/json")
	c.Request = c.Request.WithContext(middleware.WithTx(ctx, tx))
	c.Params = params
	c.Set("tenant_id", tenantID)
	handler(c)
	// The router commits a successful request and rolls back a failed one; do the
	// same so a later call in the same test sees what the earlier one wrote.
	if w.Code < 400 {
		if err := tx.Commit(); err != nil {
			t.Fatalf("commit %s %s: %v", method, path, err)
		}
	}
	return w.Code, w.Body.Bytes()
}

func TestStaffLoadRegisterAndSubstitution(t *testing.T) {
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	database, err := db.Connect(url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer database.Close()

	f := newStaffFixture(t, database)
	h := NewHandler(NewService(database), nil)

	// 1. The load register reports the TSC/BOM split, the load and the overload
	//    flag (Kiptoo carries one lesson against a cap of one, so he is at the
	//    cap, and a second lesson would tip him over).
	code, body := call(t, database, f.tenantID, http.MethodGet, "/staff/load", nil, h.ListStaffLoad, nil)
	if code != http.StatusOK {
		t.Fatalf("load status = %d body=%s", code, body)
	}
	var rows []StaffLoadRow
	if err := json.Unmarshal(body, &rows); err != nil {
		t.Fatalf("decode load rows: %v (body %s)", err, body)
	}
	byID := map[string]StaffLoadRow{}
	for _, row := range rows {
		byID[row.MembershipID] = row
	}
	if got := byID[f.absentID]; got.EmploymentStatus != "TSC" || got.LessonsPerWeek != 1 || got.Overloaded || got.Name == "" {
		t.Fatalf("Otieno row = %+v, want TSC, 1 lesson, no overload, with a name", got)
	}
	if got := byID[f.coverID]; got.EmploymentStatus != "BOM" || got.LessonCap != 28 {
		t.Fatalf("Wambui row = %+v, want BOM with cap 28", got)
	}

	// 1b. The unfiltered timetable is what the load panel requests. It used to bind
	// an empty filter into `$2::uuid`, which Postgres rejects, so the page got a
	// 500 and captured no timetable.
	code, body = call(t, database, f.tenantID, http.MethodGet, "/staff/timetable", nil, h.ListTimetable, nil)
	if code != http.StatusOK {
		t.Fatalf("unfiltered timetable status = %d body=%s", code, body)
	}
	var slots []timetableSlot
	if err := json.Unmarshal(body, &slots); err != nil {
		t.Fatalf("decode timetable: %v (body %s)", err, body)
	}
	if len(slots) != 2 {
		t.Fatalf("unfiltered timetable returned %d slots, want 2", len(slots))
	}

	// 2. A second lesson for Kiptoo (cap 1) makes the register flag him.
	code, body = call(t, database, f.tenantID, http.MethodPost, "/staff/timetable", map[string]any{
		"staff_membership_id": f.busyID,
		"class_group_id":      f.classGroupID,
		"subject_id":          "English",
		"academic_year_id":    f.yearID,
		"day_of_week":         2,
		"period_number":       1,
		"room":                "Room 7",
	}, h.CreateTimetableSlot, nil)
	if code != http.StatusCreated {
		t.Fatalf("create slot status = %d body=%s", code, body)
	}
	var slotResponse struct {
		Lessons int  `json:"lessons_per_week"`
		Cap     int  `json:"lesson_cap"`
		Over    bool `json:"overloaded"`
	}
	if err := json.Unmarshal(body, &slotResponse); err != nil {
		t.Fatalf("decode slot response: %v", err)
	}
	if slotResponse.Lessons != 2 || !slotResponse.Over {
		t.Fatalf("slot response = %+v, want 2 lessons over a cap of 1", slotResponse)
	}

	// 3. Recording Otieno's Monday absence plans cover for his period 3 lesson:
	//    the free Maths specialist first, the teacher already teaching last.
	absenceDate := "2027-03-01" // a Monday
	code, body = call(t, database, f.tenantID, http.MethodPost, "/staff/absences", map[string]any{
		"staff_membership_id": f.absentID,
		"absence_date":        absenceDate,
		"reason":              "Sick",
	}, h.RecordAbsence, nil)
	if code != http.StatusCreated {
		t.Fatalf("record absence status = %d body=%s", code, body)
	}
	var plan absencePlan
	if err := json.Unmarshal(body, &plan); err != nil {
		t.Fatalf("decode plan: %v (body %s)", err, body)
	}
	if plan.LessonsThatDay != 1 || len(plan.CoverSuggestions) != 1 {
		t.Fatalf("plan = %+v, want one lesson with one suggestion", plan)
	}
	cands := plan.CoverSuggestions[0].Candidates
	if len(cands) < 2 {
		t.Fatalf("candidates = %d, want Wambui and Kiptoo", len(cands))
	}
	if cands[0].MembershipID != f.coverID || !cands[0].Free || !cands[0].Qualified {
		t.Fatalf("first candidate = %+v, want the free Maths specialist", cands[0])
	}
	for _, cand := range cands {
		if cand.MembershipID == f.busyID && cand.Free {
			t.Fatalf("Kiptoo teaches period 3 but was offered as free: %+v", cand)
		}
	}

	// 4. One tap assigns Wambui to that lesson.
	code, body = call(t, database, f.tenantID, http.MethodPost, "/staff/substitutions", map[string]any{
		"absence_id":             plan.AbsenceID,
		"slot_id":                plan.CoverSuggestions[0].Slot.SlotID,
		"covering_membership_id": f.coverID,
	}, h.AssignSubstitution, nil)
	if code != http.StatusCreated {
		t.Fatalf("assign substitution status = %d body=%s", code, body)
	}
	var assigned struct {
		SubstitutionID string `json:"substitution_id"`
		Room           string `json:"room"`
		Period         int    `json:"period_number"`
	}
	if err := json.Unmarshal(body, &assigned); err != nil {
		t.Fatalf("decode substitution: %v (body %s)", err, body)
	}
	if assigned.SubstitutionID == "" || assigned.Period != 3 || assigned.Room != "Room 4" {
		t.Fatalf("assigned = %+v, want period 3 in Room 4", assigned)
	}

	// 5. The cover register for that day lists it.
	code, body = call(t, database, f.tenantID, http.MethodGet, "/staff/substitutions?date="+absenceDate, nil, h.ListSubstitutions, nil)
	if code != http.StatusOK {
		t.Fatalf("register status = %d body=%s", code, body)
	}
	var register struct {
		Substitutions []struct {
			CoveringMembership string `json:"covering_membership_id"`
			AbsentMembership   string `json:"absent_membership_id"`
			PeriodNumber       int    `json:"period_number"`
			Room               string `json:"room"`
		} `json:"substitutions"`
	}
	if err := json.Unmarshal(body, &register); err != nil {
		t.Fatalf("decode register: %v (body %s)", err, body)
	}
	if len(register.Substitutions) != 1 {
		t.Fatalf("register = %s, want one substitution", body)
	}
	got := register.Substitutions[0]
	if got.CoveringMembership != f.coverID || got.AbsentMembership != f.absentID || got.PeriodNumber != 3 || got.Room != "Room 4" {
		t.Fatalf("register row = %+v, want Wambui covering Otieno period 3 in Room 4", got)
	}
}
