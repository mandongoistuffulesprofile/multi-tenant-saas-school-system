package staff

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/audit"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// The staff load register answers the two questions a Kenyan deputy headteacher
// asks every morning:
//
//  1. Who is carrying more lessons than the Ministry cap, and is that teacher
//     TSC (national payroll) or BOM (school contract)?
//  2. Mwalimu Otieno is absent today — who is qualified and free in each of his
//     periods, and has the cover teacher been told?
//
// Everything here runs inside the request's tenant transaction, so the RLS
// policies on timetable_slots, staff_absences and substitution_assignments apply
// to every query.

// ministryLessonCap is the guidance the register starts from. A school may set a
// different cap per teacher (staff_profiles.weekly_lesson_cap).
const ministryLessonCap = 30

type StaffLoadRow struct {
	MembershipID     string   `json:"membership_id"`
	Name             string   `json:"name"`
	Role             string   `json:"role"`
	EmploymentStatus string   `json:"employment_status"`
	TSCNumber        string   `json:"tsc_number"`
	Subjects         []string `json:"subjects"`
	LessonsPerWeek   int      `json:"lessons_per_week"`
	LessonCap        int      `json:"lesson_cap"`
	Overloaded       bool     `json:"overloaded"`
	SpareLessons     int      `json:"spare_lessons"`
}

type timetableSlot struct {
	SlotID       string `json:"slot_id"`
	MembershipID string `json:"staff_membership_id"`
	TeacherName  string `json:"teacher_name"`
	ClassGroupID string `json:"class_group_id"`
	ClassLabel   string `json:"class_label"`
	SubjectID    string `json:"subject_id"`
	DayOfWeek    int    `json:"day_of_week"`
	PeriodNumber int    `json:"period_number"`
	Room         string `json:"room"`
}

type coverCandidate struct {
	MembershipID     string   `json:"membership_id"`
	Name             string   `json:"name"`
	Role             string   `json:"role"`
	EmploymentStatus string   `json:"employment_status"`
	Subjects         []string `json:"subjects"`
	LessonsPerWeek   int      `json:"lessons_per_week"`
	Qualified        bool     `json:"qualified"`
	Free             bool     `json:"free"`
}

type coverSuggestion struct {
	Slot       timetableSlot    `json:"slot"`
	Candidates []coverCandidate `json:"candidates"`
}

type absencePlan struct {
	AbsenceID        string            `json:"absence_id"`
	MembershipID     string            `json:"staff_membership_id"`
	TeacherName      string            `json:"teacher_name"`
	AbsenceDate      string            `json:"absence_date"`
	Reason           string            `json:"reason"`
	DayOfWeek        int               `json:"day_of_week"`
	LessonsThatDay   int               `json:"lessons_that_day"`
	CoverSuggestions []coverSuggestion `json:"cover_suggestions"`
}

func tenantTx(c *gin.Context) (*sqlx.Tx, bool) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return nil, false
	}
	return tx, true
}

func scanSubjects(raw []byte) []string {
	out := []string{}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &out)
	}
	if out == nil {
		out = []string{}
	}
	return out
}

