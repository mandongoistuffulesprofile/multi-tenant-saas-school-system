package auth

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/config"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/email"
	"github.com/mandongoistuffulesprofile/multi-tenant-saas-school-system/backend/internal/validation"
)

type PasswordResetRequestRequest struct {
	Email string `json:"email" binding:"required"`
}

type PasswordResetConfirmRequest struct {
	Token       string `json:"token" binding:"required"`
	NewPassword string `json:"new_password" binding:"required"`
}

// RequestPasswordReset handles POST /auth/password-reset/request
// Response is ALWAYS identical whether the account exists or not.
func (h *Handler) RequestPasswordReset(c *gin.Context) {
	var req PasswordResetRequestRequest
	if errs := validation.BindJSON(c, &req); errs != nil {
		validation.BadRequest(c, "Invalid request", errs)
		return
	}

	ctx := c.Request.Context()
	ip := c.ClientIP()
	ua := c.Request.Header.Get("User-Agent")
	requestID := c.GetString("X-Request-ID")

	// Rate limit per IP (Redis-backed, fail-closed)
	if !AllowResetIP(ctx, ip) {
		c.JSON(http.StatusTooManyRequests, gin.H{
			"code":    "RATE_LIMITED",
			"message": "Too many requests, please try again later",
		})
		return
	}

	// Rate limit per email
	norm := normalizeEmail(req.Email)
	if !AllowResetEmail(ctx, norm) {
		c.JSON(http.StatusTooManyRequests, gin.H{
			"code":    "RATE_LIMITED",
			"message": "Too many requests, please try again later",
		})
		return
	}

	// Global velocity cap
	if !AllowResetGlobal(ctx) {
		c.JSON(http.StatusTooManyRequests, gin.H{
			"code":    "RATE_LIMITED",
			"message": "Too many requests, please try again later",
		})
		return
	}

	// ALWAYS do the DB lookup unconditionally (constant-time)
	var userID string
	var email string
	var isActive bool
	err := h.database.QueryRow(
		`SELECT user_id, email, is_active FROM users WHERE email_norm = $1`,
		norm,
	).Scan(&userID, &email, &isActive)

	if err == nil && isActive {
		token := GenerateResetToken()
		tokenHash := HashToken(token)
		prefix := TokenPrefix(token)
		expiresAt := time.Now().Add(30 * time.Minute)

		_, _ = h.database.Exec(
			`INSERT INTO password_reset_tokens
			 (user_id, token_hash, token_prefix, expires_at, created_by_ip, created_by_ua, request_id)
			 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			userID, tokenHash, prefix, expiresAt, ip, ua, requestID,
		)

		// The reset link belongs on the school's own address. Use the school host
		// the request came from, or the user's first active school. A platform
		// account stays on the platform address.
		resetBaseURL := config.AppBaseURL()
		if hostCode := requestSchoolCode(c); hostCode != "" {
			resetBaseURL = config.SchoolBaseURL(hostCode)
		} else if subdomain := h.firstSchoolSubdomain(ctx, userID); subdomain != "" {
			resetBaseURL = config.SchoolBaseURL(subdomain)
		}

		// Send email (non-blocking)
		go func() {
			_ = sendResetEmail(email, token, resetBaseURL)
		}()
	}

	// IDENTICAL response whether account exists or not
	c.JSON(http.StatusOK, gin.H{
		"code":    "RESET_REQUESTED",
		"message": "If an account exists for this email, a reset link has been sent",
	})
}

func normalizeEmail(email string) string {
	norm := make([]byte, 0, len(email))
	for i := 0; i < len(email); i++ {
		c := email[i]
		if c >= 'A' && c <= 'Z' {
			norm = append(norm, c+32)
		} else {
			norm = append(norm, c)
		}
	}
	return string(norm)
}

func sendResetEmail(to, token, baseURL string) error {
	resetURL := fmt.Sprintf("%s/auth/reset?token=%s", baseURL, token)
	body := fmt.Sprintf(
		`<div style="font-family: sans-serif; max-width: 600px; margin: 24px auto;">
			<h2 style="color: #b91c1c;">Password Reset Request</h2>
			<p>You requested a password reset for your Termly account.</p>
			<p>Use the link below to set a new password. It expires in 30 minutes.</p>
			<a href="%s" style="display: inline-block; background: #b91c1c; color: #fff; padding: 10px 20px; text-decoration: none; border-radius: 6px;">Reset Password</a>
			<p style="margin-top: 24px; font-size: 12px; color: #666;">If you did not request this, you can safely ignore this email.</p>
		</div>`, resetURL,
	)
	return email.Default.Send(to, "Termly — Password Reset", body)
}

// firstSchoolSubdomain returns the subdomain of the user's first active school
// membership. A platform membership wins, so a platform operator's reset link
// stays on the platform address.
func (h *Handler) firstSchoolSubdomain(ctx context.Context, userID string) string {
	tx, err := h.database.BeginTxx(ctx, nil)
	if err != nil {
		return ""
	}
	defer func() { _ = tx.Rollback() }()
	if _, err := tx.Exec(`SELECT set_config('app.current_user_id', $1, true)`, userID); err != nil {
		return ""
	}
	var subdomain string
	_ = tx.QueryRowxContext(ctx,
		`SELECT s.subdomain
		   FROM tenant_memberships tm
		   JOIN schools s ON s.tenant_id = tm.tenant_id
		  WHERE tm.user_id = $1 AND tm.status = 'ACTIVE' AND s.status = 'ACTIVE'
		    AND COALESCE(s.subdomain, '') <> ''
		  ORDER BY (tm.role IN ('SAAS_ADMIN', 'SUPER_ADMIN') OR s.subdomain IN ('platform-ops', 'platform')) DESC,
		           tm.created_at
		  LIMIT 1`,
		userID,
	).Scan(&subdomain)
	return subdomain
}

var _ = sql.ErrNoRows
