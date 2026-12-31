package timetable

import (
	"archive/zip"
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"net/http"
	"strings"
	"sort"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Handler struct {
	service *Service
}

func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

func tenantTx(c *gin.Context) (*sqlx.Tx, bool) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return nil, false
	}
	return tx, true
}

type Period struct {
	PeriodID  string `json:"period_id"`
	TenantID  string `json:"tenant_id"`
	PeriodNum int    `json:"period_num"`
	StartTime string `json:"start_time"`
	EndTime   string `json:"end_time"`
	IsBreak   bool   `json:"is_break"`
}

type CreatePeriodRequest struct {
	PeriodNum int    `json:"period_num" binding:"required,min=1,max=8"`
	StartTime string `json:"start_time" binding:"required"`
	EndTime   string `json:"end_time" binding:"required"`
	IsBreak   bool   `json:"is_break"`
}

func (h *Handler) ListPeriods(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	out, err := loadPeriods(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(out))
}

func (h *Handler) CreatePeriod(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	var req CreatePeriodRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	var periodID string
	err := tx.QueryRow(
		`INSERT INTO periods (tenant_id, period_num, start_time, end_time, is_break)
		 VALUES ($1, $2, $3::time, $4::time, $5)
		 RETURNING period_id`,
		tenantID, req.PeriodNum, req.StartTime, req.EndTime, req.IsBreak,
	).Scan(&periodID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"period_id": periodID})
}

type LessonCard struct {
	LessonCardID     string          `json:"lesson_card_id"`
	TenantID         string          `json:"tenant_id"`
	SubjectName      string          `json:"subject_name"`
	StaffMembershipID *string        `json:"staff_membership_id,omitempty"`
	ClassGroupID     *string         `json:"class_group_id,omitempty"`
	WeeklyFreq       int             `json:"weekly_freq"`
	DoublePeriod     bool            `json:"double_period"`
	PreferredRoom    string          `json:"preferred_room"`
	Constraints      json.RawMessage `json:"constraints"`
}

type CreateLessonCardRequest struct {
	SubjectName       string          `json:"subject_name" binding:"required"`
	StaffMembershipID *string         `json:"staff_membership_id"`
	ClassGroupID      *string         `json:"class_group_id"`
	WeeklyFreq        int             `json:"weekly_freq"`
	DoublePeriod      bool            `json:"double_period"`
	PreferredRoom     string          `json:"preferred_room"`
	Constraints       json.RawMessage `json:"constraints"`
}

func (h *Handler) ListLessonCards(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	out, err := loadLessonCards(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(out))
}

func (h *Handler) CreateLessonCard(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	var req CreateLessonCardRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if req.WeeklyFreq == 0 {
		req.WeeklyFreq = 1
	}
	constraints := req.Constraints
	if len(constraints) == 0 {
		constraints = json.RawMessage("{}")
	}
	var lessonCardID string
	err := tx.QueryRow(
		`INSERT INTO lesson_cards (tenant_id, subject_name, staff_membership_id,
		 class_group_id, weekly_freq, double_period, preferred_room, constraints)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		 RETURNING lesson_card_id`,
		tenantID, req.SubjectName, req.StaffMembershipID, req.ClassGroupID,
		req.WeeklyFreq, req.DoublePeriod, req.PreferredRoom, constraints,
	).Scan(&lessonCardID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"lesson_card_id": lessonCardID})
}

// ScheduledSlot is one placed lesson in the generated timetable.
type ScheduledSlot struct {
	Day              int     `json:"day"`
	DayLabel         string  `json:"day_label"`
	PeriodNum        int     `json:"period_num"`
	StartTime        string  `json:"start_time"`
	EndTime          string  `json:"end_time"`
	SubjectName      string  `json:"subject_name"`
	StaffMembershipID *string `json:"staff_membership_id,omitempty"`
	ClassGroupID     *string `json:"class_group_id,omitempty"`
	Room             string  `json:"room"`
}