// ListStaffLoad reports every teacher's weekly lesson count against their cap,
// flagging the ones over it. Leadership sees TSC vs BOM on the same row because
// the answer to an overloaded BOM teacher (renegotiate the contract) differs from
// an overloaded TSC teacher (reallocate to a colleague).
func (h *Handler) ListStaffLoad(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")

	rows, err := tx.Query(
		`SELECT tm.membership_id, COALESCE(u.first_name, ''), COALESCE(u.last_name, ''), tm.role,
		        COALESCE(sp.employment_status, 'TSC'),
		        COALESCE(sp.tsc_number, ''),
		        COALESCE(sp.subjects, '[]'::jsonb),
		        COALESCE(sp.weekly_lesson_cap, $2),
		        (SELECT count(*) FROM timetable_slots ts
		          WHERE ts.tenant_id = tm.tenant_id AND ts.staff_membership_id = tm.membership_id)
		   FROM tenant_memberships tm
		   JOIN users u ON u.user_id = tm.user_id
		   LEFT JOIN staff_profiles sp ON sp.membership_id = tm.membership_id
		  WHERE tm.tenant_id = $1 AND tm.status = 'ACTIVE'
		  ORDER BY tm.role, u.first_name, u.last_name`,
		tenantID, ministryLessonCap,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	load := make([]StaffLoadRow, 0)
	for rows.Next() {
		var row StaffLoadRow
		var first, last string
		var subjects []byte
		if err := rows.Scan(&row.MembershipID, &first, &last, &row.Role,
			&row.EmploymentStatus, &row.TSCNumber, &subjects, &row.LessonCap,
			&row.LessonsPerWeek); err != nil {
			validation.DBError(c, err)
			return
		}
		row.Name = strings.TrimSpace(first + " " + last)
		row.Subjects = scanSubjects(subjects)
		row.Overloaded = row.LessonsPerWeek > row.LessonCap
		row.SpareLessons = row.LessonCap - row.LessonsPerWeek
		load = append(load, row)
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(load))
}

// UpdateStaffEmployment records the TSC/BOM split and the per-teacher lesson cap.
func (h *Handler) UpdateStaffEmployment(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	membershipID := c.Param("id")
	if _, err := uuid.Parse(membershipID); err != nil {
		validation.NotFound(c, "Staff member not found")
		return
	}

	var req struct {
		EmploymentStatus string `json:"employment_status"`
		WeeklyLessonCap  int    `json:"weekly_lesson_cap"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	status := strings.ToUpper(strings.TrimSpace(req.EmploymentStatus))
	if status != "" && status != "TSC" && status != "BOM" {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "employment_status", Code: "INVALID_VALUE", Message: "employment_status must be TSC or BOM"},
		})
		return
	}
	if req.WeeklyLessonCap != 0 && (req.WeeklyLessonCap < 1 || req.WeeklyLessonCap > 60) {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "weekly_lesson_cap", Code: "OUT_OF_RANGE", Message: "weekly_lesson_cap must be between 1 and 60"},
		})
		return
	}

	tenantID := c.GetString("tenant_id")
	var exists bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM tenant_memberships WHERE tenant_id = $1 AND membership_id = $2)`,
		tenantID, membershipID,
	).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Staff member not found")
		return
	}

	// The profile row is optional, so upsert it rather than assuming it exists.
	// staff_profiles is RLS-forced on tenant_id (0062), so the tenant has to be
	// written on insert or the policy rejects the row.
	if _, err := tx.Exec(
		`INSERT INTO staff_profiles (membership_id, tenant_id, employment_status, weekly_lesson_cap)
		 VALUES ($1, $5, COALESCE(NULLIF($2, ''), 'TSC'), COALESCE(NULLIF($3, 0), $4))
		 ON CONFLICT (membership_id) DO UPDATE
		    SET employment_status = COALESCE(NULLIF($2, ''), staff_profiles.employment_status),
		        weekly_lesson_cap = COALESCE(NULLIF($3, 0), staff_profiles.weekly_lesson_cap),
		        updated_at = now()`,
		membershipID, status, req.WeeklyLessonCap, ministryLessonCap, tenantID,
	); err != nil {
		validation.DBError(c, err)
		return
	}

	audit.TenantAction(tx, c, "STAFF_EMPLOYMENT_UPDATED", "staff_profiles", membershipID, map[string]any{
		"employment_status": status,
		"weekly_lesson_cap": req.WeeklyLessonCap,
	})
	c.JSON(http.StatusOK, gin.H{"membership_id": membershipID, "employment_status": status})
}

