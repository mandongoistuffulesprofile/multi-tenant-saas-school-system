package middleware

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// Plan feature keys stored in plans.features. Only the keys that map to real
// server routes are enforced here; sales-only keys (for example board_pack)
// stay descriptive until a matching route exists.
const (
	PlanFeatureGrading       = "grading"
	PlanFeatureMpesa         = "mpesa_payments"
	PlanFeatureCBCAssessment = "cbc_assessment"
	PlanFeatureAdvancedFees  = "advanced_fees"
)

// planFeatureAllowed reports whether a plan's features JSON grants a feature.
// A missing feature key means the plan does not include it.
func planFeatureAllowed(raw []byte, feature string) bool {
	if len(raw) == 0 {
		return true
	}
	var features map[string]any
	if err := json.Unmarshal(raw, &features); err != nil || features == nil {
		return true
	}
	value, ok := features[feature]
	if !ok {
		return false
	}
	switch v := value.(type) {
	case bool:
		return v
	case string:
		return strings.EqualFold(v, "true")
	case float64:
		return v > 0
	default:
		return false
	}
}

func planFeatureLabel(feature string) string {
	switch feature {
	case PlanFeatureGrading:
		return "grading"
	case PlanFeatureMpesa:
		return "M-Pesa payments"
	case PlanFeatureCBCAssessment:
		return "CBC assessment"
	case PlanFeatureAdvancedFees:
		return "advanced fee management"
	default:
		return strings.ReplaceAll(feature, "_", " ")
	}
}

// RequirePlanFeature blocks a school request when its current plan does not
// include the feature. Plans with no subscription row are allowed so legacy
// and test schools without billing are not locked out.
func RequirePlanFeature(feature string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if role := c.GetString(ContextRole); role == RoleSaasAdmin || role == RoleSuperAdmin {
			c.Next()
			return
		}
		for _, role := range requestRoles(c) {
			if role == RoleSaasAdmin || role == RoleSuperAdmin {
				c.Next()
				return
			}
		}
		tx := TxFromGin(c)
		if tx == nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code":    "PLAN_STATUS_UNAVAILABLE",
				"message": "Cannot check the school plan right now. Try again shortly.",
			})
			return
		}
		var planName string
		var raw []byte
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT p.name, p.features::text
			   FROM subscriptions s
			   JOIN plans p ON p.plan_id = s.plan_id
			  WHERE s.tenant_id = $1 AND s.status <> 'CANCELLED'
			  ORDER BY s.created_at DESC
			  LIMIT 1`, c.GetString(ContextTenantID)).Scan(&planName, &raw)
		if errors.Is(err, sql.ErrNoRows) {
			c.Next()
			return
		}
		if err != nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code":    "PLAN_STATUS_UNAVAILABLE",
				"message": "Cannot check the school plan right now. Try again shortly.",
			})
			return
		}
		if !planFeatureAllowed(raw, feature) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code": "PLAN_FEATURE_REQUIRED",
				"message": "Your current plan (" + planName + ") does not include " +
					planFeatureLabel(feature) + ". Upgrade the plan to use it.",
			})
			return
		}
		c.Next()
	}
}