func loadPeriods(tx *sqlx.Tx, tenantID string) ([]Period, error) {
	rows, err := tx.Query(
		`SELECT period_id, tenant_id, period_num, start_time::text, end_time::text, is_break
		   FROM periods WHERE tenant_id = $1 ORDER BY period_num`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Period, 0)
	for rows.Next() {
		var p Period
		if err := rows.Scan(&p.PeriodID, &p.TenantID, &p.PeriodNum, &p.StartTime, &p.EndTime, &p.IsBreak); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func loadLessonCards(tx *sqlx.Tx, tenantID string) ([]LessonCard, error) {
	rows, err := tx.Query(
		`SELECT lesson_card_id, tenant_id, subject_name,
		        staff_membership_id, class_group_id, weekly_freq, double_period,
		        preferred_room, constraints
		   FROM lesson_cards WHERE tenant_id = $1 ORDER BY subject_name`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LessonCard, 0)
	for rows.Next() {
		var lc LessonCard
		var sm, cg sql.NullString
		var constraints []byte
		if err := rows.Scan(&lc.LessonCardID, &lc.TenantID, &lc.SubjectName,
			&sm, &cg, &lc.WeeklyFreq, &lc.DoublePeriod,
			&lc.PreferredRoom, &constraints); err != nil {
			return nil, err
		}
		if sm.Valid {
			v := sm.String
			lc.StaffMembershipID = &v
		}
		if cg.Valid {
			v := cg.String
			lc.ClassGroupID = &v
		}
		if len(constraints) == 0 {
			lc.Constraints = json.RawMessage("{}")
		} else {
			lc.Constraints = json.RawMessage(constraints)
		}
		out = append(out, lc)
	}
	return out, rows.Err()
}

func periodAllowed(card LessonCard, p Period) bool {
	var cons map[string]any
	if len(card.Constraints) > 0 {
		_ = json.Unmarshal(card.Constraints, &cons)
	}
	if cons == nil {
		cons = map[string]any{}
	}
	// no labs/lessons after 2 pm
	if b, ok := cons["no_after_lunch"].(bool); ok && b {
		// start_time format HH:MM
		if len(p.StartTime) >= 5 {
			if p.StartTime[:2] >= "14" {
				return false
			}
		}
	}
	if b, ok := cons["no_after_2pm"].(bool); ok && b {
		if len(p.StartTime) >= 5 && p.StartTime[:2] >= "14" {
			return false
		}
	}
	// allowed_periods list
	if raw, ok := cons["allowed_periods"]; ok {
		allowed := map[int]bool{}
		switch v := raw.(type) {
		case []interface{}:
			for _, x := range v {
				if n, ok := x.(float64); ok {
					allowed[int(n)] = true
				}
			}
		}
		if len(allowed) > 0 && !allowed[p.PeriodNum] {
			return false
		}
	}
	// teacher available periods
	if raw, ok := cons["teacher_available_periods"]; ok {
		allowed := map[int]bool{}
		switch v := raw.(type) {
		case []interface{}:
			for _, x := range v {
				if n, ok := x.(float64); ok {
					allowed[int(n)] = true
				}
			}
		}
		if len(allowed) > 0 && !allowed[p.PeriodNum] {
			return false
		}
	}
	return true
}

type UnplacedItem struct {
	SubjectName       string  `json:"subject_name"`
	Reason            string  `json:"reason"`
	StaffMembershipID *string `json:"staff_membership_id,omitempty"`
	ClassGroupID      *string `json:"class_group_id,omitempty"`
}

func generateSchedule(periods []Period, cards []LessonCard, days int, unavailable map[string]bool) ([]ScheduledSlot, []UnplacedItem) {
	if days < 1 || days > 7 {
		days = 5
	}
	allLabels := []string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}
	dayLabels := allLabels[:days]
	teaching := make([]Period, 0)
	for _, p := range periods {
		if !p.IsBreak {
			teaching = append(teaching, p)
		}
	}
	// sort by period number
	sortPeriods(teaching)

	// sort cards by weekly freq desc
	sortedCards := append([]LessonCard(nil), cards...)
	sort.Slice(sortedCards, func(i, j int) bool {
		if sortedCards[i].WeeklyFreq != sortedCards[j].WeeklyFreq {
			return sortedCards[i].WeeklyFreq > sortedCards[j].WeeklyFreq
		}
		return sortedCards[i].DoublePeriod && !sortedCards[j].DoublePeriod
	})

	teacherBusy := map[string]map[int]map[int]bool{}
	classBusy := map[string]map[int]map[int]bool{}
	ensure := func(m map[string]map[int]map[int]bool, key string) {
		if m[key] == nil {
			m[key] = map[int]map[int]bool{}
		}
		for d := 0; d < days; d++ {
			if m[key][d] == nil {
				m[key][d] = map[int]bool{}
			}
		}
	}

	var schedule []ScheduledSlot
	var unplaced []UnplacedItem

	for _, card := range sortedCards {
		remaining := card.WeeklyFreq
		if remaining < 1 {
			remaining = 1
		}
		attempts := 0
		for remaining > 0 && attempts < 50 {
			attempts++
			placed := false
		outer:
			for d := 0; d < days; d++ {
				for pi := 0; pi < len(teaching); pi++ {
					p := teaching[pi]
					// Constraint toggles.
					if !periodAllowed(card, p) {
						continue
					}
					if card.DoublePeriod {
						if pi+1 >= len(teaching) {
							continue
						}
						p2 := teaching[pi+1]
						if p2.PeriodNum != p.PeriodNum+1 {
							continue
						}
						if !periodAllowed(card, p2) {
							continue
						}
						if card.StaffMembershipID != nil {
							if unavailable[*card.StaffMembershipID+"|"+strconv.Itoa(d)+"|"+strconv.Itoa(p.PeriodNum)] || unavailable[*card.StaffMembershipID+"|"+strconv.Itoa(d)+"|"+strconv.Itoa(p2.PeriodNum)] {
								continue
							}
						}
						// conflict checks for both periods
						ok := true
						if card.StaffMembershipID != nil {
							ensure(teacherBusy, *card.StaffMembershipID)
							if teacherBusy[*card.StaffMembershipID][d][p.PeriodNum] || teacherBusy[*card.StaffMembershipID][d][p2.PeriodNum] {
								ok = false
							}
						}
						if ok && card.ClassGroupID != nil {
							ensure(classBusy, *card.ClassGroupID)
							if classBusy[*card.ClassGroupID][d][p.PeriodNum] || classBusy[*card.ClassGroupID][d][p2.PeriodNum] {
								ok = false
							}
						}
						if !ok {
							continue
						}
						// place
						if card.StaffMembershipID != nil {
							teacherBusy[*card.StaffMembershipID][d][p.PeriodNum] = true
							teacherBusy[*card.StaffMembershipID][d][p2.PeriodNum] = true
						}
						if card.ClassGroupID != nil {
							classBusy[*card.ClassGroupID][d][p.PeriodNum] = true
							classBusy[*card.ClassGroupID][d][p2.PeriodNum] = true
						}
						room := card.PreferredRoom
						schedule = append(schedule, ScheduledSlot{
							Day: d, DayLabel: dayLabels[d], PeriodNum: p.PeriodNum,
							StartTime: p.StartTime, EndTime: p.EndTime,
							SubjectName: card.SubjectName,
							StaffMembershipID: card.StaffMembershipID,
							ClassGroupID: card.ClassGroupID, Room: room,
						})
						schedule = append(schedule, ScheduledSlot{
							Day: d, DayLabel: dayLabels[d], PeriodNum: p2.PeriodNum,
							StartTime: p2.StartTime, EndTime: p2.EndTime,
							SubjectName: card.SubjectName,
							StaffMembershipID: card.StaffMembershipID,
							ClassGroupID: card.ClassGroupID, Room: room,
						})
						remaining--
						placed = true
						break outer
					} else {
						if card.StaffMembershipID != nil {
							if unavailable[*card.StaffMembershipID+"|"+strconv.Itoa(d)+"|"+strconv.Itoa(p.PeriodNum)] {
								continue
							}
						}
						ok := true
						if card.StaffMembershipID != nil {
							ensure(teacherBusy, *card.StaffMembershipID)
							if teacherBusy[*card.StaffMembershipID][d][p.PeriodNum] {
								ok = false
							}
						}
						if ok && card.ClassGroupID != nil {
							ensure(classBusy, *card.ClassGroupID)
							if classBusy[*card.ClassGroupID][d][p.PeriodNum] {
								ok = false
							}
						}
						if !ok {
							continue
						}
						if card.StaffMembershipID != nil {
							teacherBusy[*card.StaffMembershipID][d][p.PeriodNum] = true
						}
						if card.ClassGroupID != nil {
							classBusy[*card.ClassGroupID][d][p.PeriodNum] = true
						}
						room := card.PreferredRoom
						schedule = append(schedule, ScheduledSlot{
							Day: d, DayLabel: dayLabels[d], PeriodNum: p.PeriodNum,
							StartTime: p.StartTime, EndTime: p.EndTime,
							SubjectName: card.SubjectName,
							StaffMembershipID: card.StaffMembershipID,
							ClassGroupID: card.ClassGroupID, Room: room,
						})
						remaining--
						placed = true
						break outer
					}
				}
			}
			if !placed {
				break
			}
		}
		for i := 0; i < remaining; i++ {
			unplaced = append(unplaced, UnplacedItem{
				SubjectName:       card.SubjectName,
				Reason:            "No available slot",
				StaffMembershipID: card.StaffMembershipID,
				ClassGroupID:      card.ClassGroupID,
			})
		}
	}

	return schedule, unplaced
}

type TeacherAvailability struct {
	TenantID          string `db:"tenant_id" json:"tenant_id"`
	StaffMembershipID string `db:"staff_membership_id" json:"staff_membership_id"`
	DayOfWeek         int    `db:"day_of_week" json:"day_of_week"`
	PeriodID          string `db:"period_id" json:"period_id"`
	Available         bool   `db:"available" json:"available"`
}

type SetTeacherAvailabilityRequest struct {
	StaffMembershipID string `json:"staff_membership_id" binding:"required"`
	DayOfWeek         int    `json:"day_of_week" binding:"required"`
	PeriodID           string `json:"period_id" binding:"required"`
	Available         bool   `json:"available"`
}

func (h *Handler) ListTeacherAvailability(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	staffID := c.Query("staff_membership_id")
	query := `SELECT tenant_id, staff_membership_id, day_of_week, period_id, available
		FROM teacher_availability WHERE tenant_id=$1`
	args := []interface{}{tenantID}
	if staffID != "" {
		query += ` AND staff_membership_id=$2`
		args = append(args, staffID)
	}
	var rows []TeacherAvailability
	if err := tx.Select(&rows, query, args...); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(rows))
}

