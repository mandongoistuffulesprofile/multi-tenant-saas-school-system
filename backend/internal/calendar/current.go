package calendar

import (
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// SetCurrentAcademicYear makes one academic year the active year for the
// school. The flag is cleared on every other year in the same statement, so
// the school can never have two current years.
func (h *Handler) SetCurrentAcademicYear(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	yearID := c.Param("id")

	var exists bool
	if err := tx.QueryRow(
		`SELECT EXISTS (SELECT 1 FROM academic_years WHERE tenant_id = $1 AND year_id = $2)`,
		tenantID, yearID).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Academic year not found")
		return
	}
	if _, err := tx.Exec(
		`UPDATE academic_years SET is_current = (year_id = $2) WHERE tenant_id = $1`,
		tenantID, yearID); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"year_id": yearID, "is_current": true})
}

// SetCurrentTerm makes one term the active term for the school and clears the
// flag on the other terms.
func (h *Handler) SetCurrentTerm(c *gin.Context) {
	tx := middleware.TxFromGin(c)
	if tx == nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "no tenant transaction"})
		return
	}
	tenantID := c.GetString("tenant_id")
	termID := c.Param("id")

	var exists bool
	if err := tx.QueryRow(
		`SELECT EXISTS (SELECT 1 FROM terms WHERE tenant_id = $1 AND term_id = $2)`,
		tenantID, termID).Scan(&exists); err != nil {
		validation.DBError(c, err)
		return
	}
	if !exists {
		validation.NotFound(c, "Term not found")
		return
	}
	if _, err := tx.Exec(
		`UPDATE terms SET is_current = (term_id = $2) WHERE tenant_id = $1`,
		tenantID, termID); err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"term_id": termID, "is_current": true})
}
