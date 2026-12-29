package platform

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// UpdateSubscription edits an existing subscription row by id: plan, billing
// status and auto-renew. A missing field keeps its current value.
func (h *Handler) UpdateSubscription(c *gin.Context) {
	subscriptionID := c.Param("id")
	var req struct {
		PlanID    string `json:"plan_id"`
		Status    string `json:"status"`
		AutoRenew *bool  `json:"auto_renew"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	status := strings.ToUpper(strings.TrimSpace(req.Status))

	var tenantID, oldPlan, oldStatus string
	_ = h.q(c).QueryRow(
		`SELECT s.tenant_id, COALESCE(p.plan_code, ''), COALESCE(s.status, '')
		   FROM subscriptions s JOIN plans p ON p.plan_id = s.plan_id
		  WHERE s.subscription_id = $1`, subscriptionID,
	).Scan(&tenantID, &oldPlan, &oldStatus)
	var newPlan string
	if strings.TrimSpace(req.PlanID) != "" {
		_ = h.q(c).QueryRow(`SELECT COALESCE(plan_code, '') FROM plans WHERE plan_id::text = $1`, strings.TrimSpace(req.PlanID)).Scan(&newPlan)
	}

	result, err := h.q(c).Exec(
		`UPDATE subscriptions
		    SET plan_id = COALESCE(NULLIF($2, '')::uuid, plan_id),
		        status = COALESCE(NULLIF($3, ''), status),
		        auto_renew = COALESCE($4, auto_renew),
		        updated_at = now()
		  WHERE subscription_id = $1`,
		subscriptionID, strings.TrimSpace(req.PlanID), status, req.AutoRenew)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Subscription not found")
		return
	}
	if tenantID != "" {
		nextStatus := status
		if nextStatus == "" {
			nextStatus = oldStatus
		}
		nextPlan := newPlan
		if nextPlan == "" {
			nextPlan = oldPlan
		}
		h.auditPlatform(c, tenantID, "PLATFORM_SUBSCRIPTION_CHANGED", map[string]any{
			"subscription_id": subscriptionID,
			"from_plan":       oldPlan, "to_plan": nextPlan,
			"from_status": oldStatus, "to_status": nextStatus,
		})
	}
	// Reactivating a lapsed plan has to start a new period here. Leaving the old
	// end date in place meant the sweep suspended the school again on its next
	// pass unless someone clicked Mark paid.
	if status == "ACTIVE" {
		if err := activateSubscription(h.q(c), subscriptionID); err != nil {
			validation.DBError(c, err)
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"subscription_id": subscriptionID})
}

// UpdateCurriculumVersion edits a version's label, description or start date.
// It refuses is_published = true: publishing must go through
// PublishCurriculumVersion, which first refuses a version whose learning areas
// have no mapped sub-strand. Sending true here used to skip that check.
// Unpublishing (is_published = false) stays here; it needs no mapping check.
func (h *Handler) UpdateCurriculumVersion(c *gin.Context) {
	versionID := c.Param("id")
	var req struct {
		VersionLabel  string `json:"version_label"`
		Description   string `json:"description"`
		EffectiveFrom string `json:"effective_from"`
		IsPublished   *bool  `json:"is_published"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if req.IsPublished != nil && *req.IsPublished {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "is_published", Code: "INVALID", Message: "publishing is not allowed here; POST /api/v1/platform/curriculum/versions/" + versionID + "/publish checks the learning-area mapping first"},
		})
		return
	}

	result, err := h.q(c).Exec(
		`UPDATE curriculum_versions
		    SET version_label = COALESCE(NULLIF($2, ''), version_label),
		        description = COALESCE(NULLIF($3, ''), description),
		        effective_from = COALESCE(NULLIF($4, '')::date, effective_from),
		        is_published = COALESCE($5, is_published),
		        updated_at = now()
		  WHERE version_id = $1`,
		versionID, strings.TrimSpace(req.VersionLabel), req.Description,
		req.EffectiveFrom, req.IsPublished)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	if affected, _ := result.RowsAffected(); affected == 0 {
		validation.NotFound(c, "Curriculum version not found")
		return
	}
	c.JSON(http.StatusOK, gin.H{"version_id": versionID})
}

// PingIntegration answers the operations console's "ping" button. It checks
// what the platform can actually check from here: a database round trip and
// whether any payment channel is configured. It does not call the provider,
// and the answer says so.
func (h *Handler) PingIntegration(c *gin.Context) {
	var req struct {
		Name string `json:"name" binding:"required"`
	}
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	started := time.Now()
	var one int
	err := h.q(c).QueryRow(`SELECT 1`).Scan(&one)
	latency := time.Since(started).Milliseconds()
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"name":       req.Name,
			"ok":         false,
			"status":     "unhealthy",
			"latency_ms": latency,
			"message":    "the platform database did not answer",
			"checked":    "database round trip",
		})
		return
	}

	var configured int
	_ = h.q(c).QueryRow(
		`SELECT count(*) FROM school_payment_channels WHERE status = 'ACTIVE'`).Scan(&configured)

	note := "Checked the platform database only; the provider API is not called from the API server yet."
	c.JSON(http.StatusOK, gin.H{
		"name":                req.Name,
		"ok":                  true,
		"status":              "healthy",
		"latency_ms":          latency,
		"configured_channels": configured,
		"checked":             "database round trip",
		"note":                note,
	})
}
