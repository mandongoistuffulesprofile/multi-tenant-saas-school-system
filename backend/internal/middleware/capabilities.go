package middleware

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Capability keys shared with the school customisations role matrix.
const (
	CapViewLearners            = "view_learners"
	CapEditLearners            = "edit_learners"
	CapMarkAttendance          = "mark_attendance"
	CapEnterMarks              = "enter_marks"
	CapPublishReports          = "publish_reports"
	CapManageFees              = "manage_fees_and_invoices"
	CapSendFeeReminders        = "send_fee_reminders"
	CapViewLearnerFeeStatus    = "view_learner_fee_status"
	CapExportMarkbooksCSV      = "export_markbooks_csv"
	CapManageGateTags          = "manage_gate_tags"
	CapManageStaff             = "manage_staff"
	CapCustomizeSchoolSettings = "customize_school_settings"
)

var configurableRoleDefaults = map[string]map[string]bool{
	RoleHead: {
		CapViewLearners: true, CapEditLearners: true, CapMarkAttendance: true,
		CapEnterMarks: true, CapPublishReports: true, CapManageFees: true,
		CapSendFeeReminders: true, CapViewLearnerFeeStatus: true,
		CapExportMarkbooksCSV: true, CapManageGateTags: true,
		CapManageStaff: true, CapCustomizeSchoolSettings: true,
	},
	RoleDeputy: {
		CapViewLearners: true, CapEditLearners: true, CapMarkAttendance: true,
		CapEnterMarks: true, CapPublishReports: true, CapManageFees: false,
		CapSendFeeReminders: false, CapViewLearnerFeeStatus: true,
		CapExportMarkbooksCSV: true, CapManageGateTags: true,
		CapManageStaff: true, CapCustomizeSchoolSettings: false,
	},
	RoleBursar: {
		CapViewLearners: true, CapEditLearners: false, CapMarkAttendance: false,
		CapEnterMarks: false, CapPublishReports: false, CapManageFees: true,
		CapSendFeeReminders: true, CapViewLearnerFeeStatus: true,
		CapExportMarkbooksCSV: false, CapManageGateTags: false,
		CapManageStaff: false, CapCustomizeSchoolSettings: false,
	},
	RoleClerk: {
		CapViewLearners: true, CapEditLearners: true, CapMarkAttendance: true,
		CapEnterMarks: false, CapPublishReports: false, CapManageFees: false,
		CapSendFeeReminders: false, CapViewLearnerFeeStatus: true,
		CapExportMarkbooksCSV: false, CapManageGateTags: true,
		CapManageStaff: false, CapCustomizeSchoolSettings: false,
	},
	RoleTeacher: {
		CapViewLearners: true, CapEditLearners: false, CapMarkAttendance: true,
		CapEnterMarks: true, CapPublishReports: false, CapManageFees: false,
		CapSendFeeReminders: false, CapViewLearnerFeeStatus: false,
		CapExportMarkbooksCSV: true, CapManageGateTags: false,
		CapManageStaff: false, CapCustomizeSchoolSettings: false,
	},
}

type customizationsPermissions struct {
	RolePermissions map[string]map[string]bool `json:"role_permissions"`
}

// capabilityAllowed applies the saved role matrix over the defaults. It returns
// true when any role held by the user allows the capability.
func capabilityAllowed(raw []byte, roles []string, capability string) bool {
	var doc customizationsPermissions
	if len(raw) > 0 && json.Unmarshal(raw, &doc) != nil {
		return true
	}
	for _, role := range roles {
		if role == RoleSchoolAdmin || role == RoleSaasAdmin || role == RoleSuperAdmin {
			return true
		}
		defaults, configurable := configurableRoleDefaults[role]
		if !configurable {
			continue
		}
		allowed, known := defaults[capability]
		if !known {
			allowed = true
		}
		if perms, ok := doc.RolePermissions[role]; ok {
			if explicit, ok := perms[capability]; ok {
				allowed = explicit
			}
		}
		if allowed {
			return true
		}
	}
	return false
}

// RequireCapability blocks a school role when the school has turned the
// capability off for that role in its customisations document. School admins
// and platform admins are never blocked. A missing school_settings row keeps
// the defaults, so schools that never edited the matrix are unaffected.
func RequireCapability(capability string) gin.HandlerFunc {
	return func(c *gin.Context) {
		roles := requestRoles(c)
		for _, role := range roles {
			if role == RoleSchoolAdmin || role == RoleSaasAdmin || role == RoleSuperAdmin {
				c.Next()
				return
			}
		}
		tx := TxFromGin(c)
		if tx == nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code":    "CAPABILITY_STATUS_UNAVAILABLE",
				"message": "Cannot check role permissions right now. Try again shortly.",
			})
			return
		}
		var raw []byte
		err := tx.QueryRowContext(c.Request.Context(),
			`SELECT setting_value::text FROM school_settings
			  WHERE tenant_id = $1 AND setting_key = 'customizations'`,
			c.GetString(ContextTenantID)).Scan(&raw)
		if errors.Is(err, sql.ErrNoRows) {
			c.Next()
			return
		}
		if err != nil {
			c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{
				"code":    "CAPABILITY_STATUS_UNAVAILABLE",
				"message": "Cannot check role permissions right now. Try again shortly.",
			})
			return
		}
		if !capabilityAllowed(raw, roles, capability) {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":    "CAPABILITY_DISABLED",
				"message": "This action is turned off for your role by the school's role permissions.",
			})
			return
		}
		c.Next()
	}
}

func requestRoles(c *gin.Context) []string {
	if rolesVal, ok := c.Get(ContextRoles); ok {
		if roles, ok := rolesVal.([]string); ok && len(roles) > 0 {
			return roles
		}
	}
	if role, _ := c.Get(ContextRole); role != nil {
		if roleStr, ok := role.(string); ok && roleStr != "" {
			return []string{roleStr}
		}
	}
	return nil
}
