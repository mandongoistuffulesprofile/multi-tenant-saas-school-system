package events

import (
	"database/sql"
	"net/http"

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
		 FROM school_events WHERE tenant_id = $1 ORDER BY event_date DESC`,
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
	var eventID string
	err := tx.QueryRow(
		`INSERT INTO school_events (tenant_id, title, description, event_date, image_url)
		 VALUES ($1, $2, $3, $4, $5) RETURNING event_id`,
		tenantID, req.Title, nullString(req.Description), req.EventDate, nullString(req.ImageURL),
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
	res, err := tx.Exec(`DELETE FROM school_events WHERE event_id = $1 AND tenant_id = $2`, eventID, tenantID)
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

func nullString(s string) any {
	if s == "" {
		return nil
	}
	return s
}