package events

import (
	"database/sql"
	"encoding/base64"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/auth"

	"github.com/gin-gonic/gin"
	"github.com/jmoiron/sqlx"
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

func (h *Handler) tx(c *gin.Context) *sqlx.Tx {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
	}
	return tx
}

type SchoolEvent struct {
	EventID     string `json:"event_id"`
	TenantID    string `json:"tenant_id"`
	Title       string `json:"title"`
	Description string `json:"description,omitempty"`
	EventDate   string `json:"event_date"`
	ImageURL    string `json:"image_url,omitempty"`
	CreatedBy   string `json:"created_by,omitempty"`
	CreatedAt   string `json:"created_at"`
}

type CreateEventRequest struct {
	Title       string `json:"title" binding:"required,min=1,max=200"`
	Description string `json:"description"`
	EventDate   string `json:"event_date" binding:"required"`
	ImageURL    string `json:"image_url"`
}

func (h *Handler) ListEvents(c *gin.Context) {
	tx := h.tx(c)
	if tx == nil {
		return
	}
	tenantID := c.GetString("tenant_id")
	rows, err := tx.Query(
		`SELECT event_id, tenant_id, title, description, event_date, image_url, created_by, created_at
		 FROM school_events WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY event_date DESC`,
		tenantID,
	)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	var out []SchoolEvent
	for rows.Next() {
		var e SchoolEvent
		var desc, img, createdBy sql.NullString
		if err := rows.Scan(&e.EventID, &e.TenantID, &e.Title, &desc, &e.EventDate, &img, &createdBy, &e.CreatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		e.Description = desc.String
		e.ImageURL = img.String
		e.CreatedBy = createdBy.String
		out = append(out, e)
	}
	c.JSON(http.StatusOK, validation.List(out))
}

func (h *Handler) ListPublicEvents(c *gin.Context) {
	subdomain := auth.SchoolCodeFromHost(c.Request.Host)
	if subdomain == "" {
		if fwd := c.GetHeader("X-Forwarded-Host"); fwd != "" {
			subdomain = auth.SchoolCodeFromHost(strings.TrimSpace(strings.Split(fwd, ",")[0]))
		}
	}
	if subdomain == "" {
		c.JSON(http.StatusNotFound, gin.H{"code": "SCHOOL_NOT_FOUND", "message": "School not found"})
		return
	}
	var tenantID string
	err := h.service.database.QueryRowContext(c.Request.Context(),
		`SELECT tenant_id FROM public_school_by_subdomain($1)`, subdomain).Scan(&tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	tx, err := h.service.database.BeginTxx(c.Request.Context(), nil)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.ExecContext(c.Request.Context(), `SELECT set_config('app.tenant_id', $1, true)`, tenantID); err != nil {
		validation.DBError(c, err)
		return
	}
	rows, err := tx.QueryContext(c.Request.Context(),
		`SELECT event_id, tenant_id, title, description, event_date, image_url, created_by, created_at
		 FROM school_events WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY event_date DESC`, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	defer rows.Close()
	var out []SchoolEvent
	for rows.Next() {
		var e SchoolEvent
		var desc, img, createdBy sql.NullString
		if err := rows.Scan(&e.EventID, &e.TenantID, &e.Title, &desc, &e.EventDate, &img, &createdBy, &e.CreatedAt); err != nil {
			validation.DBError(c, err)
			return
		}
		e.Description = desc.String
		e.ImageURL = img.String
		e.CreatedBy = createdBy.String
		out = append(out, e)
	}
	if err := tx.Commit(); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, validation.List(out))
}

func (h *Handler) CreateEvent(c *gin.Context) {
	tx := h.tx(c)
	if tx == nil {
		return
	}
	tenantID := c.GetString("tenant_id")
	var req CreateEventRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	parsedDate, err := time.Parse(time.RFC3339, req.EventDate)
	if err != nil {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{{Field: "event_date", Code: "INVALID_DATE", Message: "event_date must be RFC3339"}})
		return
	}
	if req.ImageURL != "" {
		if err := validateEventImage(req.ImageURL); err != nil {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{{Field: "image_url", Code: "INVALID_IMAGE", Message: err.Error()}})
			return
		}
	}
	var eventID string
	err = tx.QueryRow(
		`INSERT INTO school_events (tenant_id, title, description, event_date, image_url)
		 VALUES ($1, $2, $3, $4, $5) RETURNING event_id`,
		tenantID, req.Title, nullString(req.Description), parsedDate.UTC().Format(time.RFC3339), nullString(req.ImageURL),
	).Scan(&eventID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusCreated, gin.H{"event_id": eventID})
}

func (h *Handler) DeleteEvent(c *gin.Context) {
	tx := h.tx(c)
	if tx == nil {
		return
	}
	tenantID := c.GetString("tenant_id")
	eventID := c.Param("id")
	res, err := tx.Exec(`UPDATE school_events SET deleted_at = now() WHERE event_id = $1 AND tenant_id = $2 AND deleted_at IS NULL`, eventID, tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		c.JSON(http.StatusNotFound, gin.H{"code": "NOT_FOUND", "message": "Event not found"})
		return
	}
	c.Status(http.StatusNoContent)
}

func validateEventImage(raw string) error {
	const maxBytes = 2 * 1024 * 1024
	if !strings.HasPrefix(raw, "data:") {
		// Accept ordinary URLs; length guard only.
		if len(raw) > 2048 {
			return fmt.Errorf("image URL is too long")
		}
		return nil
	}
	parts := strings.SplitN(raw, ",", 2)
	if len(parts) != 2 {
		return fmt.Errorf("invalid data URL")
	}
	header := parts[0]
	if !strings.HasPrefix(header, "data:image/") {
		return fmt.Errorf("image must be an image type")
	}
	allowed := map[string]bool{
		"data:image/jpeg": true,
		"data:image/png":  true,
		"data:image/webp": true,
		"data:image/gif":  true,
	}
	// header may include ;base64
	baseHeader := strings.SplitN(header, ";", 2)[0]
	if !allowed[baseHeader] {
		return fmt.Errorf("image type must be jpeg, png, webp or gif")
	}
	decoded, err := base64.StdEncoding.DecodeString(parts[1])
	if err != nil {
		return fmt.Errorf("invalid base64 image")
	}
	if len(decoded) > maxBytes {
		return fmt.Errorf("image must be 2 MB or smaller")
	}
	return nil
}

func nullString(s string) any {
	if s == "" {
		return nil
	}
	return s
}