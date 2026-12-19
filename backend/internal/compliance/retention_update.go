package compliance

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// UpdateRetentionPolicy edits one retention rule by id. The SPA sends the new
// days, action and active flag; a zero or negative day count is refused the
// same way the create path refuses it.
func (h *Handler) UpdateRetentionPolicy(c *gin.Context) {
	tx := h.tx(c)
	if tx == nil {
		return
	}
	policyID := c.Param("id")
	var req struct {
		RetentionDays        int    `json:"retention_days"`
		ActionAfterRetention string `json:"action_after_retention"`
		IsActive             *bool  `json:"is_active"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if req.RetentionDays <= 0 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "retention_days", Code: "OUT_OF_RANGE", Message: "'retention_days' must be greater than zero"},
		})
		return
	}
	if a := strings.ToUpper(strings.TrimSpace(req.ActionAfterRetention)); a != "" {
		if a != "DELETE" && a != "ARCHIVE" && a != "ANONYMIZE" {
			validation.BadRequest(c, "Invalid request", []validation.FieldError{
				{Field: "action_after_retention", Code: "INVALID", Message: "'action_after_retention' must be DELETE, ARCHIVE or ANONYMIZE"},
			})
			return
		}
	}
	tenantID := c.GetString("tenant_id")

	result, err := tx.Exec(
		`UPDATE retention_policies
		    SET retention_days = $3,
		        action_after_retention = COALESCE(NULLIF($4, ''), action_after_retention),
		        is_active = COALESCE($5, is_active),
		        updated_at = now()
		  WHERE policy_id = $1 AND tenant_id = $2`,
		policyID, tenantID, req.RetentionDays, req.ActionAfterRetention, req.IsActive)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Retention policy not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"policy_id": policyID})
}
