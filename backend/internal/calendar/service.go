package calendar

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/audit"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/db"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Service struct {
	database *db.DB
}

func NewService(database *db.DB) *Service {
	return &Service{database: database}
}

type Handler struct {
	service *Service
}

func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

// AcademicYear
type AcademicYear struct {
	YearID    string `json:"year_id"`
	TenantID  string `json:"tenant_id"`
	YearLabel string `json:"year_label"`
	StartDate string `json:"start_date"`
	EndDate   string `json:"end_date"`
	IsCurrent bool   `json:"is_current"`
}

func (h *Handler) ListAcademicYears(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(
		`SELECT year_id, tenant_id, year_label, start_date, end_date, is_current
		 FROM academic_years WHERE tenant_id = $1 ORDER BY year_label`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	var years []AcademicYear
	for rows.Next() {
		var y AcademicYear
		if err := rows.Scan(&y.YearID, &y.TenantID, &y.YearLabel, &y.StartDate, &y.EndDate, &y.IsCurrent); err != nil {
			validation.DBError(c, err)
			return
		}
		years = append(years, y)
	}
	c.JSON(http.StatusOK, validation.List(years))
}

func (h *Handler) CreateAcademicYear(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	type CreateRequest struct {
		YearLabel string `json:"year_label" binding:"required"`
		StartDate string `json:"start_date" binding:"required"`
		EndDate   string `json:"end_date" binding:"required"`
		IsCurrent bool   `json:"is_current"`
	}
	var req CreateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	tenantID := c.GetString("tenant_id")
	var yearID string
	err := tx.QueryRow(
		`INSERT INTO academic_years (tenant_id, year_label, start_date, end_date, is_current)
		 VALUES ($1, $2, $3, $4, $5) RETURNING year_id`,
		tenantID, req.YearLabel, req.StartDate, req.EndDate, req.IsCurrent,
	).Scan(&yearID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"year_id": yearID})
}

// Term
type Term struct {
	TermID       string `json:"term_id"`
	TenantID     string `json:"tenant_id"`
	YearID       string `json:"year_id"`
	TermNumber   int    `json:"term_number"`
	TermLabel    string `json:"term_label"`
	StartDate    string `json:"start_date"`
	EndDate      string `json:"end_date"`
	MidtermStart string `json:"midterm_start"`
	MidtermEnd   string `json:"midterm_end"`
	IsCurrent    bool   `json:"is_current"`
}

func (h *Handler) ListTerms(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	yearID := c.Query("year_id")

	query := `SELECT term_id, tenant_id, year_id, term_number, term_label, start_date, end_date,
			midterm_start, midterm_end, is_current
		 FROM terms WHERE tenant_id = $1`
	args := []interface{}{tenantID}
	if yearID != "" {
		query += ` AND year_id = $2`
		args = append(args, yearID)
	}
	query += ` ORDER BY term_number`

	rows, err := tx.Query(query, args...)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	terms := make([]Term, 0)
	for rows.Next() {
		var t Term
		var midtermStart, midtermEnd sql.NullString
		if err := rows.Scan(&t.TermID, &t.TenantID, &t.YearID, &t.TermNumber, &t.TermLabel,
			&t.StartDate, &t.EndDate, &midtermStart, &midtermEnd, &t.IsCurrent); err != nil {
			validation.DBError(c, err)
			return
		}
		t.MidtermStart = midtermStart.String
		t.MidtermEnd = midtermEnd.String
		terms = append(terms, t)
	}
	c.JSON(http.StatusOK, validation.List(terms))
}

