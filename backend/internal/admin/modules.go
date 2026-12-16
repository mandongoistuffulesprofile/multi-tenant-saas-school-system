package admin

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/middleware"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

// ListModules returns every module toggle for the school with its effective
// value. A module with no stored row uses ModuleDefaultEnabled.
func (s *Service) ListModules(ctx context.Context, tenantID string) (map[string]bool, error) {
	out := make(map[string]bool, len(middleware.AllModules))
	for _, key := range middleware.AllModules {
		out[key] = middleware.ModuleDefaultEnabled
	}

	rows, err := s.q(ctx).Query(
		`SELECT flag_key, enabled FROM feature_flags WHERE tenant_id = $1`,
		tenantID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key string
		var enabled bool
		if err := rows.Scan(&key, &enabled); err != nil {
			return nil, err
		}
		if middleware.IsKnownModule(key) {
			out[key] = enabled
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

// SetModules stores the given toggles and returns the full effective list.
// Only known module keys are accepted; the caller validates the map first.
func (s *Service) SetModules(ctx context.Context, tenantID string, changes map[string]bool) (map[string]bool, error) {
	q := s.q(ctx)
	for key, enabled := range changes {
		if _, err := q.Exec(
			`INSERT INTO feature_flags (tenant_id, flag_key, enabled, updated_at)
			 VALUES ($1, $2, $3, now())
			 ON CONFLICT (tenant_id, flag_key) DO UPDATE SET
			   enabled = EXCLUDED.enabled,
			   updated_at = now()`,
			tenantID, key, enabled,
		); err != nil {
			return nil, err
		}
	}
	return s.ListModules(ctx, tenantID)
}

type updateModulesRequest struct {
	Modules map[string]*bool `json:"modules" binding:"required"`
}

// GetModules answers GET /admin/modules.
func (h *Handler) GetModules(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	modules, err := h.service.ListModules(c.Request.Context(), tenantID)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"modules": modules})
}

// UpdateModules answers PUT /admin/modules. The body is
// {"modules":{"COMMS":false}} and may contain any subset of the six keys.
func (h *Handler) UpdateModules(c *gin.Context) {
	tenantID := c.GetString("tenant_id")
	var req updateModulesRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}
	if len(req.Modules) == 0 {
		validation.BadRequest(c, "Invalid request", []validation.FieldError{
			{Field: "modules", Code: "REQUIRED", Message: "'modules' must contain at least one module toggle"},
		})
		return
	}

	changes := make(map[string]bool, len(req.Modules))
	var errs []validation.FieldError
	for key, enabled := range req.Modules {
		if !middleware.IsKnownModule(key) {
			errs = append(errs, validation.FieldError{
				Field: "modules." + key, Code: "UNKNOWN_MODULE",
				Message: "Unknown module '" + key + "'",
			})
			continue
		}
		if enabled == nil {
			errs = append(errs, validation.FieldError{
				Field: "modules." + key, Code: "REQUIRED",
				Message: "Module '" + key + "' needs true or false",
			})
			continue
		}
		changes[key] = *enabled
	}
	if len(errs) > 0 {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	modules, err := h.service.SetModules(c.Request.Context(), tenantID, changes)
	if err != nil {
		validation.DBError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"modules": modules})
}