func (h *Handler) SetTeacherAvailability(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	var req SetTeacherAvailabilityRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	_, err := tx.Exec(
		`INSERT INTO teacher_availability (tenant_id, staff_membership_id, day_of_week, period_id, available)
		 VALUES ($1,$2,$3,$4,$5)
		 ON CONFLICT (tenant_id, staff_membership_id, day_of_week, period_id)
		 DO UPDATE SET available=$5, updated_at=NOW()`,
		tenantID, req.StaffMembershipID, req.DayOfWeek, req.PeriodID, req.Available,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"updated": true})
}

func loadTeacherUnavailability(tx *sqlx.Tx, tenantID string, periods []Period) map[string]bool {
	periodNumByID := map[string]int{}
	for _, p := range periods {
		periodNumByID[p.PeriodID] = p.PeriodNum
	}
	var rows []TeacherAvailability
	_ = tx.Select(&rows, `SELECT tenant_id, staff_membership_id, day_of_week, period_id, available FROM teacher_availability WHERE tenant_id=$1 AND available=FALSE`, tenantID)
	out := map[string]bool{}
	for _, r := range rows {
		if pn, ok := periodNumByID[r.PeriodID]; ok {
			out[r.StaffMembershipID+"|"+strconv.Itoa(r.DayOfWeek)+"|"+strconv.Itoa(pn)] = true
		}
	}
	return out
}

