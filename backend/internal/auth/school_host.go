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
	TenantID     string
	SchoolName   string
	Subdomain    string
	Status       string
	PrimaryColor string
	LogoRef      string
}

// lookupSchoolHost resolves a school by its subdomain through the
// public_school_by_subdomain definer function, because schools is FORCE-RLS
// protected and sign-in runs before a user or tenant context exists.
func (h *Handler) lookupSchoolHost(ctx context.Context, subdomain string) (*schoolHostRecord, error) {
	var rec schoolHostRecord
	err := h.database.QueryRowContext(ctx,
		`SELECT tenant_id, school_name, subdomain, status,
		        COALESCE(NULLIF(primary_color, ''), '#16283A'),
		        COALESCE(logo_ref, '')
		   FROM public_school_by_subdomain($1)`,
		subdomain,
	).Scan(&rec.TenantID, &rec.SchoolName, &rec.Subdomain, &rec.Status, &rec.PrimaryColor, &rec.LogoRef)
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
		`SELECT tenant_id, school_name, subdomain, status,
		        COALESCE(NULLIF(primary_color, ''), '#16283A'),
		        COALESCE(logo_ref, '')
		   FROM public_school_by_tenant_id($1)`,
		tenantID,
	).Scan(&rec.TenantID, &rec.SchoolName, &rec.Subdomain, &rec.Status, &rec.PrimaryColor, &rec.LogoRef)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &rec, nil
}

// schoolHostUsable reports whether a school may open a session. Paused and
// suspended schools stay usable in read-only mode so staff can still view and
// export records and sign in/out. Archived schools are closed.
func schoolHostUsable(status string) bool {
	switch strings.ToUpper(strings.TrimSpace(status)) {
	case "ACTIVE", "PAUSED", "SUSPENDED":
		return true
	default:
		return false
	}
}

// ensureSchoolHostActive answers for a school address that has no school or
// whose school is archived. It returns false after writing the response.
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
	if !schoolHostUsable(rec.Status) {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "TENANT_SUSPENDED",
			"message": "This school's account is closed. Contact your school administrator.",
		})
		return false
	}
	return true
}

// SchoolHost handles GET /auth/school-host. The SPA calls it on a school address
// before showing the sign-in form, so an unknown subdomain says "School not
// found" instead of serving a login screen for a school that does not exist.
// The hostname is the only tenant identity; a query parameter is ignored.
func (h *Handler) SchoolHost(c *gin.Context) {
	subdomain := requestSchoolCode(c)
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
	if !schoolHostUsable(rec.Status) {
		c.JSON(http.StatusForbidden, gin.H{
			"code":    "TENANT_SUSPENDED",
			"message": "This school's account is closed. Contact your school administrator.",
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"school_name":   rec.SchoolName,
		"subdomain":     rec.Subdomain,
		"status":        rec.Status,
		"primary_color": rec.PrimaryColor,
		"logo_url":      rec.LogoRef,
		"read_only":     !strings.EqualFold(strings.TrimSpace(rec.Status), "ACTIVE"),
	})
}

func safeManifestImageRef(ref string) bool {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return false
	}
	lower := strings.ToLower(ref)
	return strings.HasPrefix(lower, "data:image/") ||
		strings.HasPrefix(lower, "https://") ||
		strings.HasPrefix(lower, "http://") ||
		strings.HasPrefix(ref, "/")
}

func manifestIconType(ref string) string {
	lower := strings.ToLower(strings.TrimSpace(ref))
	switch {
	case strings.Contains(lower, "svg"):
		return "image/svg+xml"
	case strings.Contains(lower, "webp"):
		return "image/webp"
	case strings.Contains(lower, "jpeg"), strings.Contains(lower, "jpg"):
		return "image/jpeg"
	default:
		return "image/png"
	}
}

// SchoolManifest handles GET /auth/school-host/manifest. It returns a web app
// manifest branded with the school's name, icon and primary colour, so Android
// and iPhone install the school's own app instead of the generic Termly one.
func (h *Handler) SchoolManifest(c *gin.Context) {
	subdomain := requestSchoolCode(c)
	if subdomain == "" {
		c.JSON(http.StatusNotFound, gin.H{"code": "SCHOOL_NOT_FOUND", "message": "This school address does not exist."})
		return
	}
	rec, err := h.lookupSchoolHost(c.Request.Context(), subdomain)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"code": "DB_ERROR", "message": "Database error"})
		return
	}
	if rec == nil || !strings.EqualFold(strings.TrimSpace(rec.Subdomain), subdomain) {
		c.JSON(http.StatusNotFound, gin.H{"code": "SCHOOL_NOT_FOUND", "message": "This school address does not exist."})
		return
	}
	if !schoolHostUsable(rec.Status) {
		c.JSON(http.StatusForbidden, gin.H{"code": "TENANT_SUSPENDED", "message": "This school's account is closed."})
		return
	}
	themeColor := strings.TrimSpace(rec.PrimaryColor)
	if themeColor == "" {
		themeColor = "#16283A"
	}
	icons := make([]gin.H, 0, 5)
	if logo := strings.TrimSpace(rec.LogoRef); safeManifestImageRef(logo) {
		icons = append(icons, gin.H{
			"src":     logo,
			"sizes":   "any",
			"type":    manifestIconType(logo),
			"purpose": "any",
		})
	}
	icons = append(icons,
		gin.H{"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
		gin.H{"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
		gin.H{"src": "/icons/icon-maskable-192.png", "sizes": "192x192", "type": "image/png", "purpose": "maskable"},
		gin.H{"src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
	)

	manifest := gin.H{
		"id":               "/",
		"name":             rec.SchoolName,
		"short_name":       rec.SchoolName,
		"description":      rec.SchoolName + " on Termly: attendance, CBC assessment, fees and reports.",
		"start_url":        "/?source=pwa",
		"scope":            "/",
		"display":          "standalone",
		"display_override": []string{"standalone"},
		"orientation":      "any",
		"background_color": "#F4F6F9",
		"theme_color":      themeColor,
		"lang":             "en",
		"dir":              "ltr",
		"categories":       []string{"education", "productivity", "business"},
		"icons":            icons,
	}
	c.Header("Cache-Control", "public, max-age=300")
	c.Header("Content-Type", "application/manifest+json; charset=utf-8")
	c.JSON(http.StatusOK, manifest)
}