func (h *Handler) CreateTerm(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	type CreateRequest struct {
		YearID       string `json:"year_id" binding:"required"`
		TermNumber   int    `json:"term_number" binding:"required"`
		TermLabel    string `json:"term_label" binding:"required"`
		StartDate    string `json:"start_date" binding:"required"`
		EndDate      string `json:"end_date" binding:"required"`
		MidtermStart string `json:"midterm_start"`
		MidtermEnd   string `json:"midterm_end"`
		IsCurrent    bool   `json:"is_current"`
	}
	var req CreateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	tenantID := c.GetString("tenant_id")
	var termID string
	err := tx.QueryRow(
		`INSERT INTO terms (tenant_id, year_id, term_number, term_label, start_date, end_date,
			midterm_start, midterm_end, is_current)
		 VALUES ($1, $2, $3, $4, $5, $6, NULLIF($7, '')::date, NULLIF($8, '')::date, $9) RETURNING term_id`,
		tenantID, req.YearID, req.TermNumber, req.TermLabel, req.StartDate, req.EndDate,
		req.MidtermStart, req.MidtermEnd, req.IsCurrent,
	).Scan(&termID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"term_id": termID})
}

// ExamWindow
type ExamWindow struct {
	WindowID    string `json:"window_id"`
	TenantID    string `json:"tenant_id"`
	ExamType    string `json:"exam_type"`
	WindowLabel string `json:"window_label"`
	StartDate   string `json:"start_date"`
	EndDate     string `json:"end_date"`
}

func (h *Handler) ListExamWindows(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(
		`SELECT window_id, tenant_id, exam_type, window_label, start_date, end_date
		 FROM exam_windows WHERE tenant_id = $1 ORDER BY start_date`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()

	var windows []ExamWindow
	for rows.Next() {
		var w ExamWindow
		if err := rows.Scan(&w.WindowID, &w.TenantID, &w.ExamType, &w.WindowLabel, &w.StartDate, &w.EndDate); err != nil {
			validation.DBError(c, err)
			return
		}
		windows = append(windows, w)
	}
	c.JSON(http.StatusOK, validation.List(windows))
}

func (h *Handler) CreateExamWindow(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	type CreateRequest struct {
		ExamType    string `json:"exam_type" binding:"required"`
		WindowLabel string `json:"window_label" binding:"required"`
		StartDate   string `json:"start_date" binding:"required"`
		EndDate     string `json:"end_date" binding:"required"`
	}
	var req CreateRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	tenantID := c.GetString("tenant_id")
	var windowID string
	err := tx.QueryRow(
		`INSERT INTO exam_windows (tenant_id, exam_type, window_label, start_date, end_date)
		 VALUES ($1, $2, $3, $4, $5) RETURNING window_id`,
		tenantID, req.ExamType, req.WindowLabel, req.StartDate, req.EndDate,
	).Scan(&windowID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"window_id": windowID})
}

// UpdateAcademicYear corrects an existing year in place.
//
// Terms, and therefore marks, hang off the year, so a year is corrected rather
// than deleted and recreated: a new row would orphan the terms beneath it. The
// before/after values are written to audit_events.
func (h *Handler) UpdateAcademicYear(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	yearID := c.Param("year_id")
	if _, err := uuid.Parse(yearID); err != nil {
		validation.NotFound(c, "Academic year not found")
		return
	}

	var req UpdateYearRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if req.empty() {
		validation.BadRequest(c, "No fields to update", nil)
		return
	}

	var existing AcademicYear
	err := tx.QueryRow(
		`SELECT year_id, tenant_id, year_label, start_date::text, end_date::text, is_current
		 FROM academic_years WHERE year_id = $1::uuid AND tenant_id = $2 FOR UPDATE`,
		yearID, tenantID,
	).Scan(&existing.YearID, &existing.TenantID, &existing.YearLabel,
		&existing.StartDate, &existing.EndDate, &existing.IsCurrent)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Academic year not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}

	updated := mergeAcademicYear(existing, req)
	if errs := validateAcademicYear(updated); len(errs) > 0 {
		validation.BadRequest(c, "Check the year details", errs)
		return
	}

	oldValues, newValues := changedYearFields(existing, updated)
	if len(newValues) == 0 {
		// Nothing differs; do not write a no-op audit row that implies a change.
		c.JSON(http.StatusOK, updated)
		return
	}

	if _, err := tx.Exec(
		`UPDATE academic_years
		 SET year_label = $3, start_date = $4::date, end_date = $5::date, is_current = $6
		 WHERE year_id = $1::uuid AND tenant_id = $2`,
		yearID, tenantID, updated.YearLabel, updated.StartDate, updated.EndDate, updated.IsCurrent,
	); err != nil {
		validation.DBError(c, err)
		return
	}
	audit.TenantChange(tx, c, "ACADEMIC_YEAR_UPDATED", "academic_years", yearID, oldValues, newValues)

	c.JSON(http.StatusOK, updated)
}

