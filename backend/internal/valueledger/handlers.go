package valueledger

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type Handler struct {
	service *Service
}

func NewHandler(service *Service) *Handler { return &Handler{service: service} }

func (h *Handler) GetMetrics(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	m, err := h.service.Compute(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, m)
}

// GetTrend returns the monthly revenue, expense and surplus series for the chart.
func (h *Handler) GetTrend(c *gin.Context) {
	months := 12
	if raw := c.Query("months"); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			months = parsed
		}
	}
	tenantID := c.GetString("tenant_id")
	points, err := h.service.Trend(c.Request.Context(), tenantID, months)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"months": len(points), "points": points})
}