func sortPeriods(periods []Period) {
	sort.Slice(periods, func(i, j int) bool { return periods[i].PeriodNum < periods[j].PeriodNum })
}

func (h *Handler) GenerateTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	periods, err := loadPeriods(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	cards, err := loadLessonCards(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	unavail := loadTeacherUnavailability(tx, tenantID, periods)
	schedule, unplaced := generateSchedule(periods, cards, func() int { d := 5; if raw := c.Query("days"); raw != "" { _, _ = fmt.Sscanf(raw, "%d", &d) }; return d }(), unavail)
	c.JSON(http.StatusOK, gin.H{
		"periods":          periods,
		"schedule":         schedule,
		"unplaced":         len(unplaced),
		"unplaced_details": unplaced,
	})
}

func (h *Handler) ExportTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	periods, err := loadPeriods(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	cards, err := loadLessonCards(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	unavail := loadTeacherUnavailability(tx, tenantID, periods)
	schedule, _ := generateSchedule(periods, cards, func() int { d := 5; if raw := c.Query("days"); raw != "" { _, _ = fmt.Sscanf(raw, "%d", &d) }; return d }(), unavail)
	var schoolName, primaryColor string
	_ = tx.QueryRow(`SELECT COALESCE(school_name, ''), COALESCE(primary_color, '#16283A') FROM schools WHERE tenant_id = $1`, tenantID).Scan(&schoolName, &primaryColor)
	pdf := TimetablePDF{SchoolName: schoolName, PrimaryColor: primaryColor, Schedule: schedule, Periods: periods}
	c.Header("Content-Type", "application/pdf")
	c.Header("Content-Disposition", `inline; filename="timetable.pdf"`)
	c.Header("Cache-Control", "private, no-store")
	c.Data(http.StatusOK, "application/pdf", pdf.Render())
}

// GeneratedTimetable is a saved generated schedule.
type GeneratedTimetable struct {
	TimetableID string          `json:"timetable_id"`
	TenantID    string          `json:"tenant_id"`
	Name        string          `json:"name"`
	Schedule    json.RawMessage `json:"schedule"`
	CreatedAt   string          `json:"created_at"`
	UpdatedAt   string          `json:"updated_at"`
}

type CreateGeneratedTimetableRequest struct {
	Name     string          `json:"name"`
	Schedule json.RawMessage `json:"schedule" binding:"required"`
}

func (h *Handler) ListGeneratedTimetables(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(
		`SELECT timetable_id, tenant_id, name, schedule, created_at::text, updated_at::text
		   FROM generated_timetables WHERE tenant_id = $1 ORDER BY created_at DESC`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	out := make([]GeneratedTimetable, 0)
	for rows.Next() {
		var g GeneratedTimetable
		var sched []byte
		if err := rows.Scan(&g.TimetableID, &g.TenantID, &g.Name, &sched, &g.CreatedAt, &g.UpdatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		if len(sched) == 0 {
			g.Schedule = json.RawMessage("[]")
		} else {
			g.Schedule = json.RawMessage(sched)
		}
		out = append(out, g)
	}
	if err := rows.Err(); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(out))
}

func (h *Handler) CreateGeneratedTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	var req CreateGeneratedTimetableRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if len(req.Schedule) == 0 {
		req.Schedule = json.RawMessage("[]")
	}
	name := req.Name
	if name == "" {
		name = "Timetable"
	}
	var id string
	err := tx.QueryRow(
		`INSERT INTO generated_timetables (tenant_id, name, schedule)
		 VALUES ($1, $2, $3) RETURNING timetable_id`,
		tenantID, name, req.Schedule,
	).Scan(&id)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"timetable_id": id})
}

