package auth

import (
	"context"
	"database/sql"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// schoolHostRecord is the public part of a school row for a school address.
type schoolHostRecord struct {
	TenantID   string
	SchoolName string
	Subdomain  string
	Status     string
}

// lookupSchoolHost resolves a school by its subdomain through the
// public_school_by_subdomain definer function, because schools is FORCE-RLS
// protected and sign-in runs before a user or tenant context exists.
func (h *Handler) lookupSchoolHost(ctx context.Context, subdomain string) (*schoolHostRecord, error) {
	var rec schoolHostRecord
	err := h.database.QueryRowContext(ctx,
		`SELECT tenant_id, school_name, subdomain, status
		   FROM public_school_by_subdomain($1)`,
		subdomain,
	).Scan(&rec.TenantID, &rec.SchoolName, &rec.Subdomain, &rec.Status)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rec, nil
}

// lookupSchoolByTenantID resolves a school by its tenant id through the same
// definer function, for callers that hold a tenant id before a tenant context
// exists (invite acceptance).
func (h *Handler) lookupSchoolByTenantID(ctx context.Context, tenantID string) (*schoolHostRecord, error) {
	var rec schoolHostRecord
	err := h.database.QueryRowContext(ctx,
		`SELECT tenant_id, school_name, subdomain, status
		   FROM public_school_by_tenant_id($1)`,
		tenantID,
	).Scan(&rec.TenantID, &rec.SchoolName, &rec.Subdomain, &rec.Status)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rec, nil
}

// ensureSchoolHostActive answers for a school address that has no school or
// whose school is not active. It returns false after writing the response.
func (h *Handler) ensureSchoolHostActive(c *gin.Context, hostCode string) bool {
	rec, err := h.lookupSchoolHost(c.Request.Context(), hostCode)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return false
	}
	if rec == nil || !strings.EqualFold(strings.TrimSpace(rec.Subdomain), hostCode) {
		c.JSON(http.StatusNotFound, gin.H{
			"code":    "SCHOOL_NOT_FOUND",
			"message": "This school address does not exist.",
		})
		return false
	}
	if !strings.EqualFold(strings.TrimSpace(rec.Status), "ACTIVE") {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "TENANT_SUSPENDED",
			"message": "This school's account is suspended. Contact your school administrator.",
		})
		return false
	}
	return true
}

// SchoolHost handles GET /auth/school-host. The SPA calls it on a school address
// before showing the sign-in form, so an unknown subdomain says "School not
// found" instead of serving a login screen for a school that does not exist.
func (h *Handler) SchoolHost(c *gin.Context) {
	subdomain := requestSchoolCode(c)
	if subdomain == "" {
		subdomain = strings.ToLower(strings.TrimSpace(c.Query("subdomain")))
	}
	if subdomain == "" {
		c.JSON(http.StatusNotFound, gin.H{
			"code":    "SCHOOL_NOT_FOUND",
			"message": "This school address does not exist.",
		})
		return
	}
	rec, err := h.lookupSchoolHost(c.Request.Context(), subdomain)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}
	if rec == nil || !strings.EqualFold(strings.TrimSpace(rec.Subdomain), subdomain) {
		c.JSON(http.StatusNotFound, gin.H{
			"code":    "SCHOOL_NOT_FOUND",
			"message": "This school address does not exist.",
		})
		return
	}
	if !strings.EqualFold(strings.TrimSpace(rec.Status), "ACTIVE") {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "TENANT_SUSPENDED",
			"message": "This school's account is suspended. Contact your school administrator.",
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"school_name": rec.SchoolName,
		"subdomain":   rec.Subdomain,
		"status":      rec.Status,
	})
}