// UpdateTerm corrects a term in place.
//
// Marks, assessment events and report cards reference term_id. Recreating a
// term would leave those records pointing at a deleted row, so the correction
// keeps the identifier and records what changed in audit_events.
func (h *Handler) UpdateTerm(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	termID := c.Param("term_id")
	if _, err := uuid.Parse(termID); err != nil {
		validation.NotFound(c, "Term not found")
		return
	}

	var req UpdateTermRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if req.empty() {
		validation.BadRequest(c, "No fields to update", nil)
		return
	}

	var existing Term
	var midtermStart, midtermEnd sql.NullString
	err := tx.QueryRow(
		`SELECT term_id, tenant_id, year_id, term_number, term_label, start_date::text,
			end_date::text, midterm_start::text, midterm_end::text, is_current
		 FROM terms WHERE term_id = $1::uuid AND tenant_id = $2 FOR UPDATE`,
		termID, tenantID,
	).Scan(&existing.TermID, &existing.TenantID, &existing.YearID, &existing.TermNumber,
		&existing.TermLabel, &existing.StartDate, &existing.EndDate, &midtermStart, &midtermEnd,
		&existing.IsCurrent)
	if errors.Is(err, sql.ErrNoRows) {
		validation.NotFound(c, "Term not found")
		return
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	existing.MidtermStart = midtermStart.String
	existing.MidtermEnd = midtermEnd.String

	updated := mergeTerm(existing, req)
	if errs := validateTerm(updated); len(errs) > 0 {
		validation.BadRequest(c, "Check the term details", errs)
		return
	}

	// Moving a term to another year is allowed, but only to a year this school
	// actually owns. Without this the foreign key could accept another tenant's
	// year id.
	if updated.YearID != existing.YearID {
		if _, err := uuid.Parse(updated.YearID); err != nil {
			validation.BadRequest(c, "Check the term details", []validation.FieldError{
				fieldError("year_id", "INVALID", "Select a valid academic year."),
			})
			return
		}
		var exists int
		if err := tx.QueryRow(
			`SELECT COUNT(*) FROM academic_years WHERE year_id = $1::uuid AND tenant_id = $2`,
			updated.YearID, tenantID,
		).Scan(&exists); err != nil {
			validation.DBError(c, err)
			return
		}
		if exists == 0 {
			validation.BadRequest(c, "Check the term details", []validation.FieldError{
				fieldError("year_id", "NOT_FOUND", "That academic year does not belong to this school."),
			})
			return
		}
	}

	oldValues, newValues := changedTermFields(existing, updated)
	if len(newValues) == 0 {
		c.JSON(http.StatusOK, updated)
		return
	}

	if _, err := tx.Exec(
		`UPDATE terms
		 SET year_id = $3::uuid, term_number = $4, term_label = $5,
		     start_date = $6::date, end_date = $7::date,
		     midterm_start = NULLIF($8, '')::date, midterm_end = NULLIF($9, '')::date,
		     is_current = $10
		 WHERE term_id = $1::uuid AND tenant_id = $2`,
		termID, tenantID, updated.YearID, updated.TermNumber, updated.TermLabel,
		updated.StartDate, updated.EndDate, updated.MidtermStart, updated.MidtermEnd,
		updated.IsCurrent,
	); err != nil {
		validation.DBError(c, err)
		return
	}
	audit.TenantChange(tx, c, "TERM_UPDATED", "terms", termID, oldValues, newValues)

	c.JSON(http.StatusOK, updated)
}

var _ = http.StatusOK
