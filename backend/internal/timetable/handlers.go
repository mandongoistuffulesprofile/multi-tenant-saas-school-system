package timetable

import (
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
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
	rows, err := tx.Query(
		`SELECT period_id, tenant_id, period_num, start_time::text, end_time::text, is_break
		   FROM periods WHERE tenant_id = $1 ORDER BY period_num`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	out := make([]Period, 0)
	for rows.Next() {
		var p Period
		if err := rows.Scan(&p.PeriodID, &p.TenantID, &p.PeriodNum, &p.StartTime, &p.EndTime, &p.IsBreak); err != nil {
			validation.DBError(c, err)
			return
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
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
	rows, err := tx.Query(
		`SELECT lesson_card_id, tenant_id, subject_name,
		        staff_membership_id, class_group_id, weekly_freq, double_period,
		        preferred_room, constraints
		   FROM lesson_cards WHERE tenant_id = $1 ORDER BY subject_name`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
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
			validation.DBError(c, err)
			return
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
	if err := rows.Err(); err != nil {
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

// avoid unused import
var _ = uuid.New
var _ = sql.ErrNoRows