// ListTimetable returns the weekly timetable, by teacher or by class.
func (h *Handler) ListTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	membershipID := c.Query("membership_id")
	classGroupID := c.Query("class_group_id")
	if membershipID != "" {
		if _, err := uuid.Parse(membershipID); err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "membership_id", Code: "INVALID_VALUE", Message: "membership_id must be a uuid"},
			})
			return
		}
	}
	if classGroupID != "" {
		if _, err := uuid.Parse(classGroupID); err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "class_group_id", Code: "INVALID_VALUE", Message: "class_group_id must be a uuid"},
			})
			return
		}
	}

	// Bind NULL, not "", for an absent filter: casting '' to uuid raises
	// "invalid input syntax for type uuid", so an unfiltered timetable (the
	// panel's default request) used to fail with a 500.
	var membershipArg, classArg any
	if membershipID != "" {
		membershipArg = membershipID
	}
	if classGroupID != "" {
		classArg = classGroupID
	}

	rows, err := tx.Query(
		`SELECT ts.slot_id, ts.staff_membership_id,
		        COALESCE(NULLIF(trim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), COALESCE(u.email::text, '')),
		        ts.class_group_id,
		        COALESCE(cg.grade_id, '') || COALESCE(' ' || s.stream_name, ''),
		        ts.subject_id, ts.day_of_week, ts.period_number, ts.room
		   FROM timetable_slots ts
		   JOIN tenant_memberships tm ON tm.membership_id = ts.staff_membership_id
		   JOIN users u ON u.user_id = tm.user_id
		   LEFT JOIN class_groups cg ON cg.class_group_id = ts.class_group_id
		   LEFT JOIN streams s ON s.stream_id = cg.stream_id
		  WHERE ts.tenant_id = $1
		    AND ($2::uuid IS NULL OR ts.staff_membership_id = $2::uuid)
		    AND ($3::uuid IS NULL OR ts.class_group_id = $3::uuid)
		  ORDER BY ts.day_of_week, ts.period_number`,
		tenantID, membershipArg, classArg,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	slots := make([]timetableSlot, 0)
	for rows.Next() {
		var s timetableSlot
		if err := rows.Scan(&s.SlotID, &s.MembershipID, &s.TeacherName, &s.ClassGroupID,
			&s.ClassLabel, &s.SubjectID, &s.DayOfWeek, &s.PeriodNumber, &s.Room); err != nil {
			validation.DBError(c, err)
			return
		}
		slots = append(slots, s)
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(slots))
}