func (h *Handler) GetGeneratedTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	id := c.Param("id")
	var g GeneratedTimetable
	var sched []byte
	err := tx.QueryRow(
		`SELECT timetable_id, tenant_id, name, schedule, created_at::text, updated_at::text
		   FROM generated_timetables WHERE tenant_id = $1 AND timetable_id = $2`,
		tenantID, id,
	).Scan(&g.TimetableID, &g.TenantID, &g.Name, &sched, &g.CreatedAt, &g.UpdatedAt)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"code": "NOT_FOUND", "message": "Timetable not found"})
		return
	}
	if len(sched) == 0 {
		g.Schedule = json.RawMessage("[]")
	} else {
		g.Schedule = json.RawMessage(sched)
	}
	c.JSON(http.StatusOK, g)
}

type UpdateGeneratedTimetableRequest struct {
	Name     string          `json:"name"`
	Schedule json.RawMessage `json:"schedule"`
}

func (h *Handler) UpdateGeneratedTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	id := c.Param("id")
	var req UpdateGeneratedTimetableRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if len(req.Schedule) == 0 {
		req.Schedule = json.RawMessage("[]")
	}
	name := req.Name
	if name == "" {
		// keep existing name
		_ = tx.QueryRow(`SELECT name FROM generated_timetables WHERE tenant_id=$1 AND timetable_id=$2`, tenantID, id).Scan(&name)
		if name == "" {
			name = "Timetable"
		}
	}
	res, err := tx.Exec(
		`UPDATE generated_timetables SET name=$3, schedule=$4, updated_at=NOW()
		   WHERE tenant_id=$1 AND timetable_id=$2`,
		tenantID, id, name, req.Schedule,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"code": "NOT_FOUND", "message": "Timetable not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"updated": true})
}

