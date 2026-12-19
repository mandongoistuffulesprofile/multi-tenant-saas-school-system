package compliance

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// RunRetentionPolicies manually triggers one retention enforcement pass (or a
// dry-run preview when ?dry_run=true). Restricted to platform admins by route.
func (h *Handler) RunRetentionPolicies(c *gin.Context) {
	database := h.service.database
	dryRun := strings.EqualFold(c.Query("dry_run"), "true") || c.Query("dry_run") == "1"
	ctx := c.Request.Context()
	var res RetentionSweepResult
	var err error
	if dryRun {
		res, err = PreviewRetentionPolicies(ctx, database.DB.DB)
	} else {
		res, err = EnforceRetentionPolicies(ctx, database.DB.DB)
	}
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, res)
}