// CreateTimetableSlot places one lesson on the timetable. The database enforces
// that a class is not in two places at once and neither is a teacher; the
// response also reports the teacher's new load so the deputy sees an overload as
// they build the timetable, not at the end of term.
func (h *Handler) CreateTimetableSlot(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")

	var req struct {
		MembershipID string `json:"staff_membership_id" binding:"required"`
		ClassGroupID string `json:"class_group_id" binding:"required"`
		SubjectID    string `json:"subject_id" binding:"required"`
		AcademicYear string `json:"academic_year_id" binding:"required"`
		DayOfWeek    int    `json:"day_of_week" binding:"required"`
		PeriodNumber int    `json:"period_number" binding:"required"`
		Room         string `json:"room"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	for field, value := range map[string]string{
		"staff_membership_id": req.MembershipID,
		"class_group_id":      req.ClassGroupID,
		"academic_year_id":    req.AcademicYear,
	} {
		if _, err := uuid.Parse(value); err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: field, Code: "INVALID_VALUE", Message: field + " must be a uuid"},
			})
			return
		}
	}
	if req.DayOfWeek < 1 || req.DayOfWeek > 5 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "day_of_week", Code: "OUT_OF_RANGE", Message: "day_of_week is 1 (Monday) to 5 (Friday)"},
		})
		return
	}
	if req.PeriodNumber < 1 || req.PeriodNumber > 12 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "period_number", Code: "OUT_OF_RANGE", Message: "period_number is 1 to 12"},
		})
		return
	}

	var slotID string
	err := tx.QueryRow(
		`INSERT INTO timetable_slots
		    (tenant_id, academic_year_id, class_group_id, staff_membership_id, subject_id,
		     day_of_week, period_number, room)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 RETURNING slot_id`,
		tenantID, req.AcademicYear, req.ClassGroupID, req.MembershipID, req.SubjectID,
		req.DayOfWeek, req.PeriodNumber, strings.TrimSpace(req.Room),
	).Scan(&slotID)
	if err != nil {
		if isUniqueViolation(err) {
			validation.Conflict(c, "That class or that teacher already has a lesson in this period")
			return
		}
		validation.DBError(c, err)
		return
	}

	var lessons, cap int
	_ = tx.QueryRow(
		`SELECT (SELECT count(*) FROM timetable_slots
		          WHERE tenant_id = $1 AND staff_membership_id = $2),
		        COALESCE((SELECT weekly_lesson_cap FROM staff_profiles
		                   WHERE tenant_id = $1 AND membership_id = $2), $3)`,
		tenantID, req.MembershipID, ministryLessonCap,
	).Scan(&lessons, &cap)

	audit.TenantAction(tx, c, "TIMETABLE_SLOT_CREATED", "timetable_slots", slotID, map[string]any{
		"staff_membership_id": req.MembershipID,
		"class_group_id":      req.ClassGroupID,
		"subject_id":          req.SubjectID,
		"day_of_week":         req.DayOfWeek,
		"period_number":       req.PeriodNumber,
	})

	c.JSON(http.StatusCreated, gin.H{
		"slot_id":          slotID,
		"lessons_per_week": lessons,
		"lesson_cap":       cap,
		"overloaded":       lessons > cap,
	})
}

func (h *Handler) DeleteTimetableSlot(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	slotID := c.Param("id")
	if _, err := uuid.Parse(slotID); err != nil {
		validation.NotFound(c, "Timetable slot not found")
		return
	}
	res, err := tx.Exec(
		`DELETE FROM timetable_slots WHERE tenant_id = $1 AND slot_id = $2`,
		c.GetString("tenant_id"), slotID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		validation.NotFound(c, "Timetable slot not found")
		return
	}
	audit.TenantAction(tx, c, "TIMETABLE_SLOT_DELETED", "timetable_slots", slotID, nil)
	c.Status(http.StatusNoContent)
}

// isUniqueViolation mirrors the helper the finance package uses.
func isUniqueViolation(err error) bool {
	var pqErr interface{ SQLState() string }
	if errors.As(err, &pqErr) {
		return pqErr.SQLState() == "23505"
	}
	return strings.Contains(err.Error(), "duplicate key value")
}

// isoWeekday maps a date to the ISO weekday used by timetable_slots
// (1 = Monday .. 5 = Friday). Weekends have no timetable, so they come back as 0.
func isoWeekday(d time.Time) int {
	switch d.Weekday() {
	case time.Saturday, time.Sunday:
		return 0
	default:
		return int(d.Weekday())
	}
}

// RecordAbsence marks a teacher absent for a date and returns the cover plan: for
// every lesson that teacher would have taught that day, the colleagues who are
// free in that period, with qualified ones (same subject) first and the lightest
// load first among equals. That is the chalkboard answer, computed once.
func (h *Handler) RecordAbsence(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	var req struct {
		MembershipID string `json:"staff_membership_id" binding:"required"`
		AbsenceDate  string `json:"absence_date"`
		Reason       string `json:"reason"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if _, err := uuid.Parse(req.MembershipID); err != nil {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "staff_membership_id", Code: "INVALID_VALUE", Message: "staff_membership_id must be a uuid"},
		})
		return
	}

	date := time.Now()
	if strings.TrimSpace(req.AbsenceDate) != "" {
		parsed, err := time.Parse("2006-01-02", strings.TrimSpace(req.AbsenceDate))
		if err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "absence_date", Code: "INVALID_DATE", Message: "absence_date must be YYYY-MM-DD"},
			})
			return
		}
		date = parsed
	}
	date = date.UTC()
	dayOfWeek := isoWeekday(date)
	if dayOfWeek == 0 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "absence_date", Code: "INVALID_DATE", Message: "there is no timetable at the weekend"},
		})
		return
	}

	var teacherName string
	if err := tx.QueryRow(
		`SELECT COALESCE(NULLIF(trim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), COALESCE(u.email::text, ''))
		   FROM tenant_memberships tm JOIN users u ON u.user_id = tm.user_id
		  WHERE tm.tenant_id = $1 AND tm.membership_id = $2`,
		tenantID, req.MembershipID,
	).Scan(&teacherName); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			validation.NotFound(c, "Staff member not found")
			return
		}
		validation.DBError(c, err)
		return
	}

	var absenceID string
	if err := tx.QueryRow(
		`INSERT INTO staff_absences (tenant_id, staff_membership_id, absence_date, reason, recorded_by)
		 VALUES ($1, $2, $3, $4, NULLIF($5, '')::uuid)
		 ON CONFLICT (tenant_id, staff_membership_id, absence_date)
		 DO UPDATE SET reason = EXCLUDED.reason
		 RETURNING absence_id`,
		tenantID, req.MembershipID, date, strings.TrimSpace(req.Reason), userID,
	).Scan(&absenceID); err != nil {
		validation.DBError(c, err)
		return
	}

	slots, err := slotsForTeacherDay(tx, tenantID, req.MembershipID, dayOfWeek)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	suggestions := make([]coverSuggestion, 0, len(slots))
	for _, slot := range slots {
		candidates, err := coverCandidates(tx, tenantID, slot, req.MembershipID)
		if err != nil {
			validation.DBError(c, err)
			return
		}
		suggestions = append(suggestions, coverSuggestion{Slot: slot, Candidates: candidates})
	}

	audit.TenantAction(tx, c, "STAFF_ABSENCE_RECORDED", "staff_absences", absenceID, map[string]any{
		"staff_membership_id": req.MembershipID,
		"absence_date":        date.Format("2006-01-02"),
		"reason":              strings.TrimSpace(req.Reason),
	})

	c.JSON(http.StatusCreated, absencePlan{
		AbsenceID:        absenceID,
		MembershipID:     req.MembershipID,
		TeacherName:      teacherName,
		AbsenceDate:      date.Format("2006-01-02"),
		Reason:           strings.TrimSpace(req.Reason),
		DayOfWeek:        dayOfWeek,
		LessonsThatDay:   len(slots),
		CoverSuggestions: suggestions,
	})
}