func (h *Handler) DeleteGeneratedTimetable(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	id := c.Param("id")
	res, err := tx.Exec(
		`DELETE FROM generated_timetables WHERE tenant_id = $1 AND timetable_id = $2`,
		tenantID, id,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"code": "NOT_FOUND", "message": "Timetable not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

func (h *Handler) ExportTimetableCSV(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	periods, err := loadPeriods(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	cards, err := loadLessonCards(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	unavail := loadTeacherUnavailability(tx, tenantID, periods)
	schedule, _ := generateSchedule(periods, cards, func() int { d := 5; if raw := c.Query("days"); raw != "" { _, _ = fmt.Sscanf(raw, "%d", &d) }; return d }(), unavail)
	var b strings.Builder
	b.WriteString("Day,Period,Start,End,Subject,Room\n")
	for _, s := range schedule {
		fmt.Fprintf(&b, "%s,%d,%s,%s,%s,%s\n", s.DayLabel, s.PeriodNum, s.StartTime, s.EndTime, csvEscape(s.SubjectName), csvEscape(s.Room))
	}
	c.Header("Content-Type", "text/csv")
	c.Header("Content-Disposition", `attachment; filename="timetable.csv"`)
	c.String(http.StatusOK, b.String())
}

func (h *Handler) ExportTimetableXLSX(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	periods, err := loadPeriods(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	cards, err := loadLessonCards(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	unavail := loadTeacherUnavailability(tx, tenantID, periods)
	schedule, _ := generateSchedule(periods, cards, func() int { d := 5; if raw := c.Query("days"); raw != "" { _, _ = fmt.Sscanf(raw, "%d", &d) }; return d }(), unavail)

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	write := func(name, content string) {
		w, _ := zw.Create(name)
		_, _ = w.Write([]byte(content))
	}
	write("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`)
	write("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
	write("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Timetable" sheetId="1" r:id="rId1"/></sheets></workbook>`)
	write("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`)

	escape := func(s string) string {
		s = strings.ReplaceAll(s, "&", "&amp;")
		s = strings.ReplaceAll(s, "<", "&lt;")
		s = strings.ReplaceAll(s, ">", "&gt;")
		return s
	}
	var rows strings.Builder
	rows.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`)
	writeRow := func(vals []string) {
		rows.WriteString("<row>")
		for _, v := range vals {
			rows.WriteString(`<c t="inlineStr"><is><t>` + escape(v) + `</t></is></c>`)
		}
		rows.WriteString("</row>")
	}
	writeRow([]string{"Day", "Period", "Start", "End", "Subject", "Room"})
	for _, s := range schedule {
		writeRow([]string{s.DayLabel, fmt.Sprintf("%d", s.PeriodNum), s.StartTime, s.EndTime, s.SubjectName, s.Room})
	}
	rows.WriteString(`</sheetData></worksheet>`)
	write("xl/worksheets/sheet1.xml", rows.String())
	_ = zw.Close()

	c.Header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	c.Header("Content-Disposition", `attachment; filename="timetable.xlsx"`)
	c.Data(http.StatusOK, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buf.Bytes())
}

func (h *Handler) ExportTimetableICS(c *gin.Context) {
	tx, ok := tenantTx(c)
	if !ok {
		return
	}
	tenantID := c.GetString("tenant_id")
	periods, err := loadPeriods(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	cards, err := loadLessonCards(tx, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	unavail := loadTeacherUnavailability(tx, tenantID, periods)
	schedule, _ := generateSchedule(periods, cards, func() int { d := 5; if raw := c.Query("days"); raw != "" { _, _ = fmt.Sscanf(raw, "%d", &d) }; return d }(), unavail)
	// base Monday
	base := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	var b strings.Builder
	b.WriteString("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Termly//Timetable//EN\r\n")
	for i, s := range schedule {
		dayOffset := s.Day
		// parse start/end times
		startH, startM := parseTime(s.StartTime)
		endH, endM := parseTime(s.EndTime)
		start := base.AddDate(0, 0, dayOffset).Add(time.Duration(startH)*time.Hour + time.Duration(startM)*time.Minute)
		end := base.AddDate(0, 0, dayOffset).Add(time.Duration(endH)*time.Hour + time.Duration(endM)*time.Minute)
		b.WriteString("BEGIN:VEVENT\r\n")
		fmt.Fprintf(&b, "UID:%d@termly\r\n", i)
		fmt.Fprintf(&b, "DTSTART:%s\r\n", start.UTC().Format("20060102T150405Z"))
		fmt.Fprintf(&b, "DTEND:%s\r\n", end.UTC().Format("20060102T150405Z"))
		fmt.Fprintf(&b, "SUMMARY:%s\r\n", icsEscape(s.SubjectName))
		b.WriteString("END:VEVENT\r\n")
	}
	b.WriteString("END:VCALENDAR\r\n")
	c.Header("Content-Type", "text/calendar")
	c.Header("Content-Disposition", `attachment; filename="timetable.ics"`)
	c.String(http.StatusOK, b.String())
}

func csvEscape(v string) string {
	if strings.ContainsAny(v, ",\"\n") {
		return "\"" + strings.ReplaceAll(v, "\"", "\"\"") + "\""
	}
	return v
}

func parseTime(v string) (int, int) {
	if len(v) < 5 {
		return 0, 0
	}
	var h, m int
	_, _ = fmt.Sscanf(v, "%d:%d", &h, &m)
	return h, m
}

func icsEscape(v string) string {
	v = strings.ReplaceAll(v, "\\", "\\\\")
	v = strings.ReplaceAll(v, ";", "\\;")
	v = strings.ReplaceAll(v, ",", "\\,")
	v = strings.ReplaceAll(v, "\n", "\\n")
	return v
}

var _ = sql.ErrNoRows