func slotsForTeacherDay(tx *sqlx.Tx, tenantID, membershipID string, dayOfWeek int) ([]timetableSlot, error) {
	rows, err := tx.Query(
		`SELECT ts.slot_id, ts.staff_membership_id, '', ts.class_group_id,
		        COALESCE(cg.grade_id, '') || COALESCE(' ' || s.stream_name, ''),
		        ts.subject_id, ts.day_of_week, ts.period_number, ts.room
		   FROM timetable_slots ts
		   LEFT JOIN class_groups cg ON cg.class_group_id = ts.class_group_id
		   LEFT JOIN streams s ON s.stream_id = cg.stream_id
		  WHERE ts.tenant_id = $1 AND ts.staff_membership_id = $2 AND ts.day_of_week = $3
		  ORDER BY ts.period_number`,
		tenantID, membershipID, dayOfWeek,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]timetableSlot, 0)
	for rows.Next() {
		var s timetableSlot
		if err := rows.Scan(&s.SlotID, &s.MembershipID, &s.TeacherName, &s.ClassGroupID,
			&s.ClassLabel, &s.SubjectID, &s.DayOfWeek, &s.PeriodNumber, &s.Room); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// coverCandidates lists the teachers who are free in the slot's period. Qualified
// (same subject) and unqualified candidates are both returned; the UI shows the
// qualified ones first, and the teaching load breaks ties.
func coverCandidates(tx *sqlx.Tx, tenantID string, slot timetableSlot, absentMembershipID string) ([]coverCandidate, error) {
	rows, err := tx.Query(
		`SELECT tm.membership_id,
		        COALESCE(NULLIF(trim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), COALESCE(u.email::text, '')),
		        tm.role,
		        COALESCE(sp.employment_status, 'TSC'),
		        COALESCE(sp.subjects, '[]'::jsonb),
		        (SELECT count(*) FROM timetable_slots load_ts
		          WHERE load_ts.tenant_id = tm.tenant_id AND load_ts.staff_membership_id = tm.membership_id),
		        NOT EXISTS (SELECT 1 FROM timetable_slots busy
		                     WHERE busy.tenant_id = tm.tenant_id
		                       AND busy.staff_membership_id = tm.membership_id
		                       AND busy.day_of_week = $3
		                       AND busy.period_number = $4)
		   FROM tenant_memberships tm
		   JOIN users u ON u.user_id = tm.user_id
		   LEFT JOIN staff_profiles sp ON sp.membership_id = tm.membership_id
		  WHERE tm.tenant_id = $1
		    AND tm.status = 'ACTIVE'
		    AND tm.role IN ('TEACHER', 'DEPUTY', 'HEAD')
		    AND tm.membership_id <> $2
		  ORDER BY tm.role, u.first_name, u.last_name`,
		tenantID, absentMembershipID, slot.DayOfWeek, slot.PeriodNumber,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	all := make([]coverCandidate, 0)
	for rows.Next() {
		var cand coverCandidate
		var subjects []byte
		if err := rows.Scan(&cand.MembershipID, &cand.Name, &cand.Role, &cand.EmploymentStatus,
			&subjects, &cand.LessonsPerWeek, &cand.Free); err != nil {
			return nil, err
		}
		cand.Subjects = scanSubjects(subjects)
		cand.Qualified = containsFold(cand.Subjects, slot.SubjectID)
		all = append(all, cand)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Free first, then qualified, then the lightest load: the deputy's ideal
	// cover is a specialist with a spare period, not the headteacher.
	sort.SliceStable(all, func(i, j int) bool {
		if all[i].Free != all[j].Free {
			return all[i].Free
		}
		if all[i].Qualified != all[j].Qualified {
			return all[i].Qualified
		}
		return all[i].LessonsPerWeek < all[j].LessonsPerWeek
	})
	return all, nil
}

func containsFold(haystack []string, needle string) bool {
	for _, item := range haystack {
		if strings.EqualFold(strings.TrimSpace(item), strings.TrimSpace(needle)) {
			return true
		}
	}
	return false
}

// AssignSubstitution is the one-tap cover decision. It refuses a teacher who is
// already teaching in that period, records the assignment, and texts the cover
// teacher the room and period (best effort: a failed SMS does not undo cover).
func (h *Handler) AssignSubstitution(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	userID := c.GetString("user_id")

	var req struct {
		AbsenceID            string `json:"absence_id" binding:"required"`
		SlotID               string `json:"slot_id" binding:"required"`
		CoveringMembershipID string `json:"covering_membership_id" binding:"required"`
		Room                 string `json:"room"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	for field, value := range map[string]string{
		"absence_id":             req.AbsenceID,
		"slot_id":                req.SlotID,
		"covering_membership_id": req.CoveringMembershipID,
	} {
		if _, err := uuid.Parse(value); err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: field, Code: "INVALID_VALUE", Message: field + " must be a uuid"},
			})
			return
		}
	}

	var absenceDate time.Time
	var absentMembershipID, absentName string
	if err := tx.QueryRow(
		`SELECT sa.absence_date, sa.staff_membership_id,
		        COALESCE(NULLIF(trim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), COALESCE(u.email::text, ''))
		   FROM staff_absences sa
		   JOIN tenant_memberships tm ON tm.membership_id = sa.staff_membership_id
		   JOIN users u ON u.user_id = tm.user_id
		  WHERE sa.tenant_id = $1 AND sa.absence_id = $2`,
		tenantID, req.AbsenceID,
	).Scan(&absenceDate, &absentMembershipID, &absentName); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			validation.NotFound(c, "Absence not found")
			return
		}
		validation.DBError(c, err)
		return
	}

	var slot timetableSlot
	if err := tx.QueryRow(
		`SELECT ts.slot_id, ts.staff_membership_id, '', ts.class_group_id,
		        COALESCE(cg.grade_id, '') || COALESCE(' ' || s.stream_name, ''),
		        subject_id, day_of_week, period_number, room
		   FROM timetable_slots ts
		   LEFT JOIN class_groups cg ON cg.class_group_id = ts.class_group_id
		   LEFT JOIN streams s ON s.stream_id = cg.stream_id
		  WHERE ts.tenant_id = $1 AND ts.slot_id = $2`,
		tenantID, req.SlotID,
	).Scan(&slot.SlotID, &slot.MembershipID, &slot.TeacherName, &slot.ClassGroupID,
		&slot.ClassLabel, &slot.SubjectID, &slot.DayOfWeek, &slot.PeriodNumber, &slot.Room); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			validation.NotFound(c, "Timetable slot not found")
			return
		}
		validation.DBError(c, err)
		return
	}
	if slot.MembershipID != absentMembershipID {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "slot_id", Code: "INVALID_STATE", Message: "that lesson belongs to a different teacher"},
		})
		return
	}
	if isoWeekday(absenceDate) != slot.DayOfWeek {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "slot_id", Code: "INVALID_STATE", Message: "that lesson is not on the absence day"},
		})
		return
	}

	var busy bool
	if err := tx.QueryRow(
		`SELECT EXISTS(SELECT 1 FROM timetable_slots
		                WHERE tenant_id = $1 AND staff_membership_id = $2
		                  AND day_of_week = $3 AND period_number = $4)`,
		tenantID, req.CoveringMembershipID, slot.DayOfWeek, slot.PeriodNumber,
	).Scan(&busy); err != nil {
		validation.DBError(c, err)
		return
	}
	if busy {
		validation.Conflict(c, "That teacher is already teaching in this period")
		return
	}

	room := strings.TrimSpace(req.Room)
	if room == "" {
		room = slot.Room
	}

	var substitutionID string
	if err := tx.QueryRow(
		`INSERT INTO substitution_assignments
		    (tenant_id, absence_id, slot_id, covering_membership_id, room, created_by)
		 VALUES ($1, $2, $3, $4, $5, NULLIF($6, '')::uuid)
		 RETURNING substitution_id`,
		tenantID, req.AbsenceID, req.SlotID, req.CoveringMembershipID, room, userID,
	).Scan(&substitutionID); err != nil {
		if isUniqueViolation(err) {
			validation.Conflict(c, "That lesson already has a cover teacher")
			return
		}
		validation.DBError(c, err)
		return
	}

	var coverName, coverPhone string
	_ = tx.QueryRow(
		`SELECT COALESCE(NULLIF(trim(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), ''),
		        COALESCE(u.phone_number, '')
		   FROM tenant_memberships tm JOIN users u ON u.user_id = tm.user_id
		  WHERE tm.tenant_id = $1 AND tm.membership_id = $2`,
		tenantID, req.CoveringMembershipID,
	).Scan(&coverName, &coverPhone)

	smsSent := false
	if h.smsService != nil && coverPhone != "" {
		message := fmt.Sprintf(
			"Cover notice: %s Period %d, %s%s. You are covering %s. Room %s.",
			slot.ClassLabel, slot.PeriodNumber, slot.SubjectID, dayName(slot.DayOfWeek), absentName, room,
		)
		if err := h.smsService.SendSMS(c.Request.Context(), coverPhone, message); err == nil {
			smsSent = true
			if _, err := tx.Exec(
				`UPDATE substitution_assignments SET sms_sent = true
				  WHERE tenant_id = $1 AND substitution_id = $2`,
				tenantID, substitutionID,
			); err != nil {
				validation.DBError(c, err)
				return
			}
		}
	}

	audit.TenantAction(tx, c, "SUBSTITUTION_ASSIGNED", "substitution_assignments", substitutionID, map[string]any{
		"absence_id":             req.AbsenceID,
		"slot_id":                req.SlotID,
		"absent_membership_id":   absentMembershipID,
		"covering_membership_id": req.CoveringMembershipID,
		"period_number":          slot.PeriodNumber,
		"room":                   room,
		"sms_sent":               smsSent,
	})

	c.JSON(http.StatusCreated, gin.H{
		"substitution_id":        substitutionID,
		"covering_membership_id": req.CoveringMembershipID,
		"covering_name":          coverName,
		"room":                   room,
		"period_number":          slot.PeriodNumber,
		"sms_sent":               smsSent,
	})
}

func dayName(day int) string {
	switch day {
	case 1:
		return "Monday"
	case 2:
		return "Tuesday"
	case 3:
		return "Wednesday"
	case 4:
		return "Thursday"
	case 5:
		return "Friday"
	default:
		return ""
	}
}

// ListSubstitutions returns the cover register for a date (default: today), with
// the absent and covering teacher names resolved for the staffroom printout.
func (h *Handler) ListSubstitutions(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	date := strings.TrimSpace(c.Query("date"))
	if date == "" {
		date = time.Now().UTC().Format("2006-01-02")
	} else if _, err := time.Parse("2006-01-02", date); err != nil {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "date", Code: "INVALID_DATE", Message: "date must be YYYY-MM-DD"},
		})
		return
	}

	rows, err := tx.Query(
		`SELECT sub.substitution_id, sub.absence_id, sub.slot_id, sub.covering_membership_id,
		        COALESCE(NULLIF(trim(COALESCE(cu.first_name, '') || ' ' || COALESCE(cu.last_name, '')), ''), ''),
		        sa.staff_membership_id,
		        COALESCE(NULLIF(trim(COALESCE(au.first_name, '') || ' ' || COALESCE(au.last_name, '')), ''), ''),
		        ts.subject_id, ts.day_of_week, ts.period_number, sub.room, sub.status, sub.sms_sent
		   FROM substitution_assignments sub
		   JOIN staff_absences sa ON sa.absence_id = sub.absence_id
		   JOIN timetable_slots ts ON ts.slot_id = sub.slot_id
		   JOIN tenant_memberships cm ON cm.membership_id = sub.covering_membership_id
		   JOIN users cu ON cu.user_id = cm.user_id
		   JOIN tenant_memberships am ON am.membership_id = sa.staff_membership_id
		   JOIN users au ON au.user_id = am.user_id
		  WHERE sub.tenant_id = $1 AND sa.absence_date = $2
		  ORDER BY ts.period_number`,
		tenantID, date,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	type substitutionRow struct {
		SubstitutionID     string `json:"substitution_id"`
		AbsenceID          string `json:"absence_id"`
		SlotID             string `json:"slot_id"`
		CoveringMembership string `json:"covering_membership_id"`
		CoveringName       string `json:"covering_name"`
		AbsentMembership   string `json:"absent_membership_id"`
		AbsentName         string `json:"absent_name"`
		SubjectID          string `json:"subject_id"`
		DayOfWeek          int    `json:"day_of_week"`
		PeriodNumber       int    `json:"period_number"`
		Room               string `json:"room"`
		Status             string `json:"status"`
		SMSSent            bool   `json:"sms_sent"`
	}
	out := make([]substitutionRow, 0)
	for rows.Next() {
		var r substitutionRow
		if err := rows.Scan(&r.SubstitutionID, &r.AbsenceID, &r.SlotID, &r.CoveringMembership,
			&r.CoveringName, &r.AbsentMembership, &r.AbsentName, &r.SubjectID,
			&r.DayOfWeek, &r.PeriodNumber, &r.Room, &r.Status, &r.SMSSent); err != nil {
			validation.DBError(c, err)
			return
		}
		out = append(out, r)
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"date": date, "substitutions": validation.List(out)})
}
